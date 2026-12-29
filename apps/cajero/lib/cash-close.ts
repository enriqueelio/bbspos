import { prisma, dayBounds, type Prisma } from "@bbspos/db";
import {
  OrderStatus,
  calculateCashSalesByMethod,
  calculateExpectedCash,
  fromCents,
  parseDenominations,
  toCents,
  type CashCloseRecord,
  type CashCloseStats,
  type CashMovementRecord,
  type CashMovementSource,
  type CashMovementType,
} from "@bbspos/types";

type CashCloseDb = Pick<
  Prisma.TransactionClient,
  "order" | "customerLedger" | "cashMovement"
>;

function toMovementRecord(row: {
  id: string;
  date: string;
  createdAt: Date;
  type: string;
  source: string;
  concept: string;
  amount: number;
  cashCloseId: string | null;
  voidedAt: Date | null;
  reversalOfId: string | null;
  user: { name: string } | null;
  voidedBy: { name: string } | null;
}): CashMovementRecord {
  return {
    id: row.id,
    date: row.date,
    createdAt: row.createdAt.toISOString(),
    type: row.type as CashMovementType,
    source: row.source as CashMovementSource,
    concept: row.concept,
    amount: row.amount,
    userName: row.user?.name ?? "—",
    cashCloseId: row.cashCloseId,
    voidedAt: row.voidedAt?.toISOString() ?? null,
    voidedByName: row.voidedBy?.name ?? null,
    reversalOfId: row.reversalOfId,
  };
}

/** Contraste del día del cajero: se consideran los pedidos cobrados por ese
 *  usuario (`Order.paidById`) según la fecha efectiva del cobro (`paidAt`),
 *  aunque todavía no se hayan entregado. Se excluyen los pedidos anulados. Un
 *  pago dividido queda prorrateado entre sus dos métodos (el primero recibe
 *  total − amount2, el segundo amount2).
 *  Los movimientos de caja del mismo cajero (incluido su excedente y las
 *  reversiones de reapertura) también ajustan la gaveta. Las recargas de
 *  pensionados se registran desde el admin y no tienen dueño en caja, así que
 *  no entran en el cierre de un cajero (política pendiente). */
export async function getCashCloseStats(
  dateKey: string,
  userId: string,
  db: CashCloseDb = prisma,
): Promise<CashCloseStats> {
  const bounds = dayBounds(dateKey);

  const [paidOrders, ledger, movements] = await Promise.all([
    db.order.findMany({
      where: {
        status: { not: OrderStatus.ANULADO },
        paidAt: { gte: bounds.gte, lt: bounds.lt },
        paidById: userId,
        paymentMethod: { not: null },
      },
      select: {
        total: true,
        paymentMethod: true,
        paymentMethod2: true,
        paymentAmount2: true,
      },
    }),
    // Consumos de pensionados del propio cajero: se cobran contra la cuenta y
    // NO entran a la caja; solo se informan en el cierre. Se atribuyen por la
    // fecha de cobro del pedido, igual que las ventas en efectivo/QR/tarjeta.
    db.customerLedger.findMany({
      where: {
        type: "CONSUMO",
        order: {
          paidById: userId,
          status: { not: OrderStatus.ANULADO },
          paidAt: { gte: bounds.gte, lt: bounds.lt },
        },
      },
      select: { amount: true },
    }),
    db.cashMovement.findMany({
      where: { date: dateKey, voidedAt: null, userId },
      select: { type: true, amount: true },
    }),
  ]);

  const sales = calculateCashSalesByMethod(paidOrders);

  // Consumos cobrados contra la cuenta: NO entran a la caja.
  const pensionSales = fromCents(
    ledger.reduce((sum, l) => sum + toCents(l.amount), 0),
  );

  // Las recargas/pagos de deuda se registran desde el admin y no pertenecen a
  // ningún cajero; quedan fuera del cierre individual (M-04 pendiente).
  const rechargeCash = 0;
  const rechargeQr = 0;

  const cashIncome = fromCents(
    movements
      .filter((m) => m.type === "INGRESO")
      .reduce((sum, m) => sum + toCents(m.amount), 0),
  );
  const cashExpense = fromCents(
    movements
      .filter((m) => m.type === "EGRESO")
      .reduce((sum, m) => sum + toCents(m.amount), 0),
  );

  return {
    date: dateKey,
    paidOrders: sales.paidOrders,
    systemCash: sales.systemCash,
    systemQr: sales.systemQr,
    systemCard: sales.systemCard,
    pensionSales,
    rechargeCash,
    rechargeQr,
    cashIncome,
    cashExpense,
    expectedCash: calculateExpectedCash({
      systemCash: sales.systemCash,
      rechargeCash,
      cashIncome,
      cashExpense,
    }),
    splitOrders: sales.splitOrders,
  };
}

