import "../src/worker-bootstrap";
import { runWorker } from "../src/worker-runtime";
import { resetStaleMenuDelDia } from "../src/menu-day";
import { zonedDateKey } from "../src/daily-report";

const LOOP_MS = 60_000;

async function main(): Promise<void> {
  const once = process.argv.includes("--once");
  let currentDay: string | null = null;

  const code = await runWorker({
    name: "menu-day-cleanup",
    intervalMs: LOOP_MS,
    once,
    tick: async () => {
      const today = zonedDateKey();
      if (today === currentDay) return;
      currentDay = today;
      const cleared = await resetStaleMenuDelDia();
      if (cleared > 0) {
        console.log(
          `[menu-day] Jornada ${today}: se limpiaron ${cleared} almuerzos de dias anteriores.`,
        );
      }
    },
  });
  process.exitCode = code;
  if (once && code === 0) {
    console.log(`[menu-day] Reseteo manual completado para ${zonedDateKey()}.`);
  } else if (!once && code === 0) {
    console.log(`[menu-day] Detenido.`);
  }
}

main().catch((err) => {
  console.error(
    "[menu-day] Error fatal:",
    err instanceof Error ? err.message : err,
  );
  process.exit(1);
});
