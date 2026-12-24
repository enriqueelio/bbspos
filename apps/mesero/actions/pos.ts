"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import {
  prisma,
  cartaMenuItems,
  todayMenuItems,
  lunchStockByItem,
  todayKey,
  assertLunchCapacity,
  LunchCapacityError,
  consumeCartLunchHolds,
  touchCartLunchHolds,
  isLunchCutoffPassed,
  dayBounds,
  type Prisma,
} from "@bbspos/db";
import {
  isLunchItem,
  isMenuItemActiveOnWeekday,
  OrderStatus,
  PROMOS_CATEGORY_KEY,
  zonedWeekday,
  type CartItem,
  type Catalog,
  type LunchStockState,
  type Order,
} from "@bbspos/types";
import { getRequiredSession } from "@/lib/session";
import { CART_ID_COOKIE } from "@/lib/cart-id";
import { printText, formatComanda, getPrinterConfig } from "@/lib/printing";
import productosTiempoData from "../../../data/productos-tiempo.json";

const productosTiempo = productosTiempoData as Record<string, number>;

const orderInclude = {
  items: { include: { toppings: true } },
  user: { select: { name: true, role: true, iconKey: true } },
} satisfies Prisma.OrderInclude;

type OrderWithRelations = Prisma.OrderGetPayload<{
  include: typeof orderInclude;
}>;

const printInclude = {
  items: { include: { toppings: true } },
} satisfies Prisma.OrderInclude;

type PrintableOrder = Prisma.OrderGetPayload<{
  include: typeof printInclude;
}>;

class OrderActionError extends Error {}

type ActionFailure = { ok: false; error: string };
type ComandaPrintStatus = "printed" | "not_configured" | "failed";

function actionFailure(error: string): ActionFailure {
  return { ok: false, error };
}

function expectedErrorMessage(e: unknown): string | null {
  if (e instanceof OrderActionError || e instanceof LunchCapacityError) {
    return e.message;
  }
  return null;
}

function productionMinutesFor(item: CartItem): number {
  if (item.kind === "DRINK") return productosTiempo["Bubble Tea"] ?? 5;
  return (
    productosTiempo[item.name] ?? productosTiempo[item.optionName ?? ""] ?? 10
  );
}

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

function toPlainOrder(order: OrderWithRelations): Order {
  return {
    id: order.id,
    seq: order.seq,
    orderDate: order.orderDate,
    daySeq: order.daySeq,
    status: order.status as Order["status"],
    customerName: order.customerName,
    tableLabel: order.tableLabel,
    orderType: order.deliveryType as Order["orderType"],
    notes: order.notes,
    userId: order.userId,
    userName: order.user?.name ?? null,
    userRole: order.user?.role ?? null,
    userIconKey: order.user?.iconKey ?? null,
    total: order.total,
    createdAt: order.createdAt.toISOString(),
    acceptedAt: order.acceptedAt?.toISOString() ?? null,
    paidAt: order.paidAt?.toISOString() ?? null,
    deliveredAt: order.deliveredAt?.toISOString() ?? null,
    tiempoEstimado: order.tiempoEstimado,
    items: order.items.map((item) => ({
      id: item.id,
      sizeName: item.sizeName,
      flavorName: item.flavorName,
      flavorCategory: item.flavorCategory as Order["items"][number]["flavorCategory"],
      bobaTypeName: item.bobaTypeName,
      menuItemName: item.menuItemName,
      menuItemCategory:
        item.menuItemCategory as Order["items"][number]["menuItemCategory"],
      menuItemOptionName: item.menuItemOptionName,
      menuItemDetail: item.menuItemDetail,
      unitPrice: item.unitPrice,
      quantity: item.quantity,
      tiempoProduccion: item.tiempoProduccion,
      toppings: item.toppings.map((topping) => ({
        toppingName: topping.toppingName,
        unitPrice: topping.unitPrice,
      })),
    })),
  };
}

