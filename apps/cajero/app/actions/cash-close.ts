"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@bbspos/db";
import {
  formatBs,
  formatLocalTime,
  parseDenominations,
  type CashCloseActionResult,
  type CashCloseRecord,
  type CashDenominationCount,
  type CashMovementRecord,
  type CashMovementSource,
  type CashMovementType,
} from "@bbspos/types";
import { getRequiredSession } from "@/lib/session";
import { todayKey } from "@/lib/day";
import {
  CashCloseBusinessError,
  canManageCash,
  confirmCashCloseForUser,
  registerCashMovementForUser,
  reopenCashCloseForUser,
  voidCashMovementForUser,
} from "@/lib/cash-close-service";
import {
  formatCashCloseText,
  getPrinterConfig,
  printText,
} from "@/lib/printing";

async function getCashSession() {
  try {
    return await getRequiredSession();
  } catch {
    throw new CashCloseBusinessError(
      "UNAUTHORIZED",
      "No autorizado. Inicia sesión nuevamente.",
    );
  }
}

async function runCashAction<T>(
  label: string,
  fn: () => Promise<{ message: string; data: T }>,
): Promise<CashCloseActionResult<T>> {
  try {
    const result = await fn();
    return { ok: true, message: result.message, data: result.data };
  } catch (error) {
    if (error instanceof CashCloseBusinessError) {
      return { ok: false, code: error.code, error: error.message };
    }
    const correlationId = crypto.randomUUID();
    console.error(`[cash-close:${label}:${correlationId}]`, error);
    return {
      ok: false,
      code: "INTERNAL",
      error: `No se pudo completar la operación. Intenta nuevamente. (ref. ${correlationId.slice(0, 8)})`,
    };
  }
}

/** Registra un ingreso o egreso manual de efectivo de la gaveta. */
export async function registerCashMovement(input: {
  type: CashMovementType;
  concept: string;
  amount: number;
}): Promise<CashCloseActionResult<{ id: string }>> {
  return runCashAction("register-movement", async () => {
    const session = await getCashSession();
    if (!canManageCash(session.user.role)) {
      throw new CashCloseBusinessError(
        "UNAUTHORIZED",
        "No autorizado. Los meseros no pueden mover la caja.",
      );
    }
    const result = await registerCashMovementForUser(
      prisma,
      session.user.id,
      todayKey(),
      {
        type: input.type,
        concept: input.concept,
        amount: input.amount,
      },
    );
    revalidatePath("/");
    return {
      message: result.message,
      data: { id: result.id },
    };
  });
}

/** Anula un movimiento manual que todavía no fue incluido en un cierre.
 *  No se borra: se conserva con fecha y usuario para auditoría. */
export async function voidCashMovement(
  movementId: string,
): Promise<CashCloseActionResult<null>> {
  return runCashAction("void-movement", async () => {
    const session = await getCashSession();
    if (!canManageCash(session.user.role)) {
      throw new CashCloseBusinessError(
        "UNAUTHORIZED",
        "No autorizado. Los meseros no pueden mover la caja.",
      );
    }
    const result = await voidCashMovementForUser(
      prisma,
      session.user.id,
      movementId,
    );
    revalidatePath("/");
    return { message: result.message, data: null };
  });
}

/** Valida y guarda el arqueo de un cierre de caja con su contraste. El total
 *  contado se recalcula en el servidor (fuente de confianza) y la diferencia
 *  contra el efectivo esperado del sistema queda registrada en el histórico. */
export async function confirmCashClose(input: {
  denominations: CashDenominationCount[];
  notes?: string;
}): Promise<CashCloseActionResult<{ id: string }>> {
  return runCashAction("confirm-close", async () => {
    const session = await getCashSession();
    if (!canManageCash(session.user.role)) {
      throw new CashCloseBusinessError(
        "UNAUTHORIZED",
        "No autorizado. Los meseros no pueden realizar el cierre de caja.",
      );
    }

    const dateKey = todayKey();
    const result = await confirmCashCloseForUser(
      prisma,
      session.user.id,
      dateKey,
      {
        denominations: input.denominations,
        notes: input.notes,
      },
    );
    revalidatePath("/");

    const message =
      result.autoSurplus > 0
        ? `Cierre de caja guardado. Se registró automáticamente un ingreso por excedente de ${formatBs(result.autoSurplus)}.`
        : result.diffCash === 0
          ? "Cierre de caja guardado. El efectivo cuadra exacto."
          : `Cierre de caja guardado. Faltante de ${formatBs(Math.abs(result.diffCash))}.`;

    return { message, data: { id: result.id } };
  });
}

