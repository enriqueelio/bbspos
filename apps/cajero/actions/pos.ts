"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import {
  prisma,
  todayMenuItems,
  cartaMenuItems,
  lunchStockByItem,
  todayKey,
  zonedDateKey,
  isLunchCutoffPassed,
  touchCartLunchHolds,
  assertLunchCapacity,
  consumeCartLunchHolds,
  LunchCapacityError,
} from "@bbspos/db";
import {
  isLunchItem,
  OrderStatus,
  PROMOS_CATEGORY_KEY,
  type CartItem,
  type Catalog,
  type LunchStockState,
} from "@bbspos/types";
import { getRequiredSession } from "@/lib/session";
import { CART_ID_COOKIE } from "@/lib/cart-id";
import { printComandas, toComandaItem, getPrinterConfig } from "@/lib/printing";
import { pricePosItems } from "@/lib/order-pricing";

/** Catálogo activo para el punto de venta: tamaños, sabores, tipos de boba,
 *  la matriz de precios, los toppings disponibles, el Menú del Día vigente
 *  y la carta fija (a la carta, categorías distintas de ALMUERZO). */
export async function getPosCatalog(
  cartIdArg?: string | null,
): Promise<Catalog> {
  // Identidad de esta caja para el apartado de cupo. El catálogo se arma en un
  // server component, así que la caja llega por la cookie espejo que dejó el
  // POS en el navegador; sin ella se leen los números como "cualquiera".
  const jar = await cookies();
  const cartId = cartIdArg ?? jar.get(CART_ID_COOKIE)?.value ?? null;

  const [
    sizes,
    flavors,
    bobaTypes,
    drinkPrices,
    toppings,
    menuItems,
    cartaItems,
    categories,
  ] = await Promise.all([
      prisma.size.findMany({
        where: { available: true },
        orderBy: { oz: "asc" },
      }),
      prisma.flavor.findMany({
        where: { available: true },
        include: { categories: true },
        orderBy: { name: "asc" },
      }),
      prisma.bobaType.findMany({
        where: { available: true },
        orderBy: { name: "asc" },
      }),
      prisma.drinkPrice.findMany({ orderBy: { category: "asc" } }),
      prisma.topping.findMany({
        where: { available: true },
        orderBy: { name: "asc" },
      }),
      todayMenuItems(),
      cartaMenuItems(),
      prisma.category.findMany({
        where: { isActive: true, visibleInBar: true },
        orderBy: { order: "asc" },
      }),
    ]);

  const toMenuItemView = (
    mi: {
      id: string;
      name: string;
      category: string;
      price: number;
      description: string | null;
      imageUrl?: string | null;
      isMixtas: boolean;
      requiredSauces: number | null;
      options?: { id: string; name: string; price: number; requiredSauces: number | null }[];
    },
    lunchStock: LunchStockState | null = null,
  ) => ({
    id: mi.id,
    name: mi.name,
    category: mi.category as Catalog["menuItems"][number]["category"],
    price: mi.price,
    description: mi.description,
    imageUrl: mi.imageUrl ?? null,
    isMixtas: mi.isMixtas,
    requiredSauces: mi.requiredSauces,
    options: mi.options ?? [],
    lunchStock,
  });

  // Cantidad de la jornada de cada almuerzo del día: la cocina la prepara y el
  // cajero la descuenta en el POS. La carta no lleva control de stock.
  //
  // El poll del POS llama a esta función cada 15s, así que además de leer sirve
  // para dos cosas del apartado: los números llegan ya sin lo que esta caja tiene
  // apartado (su propio cupo no le resta) y se renuevan los apartados que están
  // por vencer, para que un ticket abierto mucho rato no los pierda.
  const [lunchStock] = await Promise.all([
    lunchStockByItem(
      menuItems.map((mi) => ({ id: mi.id, name: mi.name })),
      todayKey(),
      { excludeCartId: cartId ?? null },
    ),
    cartId ? touchCartLunchHolds(cartId) : Promise.resolve(0),
  ]);

  return {
    sizes,
    flavors: flavors.map((f) => ({
      id: f.id,
      name: f.name,
      categories: f.categories.map((c) => c.category),
      available: f.available,
      imageUrl: f.imageUrl ?? null,
    })),
    bobaTypes,
    drinkPrices,
    toppings,
    menuItems: menuItems.map((mi) => toMenuItemView(mi, lunchStock.get(mi.id) ?? null)),
    cartaItems: cartaItems.map((mi) => toMenuItemView(mi)),
    // Categorías de la barra del POS: nombre, ícono y color administrados por el
    // admin; el orden de lectura es el `order` de la tabla Category.
    categories: categories
      .filter(
        (c) =>
          c.key !== PROMOS_CATEGORY_KEY ||
          cartaItems.some((item) => item.category === PROMOS_CATEGORY_KEY),
      )
      .map((c) => ({
        key: c.key,
        name: c.name,
        iconName: c.iconName,
        color: c.color,
        imageUrl: c.imageUrl,
      })),
    lunchMenuOpen: !isLunchCutoffPassed(),
  };
}

