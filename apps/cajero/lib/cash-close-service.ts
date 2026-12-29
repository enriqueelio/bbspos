import type { PrismaClient } from "@bbspos/db";
import {
  CashDenominations,
  Role,
  fromCents,
  stringifyDenominations,
  toCents,
  formatLocalTime,
  type CashCloseErrorCode,
  type CashDenominationCount,
  type CashMovementType,
} from "@bbspos/types";
import { getActiveCashClose, getCashCloseStats } from "./cash-close";

export class CashCloseBusinessError extends Error {
  constructor(
    public readonly code: CashCloseErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "CashCloseBusinessError";
  }
}

function fail(code: CashCloseErrorCode, message: string): never {
  throw new CashCloseBusinessError(code, message);
}

/** Autorización de negocio del módulo (además de la validación de sesión). */
export function canManageCash(role: string): boolean {
  return role !== Role.MESERO;
}

function normalizeMovementConcept(value: unknown): string {
  const concept = String(value ?? "").trim();
  if (!concept) {
    fail("VALIDATION", "Escribe un concepto para el movimiento.");
  }
  if (concept.length > 120) {
    fail(
      "VALIDATION",
      "El concepto es demasiado largo (máx. 120 caracteres).",
    );
  }
  return concept;
}

function normalizeMovementAmount(value: unknown): number {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount <= 0) {
    fail("VALIDATION", "El monto debe ser mayor a cero.");
  }
  const cents = toCents(amount);
  if (cents <= 0 || cents > 100_000_000) {
    fail("VALIDATION", "El monto no es válido.");
  }
  return fromCents(cents);
}

function normalizeNotes(value: unknown): string | null {
  const notes = String(value ?? "").trim() || null;
  if (notes && notes.length > 300) {
    fail("VALIDATION", "La nota es demasiado larga (máx. 300 caracteres).");
  }
  return notes;
}

function normalizeDenominations(
  input: CashDenominationCount[] | unknown,
): { denominations: CashDenominationCount[]; countedCash: number } {
  if (!Array.isArray(input)) {
    fail("VALIDATION", "Arqueo inválido.");
  }
  const seen = new Set<number>();
  let countedCents = 0;
  const denominations: CashDenominationCount[] = [];

  for (const raw of input) {
    const item = raw as Partial<CashDenominationCount> | null;
    const value = Number(item?.value);
    const count = Number(item?.count);
    if (
      !CashDenominations.includes(value as (typeof CashDenominations)[number])
    ) {
      fail("VALIDATION", `Denominación ${item?.value} no válida.`);
    }
    if (seen.has(value)) {
      fail("VALIDATION", `La denominación ${value} está repetida.`);
    }
    seen.add(value);
    if (!Number.isInteger(count) || count < 0) {
      fail("VALIDATION", `Cantidad inválida para ${value} Bs.`);
    }
    countedCents += toCents(value) * count;
    denominations.push({ value, count });
  }

  return { denominations, countedCash: fromCents(countedCents) };
}

export interface RegisterCashMovementInput {
  type: CashMovementType;
  concept: string;
  amount: number;
}

export async function registerCashMovementForUser(
  db: PrismaClient,
  userId: string,
  dateKey: string,
  input: RegisterCashMovementInput,
): Promise<{ id: string; message: string }> {
  if (input.type !== "INGRESO" && input.type !== "EGRESO") {
    fail("VALIDATION", "Tipo de movimiento inválido.");
  }
  const concept = normalizeMovementConcept(input.concept);
  const amount = normalizeMovementAmount(input.amount);

  const dbUser = await db.user.findUnique({
    where: { id: userId },
    select: { id: true },
  });
  if (!dbUser) {
    fail("VALIDATION", "Tu usuario no existe en la base de datos.");
  }

  const activeClose = await getActiveCashClose(dateKey, dbUser.id, db);
  if (activeClose) {
    fail(
      "ALREADY_CLOSED",
      "Ya registraste tu cierre de caja de hoy. Reábrelo para agregar movimientos.",
    );
  }

  const movement = await db.cashMovement.create({
    data: {
      date: dateKey,
      type: input.type,
      source: "MANUAL",
      concept,
      amount,
      userId: dbUser.id,
    },
  });

  return {
    id: movement.id,
    message:
      input.type === "INGRESO"
        ? "Ingreso registrado en la caja."
        : "Egreso registrado en la caja.",
  };
}