async function priceOrderItems(items: CartItem[]) {
  const toppingIds = [
    ...new Set(
      items.flatMap((item) =>
        item.kind === "DRINK" ? item.toppings.map((t) => t.id) : [],
      ),
    ),
  ];

  const [dbToppings, drinkPrices, dbOptions, dbMenuItems] =
    await Promise.all([
      prisma.topping.findMany({ where: { id: { in: toppingIds } } }),
      prisma.drinkPrice.findMany(),
      prisma.menuItemOption.findMany({
        where: {
          id: {
            in: items
              .filter((i) => i.kind === "MENU_ITEM")
              .map((i) => i.optionId)
              .filter((id): id is string => Boolean(id)),
          },
        },
      }),
      prisma.menuItem.findMany({
        where: {
          id: {
            in: items
              .filter((i) => i.kind === "MENU_ITEM")
              .map((i) => i.menuItemId),
          },
        },
      }),
    ]);

  const drinkPriceByCombo = new Map(
    drinkPrices.map((p) => [
      `${p.category}|${p.sizeId}|${p.bobaTypeId}`,
      p.price,
    ]),
  );
  const toppingById = new Map(dbToppings.map((t) => [t.id, t]));
  const optionById = new Map(dbOptions.map((o) => [o.id, o]));
  const menuItemById = new Map(dbMenuItems.map((m) => [m.id, m]));

  let total = 0;
  const orderItems: Prisma.OrderItemCreateWithoutOrderInput[] = items.map(
    (item) => {
      if (item.quantity <= 0) {
        throw new OrderActionError("La cantidad del producto no es válida.");
      }
      if (item.kind === "DRINK") {
        const base = drinkPriceByCombo.get(
          `${item.category}|${item.size.id}|${item.bobaType.id}`,
        );
        if (base === undefined) {
          throw new OrderActionError(
            "La combinación seleccionada no está disponible.",
          );
        }
        const toppings = item.toppings.map((t) => {
          const dbTopping = toppingById.get(t.id);
          if (!dbTopping || dbTopping.price <= 0) {
            throw new OrderActionError(
              "Uno de los extras seleccionados ya no está disponible.",
            );
          }
          return {
            toppingId: dbTopping.id,
            toppingName: dbTopping.name,
            unitPrice: dbTopping.price,
          };
        });
        if (base <= 0) {
          throw new OrderActionError(
            "El precio de la bebida no está configurado.",
          );
        }
        total +=
          (base + toppings.reduce((sum, t) => sum + t.unitPrice, 0)) *
          item.quantity;
        return {
          sizeId: item.size.id,
          flavorId: item.flavor.id,
          bobaTypeId: item.bobaType.id,
          sizeName: item.size.name,
          flavorName: item.flavor.name,
          flavorCategory: item.category,
          bobaTypeName: item.bobaType.name,
          unitPrice: base,
          quantity: item.quantity,
          tiempoProduccion: productionMinutesFor(item),
          toppings: { create: toppings },
        };
      }

      const dbItem = menuItemById.get(item.menuItemId);
      if (
        !dbItem ||
        !dbItem.available ||
        !isMenuItemActiveOnWeekday(dbItem.activeDays, zonedWeekday())
      ) {
        throw new OrderActionError("El producto no está disponible hoy.");
      }
      let unitPrice: number | undefined;
      if (item.optionId) {
        const option = optionById.get(item.optionId);
        if (!option || option.menuItemId !== dbItem.id) {
          throw new OrderActionError(
            "La opción seleccionada no está disponible.",
          );
        }
        unitPrice = option.price;
      } else {
        unitPrice = dbItem.price;
      }
      if (unitPrice === undefined || unitPrice <= 0) {
        throw new OrderActionError(
          "El precio del producto no está configurado.",
        );
      }
      total += unitPrice * item.quantity;
      return {
        menuItemId: item.menuItemId,
        menuItemOptionId: item.optionId,
        menuItemName: item.name,
        menuItemCategory: item.category,
        menuItemOptionName: item.optionName,
        menuItemDetail: item.detail,
        unitPrice,
        quantity: item.quantity,
        tiempoProduccion: productionMinutesFor(item),
      };
    },
  );

  const tiempoEstimado = items.reduce(
    (max, item) => Math.max(max, productionMinutesFor(item)),
    0,
  );

  return { orderItems, total, tiempoEstimado };
}

function toComandaItems(items: PrintableOrder["items"]) {
  return items.map((item) => ({
    sizeName: item.sizeName,
    flavorName: item.flavorName,
    bobaTypeName: item.bobaTypeName,
    menuItemName: item.menuItemName,
    menuItemOptionName: item.menuItemOptionName,
    menuItemDetail: item.menuItemDetail,
    unitPrice: item.unitPrice,
    quantity: item.quantity,
    toppings: item.toppings.map((topping) => ({
      toppingName: topping.toppingName,
      unitPrice: topping.unitPrice,
    })),
  }));
}