/** Normaliza la hora pactada de una reserva (ISO string → Date; inválida =
 *  null) y el minuto de aviso (>= 1, default 30). */
function reservationOf(
  scheduledFor?: string | null,
  reserveLeadMin?: number | null,
) {
  let scheduled: Date | null = null;
  if (scheduledFor) {
    const parsed = new Date(scheduledFor);
    scheduled = Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  const lead =
    typeof reserveLeadMin === "number" &&
    reserveLeadMin > 0 &&
    Number.isFinite(reserveLeadMin)
      ? Math.trunc(reserveLeadMin)
      : 30;
  return { scheduled, lead };
}

/** Unidades de almuerzo que el pedido quiere vender, agrupadas por plato.
 *  Usa el mismo nombre que queda guardado en OrderItem.menuItemName, que es
 *  con el que después se cuenta lo vendido.
 *
 *  Solo entran los platos de categoría ALMUERZO: la carta no lleva control de
 *  cantidad (es lo que hace `cartaMenuItems`), así que un milanesa o un postre
 *  no tiene `LunchQuota` y, de contarse, la barrera de cupo lo rechazaría con
 *  "no tiene cantidad asignada" en vez de venderlo. */
function lunchDemand(items: CartItem[]) {
  const demand = new Map<
    string,
    { menuItemId: string; name: string; quantity: number }
  >();
  for (const item of items) {
    if (!isLunchItem(item)) continue;
    const row = demand.get(item.menuItemId) ?? {
      menuItemId: item.menuItemId,
      name: item.name,
      quantity: 0,
    };
    row.quantity += item.quantity;
    demand.set(item.menuItemId, row);
  }
  return [...demand.values()];
}

/** Crea un pedido de venta manual (POS): carrito, cliente y tipo de entrega.
 *  Asigna el seq (número de pedido), lo deja en ACEPTADO (pendiente de cobro)
 *  y calcula el total. El pago se registra después por el cajero, incluso tras
 *  la entrega. La comanda se imprime una sola vez, al crear el pedido — salvo
 *  reservas (`scheduledFor`): ahí se imprime al CONFIRMAR (cobro) desde la
 *  cola, y hasta entonces la reserva espera su franja sin tickear producción. */
export async function createPosOrder(
  items: CartItem[],
  customerName?: string,
  deliveryType?: "MESA" | "LLEVAR" | "DELIVERY" | null,
  notes?: string | null,
  customerId?: string | null,
  scheduledFor?: string | null,
  reserveLeadMin?: number | null,
  cartId?: string | null,
): Promise<{ orderId: string; seq: number; daySeq: number; total: number }> {
  const session = await getRequiredSession();

  if (items.length === 0) {
    throw new Error("El carrito está vacío");
  }

  if (!customerName?.trim()) {
    throw new Error("El nombre o mesa del cliente es obligatorio.");
  }

  if (!deliveryType) {
    throw new Error("Elige MESA, LLEVAR o DELIVERY.");
  }

  // La reserva exige una hora pactada válida; el minuto de aviso se normaliza
  // (>= 1, default 30) y la validación de "hora en el futuro" la hace el
  // cliente (server strict por si acaso: se permite, igual se puede anular).
  const { scheduled, lead } = reservationOf(scheduledFor, reserveLeadMin);

  // El cliente vinculado (autocompletado/registro) debe existir para no violar
  // la llave foránea; el texto libre sin coincidencia queda como invitado
  // (customerId null) — nadie se crea al vender.
  if (customerId) {
    const linked = await prisma.customer.findUnique({
      where: { id: customerId },
      select: { id: true },
    });
    if (!linked) {
      throw new Error("El cliente vinculado no existe.");
    }
  }

  // Verifica que el usuario de la sesión exista para no violar la llave
  // foránea a la hora de asociar el pedido. Si no existe, se crea sin usuario.
  const dbUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { id: true },
  });

  const { orderItems, total, tiempoEstimado } = await pricePosItems(items);

  // Jornada donde va a contar la venta: la fecha pactada de la reserva (sus
  // unidades consumen el cupo de ese día) o hoy para una venta normal.
  const lunchDate = scheduled ? zonedDateKey(scheduled) : todayKey();

  let order: Awaited<ReturnType<typeof prisma.order.create>>;
  try {
    order = await prisma.$transaction(async (tx) => {
      // Barrera de cupo: el apartado puede haberse vencido si la caja estuvo
      // mucho rato con el ticket abierto y otra caja se llevó lo suyo. Va dentro
      // de la transacción para que no haya ventana entre el control y el guardado.
      await assertLunchCapacity(tx, cartId ?? "", lunchDemand(items), lunchDate);

      // El seq es global y único (nunca se repite en la BD): es la clave de
      // orden cronológico de todo el historial. El ticket visible al cliente
      // es el daySeq, que sí se reinicia a 1 cada medianoche.
      const first = await tx.order.findFirst({
        orderBy: { seq: "desc" },
        select: { seq: true },
      });
      const seq = (first?.seq ?? 0) + 1;

      const orderDate = todayKey();
      const last = await tx.order.findFirst({
        where: { orderDate },
        orderBy: { daySeq: "desc" },
        select: { daySeq: true },
      });
      const daySeq = (last?.daySeq ?? 0) + 1;

      const created = await tx.order.create({
        data: {
          customerName: customerName?.trim() || null,
          deliveryType: deliveryType ?? null,
          customerId: customerId?.trim() || null,
          notes: notes?.trim() || null,
          status: OrderStatus.ACEPTADO,
          seq,
          orderDate,
          daySeq,
          total,
          tiempoEstimado,
          scheduledFor: scheduled,
          reservationConfirmed: scheduled ? false : undefined,
          reserveLeadMin: lead,
          userId: dbUser ? dbUser.id : null,
          items: {
            create: orderItems,
          },
        },
      });

      // El pedido ya está guardado: las unidades dejan de estar apartadas y
      // pasan a contar como vendidas.
      await consumeCartLunchHolds(tx, cartId ?? "");

      return created;
    });
  } catch (e) {
    if (e instanceof LunchCapacityError) throw e;
    console.error("No se pudo crear el pedido:", e);
    throw new Error(
      "No se pudo crear el pedido. Intenta de nuevo o contacta al administrador.",
    );
  }

  revalidatePath("/");

  // Impresión automática de la comanda al crear el pedido.
  // No bloquea la respuesta de la UI: si la impresora falla, solo se loguea.
  // Las reservas NO imprimen aquí: su comanda se imprime al CONFIRMAR (cobro)
  // cuando ya entran a producción.
  if (!scheduled) {
    try {
      const settings = await getPrinterConfig();
      if (settings) {
        const printed = await prisma.order.findUnique({
          where: { id: order.id },
          include: { items: { include: { toppings: true } } },
        });
        if (printed) {
          await printComandas(
            settings,
            {
              seq: printed.seq,
              daySeq: printed.daySeq,
              customerName: printed.customerName,
              notes: printed.notes,
              deliveryType: printed.deliveryType,
              scheduledFor: printed.scheduledFor,
              reserveLeadMin: printed.reserveLeadMin,
              createdAt: printed.createdAt,
              total: printed.total,
              items: printed.items.map(toComandaItem),
            },
            {
              number: printed.daySeq ?? printed.seq,
              date: printed.createdAt,
            },
          );
        }
      }
    } catch (e) {
      console.error("No se pudo imprimir la comanda al crear el pedido:", e);
    }
  }

  return { orderId: order.id, seq: order.seq ?? 0, daySeq: order.daySeq ?? 0, total };
}

