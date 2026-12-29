"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { cva } from "class-variance-authority";
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  Divide,
  Minus,
  Plus,
  Printer,
  QrCode,
  Trash2,
  Users,
  Wallet,
} from "lucide-react";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  cn,
} from "@bbspos/ui";
import {
  cashDifference,
  formatBs,
  formatCashDifference,
  formatLocalTime,
  fromCents,
  toCents,
  type CashCloseRecord,
  type CashCloseStats,
  type CashMovementRecord,
  type CashMovementType,
} from "@bbspos/types";
import {
  confirmCashClose,
  printCashClose,
  registerCashMovement,
  reopenCashClose,
  voidCashMovement,
} from "@/app/actions/cash-close";

function DiffBadge({ diff }: { diff: number }) {
  const label = formatCashDifference(diff);
  const kind = cashDifference(diff, 0).kind;
  return (
    <Badge
      className={
        kind === "FALTANTE"
          ? "bg-red-700 text-white"
          : kind === "SOBRANTE"
            ? "bg-amber-600 text-white"
            : "bg-emerald-700 text-white"
      }
    >
      {label}
    </Badge>
  );
}

interface Denomination {
  valor: number;
  tipo: "BILLETE" | "MONEDA";
}

const DENOMINACIONES: Denomination[] = [
  { valor: 200, tipo: "BILLETE" },
  { valor: 100, tipo: "BILLETE" },
  { valor: 50, tipo: "BILLETE" },
  { valor: 20, tipo: "BILLETE" },
  { valor: 10, tipo: "BILLETE" },
  { valor: 5, tipo: "MONEDA" },
  { valor: 2, tipo: "MONEDA" },
  { valor: 1, tipo: "MONEDA" },
  { valor: 0.5, tipo: "MONEDA" },
];

// Rayado cebra de la grilla: filas pares con fondo, impares transparentes.
const arqueoRow = cva("border-b border-slate-800/70 transition-colors", {
  variants: {
    zebra: {
      par: "bg-slate-900/40",
      impar: "bg-transparent",
    },
  },
});