export async function voidCashMovementForUser(
  db: PrismaClient,
  userId: string,
  movementId: string,
): Promise<{ message: string }> {
  const movement = await db.cashMovement.findUnique({
    where: { id: movementId },
  });
  if (!movement) {
    fail("NOT_FOUND", "Movimiento no encontrado.");
  }
  if (movement.userId && movement.userId !== userId) {
    fail(
      "WRONG_OWNER",
      "Solo el cajero que registró el movimiento puede anularlo.",
    );
  }
  if (movement.voidedAt) {
    fail("ALREADY_VOIDED", "El movimiento ya fue anulado.");
  }
  if (movement.source !== "MANUAL") {
    fail(
      "VALIDATION",
      "Los movimientos automáticos no se pueden anular por separado.",
    );
  }
  if (movement.cashCloseId) {
    fail(
      "VALIDATION",
      "El movimiento ya forma parte de un cierre de caja.",
    );
  }

  const dbUser = await db.user.findUnique({
    where: { id: userId },
    select: { id: true },
  });

  const result = await db.cashMovement.updateMany({
    where: {
      id: movementId,
      voidedAt: null,
      cashCloseId: null,
      source: "MANUAL",
    },
    data: {
      voidedAt: new Date(),
      voidedById: dbUser?.id ?? null,
    },
  });
  if (result.count === 0) {
    fail(
      "ALREADY_VOIDED",
      "El movimiento ya fue anulado o forma parte de un cierre de caja.",
    );
  }

  return { message: "Movimiento anulado." };
}

export interface ConfirmCashCloseResult {
  id: string;
  autoSurplus: number;
  diffCash: number;
}

export async function confirmCashCloseForUser(
  db: PrismaClient,
  userId: string,
  dateKey: string,
  input: { denominations: CashDenominationCount[]; notes?: string },
): Promise<ConfirmCashCloseResult> {
  const { denominations, countedCash } = normalizeDenominations(
    input.denominations,
  );
  const notes = normalizeNotes(input.notes);

  const dbUser = await db.user.findUnique({
    where: { id: userId },
    select: { id: true },
  });
  if (!dbUser) {
    fail("VALIDATION", "Tu usuario no existe en la base de datos.");
  }

  return db.$transaction(async (tx) => {
    const activeClose = await getActiveCashClose(dateKey, dbUser.id, tx);
    if (activeClose) {
      fail(
        "ALREADY_CLOSED",
        `Ya registraste tu cierre de hoy a las ${formatLocalTime(
          activeClose.closedAt,
        )}. Reábrelo para volver a cerrar.`,
      );
    }

    const stats = await getCashCloseStats(dateKey, dbUser.id, tx);
    const countedCents = toCents(countedCash);
    const expectedCents = toCents(stats.expectedCash);
    const rawDiffCents = countedCents - expectedCents;
    const autoSurplusCents = Math.max(rawDiffCents, 0);
    const adjustedExpectedCents = expectedCents + autoSurplusCents;
    const diffCents = countedCents - adjustedExpectedCents;

    const record = await tx.cashClose.create({
      data: {
        date: dateKey,
        userId: dbUser.id,
        denominations: stringifyDenominations(denominations),
        countedCash: fromCents(countedCents),
        systemCash: fromCents(adjustedExpectedCents),
        systemQr: stats.systemQr,
        systemCard: stats.systemCard,
        pensionSales: stats.pensionSales,
        rechargeCash: stats.rechargeCash,
        rechargeQr: stats.rechargeQr,
        cashIncome: stats.cashIncome,
        cashExpense: stats.cashExpense,
        autoSurplus: fromCents(autoSurplusCents),
        diffCash: fromCents(diffCents),
        notes,
      },
    });

    // Solo los movimientos del propio cajero que aún no pertenecen a otro
    // cierre quedan vinculados a este para que la reimpresión sea reproducible.
    await tx.cashMovement.updateMany({
      where: {
        date: dateKey,
        voidedAt: null,
        cashCloseId: null,
        userId: dbUser.id,
      },
      data: { cashCloseId: record.id },
    });

    if (autoSurplusCents > 0) {
      await tx.cashMovement.create({
        data: {
          date: dateKey,
          type: "INGRESO",
          source: "AUTO_CLOSE",
          concept: "Excedente de arqueo",
          amount: fromCents(autoSurplusCents),
          userId: dbUser.id,
          cashCloseId: record.id,
        },
      });
    }

    return {
      id: record.id,
      autoSurplus: fromCents(autoSurplusCents),
      diffCash: fromCents(diffCents),
    };
  });
}

