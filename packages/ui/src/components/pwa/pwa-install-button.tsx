"use client";

import { useEffect, useState } from "react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

/**
 * Botón "Instalar" para la PWA en Windows (Edge/Chrome). Solo aparece cuando
 * el navegador ofrece instalar la app (evento beforeinstallprompt) y no está
 * ya corriendo en modo standalone.
 */
export function PwaInstallButton({ appName }: { appName: string }) {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(
    null,
  );
  const [installed, setInstalled] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const standalone = window.matchMedia(
      "(display-mode: standalone)",
    ).matches;
    if (standalone) {
      setInstalled(true);
      return;
    }

    const onPrompt = (event: Event) => {
      event.preventDefault();
      setDeferred(event as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setDeferred(null);
    };

    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (installed || !deferred) return null;

  return (
    <button
      type="button"
      title={`Instalar ${appName} en Windows`}
      onClick={() => {
        void (async () => {
          await deferred.prompt();
          await deferred.userChoice;
          setDeferred(null);
        })();
      }}
      className="fixed bottom-4 right-4 z-[100] flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900/95 px-4 py-2.5 text-sm font-semibold text-white shadow-2xl backdrop-blur transition-colors hover:bg-slate-800"
    >
      <span className="inline-block h-2 w-2 rounded-full bg-emerald-400" />
      Instalar {appName}
    </button>
  );
}