function formatOrderComanda(
  order: PrintableOrder,
  options?: {
    items?: PrintableOrder["items"];
    isRound?: boolean;
    total?: number;
    createdAt?: Date;
    notes?: string | null;
  },
) {
  return formatComanda({
    seq: order.seq,
    daySeq: order.daySeq,
    tableLabel: order.tableLabel,
    customerName: order.customerName,
    notes: options?.notes !== undefined ? options.notes : order.notes,
    deliveryType: order.deliveryType,
    scheduledFor: order.scheduledFor,
    reserveLeadMin: order.reserveLeadMin,
    createdAt: options?.createdAt ?? order.createdAt,
    total: options?.total ?? order.total,
    isRound: options?.isRound,
    items: toComandaItems(options?.items ?? order.items),
  });
}

async function printOrderComanda(
  order: PrintableOrder,
  settings: NonNullable<Awaited<ReturnType<typeof getPrinterConfig>>>,
  options?: Parameters<typeof formatOrderComanda>[1],
) {
  await printText(settings, formatOrderComanda(order, options), {
    title: options?.isRound ? "comanda-ronda" : "ticket",
    number: order.daySeq ?? order.seq,
    date: options?.createdAt ?? order.createdAt,
  });
}

function roundBlockReason(order: {
  status: string;
  paidAt: Date | null;
  deliveredAt: Date | null;
}): string | null {
  if (order.status === OrderStatus.ANULADO) {
    return "El pedido fue anulado.";
  }
  if (order.deliveredAt || order.status === OrderStatus.ENTREGADO) {
    return "El pedido ya fue entregado.";
  }
  if (order.paidAt) {
    return "El pedido ya fue cobrado; no se pueden agregar productos.";
  }
  if (order.status !== OrderStatus.ACEPTADO) {
    return "El pedido aún no está aceptado.";
  }
  return null;
}