export interface ReopenCashCloseResult {
  reversedAutoSurplus: number;
  reversedCount: number;
}

export async function reopenCashCloseForUser(
  db: PrismaClient,
  userId: string,
  todayKeyValue: string,
  input: { closeId: string; reason: string },
): Promise<ReopenCashCloseResult> {
  const reason = String(input.reason ?? "").trim();
  if (!reason) {
    fail("VALIDATION", "Escribe el motivo de la reapertura.");
  }
  if (reason.length > 300) {
    fail(
      "VALIDATION",
      "El motivo es demasiado largo (máx. 300 caracteres).",
    );
  }

  return db.$transaction(async (tx) => {
    const row = await tx.cashClose.findUnique({
      where: { id: input.closeId },
      select: { id: true, date: true, userId: true, reopenedAt: true },
    });
    if (!row) {
      fail("NOT_FOUND", "Cierre de caja no encontrado.");
    }
    if (row.userId !== userId) {
      fail(
        "WRONG_OWNER",
        "Solo el cajero que realizó este cierre puede reabrirlo.",
      );
    }
    if (row.date !== todayKeyValue) {
      fail("WRONG_DAY", "Solo puedes reabrir el cierre de hoy.");
    }
    if (row.reopenedAt) {
      fail("ALREADY_REOPENED", "Este cierre ya fue reabierto.");
    }

    // Solo el cierre más reciente del día puede reabrirse.
    const latest = await tx.cashClose.findFirst({
      where: { date: row.date, userId },
      orderBy: { closedAt: "desc" },
      select: { id: true },
    });
    if (latest?.id !== row.id) {
      fail(
        "NOT_LATEST",
        "Solo puedes reabrir el cierre más reciente del día.",
      );
    }

    const dbUser = await tx.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true },
    });

    // El updateMany condicional reclama la reapertura una sola vez ante
    // reintentos o concurrencia.
    const claimed = await tx.cashClose.updateMany({
      where: { id: row.id, reopenedAt: null },
      data: {
        reopenedAt: new Date(),
        reopenedById: dbUser?.id ?? userId,
        reopenedByName: dbUser?.name ?? null,
        reopenReason: reason,
      },
    });
    if (claimed.count === 0) {
      fail("ALREADY_REOPENED", "Este cierre ya fue reabierto.");
    }

    // Revierte cada excedente automático aún no revertido del día (incluye
    // excedentes de cierres reabiertos anteriormente). El índice único sobre
    // reversalOfId impide una segunda reversión del mismo movimiento.
    const pendingAutos = await tx.cashMovement.findMany({
      where: {
        date: row.date,
        userId,
        voidedAt: null,
        source: "AUTO_CLOSE",
        reversedBy: { is: null },
      },
      orderBy: { createdAt: "asc" },
      select: { id: true, date: true, amount: true },
    });

    let reversedCents = 0;
    for (const auto of pendingAutos) {
      await tx.cashMovement.create({
        data: {
          date: auto.date,
          type: "EGRESO",
          source: "AUTO_CLOSE_REVERSAL",
          concept: "Reversión de excedente de arqueo",
          amount: fromCents(toCents(auto.amount)),
          userId,
          reversalOfId: auto.id,
        },
      });
      reversedCents += toCents(auto.amount);
    }

    return {
      reversedAutoSurplus: fromCents(reversedCents),
      reversedCount: pendingAutos.length,
    };
  });
}
