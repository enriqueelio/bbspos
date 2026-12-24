import { getRequiredSession } from "@/lib/session";
import { MeseroTerminal } from "@/components/pos/mesero-terminal";
import { SignOutButton } from "@/components/sign-out-button";
import { PwaInstallBanner } from "@/components/pwa-install-banner";
import { getOpenOrders, getPosCatalog } from "@/actions/pos";

export default async function MeseroPage() {
  const session = await getRequiredSession();
  const [catalog, orders] = await Promise.all([
    getPosCatalog(),
    getOpenOrders(),
  ]);

  return (
    <main className="app-height flex flex-col overflow-hidden bg-slate-950">
      <header className="shrink-0 border-b border-slate-800 bg-slate-950 pt-safe">
        <div className="mx-auto flex w-full max-w-[950px] items-center justify-between gap-2 px-3 py-2 lg:px-6">
          <div className="flex min-w-0 items-center gap-2 font-bold">
            <span className="inline-block h-5 w-5 shrink-0 rounded-full bg-gradient-to-br from-emerald-400 to-emerald-700" />
            <span className="truncate text-sm sm:text-base">
              BBSPOS Mesero
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <span
              title={session.user.name ?? ""}
              className="max-w-[7rem] truncate text-xs text-muted-foreground sm:max-w-[180px] sm:text-sm"
            >
              {session.user.name ?? ""}
            </span>
            <SignOutButton />
          </div>
        </div>
      </header>
      <div className="mx-auto flex min-h-0 w-full max-w-[950px] flex-1 flex-col overflow-hidden">
        <MeseroTerminal
          catalog={catalog}
          initialOrders={orders}
          userId={session.user.id}
        />
      </div>
      <PwaInstallBanner appName="BBSPOS Mesero" />
    </main>
  );
}
