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
  ensureCartOwned,
  CartOwnershipError,
  runIdempotent,
  updateIdempotentResponse,
  hashRequest,
  IdempotencyConflictError,
  type Prisma,
} from "@bbspos/db";
import {
  OrderStatus,
  PROMOS_CATEGORY_KEY,
  type CartItem,
  type Catalog,
  type LunchStockState,
  type Order,
} from "@bbspos/types";
import { getRequiredSession } from "@/lib/session";
import { cartIdCookieName } from "@/lib/cart-id";
import { printComandas, getPrinterConfig, toComandaItems } from "@/lib/printing";
import { priceOrderItems, OrderPricingError } from "@/lib/order-pricing";

const CREATE_ORDER_SCOPE = "MESERO_CREATE_ORDER";
const ADD_ROUND_SCOPE = "MESERO_ADD_ROUND";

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
  if (
    e instanceof OrderActionError ||
    e instanceof LunchCapacityError ||
    e instanceof OrderPricingError ||
    e instanceof IdempotencyConflictError ||
    e instanceof CartOwnershipError
  ) {
    return e.message;
  }
  return null;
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
        qty: topping.qty,
      })),
    })),
  };
}

type CreateOrderSuccess = {
  ok: true;
  orderId: string;
  seq: number;
  daySeq: number;
  total: number;
  printStatus: ComandaPrintStatus;
};

type RoundSuccess = {
  ok: true;
  orderId: string;
  total: number;
  roundTotal: number;
  printStatus: ComandaPrintStatus;
};

type StoredRoundResult = {
  result: RoundSuccess;
  printItemIds: string[];
  printCreatedAt: string;
};

async function printOrderComanda(
  order: PrintableOrder,
  settings: NonNullable<Awaited<ReturnType<typeof getPrinterConfig>>>,
  options?: {
    items?: PrintableOrder["items"];
    isRound?: boolean;
    total?: number;
    createdAt?: Date;
    notes?: string | null;
  },
) {
  await printComandas(
    settings,
    {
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
    },
    {
      title: options?.isRound ? "comanda-ronda" : "ticket",
      number: order.daySeq ?? order.seq,
      date: options?.createdAt ?? order.createdAt,
    },
  );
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
  const session = await getRequiredSession();
  const jar = await cookies();
  const rawCartId =
    cartIdArg ?? jar.get(cartIdCookieName(session.user.id))?.value ?? null;
  let cartId: string | null = null;
  if (rawCartId) {
    try {
      cartId = await ensureCartOwned(prisma, rawCartId, session.user.id);
    } catch (e) {
      if (!(e instanceof CartOwnershipError)) throw e;
    }
  }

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
      status: { not: OrderStatus.ANULADO },
      AND: [
        { OR: [{ deliveredAt: null }, { paidAt: null }] },
        { OR: [{ scheduledFor: null }, { reservationConfirmed: true }] },
      ],
    },
    include: orderInclude,
    orderBy: { createdAt: "asc" },
  });
  return rows.map(toPlainOrder);
}

async function resolveOwnedCart(
  rawCartId: string | null | undefined,
  userId: string,
  cookieName: string,
): Promise<string> {
  const jar = await cookies();
  const effectiveRaw = rawCartId ?? jar.get(cookieName)?.value ?? "";
  return ensureCartOwned(prisma, effectiveRaw, userId);
}

async function printCreateComanda(
  orderId: string,
): Promise<ComandaPrintStatus> {
  const settings = await getPrinterConfig();
  if (!settings) return "not_configured";
  const printed = await prisma.order.findUnique({
    where: { id: orderId },
    include: printInclude,
  });
  if (!printed) {
    throw new Error("No se encontró el pedido para imprimir su comanda.");
  }
  await printOrderComanda(printed, settings);
  return "printed";
}