/** Actualiza una reserva SIN confirmar desde el POS: reemplaza sus ítems
 *  (recalculando precios con datos de la BD), puede cambiar nombre, tipo de
 *  entrega, notas, cliente vinculado y la hora pactada. Conserva el seq y el
 *  daySeq (el mismo ticket sigue en la cola como reserva), NO imprime comanda
 *  (se imprime al confirmar el cobro) y solo es válido para reservas que aún
 *  no fueron confirmadas, pagadas o anuladas. */
export async function updatePosOrder(
  orderId: string,
  items: CartItem[],
  customerName?: string,
  deliveryType?: "MESA" | "LLEVAR" | "DELIVERY" | null,
  notes?: string | null,
  customerId?: string | null,
  scheduledFor?: string | null,
  reserveLeadMin?: number | null,
  cartId?: string | null,
): Promise<{ orderId: string; seq: number; daySeq: number; total: number }> {
  const session = await getRequiredSession();

  if (items.length === 0) {
    throw new Error("El carrito está vacío");
  }

  if (!customerName?.trim()) {
    throw new Error("El nombre o mesa del cliente es obligatorio.");
  }

  if (!deliveryType) {
    throw new Error("Elige MESA, LLEVAR o DELIVERY.");
  }

  const existing = await prisma.order.findUnique({
    where: { id: orderId },
    select: {
      id: true,
      seq: true,
      daySeq: true,
      scheduledFor: true,
      reservationConfirmed: true,
      status: true,
      paidAt: true,
    },
  });
  if (!existing) {
    throw new Error("No se encontró el pedido a editar.");
  }
  if (
    !existing.scheduledFor ||
    existing.reservationConfirmed ||
    existing.paidAt ||
    existing.status === OrderStatus.ANULADO ||
    existing.status === OrderStatus.ENTREGADO
  ) {
    throw new Error(
      "Solo se pueden editar reservas sin confirmar (sin cobrar ni anular).",
    );
  }

  const { scheduled, lead } = reservationOf(scheduledFor, reserveLeadMin);
  if (!scheduled) {
    throw new Error("Al editar una reserva debes mantener una hora pactada.");
  }

  if (customerId) {
    const linked = await prisma.customer.findUnique({
      where: { id: customerId },
      select: { id: true },
    });
    if (!linked) {
      throw new Error("El cliente vinculado no existe.");
    }
  }

  const dbUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { id: true },
  });

  const { orderItems, total, tiempoEstimado } = await pricePosItems(items);

  try {
    await prisma.$transaction(async (tx) => {
      // Barrera de cupo. Se excluye este pedido del `sold`: sus ítems viejos
      // siguen contados en la base y se están por reemplazar, así que sin la
      // exclusión se sumarían dos veces y el control rechazaría la edición.
      await assertLunchCapacity(
        tx,
        cartId ?? "",
        lunchDemand(items),
        zonedDateKey(scheduled!),
        existing.id,
      );

      // Reemplaza los ítems viejos por los nuevos (mismo ticket/día).
      await tx.orderItem.deleteMany({ where: { orderId: existing.id } });
      await tx.order.update({
        where: { id: existing.id },
        data: {
          customerName: customerName?.trim() || null,
          deliveryType: deliveryType ?? null,
          customerId: customerId?.trim() || null,
          notes: notes?.trim() || null,
          status: OrderStatus.ACEPTADO,
          total,
          tiempoEstimado,
          scheduledFor: scheduled,
          reservationConfirmed: false,
          reserveLeadMin: lead,
          userId: dbUser ? dbUser.id : null,
          items: {
            create: orderItems,
          },
        },
      });

      await consumeCartLunchHolds(tx, cartId ?? "");
    });
  } catch (e) {
    if (e instanceof LunchCapacityError) throw e;
    console.error("No se pudo actualizar la reserva:", e);
    throw new Error(
      "No se pudo actualizar la reserva. Intenta de nuevo o contacta al administrador.",
    );
  }

  revalidatePath("/");

  return {
    orderId: existing.id,
    seq: existing.seq ?? 0,
    daySeq: existing.daySeq ?? 0,
    total,
  };
}