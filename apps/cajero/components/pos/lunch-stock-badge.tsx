"use client";

import { useEffect, useId, useRef, useState, type RefObject } from "react";
import type { LunchStockState } from "@bbspos/types";
import { LunchStockBadgeButton, lunchStockBadgeInfo } from "@bbspos/ui";
import { adjustLunchStock } from "@/actions/lunch-stock";
import { FOCUS_RING } from "./pos-styles";

/** Pasos rápidos: restar y sumar. */
const STEPS = [-10, -5, -1, 1, 5, 10] as const;

/** Medidas del panel (w-72), usadas para decidir hacia dónde abrirlo para que
 *  nunca quede metido detrás del ticket ni saliéndose del catálogo. */
const PANEL_W = 288;
const PANEL_H = 220;

const INPUT =
  `h-11 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 text-sm text-slate-100 focus:border-amber-400 ${FOCUS_RING}`;

/** Contador de unidades de un almuerzo del día con un panel para sumar o restar.
 *
 *  El panel solo corrige la cantidad: nunca agrega unidades al ticket. El número
 *  es siempre clicable, incluso con la tarjeta agotada, porque es la única vía
 *  para reponer y rehabilitarla. */
export function LunchStockBadge({
  menuItemId,
  state,
  boundaryRef,
  onApplied,
}: {
  menuItemId: string;
  state: LunchStockState;
  /** Columna del catálogo: recorta el panel, así que decide hacia dónde abrir. */
  boundaryRef: RefObject<HTMLElement | null>;
  onApplied: (next: LunchStockState) => void;
}) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [place, setPlace] = useState<{ align: "left" | "right"; drop: "up" | "down" }>({
    align: "right",
    drop: "down",
  });
  const panelRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const panelId = useId();

  // Cierre con clic fuera o tecla Escape.
  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: MouseEvent) {
      if (!panelRef.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  // Al abrir, el foco entra al campo de cantidad: el panel es una tarea corta
  // y así se puede escribir sin tabular por los seis atajos.
  useEffect(() => {
    if (open) amountRef.current?.focus();
  }, [open]);

  function togglePanel() {
    setOpen((v) => {
      if (!v) {
        const w = wrapRef.current?.getBoundingClientRect();
        const b = boundaryRef.current?.getBoundingClientRect();
        if (w && b) {
          // Abrir a la izquierda se sale del catálogo (y queda tapado por el
          // ticket) cuando no hay espacio; en ese caso se abre a la derecha.
          setPlace({
            align: w.right - PANEL_W >= b.left + 8 ? "right" : "left",
            // Igual en vertical: si no cabe abajo, se abre hacia arriba.
            drop: b.bottom - w.bottom >= PANEL_H + 8 ? "down" : "up",
          });
        }
      }
      return !v;
    });
  }

  async function apply(delta: number) {
    if (!Number.isInteger(delta) || delta === 0) {
      setError("Escribe cuántas unidades, un número que no sea cero.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      onApplied(await adjustLunchStock(menuItemId, delta));
      setAmount("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo guardar el cambio.");
    } finally {
      setBusy(false);
    }
  }

  function applyTyped(sign: 1 | -1) {
    if (amount.trim() === "") {
      setError("Escribe cuántas unidades.");
      return;
    }
    void apply(sign * Math.abs(Number(amount)));
  }

  const { sinCantidad, agotado } = lunchStockBadgeInfo(state);

  return (
    <div className="relative" ref={wrapRef} onClick={(e) => e.stopPropagation()}>
      <LunchStockBadgeButton
        state={state}
        onClick={togglePanel}
        ariaExpanded={open}
        ariaControls={panelId}
        className={FOCUS_RING}
      />

      {open && (
        <div
          ref={panelRef}
          id={panelId}
          role="dialog"
          aria-label="Unidades del almuerzo"
          className={`absolute z-30 w-72 rounded-xl border border-slate-700 bg-slate-900 p-3 text-left shadow-2xl shadow-black/60 ${
            place.align === "left" ? "left-0" : "right-0"
          } ${place.drop === "up" ? "bottom-full mb-1" : "top-full mt-1"}`}
        >
          <p className="mb-2 text-[11px] leading-tight text-slate-300">
            {sinCantidad
              ? "Sin cantidad. Suma unidades para poder venderlo."
              : agotado
                ? "Agotado. Suma unidades para volver a venderlo."
                : "Suma o resta unidades de la cantidad de hoy."}
          </p>

          <div className="grid grid-cols-6 gap-1">
            {STEPS.map((step) => (
              <button
                key={step}
                type="button"
                disabled={busy}
                onClick={() => void apply(step)}
                className={`h-11 rounded-lg border font-mono text-xs font-bold transition-colors disabled:opacity-40 ${FOCUS_RING} ${
                  step > 0
                    ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25"
                    : "border-slate-600 bg-slate-800 text-slate-300 hover:bg-slate-700"
                }`}
              >
                {step > 0 ? `+${step}` : step}
              </button>
            ))}
          </div>

          <div className="mt-2 flex items-center gap-1.5">
            <label htmlFor={`${panelId}-amount`} className="sr-only">
              Unidades a sumar o restar
            </label>
            <input
              ref={amountRef}
              id={`${panelId}-amount`}
              type="number"
              min={1}
              max={999}
              inputMode="numeric"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="Unidades"
              className={INPUT}
            />
            <button
              type="button"
              disabled={busy}
              aria-label="Restar las unidades escritas"
              onClick={() => applyTyped(-1)}
              className={`h-11 w-11 shrink-0 rounded-lg border border-slate-600 bg-slate-800 text-sm font-bold text-slate-200 transition-colors hover:bg-slate-700 disabled:opacity-40 ${FOCUS_RING}`}
            >
              −
            </button>
            <button
              type="button"
              disabled={busy}
              aria-label="Sumar las unidades escritas"
              onClick={() => applyTyped(1)}
              className={`h-11 w-11 shrink-0 rounded-lg bg-emerald-500 text-sm font-bold text-slate-950 transition-colors hover:bg-emerald-400 disabled:opacity-40 ${FOCUS_RING}`}
            >
              +
            </button>
          </div>

          {error && (
            <p
              role="alert"
              aria-live="assertive"
              className="mt-2 text-xs leading-tight text-red-200"
            >
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