export async function getPosCatalog(
  cartIdArg?: string | null,
): Promise<Catalog> {
  await getRequiredSession();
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

  const visibleCartaItems = cartaItems.filter(
    (item) => item.category !== "ALMUERZO",
  );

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
      options?: {
        id: string;
        name: string;
        price: number;
        requiredSauces: number | null;
      }[];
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

  const [lunchStock] = await Promise.all([
    lunchStockByItem(
      menuItems.map((mi) => ({ id: mi.id, name: mi.name })),
      todayKey(),
      { excludeCartId: cartId },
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
    menuItems: menuItems.map((mi) =>
      toMenuItemView(mi, lunchStock.get(mi.id) ?? null),
    ),
    cartaItems: visibleCartaItems.map((mi) => toMenuItemView(mi)),
    categories: categories
      .filter((c) => c.key !== "ALMUERZO")
      .filter(
        (c) =>
          c.key !== PROMOS_CATEGORY_KEY ||
          visibleCartaItems.some((item) => item.category === PROMOS_CATEGORY_KEY),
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

export async function getOpenOrders(): Promise<Order[]> {
  await getRequiredSession();
  const bounds = dayBounds(todayKey());
  const rows = await prisma.order.findMany({
    where: {
      createdAt: { gte: bounds.gte, lt: bounds.lt },
      status: { in: [OrderStatus.RECIBIDO, OrderStatus.ACEPTADO] },
      OR: [{ scheduledFor: null }, { reservationConfirmed: true }],
    },
    include: orderInclude,
    orderBy: { createdAt: "asc" },
  });
  return rows.map(toPlainOrder);
}

export async function createPosOrder(
  items: CartItem[],
  customerName?: string,
  deliveryType?: string | null,
  tableLabel?: string | null,
  cartId?: string | null,
): Promise<
  | {
      ok: true;
      orderId: string;
      seq: number;
      daySeq: number;
      total: number;
      printStatus: ComandaPrintStatus;
    }
  | ActionFailure
> {
  const session = await getRequiredSession();

  if (items.length === 0) {
    return actionFailure("El carrito está vacío.");
  }

  const resolvedDelivery = deliveryType ?? "MESA";
  if (resolvedDelivery !== "MESA" && resolvedDelivery !== "LLEVAR") {
    return actionFailure("La modalidad seleccionada no está disponible.");
  }
  const orderType: "MESA" | "LLEVAR" = resolvedDelivery;
  const trimmedTable = tableLabel?.trim() || null;
  if (orderType === "MESA" && !trimmedTable) {
    return actionFailure("Indica la mesa antes de enviar el pedido.");
  }
  const storedTable = orderType === "LLEVAR" ? null : trimmedTable;

  const jar = await cookies();
  const effectiveCartId =
    cartId ?? jar.get(CART_ID_COOKIE)?.value ?? "";

  let priced: Awaited<ReturnType<typeof priceOrderItems>>;
  try {
    priced = await priceOrderItems(items);
  } catch (e) {
    const expected = expectedErrorMessage(e);
    if (expected) return actionFailure(expected);
    console.error("No se pudo calcular el pedido:", e);
    return actionFailure(
      "No se pudo crear el pedido. Intenta de nuevo o contacta al administrador.",
    );
  }

  let order: Awaited<ReturnType<typeof prisma.order.create>>;
  try {
    const dbUser = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: { id: true },
    });

    order = await prisma.$transaction(async (tx) => {
      await assertLunchCapacity(
        tx,
        effectiveCartId,
        lunchDemand(items),
        todayKey(),
      );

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
          tableLabel: storedTable,
          deliveryType: orderType,
          status: OrderStatus.ACEPTADO,
          seq,
          orderDate,
          daySeq,
          total: priced.total,
          tiempoEstimado: priced.tiempoEstimado,
          userId: dbUser ? dbUser.id : null,
          items: {
            create: priced.orderItems,
          },
        },
      });
      await consumeCartLunchHolds(tx, effectiveCartId);
      return created;
    });
  } catch (e) {
    const expected = expectedErrorMessage(e);
    if (expected) return actionFailure(expected);
    console.error("No se pudo crear el pedido:", e);
    return actionFailure(
      "No se pudo crear el pedido. Intenta de nuevo o contacta al administrador.",
    );
  }

  revalidatePath("/");

  let printStatus: ComandaPrintStatus = "failed";
  try {
    const settings = await getPrinterConfig();
    if (!settings) {
      printStatus = "not_configured";
    } else {
      const printed = await prisma.order.findUnique({
        where: { id: order.id },
        include: printInclude,
      });
      if (!printed) {
        throw new Error("No se encontró el pedido para imprimir su comanda.");
      }
      await printOrderComanda(printed, settings);
      printStatus = "printed";
    }
  } catch (e) {
    console.error("No se pudo imprimir la comanda al crear el pedido:", e);
  }

  return {
    ok: true,
    orderId: order.id,
    seq: order.seq ?? 0,
    daySeq: order.daySeq ?? 0,
    total: priced.total,
    printStatus,
  };
}

export async function addOrderRound(
  orderId: string,
  items: CartItem[],
  cartId?: string | null,
): Promise<
  | {
      ok: true;
      orderId: string;
      total: number;
      roundTotal: number;
      printStatus: ComandaPrintStatus;
    }
  | ActionFailure