/** Reabre el cierre del día del propio cajero para poder volver a cerrar con
 *  las ventas y movimientos nuevos. Solo el dueño, solo el día actual y solo el
 *  cierre más reciente; el motivo es obligatorio y queda auditado. Si el cierre
 *  había registrado un excedente automático, se crea un egreso compensatorio
 *  enlazado al movimiento original (idempotente y auditable). */
export async function reopenCashClose(input: {
  closeId: string;
  reason: string;
}): Promise<CashCloseActionResult<{ reversedAutoSurplus: number }>> {
  return runCashAction("reopen-close", async () => {
    const session = await getCashSession();
    if (!canManageCash(session.user.role)) {
      throw new CashCloseBusinessError(
        "UNAUTHORIZED",
        "No autorizado. Los meseros no pueden reabrir la caja.",
      );
    }

    const result = await reopenCashCloseForUser(
      prisma,
      session.user.id,
      todayKey(),
      { closeId: input.closeId, reason: input.reason },
    );
    revalidatePath("/");

    const reversalText =
      result.reversedAutoSurplus > 0
        ? ` Se revirtió el excedente automático de ${formatBs(
            result.reversedAutoSurplus,
          )} mediante un egreso de reversión.`
        : "";
    return {
      message: `Cierre reabierto.${reversalText} Puedes registrar movimientos y volver a cerrar con todas las ventas del día.`,
      data: { reversedAutoSurplus: result.reversedAutoSurplus },
    };
  });
}

/** Imprime el ticket resumen de un cierre de caja guardado. */
export async function printCashClose(
  closeId: string,
): Promise<CashCloseActionResult<null>> {
  return runCashAction("print-close", async () => {
    const session = await getCashSession();
    if (!canManageCash(session.user.role)) {
      throw new CashCloseBusinessError(
        "UNAUTHORIZED",
        "No autorizado. Los meseros no pueden imprimir el cierre.",
      );
    }

    const settings = await getPrinterConfig();
    if (!settings) {
      throw new CashCloseBusinessError(
        "PRINTER_NOT_CONFIGURED",
        "No hay impresora configurada. Pide al administrador que la configure.",
      );
    }

    const row = await prisma.cashClose.findUnique({
      where: { id: closeId },
      include: { user: { select: { name: true } } },
    });
    if (!row) {
      throw new CashCloseBusinessError(
        "NOT_FOUND",
        "Cierre de caja no encontrado.",
      );
    }

    // Cada cajero solo consulta/imprime su propio cierre.
    if (row.userId && row.userId !== session.user.id) {
      throw new CashCloseBusinessError(
        "WRONG_OWNER",
        "Solo el cajero que realizó este cierre puede imprimirlo.",
      );
    }

    const movementRows = await prisma.cashMovement.findMany({
      where: {
        date: row.date,
        voidedAt: null,
        ...(row.userId ? { userId: row.userId } : {}),
        OR: [{ cashCloseId: row.id }, { createdAt: { lte: row.closedAt } }],
      },
      orderBy: { createdAt: "asc" },
      include: { user: { select: { name: true } } },
    });
    const movements: CashMovementRecord[] = movementRows.map((movement) => ({
      id: movement.id,
      date: movement.date,
      createdAt: movement.createdAt.toISOString(),
      type: movement.type as CashMovementType,
      source: movement.source as CashMovementSource,
      concept: movement.concept,
      amount: movement.amount,
      userName: movement.user?.name ?? "—",
      cashCloseId: movement.cashCloseId,
      voidedAt: movement.voidedAt?.toISOString() ?? null,
      voidedByName: null,
      reversalOfId: movement.reversalOfId,
    }));

    const record: CashCloseRecord = {
      id: row.id,
      date: row.date,
      closedAt: row.closedAt.toISOString(),
      userName: row.user?.name ?? session.user.name ?? "—",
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
      reversedAutoSurplus: 0,
      expectedCash: row.systemCash,
      diffCash: row.diffCash,
      notes: row.notes,
      reopenedAt: row.reopenedAt?.toISOString() ?? null,
      reopenedByName: row.reopenedByName ?? null,
      reopenReason: row.reopenReason ?? null,
      movements,
    };

    try {
      await printText(
        settings,
        formatCashCloseText(record),
        {
          title: "cierre",
          number: null,
          date: row.closedAt,
        },
      );
    } catch (error) {
      const correlationId = crypto.randomUUID();
      console.error(`[cash-close:print-text:${correlationId}]`, error);
      throw new CashCloseBusinessError(
        "PRINT_FAILED",
        `No se pudo imprimir el ticket. Verifica la impresora e inténtalo de nuevo. (ref. ${correlationId.slice(0, 8)})`,
      );
    }

    return {
      message: `Ticket del cierre de caja (${row.date}, ${formatLocalTime(
        row.closedAt,
      )}) enviado a la impresora.`,
      data: null,
    };
  });
}
