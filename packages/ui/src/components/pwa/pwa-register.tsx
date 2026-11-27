"use client";

import { useEffect } from "react";

declare const process: { env: { NODE_ENV?: string } };

/** Evento que la UI escucha para mostrar "nueva versión disponible". */
export const PWA_UPDATE_EVENT = "bbspos:pwa-update-available";

const RELOAD_FLAG = "bbspos:pwa-reloading";

/**
 * Registra el service worker de la PWA (solo en producción) y avisa a la UI
 * cuando hay una versión nueva esperando. Nunca recarga sola: la actualización
 * la aplica el usuario para no interrumpir una venta o un cierre en curso.
 */
export function PwaRegister() {
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!("serviceWorker" in navigator)) return;
    // En dev el SW está desactivado para no interferir con HMR.
    if (process.env.NODE_ENV !== "production") return;

    let interval: ReturnType<typeof setInterval> | undefined;

    const onControllerChange = () => {
      try {
        if (sessionStorage.getItem(RELOAD_FLAG) === "1") {
          sessionStorage.removeItem(RELOAD_FLAG);
          window.location.reload();
        }
      } catch {
        window.location.reload();
      }
    };

    navigator.serviceWorker.addEventListener(
      "controllerchange",
      onControllerChange,
    );

    navigator.serviceWorker
      .register("/sw.js", { scope: "/" })
      .then((registration) => {
        const notifyIfWaiting = () => {
          if (registration.waiting && navigator.serviceWorker.controller) {
            window.dispatchEvent(new Event(PWA_UPDATE_EVENT));
          }
        };

        notifyIfWaiting();

        registration.addEventListener("updatefound", () => {
          const worker = registration.installing;
          if (!worker) return;
          worker.addEventListener("statechange", () => {
            if (
              worker.state === "installed" &&
              navigator.serviceWorker.controller
            ) {
              window.dispatchEvent(new Event(PWA_UPDATE_EVENT));
            }
          });
        });

        // Revisa actualizaciones periódicamente mientras la app está abierta.
        interval = setInterval(() => {
          registration.update().catch(() => {});
        }, 60_000);
      })
      .catch(() => {});

    return () => {
      if (interval) clearInterval(interval);
      navigator.serviceWorker.removeEventListener(
        "controllerchange",
        onControllerChange,
      );
    };
  }, []);

  return null;
}

/** Activa el service worker en espera y recarga al tomar control. */
export async function applyPwaUpdate(): Promise<void> {
  if (!("serviceWorker" in navigator)) {
    window.location.reload();
    return;
  }

  const registration = await navigator.serviceWorker.getRegistration();
  const waiting = registration?.waiting;

  if (!waiting) {
    window.location.reload();
    return;
  }

  try {
    sessionStorage.setItem(RELOAD_FLAG, "1");
  } catch {
    // Sin sessionStorage igual recargamos al activar el nuevo worker.
  }
  waiting.postMessage({ type: "SKIP_WAITING" });
}