export function CashCloseView({
  stats,
  closes,
  movements,
  voidedMovements,
  canClose,
}: {
  stats: CashCloseStats;
  closes: CashCloseRecord[];
  movements: CashMovementRecord[];
  voidedMovements: CashMovementRecord[];
  canClose: boolean;
}) {
  const router = useRouter();
  const [conteo, setConteo] = useState<Record<number, number>>({});
  const [active, setActive] = useState<number | null>(null);
  const [notes, setNotes] = useState("");
  const [printClose, setPrintClose] = useState(true);
  const [pending, startTransition] = useTransition();
  const [busyPrintId, setBusyPrintId] = useState<string | null>(null);
  const [result, setResult] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [printWarning, setPrintWarning] = useState<string | null>(null);
  const [reopenReason, setReopenReason] = useState("");
  const [reopenPending, startReopenTransition] = useTransition();
  const [movementType, setMovementType] =
    useState<CashMovementType>("EGRESO");
  const [movementConcept, setMovementConcept] = useState("");
  const [movementAmount, setMovementAmount] = useState("");
  const [movementPending, startMovementTransition] = useTransition();
  const [voidingId, setVoidingId] = useState<string | null>(null);
  const [movementResult, setMovementResult] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);

  useEffect(() => {
    inputRefs.current[0]?.focus();
  }, []);

  const countedCents = DENOMINACIONES.reduce(
    (sum, d) => sum + toCents(d.valor) * (conteo[d.valor] ?? 0),
    0,
  );
  const countedCash = fromCents(countedCents);
  const latestClose = closes[0] ?? null;
  // Un cierre está "vigente" solo si es el más reciente y no fue reabierto.
  // Si el último cierre fue reabierto, el día queda abierto para volver a cerrar.
  const activeClose =
    latestClose && !latestClose.reopenedAt ? latestClose : null;
  const alreadyClosed = activeClose !== null;
  const canConfirm = canClose && !alreadyClosed;
  const liveDiff = cashDifference(countedCash, stats.expectedCash);
  const snapshotCounts: Record<number, number> = activeClose
    ? Object.fromEntries(
        activeClose.denominations.map((d) => [d.value, d.count]),
      )
    : conteo;
  // Mientras el cierre está vigente, el resumen muestra las cifras guardadas
  // (snapshot) y no se recalcula con movimientos o ventas posteriores.
  const display = activeClose
    ? {
        date: activeClose.date,
        countedCash: activeClose.countedCash,
        expectedCash: activeClose.expectedCash,
        systemCash: fromCents(
          toCents(activeClose.expectedCash) -
            toCents(activeClose.autoSurplus) -
            toCents(activeClose.rechargeCash) -
            toCents(activeClose.cashIncome) +
            toCents(activeClose.cashExpense),
        ),
        systemQr: activeClose.systemQr,
        systemCard: activeClose.systemCard,
        pensionSales: activeClose.pensionSales,
        rechargeCash: activeClose.rechargeCash,
        rechargeQr: activeClose.rechargeQr,
        cashIncome: activeClose.cashIncome,
        cashExpense: activeClose.cashExpense,
        autoSurplus: activeClose.autoSurplus,
        diffCash: activeClose.diffCash,
      }
    : {
        date: stats.date,
        countedCash,
        expectedCash: stats.expectedCash,
        systemCash: stats.systemCash,
        systemQr: stats.systemQr,
        systemCard: stats.systemCard,
        pensionSales: stats.pensionSales,
        rechargeCash: stats.rechargeCash,
        rechargeQr: stats.rechargeQr,
        cashIncome: stats.cashIncome,
        cashExpense: stats.cashExpense,
        autoSurplus: 0,
        diffCash: liveDiff.amount,
      };
  const hasLaterActivity = activeClose
    ? toCents(stats.expectedCash) !== toCents(activeClose.expectedCash) ||
      toCents(stats.systemQr) !== toCents(activeClose.systemQr) ||
      toCents(stats.systemCard) !== toCents(activeClose.systemCard) ||
      toCents(stats.pensionSales) !== toCents(activeClose.pensionSales) ||
      toCents(stats.cashIncome) - toCents(activeClose.autoSurplus) !==
        toCents(activeClose.cashIncome) ||
      toCents(stats.cashExpense) !== toCents(activeClose.cashExpense)
    : false;

  function onKeyDown(
    e: React.KeyboardEvent<HTMLInputElement>,
    index: number,
  ) {
    const refs = inputRefs.current;
    if (e.key === "ArrowDown" || e.key === "Enter") {
      e.preventDefault();
      if (index + 1 < refs.length) refs[index + 1]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (index - 1 >= 0) refs[index - 1]?.focus();
    }
  }

  function onRegisterMovement(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setMovementResult(null);

    const concept = movementConcept.trim();
    const amount = Number(movementAmount);
    if (!concept) {
      setMovementResult({ ok: false, text: "Escribe un concepto." });
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      setMovementResult({ ok: false, text: "El monto debe ser mayor a cero." });
      return;
    }

    startMovementTransition(async () => {
      try {
        const res = await registerCashMovement({
          type: movementType,
          concept,
          amount,
        });
        if (!res.ok) {
          setMovementResult({ ok: false, text: res.error });
          return;
        }
        setMovementResult({ ok: true, text: res.message });
        setMovementConcept("");
        setMovementAmount("");
        router.refresh();
      } catch {
        setMovementResult({
          ok: false,
          text: "No se pudo registrar el movimiento. Intenta nuevamente.",
        });
      }
    });
  }

  function onVoidMovement(id: string) {
    setMovementResult(null);
    setVoidingId(id);
    startMovementTransition(async () => {
      try {
        const res = await voidCashMovement(id);
        if (!res.ok) {
          setMovementResult({ ok: false, text: res.error });
          return;
        }
        setMovementResult({ ok: true, text: res.message });
        router.refresh();
      } catch {
        setMovementResult({
          ok: false,
          text: "No se pudo anular el movimiento. Intenta nuevamente.",
        });
      } finally {
        setVoidingId(null);
      }
    });
  }

  function onConfirm() {
    setResult(null);
    setPrintWarning(null);
    startTransition(async () => {
      const denominations = DENOMINACIONES.map((d) => ({
        value: d.valor,
        count: conteo[d.valor] ?? 0,
      }));
      let res;
      try {
        res = await confirmCashClose({
          denominations,
          notes: notes.trim() || undefined,
        });
      } catch {
        setResult({
          ok: false,
          text: "No se pudo guardar el cierre. Intenta nuevamente.",
        });
        return;
      }
      if (!res.ok) {
        setResult({ ok: false, text: res.error });
        return;
      }
      setResult({ ok: true, text: res.message });
      router.refresh();
      if (!printClose) return;

      let printMessage: string | null = null;
      try {
        const printRes = await printCashClose(res.data.id);
        if (!printRes.ok) printMessage = printRes.error;
      } catch {
        printMessage =
          "No se pudo imprimir el ticket. Verifica la impresora e inténtalo de nuevo.";
      }
      if (printMessage) {
        const detail = printMessage
          .replace(/^No se pudo imprimir el ticket\.?\s*/i, "")
          .trim();
        setPrintWarning(
          `Cierre guardado; no se pudo imprimir el ticket.${detail ? ` ${detail}` : ""} Puedes reimprimirlo desde “Mis cierres de hoy”.`,
        );
      }
    });
  }

  function onReopen() {
    if (!activeClose) return;
    setResult(null);
    setPrintWarning(null);
    startReopenTransition(async () => {
      try {
        const res = await reopenCashClose({
          closeId: activeClose.id,
          reason: reopenReason,
        });
        if (!res.ok) {
          setResult({ ok: false, text: res.error });
          return;
        }
        setConteo({});
        setNotes("");
        setReopenReason("");
        setResult({ ok: true, text: res.message });
        router.refresh();
      } catch {
        setResult({
          ok: false,
          text: "No se pudo reabrir el cierre. Intenta nuevamente.",
        });
      }
    });
  }

  async function onReprint(id: string) {
    setBusyPrintId(id);
    try {
      const res = await printCashClose(id);
      if (!res.ok) {
        setResult({ ok: false, text: res.error });
        return;
      }
      setResult({ ok: true, text: res.message });
    } catch {
      setResult({
        ok: false,
        text: "No se pudo imprimir. Intenta nuevamente.",
      });
    } finally {
      setBusyPrintId(null);
    }
  }

  return (
    <div className="space-y-4">
      {alreadyClosed && activeClose && (
        <Card className="border-amber-500/40 bg-amber-500/5">
          <CardContent className="space-y-3 px-4 py-3 text-sm text-amber-200">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                Ya registraste tu cierre de hoy a las{" "}
                {formatLocalTime(activeClose.closedAt)}. Si hiciste ventas o
                movimientos después, reabre el día y vuelve a cerrar con todas
                las ventas.
              </span>
            </div>
            {hasLaterActivity && (
              <div className="flex items-start gap-2 rounded-md border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  Hay ventas o cobros posteriores a este cierre. El resumen
                  muestra el snapshot guardado; el sistema calcula ahora{" "}
                  {formatBs(stats.expectedCash)} de efectivo esperado. Reabre el
                  día para recalcular con todas las ventas.
                </span>
              </div>
            )}
            {canClose && (
              <div className="flex flex-wrap items-end gap-2">
                <label className="block flex-1">
                  <span className="mb-1 block text-xs font-semibold text-amber-100">
                    Motivo de la reapertura (obligatorio)
                  </span>
                  <Input
                    value={reopenReason}
                    onChange={(e) => {
                      setReopenReason(e.target.value);
                      setResult(null);
                    }}
                    placeholder="Ej.: venta posterior al cierre"
                    maxLength={300}
                    className="w-full"
                  />
                </label>
                <Button
                  type="button"
                  size="sm"
                  disabled={reopenPending || !reopenReason.trim()}
                  onClick={onReopen}
                  className="bg-amber-600 text-white hover:bg-amber-500"
                >
                  {reopenPending ? "Reabriendo…" : "Reabrir cierre"}
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {!alreadyClosed && latestClose?.reopenedAt && (
        <Card className="border-amber-500/40 bg-amber-500/5">
          <CardContent className="flex items-start gap-2 px-4 py-3 text-sm text-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              Día reabierto a las {formatLocalTime(latestClose.reopenedAt)}
              {latestClose.reopenedByName
                ? ` por ${latestClose.reopenedByName}`
                : ""}
              {latestClose.reopenReason ? ` · ${latestClose.reopenReason}` : ""}
              . Puedes registrar movimientos y volver a cerrar con todas las
              ventas del día.
            </span>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Banknote className="h-5 w-5 text-emerald-400" />
            Mi arqueo de billetes y monedas (gaveta)
          </CardTitle>
          <p className="text-sm text-white">
            {alreadyClosed
              ? "Arqueo guardado en el cierre vigente (solo lectura). Reábrelo para modificarlo."
              : "Ingresa cuántos de cada denominación hay físicamente en la caja."}
          </p>
        </CardHeader>
        <CardContent>
          <div className="rounded-lg border border-slate-700">
            <table className="w-full text-sm">
              <thead className="bg-slate-950 text-[10px] uppercase tracking-wide text-slate-400">
                <tr className="border-b border-slate-700">
                  <th className="px-4 py-2 text-left font-semibold">
                    Denominación
                  </th>
                  <th className="w-24 px-2 py-2 text-center font-semibold">
                    Cantidad
                  </th>
                  <th className="px-4 py-2 text-right font-semibold">
                    Subtotal
                  </th>
                </tr>
              </thead>
              <tbody>
                {DENOMINACIONES.map((d, i) => {
                  const count = snapshotCounts[d.valor] ?? 0;
                  const activa = active === d.valor;
                  return (
                    <tr
                      key={d.valor}
                      className={cn(
                        arqueoRow({ zebra: i % 2 === 1 ? "par" : "impar" }),
                        activa && "hover:bg-slate-800/60",
                        count > 0 ? "text-emerald-400" : "text-white",
                      )}
                    >
                      <td className="px-4 py-1.5">
                        <span className="font-black">Bs {d.valor}</span>
                        <span className="ml-2 text-[10px] uppercase tracking-wide text-slate-400">
                          {d.tipo}
                        </span>
                      </td>
                      <td className="px-2 py-1.5 text-center">
                        <Input
                          ref={(el) => {
                            inputRefs.current[i] = el;
                          }}
                          inputMode="numeric"
                          min={0}
                          autoComplete="off"
                          disabled={alreadyClosed || !canClose}
                          value={count === 0 ? "" : String(count)}
                          onChange={(e) => {
                            setResult(null);
                            const digits = e.target.value
                              .replace(/[^\d]/g, "")
                              .slice(0, 4);
                            setConteo((prev) => ({
                              ...prev,
                              [d.valor]:
                                digits === "" ? 0 : parseInt(digits, 10),
                            }));
                          }}
                          onFocus={(e) => {
                            setActive(d.valor);
                            e.currentTarget.select();
                          }}
                          onKeyDown={(e) => onKeyDown(e, i)}
                          placeholder="0"
                          className="h-9 w-20 text-center tabular-nums"
                          aria-label={`Cantidad de ${d.valor} bolivianos`}
                        />
                      </td>
                      <td className="px-4 py-1.5 text-right font-semibold tabular-nums">
                        {formatBs(fromCents(toCents(d.valor) * count))}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot className="bg-slate-950">
                <tr className="border-t border-emerald-500/30">
                  <td className="px-4 py-3 font-black uppercase tracking-wide text-emerald-300">
                    Total General
                  </td>
                  <td></td>
                  <td className="px-4 py-3 text-right text-3xl font-black tabular-nums text-emerald-300">
                    {formatBs(display.countedCash)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
          {!alreadyClosed && canClose && (
            <p className="mt-2 text-xs text-slate-400">
              Tip: escribe la cantidad y pulsa ↓ o Enter para pasar a la
              siguiente denominación.
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Wallet className="h-5 w-5 text-primary" />
            Mis movimientos de caja
          </CardTitle>
          <p className="text-sm text-white">
            Registra ingresos y egresos de efectivo: compras, fondo de caja o
            dinero que entra o sale de tu gaveta.
          </p>
        </CardHeader>
        <CardContent className="space-y-3">
          {!canClose && (
            <p className="rounded-md border border-slate-700 bg-slate-900/60 px-3 py-2 text-sm text-slate-300">
              Solo cajeros y administradores pueden registrar o anular
              movimientos de caja. Esta sección es de solo lectura para tu rol.
            </p>
          )}
          {canClose && (
          <form
            onSubmit={onRegisterMovement}
            className="grid gap-2 lg:grid-cols-[170px_minmax(0,1fr)_150px_auto] lg:items-end"
          >
            <div>
              <span className="mb-1 block text-sm font-semibold text-white">
                Tipo
              </span>
              <div className="grid grid-cols-2 gap-1 rounded-lg border border-slate-700 p-1">
                <button
                  type="button"
                  disabled={alreadyClosed}
                  onClick={() => setMovementType("INGRESO")}
                  className={cn(
                    "flex h-9 items-center justify-center gap-1 rounded-md text-sm font-semibold transition-colors",
                    movementType === "INGRESO"
                      ? "bg-emerald-700 text-white"
                      : "text-slate-300 hover:bg-slate-800",
                  )}
                >
                  <Plus className="h-4 w-4" /> Ingreso
                </button>
                <button
                  type="button"
                  disabled={alreadyClosed}
                  onClick={() => setMovementType("EGRESO")}
                  className={cn(
                    "flex h-9 items-center justify-center gap-1 rounded-md text-sm font-semibold transition-colors",
                    movementType === "EGRESO"
                      ? "bg-red-700 text-white"
                      : "text-slate-300 hover:bg-slate-800",
                  )}
                >
                  <Minus className="h-4 w-4" /> Egreso
                </button>
              </div>
            </div>
            <label className="block">
              <span className="mb-1 block text-sm font-semibold text-white">
                Concepto
              </span>
              <Input
                value={movementConcept}
                disabled={alreadyClosed}
                onChange={(e) => {
                  setMovementConcept(e.target.value);
                  setMovementResult(null);
                }}
                placeholder="Pan, agua, fondo de caja…"
                maxLength={120}
                className="w-full"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-sm font-semibold text-white">
                Monto (Bs)
              </span>
              <Input
                type="number"
                inputMode="decimal"
                min="0.01"
                step="0.01"
                disabled={alreadyClosed}
                value={movementAmount}
                onChange={(e) => {
                  setMovementAmount(e.target.value);
                  setMovementResult(null);
                }}
                placeholder="0.00"
                className="w-full tabular-nums"
              />
            </label>
            <Button
              type="submit"
              size="lg"
              disabled={movementPending || alreadyClosed}
              className="bg-emerald-700 text-white hover:bg-emerald-600"
            >
              {movementPending ? "Registrando…" : "Registrar"}
            </Button>
          </form>
          )}

          {movementResult && (
            <p
              className={cn(
                "rounded-md px-3 py-2 text-sm font-semibold",
                movementResult.ok
                  ? "bg-emerald-500/10 text-emerald-400"
                  : "bg-red-500/10 text-red-400",
              )}
            >
              {movementResult.text}
            </p>
          )}

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-bold text-white">
                Mis movimientos del día ({movements.length})
              </p>
              <p className="text-xs text-slate-400">
                Ingresos {formatBs(display.cashIncome)} · Egresos{" "}
                {formatBs(display.cashExpense)}
              </p>
            </div>
            <div className="mt-1 divide-y divide-slate-800 rounded-lg border border-slate-700">
              {movements.length === 0 ? (
                <p className="px-3 py-3 text-sm text-slate-400">
                  Aún no hay ingresos ni egresos registrados hoy.
                </p>
              ) : (
                movements.map((m) => {
                  const isIncome = m.type === "INGRESO";
                  return (
                    <div
                      key={m.id}
                      className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm"
                    >
                      <span
                        className={cn(
                          "rounded px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide",
                          isIncome
                            ? "bg-emerald-500/15 text-emerald-300"
                            : "bg-red-500/15 text-red-300",
                        )}
                      >
                        {isIncome ? "Ingreso" : "Egreso"}
                      </span>
                      <span className="font-semibold text-white">
                        {m.concept}
                      </span>
                      {m.source === "AUTO_CLOSE" && (
                        <Badge className="border border-amber-500/40 bg-amber-500/10 text-amber-300">
                          Auto
                        </Badge>
                      )}
                      {m.source === "AUTO_CLOSE_REVERSAL" && (
                        <Badge className="border border-sky-500/40 bg-sky-500/10 text-sky-300">
                          Reversión
                        </Badge>
                      )}
                      <span className="text-xs text-slate-400">
                        {formatLocalTime(m.createdAt)} · {m.userName}
                      </span>
                      <span
                        className={cn(
                          "ml-auto font-black tabular-nums",
                          isIncome ? "text-emerald-400" : "text-red-400",
                        )}
                      >
                        {isIncome ? "+" : "−"}
                        {formatBs(m.amount)}
                      </span>
                      {canClose &&
                        m.source === "MANUAL" &&
                        !m.cashCloseId && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={movementPending || voidingId === m.id}
                            onClick={() => onVoidMovement(m.id)}
                            className="text-slate-400 hover:text-red-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            {voidingId === m.id ? "Anulando…" : "Anular"}
                          </Button>
                        )}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {voidedMovements.length > 0 && (
            <details className="rounded-lg border border-slate-700">
              <summary className="cursor-pointer px-3 py-2 text-sm font-semibold text-slate-300">
                Movimientos anulados ({voidedMovements.length})
              </summary>
              <div className="divide-y divide-slate-800 border-t border-slate-700">
                {voidedMovements.map((m) => (
                  <div
                    key={m.id}
                    className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm text-slate-400"
                  >
                    <span className="rounded bg-slate-700/50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide line-through">
                      {m.type}
                    </span>
                    <span className="line-through">{m.concept}</span>
                    <span className="tabular-nums line-through">
                      {formatBs(m.amount)}
                    </span>
                    <span className="w-full text-xs text-slate-500">
                      Registrado {formatLocalTime(m.createdAt)}
                      {m.voidedAt
                        ? ` · Anulado ${formatLocalTime(m.voidedAt)} por ${
                            m.voidedByName ?? "—"
                          }`
                        : " · Anulado"}
                    </span>
                  </div>
                ))}
              </div>
            </details>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex flex-wrap items-center gap-2 text-base">
            <CheckCircle2 className="h-5 w-5 text-primary" />
            Resumen y contraste del día ({display.date})
            {alreadyClosed && (
              <Badge className="border border-amber-500/40 bg-amber-500/10 text-amber-300">
                Snapshot guardado
              </Badge>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          <div className="grid gap-2 lg:grid-cols-2">
            <div className="rounded-lg border border-slate-700 p-3">
              <p className="text-sm font-bold text-white">
                Efectivo — Sistema vs. contado
              </p>
              <div className="mt-2 space-y-1 text-sm">
                <div className="flex justify-between">
                  <span className="text-white">
                    Esperado en gaveta (sistema)
                  </span>
                  <span className="tabular-nums font-semibold text-white">
                    {formatBs(display.expectedCash)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="pl-4 text-xs text-slate-400">
                    Ventas efectivo
                  </span>
                  <span className="tabular-nums text-slate-300">
                    {formatBs(display.systemCash)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="pl-4 text-xs text-slate-400">
                    Recargas de pensionados (efectivo)
                  </span>
                  <span className="tabular-nums text-slate-300">
                    {formatBs(display.rechargeCash)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="pl-4 text-xs text-slate-400">
                    Ingresos de caja
                  </span>
                  <span className="tabular-nums text-emerald-300">
                    +{formatBs(display.cashIncome)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="pl-4 text-xs text-slate-400">
                    Egresos de caja
                  </span>
                  <span className="tabular-nums text-red-300">
                    −{formatBs(display.cashExpense)}
                  </span>
                </div>
                {display.autoSurplus > 0 && (
                  <div className="flex justify-between">
                    <span className="pl-4 text-xs text-slate-400">
                      Excedente automático (ingreso)
                    </span>
                    <span className="tabular-nums text-emerald-300">
                      +{formatBs(display.autoSurplus)}
                    </span>
                  </div>
                )}
                <div className="flex justify-between border-t border-slate-800 pt-1">
                  <span className="text-white">Contado en gaveta</span>
                  <span className="tabular-nums font-black text-emerald-300">
                    {formatBs(display.countedCash)}
                  </span>
                </div>
                <div className="flex items-center justify-between pt-1">
                  <span className="text-white">Diferencia</span>
                  <DiffBadge diff={display.diffCash} />
                </div>
                {!alreadyClosed && liveDiff.kind === "SOBRANTE" && (
                  <p className="text-xs text-slate-400">
                    Al confirmar, el excedente de {formatBs(liveDiff.amount)} se
                    registrará automáticamente como ingreso.
                  </p>
                )}
              </div>
            </div>

            <div className="rounded-lg border border-slate-700 p-3">
              <p className="text-sm font-bold text-white">
                QR — validar contra el banco
              </p>
              <div className="mt-2 space-y-1 text-sm">
                <div className="flex justify-between">
                  <span className="flex items-center gap-1 text-white">
                    <QrCode className="h-4 w-4" /> Ventas por QR
                  </span>
                  <span className="tabular-nums font-semibold text-white">
                    {formatBs(display.systemQr)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="pl-5 text-xs text-slate-400">
                    Recargas de pensionados (QR)
                  </span>
                  <span className="tabular-nums text-slate-300">
                    {formatBs(display.rechargeQr)}
                  </span>
                </div>
                <div className="flex justify-between border-t border-slate-800 pt-1">
                  <span className="text-white">Total QR esperado</span>
                  <span className="tabular-nums font-black text-white">
                    {formatBs(
                      fromCents(
                        toCents(display.systemQr) + toCents(display.rechargeQr),
                      ),
                    )}
                  </span>
                </div>
              </div>
              {display.systemCard > 0 && (
                <p className="mt-3 border-t border-slate-800 pt-2 text-sm">
                  <span className="text-white">Tarjeta (sistema):</span>{" "}
                  <span className="tabular-nums font-semibold text-white">
                    {formatBs(display.systemCard)}
                  </span>
                </p>
              )}
            </div>
          </div>

          <div className="rounded-lg border border-slate-700 p-3">
            <p className="flex items-center gap-1 text-sm font-bold text-white">
              <Users className="h-4 w-4" /> Pensionados
            </p>
            <div className="mt-2 grid gap-2 sm:grid-cols-3">
              <div>
                <p className="text-xs text-slate-400">
                  Consumos por cuenta (no entran a la caja)
                </p>
                <p className="text-xl font-black tabular-nums text-white">
                  {formatBs(display.pensionSales)}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-400">Recargas en efectivo</p>
                <p className="text-xl font-black tabular-nums text-emerald-300">
                  {formatBs(display.rechargeCash)}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-400">Recargas en QR</p>
                <p className="text-xl font-black tabular-nums text-white">
                  {formatBs(display.rechargeQr)}
                </p>
              </div>
            </div>
            {!alreadyClosed && stats.splitOrders > 0 && (
              <p className="mt-3 flex items-center gap-1 border-t border-slate-800 pt-2 text-sm text-slate-300">
                <Divide className="h-4 w-4" />
                {stats.splitOrders} pedido
                {stats.splitOrders !== 1 ? "s" : ""} con pago dividido
                (efectivo/QR) — los montos ya están prorrateados en el resumen.
              </p>
            )}
            {!alreadyClosed && stats.paidOrders > 0 && (
              <p className="mt-1 text-xs text-slate-400">
                Pedidos cobrados hoy: {stats.paidOrders} (incluye pagados no
                entregados; excluye anulados).
              </p>
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Confirmar mi cierre de caja</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <label className="block">
            <span className="mb-1 block text-sm font-semibold text-white">
              Nota (opcional)
            </span>
            <Input
              value={notes}
              disabled={alreadyClosed || !canClose}
              onChange={(e) => {
                setNotes(e.target.value);
                setResult(null);
                setPrintWarning(null);
              }}
              placeholder="Incidencias del turno, movimientos de caja, etc."
              className="w-full"
            />
          </label>
          <label className="flex items-center gap-2 text-sm text-white">
            <input
              type="checkbox"
              checked={printClose}
              disabled={alreadyClosed || !canClose}
              onChange={(e) => setPrintClose(e.target.checked)}
              className="h-4 w-4"
            />
            Imprimir ticket resumen al confirmar
          </label>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              size="lg"
              disabled={pending || !canConfirm}
              onClick={onConfirm}
              title={
                alreadyClosed
                  ? "Reabre el día para volver a cerrar"
                  : canClose
                    ? undefined
                    : "Solo un cajero o administrador puede confirmar el cierre"
              }
              className="bg-emerald-700 text-white hover:bg-emerald-600"
            >
              {pending ? "Guardando…" : "Confirmar Mi Cierre de Caja"}
            </Button>
            {!canClose && (
              <span className="text-sm text-slate-400">
                Solo un cajero o administrador puede confirmar el cierre.
              </span>
            )}
            {alreadyClosed && (
              <span className="text-sm text-amber-300">
                Reabre el día para volver a cerrar con las ventas nuevas.
              </span>
            )}
          </div>
          {result && (
            <p
              className={cn(
                "rounded-md px-3 py-2 text-sm font-semibold",
                result.ok
                  ? "bg-emerald-500/10 text-emerald-400"
                  : "bg-red-500/10 text-red-400",
              )}
            >
              {result.ok && <CheckCircle2 className="mr-1 inline h-4 w-4" />}
              {!result.ok && <AlertTriangle className="mr-1 inline h-4 w-4" />}
              {result.text}
            </p>
          )}
          {printWarning && (
            <p className="rounded-md bg-amber-500/10 px-3 py-2 text-sm font-semibold text-amber-300">
              <AlertTriangle className="mr-1 inline h-4 w-4" />
              {printWarning}
            </p>
          )}
        </CardContent>
      </Card>

      {closes.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Mis cierres de hoy</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {closes.map((c) => (
              <div
                key={c.id}
                className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-700 px-3 py-2"
              >
                <span className="shrink-0 tabular-nums text-white">
                  {formatLocalTime(c.closedAt)}
                </span>
                <span className="font-semibold text-primary">{c.userName}</span>
                <span className="text-sm text-slate-300">
                  Contado: {formatBs(c.countedCash)}
                </span>
                <span className="text-sm text-slate-300">
                  Esperado: {formatBs(c.expectedCash)}
                </span>
                <DiffBadge diff={c.diffCash} />
                {c.reopenedAt ? (
                  <Badge className="border border-amber-500/40 bg-amber-500/10 text-amber-300">
                    Reabierto {formatLocalTime(c.reopenedAt)}
                  </Badge>
                ) : (
                  <Badge className="bg-emerald-700 text-white">Vigente</Badge>
                )}
                {c.reopenedAt && (
                  <span className="w-full text-xs text-amber-300/90">
                    Reabierto por {c.reopenedByName ?? "—"}
                    {c.reopenReason ? ` · ${c.reopenReason}` : ""}
                  </span>
                )}
                {c.autoSurplus > 0 && (
                  <span className="w-full text-xs text-amber-300">
                    Excedente registrado automáticamente: +
                    {formatBs(c.autoSurplus)}
                  </span>
                )}
                {c.reversedAutoSurplus > 0 && (
                  <span className="w-full text-xs text-sky-300">
                    Excedente revertido mediante egreso: −
                    {formatBs(c.reversedAutoSurplus)}
                  </span>
                )}
                {c.notes && (
                  <span className="w-full text-xs text-slate-400">
                    Nota: {c.notes}
                  </span>
                )}
                <Button
                  variant="outline"
                  size="sm"
                  className="ml-auto"
                  disabled={busyPrintId === c.id}
                  onClick={() => onReprint(c.id)}
                >
                  {busyPrintId === c.id ? (
                    "Imprimiendo…"
                  ) : (
                    <>
                      <Printer className="mr-1 h-4 w-4" /> Reimprimir
                    </>
                  )}
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}