import type { LunchStockState } from "@bbspos/types";
import { addableUnits } from "@bbspos/types";
import { cn } from "../lib/utils";

/** Estilo del número: un contador compacto y legible en la esquina de la
 *  tarjeta, con el mismo tamaño de fuente y redondeo de las cifras del POS. */
export const LUNCH_BADGE_BASE =
  "relative flex h-6 min-w-[26px] items-center justify-center rounded-full border px-1 font-mono text-[11px] leading-none transition-colors before:absolute before:-inset-2 before:content-['']";

export interface LunchStockBadgeInfo {
  tone: string;
  label: string;
  number: string;
  sinCantidad: boolean;
  agotado: boolean;
  addable: number | null;
}

/** Los cuatro estados del contador, sobre las unidades que esta caja todavía
 *  puede agregar (`remaining - heldByMe`). Compartido por Cajero y Mesero para
 *  que ambos lean el mismo número y el mismo aviso. */
export function lunchStockBadgeInfo(
  state: LunchStockState,
): LunchStockBadgeInfo {
  const { remaining, planned, lowThreshold } = state;
  const addable = addableUnits(state);
  const number = addable === null ? "-" : String(addable);
  const sinCantidad = planned == null || remaining == null || addable == null;
  const agotado = remaining !== null && remaining <= 0;

  if (sinCantidad) {
    return {
      tone: "border-amber-300/30 bg-transparent text-amber-200/60",
      label: "Sin cantidad: sumale unidades para empezar",
      number,
      sinCantidad: true,
      agotado: false,
      addable,
    };
  }
  if (agotado) {
    return {
      tone: "border-slate-500/60 bg-slate-700/70 text-slate-300",
      label: "Agotado: sumale unidades para volver a venderlo",
      number,
      sinCantidad: false,
      agotado: true,
      addable,
    };
  }
  if (addable !== null && addable <= 0) {
    return {
      tone: "border-amber-300/40 bg-amber-500/20 text-amber-100",
      label: `Las ${remaining} que quedan ya están en tu ticket`,
      number,
      sinCantidad: false,
      agotado: false,
      addable,
    };
  }
  if (addable !== null && addable <= lowThreshold) {
    return {
      tone: "border-red-400/70 bg-red-500/25 text-red-200",
      label: `Pocas unidades: ${addable}`,
      number,
      sinCantidad: false,
      agotado: false,
      addable,
    };
  }
  return {
    tone: "border-amber-300/40 bg-amber-500/20 text-amber-100",
    label: `Quedan ${addable}`,
    number,
    sinCantidad: false,
    agotado: false,
    addable,
  };
}

/** Badge de solo lectura (Mesero): muestra cuántas unidades puede agregar la
 *  caja sin ofrecer ajustes de cupo. */
export function LunchStockBadgeView({
  state,
  className,
  title,
}: {
  state: LunchStockState;
  className?: string;
  title?: string;
}) {
  const info = lunchStockBadgeInfo(state);
  const label = title ?? info.label;
  return (
    <span
      role="img"
      title={label}
      aria-label={label}
      className={cn(LUNCH_BADGE_BASE, info.tone, className)}
    >
      {info.number}
    </span>
  );
}

/** Botón del contador (Cajero): el contenedor conserva las acciones de ajuste
 *  y este componente solo pinta el número y delega el clic. */
export function LunchStockBadgeButton({
  state,
  onClick,
  ariaExpanded,
  ariaControls,
  className,
}: {
  state: LunchStockState;
  onClick: () => void;
  ariaExpanded?: boolean;
  ariaControls?: string;
  className?: string;
}) {
  const info = lunchStockBadgeInfo(state);
  return (
    <button
      type="button"
      title={info.label}
      aria-label={info.label}
      aria-expanded={ariaExpanded}
      aria-controls={ariaControls}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      className={cn(
        LUNCH_BADGE_BASE,
        info.tone,
        "hover:brightness-125 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        className,
      )}
    >
      {info.number}
    </button>
  );
}
