"use client";

import { useEffect, useState } from "react";
import { applyPwaUpdate, PWA_UPDATE_EVENT } from "./pwa-register";

/**
 * Aviso discreto de "nueva versión disponible". El usuario decide cuándo
 * actualizar; nunca se recarga a la fuerza para no perder trabajo en curso.
 */
export function PwaUpdatePrompt() {
  const [show, setShow] = useState(false);

  useEffect(() => {
    const onUpdate = () => setShow(true);
    window.addEventListener(PWA_UPDATE_EVENT, onUpdate);
    return () => window.removeEventListener(PWA_UPDATE_EVENT, onUpdate);
  }, []);

  if (!show) return null;

  return (
    <div
      role="status"
      className="fixed bottom-4 left-1/2 z-[100] flex w-[min(92vw,32rem)] -translate-x-1/2 items-center gap-3 rounded-xl border border-slate-700 bg-slate-900/95 px-4 py-3 text-sm text-slate-200 shadow-2xl backdrop-blur"
    >
      <span className="flex-1">
        Hay una <strong className="text-white">nueva versión</strong>{" "}
        disponible.
      </span>
      <button
        type="button"
        onClick={() => {
          void applyPwaUpdate();
        }}
        className="rounded-md bg-emerald-600 px-3 py-1.5 font-semibold text-white transition-colors hover:bg-emerald-500"
      >
        Actualizar
      </button>
      <button
        type="button"
        onClick={() => setShow(false)}
        className="rounded-md px-2 py-1.5 text-slate-400 transition-colors hover:bg-white/10 hover:text-white"
      >
        Después
      </button>
    </div>
  );
}