/** Cierre activo (no reabierto) del día del cajero, si existe. Solo cuenta el
 *  último cierre: una vez reabierto, el día queda abierto y puede volver a
 *  cerrarse creando un nuevo registro acumulado. */
export async function getActiveCashClose(
  dateKey: string,
  userId: string,
  db: Pick<Prisma.TransactionClient, "cashClose"> = prisma,
): Promise<{ id: string; closedAt: Date } | null> {
  const latest = await db.cashClose.findFirst({
    where: { date: dateKey, userId },
    orderBy: { closedAt: "desc" },
    select: { id: true, closedAt: true, reopenedAt: true },
  });
  if (!latest || latest.reopenedAt) return null;
  return { id: latest.id, closedAt: latest.closedAt };
}

/** Movimientos de efectivo activos del día del cajero (más reciente primero). */
export async function getCashMovements(
  dateKey: string,
  userId: string,
): Promise<CashMovementRecord[]> {
  const rows = await prisma.cashMovement.findMany({
    where: { date: dateKey, voidedAt: null, userId },
    orderBy: { createdAt: "desc" },
    include: {
      user: { select: { name: true } },
      voidedBy: { select: { name: true } },
    },
  });
  return rows.map(toMovementRecord);
}

/** Movimientos anulados del día del cajero, para auditoría (excluidos de los
 *  cálculos). Más recientes primero según la fecha de anulación. */
export async function getVoidedCashMovements(
  dateKey: string,
  userId: string,
): Promise<CashMovementRecord[]> {
  const rows = await prisma.cashMovement.findMany({
    where: { date: dateKey, voidedAt: { not: null }, userId },
    orderBy: { voidedAt: "desc" },
    include: {
      user: { select: { name: true } },
      voidedBy: { select: { name: true } },
    },
  });
  return rows.map(toMovementRecord);
}

/** Cierres del día del cajero (más reciente primero) para consulta y
 *  reimpresión de su propio ticket resumen. */
export async function getCashCloses(
  dateKey: string,
  userId: string,
): Promise<CashCloseRecord[]> {
  const rows = await prisma.cashClose.findMany({
    where: { date: dateKey, userId },
    orderBy: { closedAt: "desc" },
    include: { user: { select: { name: true } } },
  });

  const ids = rows.map((row) => row.id);
  const reversals = ids.length
    ? await prisma.cashMovement.findMany({
        where: {
          source: "AUTO_CLOSE_REVERSAL",
          voidedAt: null,
          reversalOf: { is: { cashCloseId: { in: ids } } },
        },
        select: {
          amount: true,
          reversalOf: { select: { cashCloseId: true } },
        },
      })
    : [];
  const reversedByClose = new Map<string, number>();
  for (const reversal of reversals) {
    const closeId = reversal.reversalOf?.cashCloseId;
    if (!closeId) continue;
    reversedByClose.set(
      closeId,
      (reversedByClose.get(closeId) ?? 0) + toCents(reversal.amount),
    );
  }

  return rows.map((row) => ({
    id: row.id,
    date: row.date,
    closedAt: row.closedAt.toISOString(),
    userName: row.user?.name ?? "—",
    denominations: parseDenominations(row.denominations),
    countedCash: row.countedCash,
    systemCash: row.systemCash,
    systemQr: row.systemQr,
    systemCard: row.systemCard,
    pensionSales: row.pensionSales,
    rechargeCash: row.rechargeCash,
    rechargeQr: row.rechargeQr,
    cashIncome: row.cashIncome,
    cashExpense: row.cashExpense,
    autoSurplus: row.autoSurplus,
    reversedAutoSurplus: fromCents(reversedByClose.get(row.id) ?? 0),
    expectedCash: row.systemCash,
    diffCash: row.diffCash,
    notes: row.notes,
    reopenedAt: row.reopenedAt?.toISOString() ?? null,
    reopenedByName: row.reopenedByName ?? null,
    reopenReason: row.reopenReason ?? null,
    movements: [],
  }));
}
