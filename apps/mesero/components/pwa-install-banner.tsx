"use client";

import { useState, useEffect } from "react";

const DISMISS_KEY = "pwa-install-dismissed";

export function PwaInstallBanner({ appName }: { appName: string }) {
  const [show, setShow] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      // iOS Safari exposes navigator.standalone when added to home screen
      ((): boolean => {
        try {
          return (navigator as Navigator & { standalone?: boolean }).standalone === true;
        } catch {
          return false;
        }
      })();

    if (isStandalone) return;

    const isLocalhost =
      location.hostname === "localhost" || location.hostname === "127.0.0.1";

    if (isLocalhost) return;

    try {
      const dismissed = localStorage.getItem(DISMISS_KEY);
      if (dismissed) return;
    } catch {
      // Almacenamiento no disponible: se muestra igual.
    }

    setShow(true);
  }, []);

  if (!show) return null;

  const dismiss = () => {
    try {
      localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      // Almacenamiento no disponible: se oculta solo en esta sesión.
    }
    setShow(false);
  };

  return (
    <div className="shrink-0 border-t border-white/10 bg-slate-900 px-4 pt-2.5 pb-safe text-sm text-slate-200">
      <div className="mx-auto flex max-w-3xl items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-white">
            Instalar {appName} en tu dispositivo
          </p>
          <p className="mt-0.5 text-xs leading-snug text-slate-400">
            Abre el menú{" "}
            <span className="font-mono text-slate-300">⋯</span> y elige{" "}
            <span className="font-medium text-slate-200">
              &quot;Agregar a la pantalla de inicio&quot;
            </span>
            .
          </p>
        </div>
        <button
          type="button"
          onClick={dismiss}
          className="h-11 shrink-0 rounded-md px-3 text-xs font-medium text-slate-300 hover:bg-white/10 hover:text-white"
        >
          Cerrar
        </button>
      </div>
    </div>
  );
}