> {
  await getRequiredSession();

  if (items.length === 0) {
    return actionFailure("El carrito está vacío.");
  }

  const jar = await cookies();
  const effectiveCartId =
    cartId ?? jar.get(CART_ID_COOKIE)?.value ?? "";

  const now = new Date();
  let priced: Awaited<ReturnType<typeof priceOrderItems>>;
  let result: { updated: PrintableOrder; newItems: PrintableOrder["items"] };
  try {
    const current = await prisma.order.findUnique({
      where: { id: orderId },
      select: { id: true, status: true, paidAt: true, deliveredAt: true },
    });
    if (!current) {
      return actionFailure("Pedido no encontrado.");
    }
    const blocked = roundBlockReason(current);
    if (blocked) {
      return actionFailure(blocked);
    }

    priced = await priceOrderItems(items);

    result = await prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({
        where: { id: orderId },
        include: { items: { select: { id: true } } },
      });
      if (!order) {
        throw new OrderActionError("Pedido no encontrado.");
      }
      const txBlocked = roundBlockReason(order);
      if (txBlocked) {
        throw new OrderActionError(txBlocked);
      }

      await assertLunchCapacity(
        tx,
        effectiveCartId,
        lunchDemand(items),
        todayKey(),
      );

      const existingIds = new Set(order.items.map((item) => item.id));
      const updated = await tx.order.update({
        where: { id: orderId },
        data: {
          total: { increment: priced.total },
          tiempoEstimado: Math.max(order.tiempoEstimado, priced.tiempoEstimado),
          items: { create: priced.orderItems },
        },
        include: printInclude,
      });
      await consumeCartLunchHolds(tx, effectiveCartId);
      return {
        updated,
        newItems: updated.items.filter((item) => !existingIds.has(item.id)),
      };
    });
  } catch (e) {
    const expected = expectedErrorMessage(e);
    if (expected) return actionFailure(expected);
    console.error("No se pudo agregar la ronda:", e);
    return actionFailure(
      "No se pudo agregar la ronda. Intenta de nuevo o contacta al administrador.",
    );
  }

  revalidatePath("/");

  let printStatus: ComandaPrintStatus = "failed";
  try {
    const settings = await getPrinterConfig();
    if (!settings) {
      printStatus = "not_configured";
    } else {
      await printOrderComanda(result.updated, settings, {
        items: result.newItems,
        isRound: true,
        total: priced.total,
        createdAt: now,
        notes: null,
      });
      printStatus = "printed";
    }
  } catch (e) {
    console.error("No se pudo imprimir la comanda de la ronda:", e);
  }

  return {
    ok: true,
    orderId,
    total: result.updated.total,
    roundTotal: priced.total,
    printStatus,
  };
}

export async function deliverOrder(
  orderId: string,
): Promise<{ ok: true; message: string } | ActionFailure> {
  await getRequiredSession();

  let ticket = 0;
  try {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        status: true,
        deliveredAt: true,
        daySeq: true,
        seq: true,
      },
    });
    if (!order) {
      return actionFailure("Pedido no encontrado.");
    }
    if (order.status === OrderStatus.ANULADO) {
      return actionFailure("El pedido fue anulado.");
    }
    if (order.deliveredAt || order.status === OrderStatus.ENTREGADO) {
      return actionFailure("El pedido ya fue entregado.");
    }
    if (order.status !== OrderStatus.ACEPTADO) {
      return actionFailure("El pedido aún no está aceptado.");
    }

    const updated = await prisma.order.updateMany({
      where: {
        id: orderId,
        status: OrderStatus.ACEPTADO,
        deliveredAt: null,
      },
      data: {
        status: OrderStatus.ENTREGADO,
        deliveredAt: new Date(),
      },
    });
    if (updated.count === 0) {
      return actionFailure("El pedido ya fue entregado o cambió de estado.");
    }
    ticket = order.daySeq ?? order.seq ?? 0;
  } catch (e) {
    const expected = expectedErrorMessage(e);
    if (expected) return actionFailure(expected);
    console.error("No se pudo entregar el pedido:", e);
    return actionFailure(
      "No se pudo entregar el pedido. Intenta de nuevo o contacta al administrador.",
    );
  }

  revalidatePath("/");
  return {
    ok: true,
    message: `Pedido #${String(ticket).padStart(3, "0")} marcado como entregado.`,
  };
}

export async function reprintOrder(
  orderId: string,
): Promise<{ ok: true; message: string } | ActionFailure> {
  await getRequiredSession();

  try {
    const settings = await getPrinterConfig();
    if (!settings) {
      return actionFailure(
        "No hay impresora configurada. Pide al administrador que la configure.",
      );
    }

    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: printInclude,
    });
    if (!order) {
      return actionFailure("Pedido no encontrado.");
    }
    if (
      order.status !== OrderStatus.RECIBIDO &&
      order.status !== OrderStatus.ACEPTADO
    ) {
      return actionFailure(
        "La comanda ya no se puede reimprimir: el pedido fue entregado o anulado.",
      );
    }

    await printOrderComanda(order, settings);
    return {
      ok: true,
      message: `Comandas del pedido #${String(order.daySeq ?? order.seq ?? 0).padStart(3, "0")} enviadas a la impresora.`,
    };
  } catch (e) {
    const expected = expectedErrorMessage(e);
    if (expected) return actionFailure(expected);
    console.error("No se pudo reimprimir la comanda:", e);
    return actionFailure(
      "No se pudo imprimir la comanda. Verifica la impresora e intenta de nuevo.",
    );
  }
}