export async function createPosOrder(
  items: CartItem[],
  notes?: string | null,
  deliveryType?: string | null,
  tableLabel?: string | null,
  cartId?: string | null,
  clientRequestId?: string | null,
): Promise<CreateOrderSuccess | ActionFailure> {
  const session = await getRequiredSession();
  const userId = session.user.id;

  if (!Array.isArray(items) || items.length === 0) {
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
  const storedNotes = notes?.trim() || null;

  let effectiveCartId: string;
  try {
    effectiveCartId = await resolveOwnedCart(
      cartId,
      userId,
      cartIdCookieName(userId),
    );
  } catch (e) {
    const expected = expectedErrorMessage(e);
    if (expected) return actionFailure(expected);
    console.error("No se pudo validar el carrito del pedido:", e);
    return actionFailure(
      "No se pudo crear el pedido. Intenta de nuevo o contacta al administrador.",
    );
  }

  const requestHash = hashRequest({
    items,
    notes: storedNotes,
    tableLabel: storedTable,
    deliveryType: orderType,
    cartId: effectiveCartId,
  });
  const scopedKey = typeof clientRequestId === "string" ? clientRequestId : "";

  let outcome: { replay: boolean; response: CreateOrderSuccess };
  try {
    outcome = await runIdempotent<CreateOrderSuccess>({
      scope: CREATE_ORDER_SCOPE,
      userId,
      key: scopedKey,
      requestHash,
      execute: async (tx) => {
        const priced = await priceOrderItems(items, tx);
        await assertLunchCapacity(
          tx,
          effectiveCartId,
          priced.lunchDemand,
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
            notes: storedNotes,
            tableLabel: storedTable,
            deliveryType: orderType,
            status: OrderStatus.ACEPTADO,
            seq,
            orderDate,
            daySeq,
            total: priced.total,
            tiempoEstimado: priced.tiempoEstimado,
            userId,
            items: {
              create: priced.orderItems,
            },
          },
        });
        await consumeCartLunchHolds(tx, effectiveCartId);
        return {
          ok: true as const,
          orderId: created.id,
          seq: created.seq ?? 0,
          daySeq: created.daySeq ?? 0,
          total: priced.total,
          printStatus: "failed" as ComandaPrintStatus,
        };
      },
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
  if (outcome.replay) return outcome.response;

  let printStatus: ComandaPrintStatus = "failed";
  try {
    printStatus = await printCreateComanda(outcome.response.orderId);
  } catch (e) {
    console.error("No se pudo imprimir la comanda al crear el pedido:", e);
  }

  const finalResponse: CreateOrderSuccess = {
    ...outcome.response,
    printStatus,
  };
  try {
    await updateIdempotentResponse(
      CREATE_ORDER_SCOPE,
      userId,
      scopedKey,
      finalResponse,
    );
  } catch (e) {
    console.error("No se pudo guardar el estado de impresión del pedido:", e);
  }
  return finalResponse;
}

export async function addOrderRound(
  orderId: string,
  items: CartItem[],
  cartId?: string | null,
  clientRequestId?: string | null,
): Promise<RoundSuccess | ActionFailure> {
  const session = await getRequiredSession();
  const userId = session.user.id;

  if (!Array.isArray(items) || items.length === 0) {
    return actionFailure("El carrito está vacío.");
  }

  let effectiveCartId: string;
  try {
    effectiveCartId = await resolveOwnedCart(
      cartId,
      userId,
      cartIdCookieName(userId),
    );
  } catch (e) {
    const expected = expectedErrorMessage(e);
    if (expected) return actionFailure(expected);
    console.error("No se pudo validar el carrito de la ronda:", e);
    return actionFailure(
      "No se pudo agregar la ronda. Intenta de nuevo o contacta al administrador.",
    );
  }

  const requestHash = hashRequest({
    orderId,
    items,
    cartId: effectiveCartId,
  });
  const scopedKey = typeof clientRequestId === "string" ? clientRequestId : "";
  const now = new Date();

  let outcome: { replay: boolean; response: StoredRoundResult };
  try {
    outcome = await runIdempotent<StoredRoundResult>({
      scope: ADD_ROUND_SCOPE,
      userId,
      key: scopedKey,
      requestHash,
      execute: async (tx) => {
        const order = await tx.order.findUnique({
          where: { id: orderId },
          include: { items: { select: { id: true } } },
        });
        if (!order) {
          throw new OrderActionError("Pedido no encontrado.");
        }
        const blocked = roundBlockReason(order);
        if (blocked) {
          throw new OrderActionError(blocked);
        }

        const priced = await priceOrderItems(items, tx);
        await assertLunchCapacity(
          tx,
          effectiveCartId,
          priced.lunchDemand,
          todayKey(),
        );

        const existingIds = new Set(order.items.map((item) => item.id));
        const updated = await tx.order.update({
          where: { id: orderId },
          data: {
            total: { increment: priced.total },
            tiempoEstimado: Math.max(
              order.tiempoEstimado,
              priced.tiempoEstimado,
            ),
            items: { create: priced.orderItems },
          },
          include: printInclude,
        });
        await consumeCartLunchHolds(tx, effectiveCartId);
        const newItems = updated.items.filter(
          (item) => !existingIds.has(item.id),
        );
        return {
          result: {
            ok: true as const,
            orderId,
            total: updated.total,
            roundTotal: priced.total,
            printStatus: "failed" as ComandaPrintStatus,
          },
          printItemIds: newItems.map((item) => item.id),
          printCreatedAt: now.toISOString(),
        };
      },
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
  if (outcome.replay) return outcome.response.result;

  let printStatus: ComandaPrintStatus = "failed";
  try {
    const settings = await getPrinterConfig();
    if (!settings) {
      printStatus = "not_configured";
    } else {
      const updated = await prisma.order.findUnique({
        where: { id: orderId },
        include: printInclude,
      });
      if (!updated) {
        throw new Error("No se encontró el pedido para imprimir la ronda.");
      }
      const newItemIds = new Set(outcome.response.printItemIds);
      const newItems = updated.items.filter((item) => newItemIds.has(item.id));
      await printOrderComanda(updated, settings, {
        items: newItems,
        isRound: true,
        total: outcome.response.result.roundTotal,
        createdAt: new Date(outcome.response.printCreatedAt),
        notes: null,
      });
      printStatus = "printed";
    }
  } catch (e) {
    console.error("No se pudo imprimir la comanda de la ronda:", e);
  }

  const finalStored: StoredRoundResult = {
    ...outcome.response,
    result: {
      ...outcome.response.result,
      printStatus,
    },
  };
  try {
    await updateIdempotentResponse(
      ADD_ROUND_SCOPE,
      userId,
      scopedKey,
      finalStored,
    );
  } catch (e) {
    console.error("No se pudo guardar el estado de impresión de la ronda:", e);
  }
  return finalStored.result;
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
