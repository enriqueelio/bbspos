import "../src/worker-bootstrap";
import { runWorker } from "../src/worker-runtime";
import { checkDelayedOrders } from "../src/telegram-alert";

const LOOP_MS = 15_000;

async function main(): Promise<void> {
  const once = process.argv.includes("--once");

  if (!once) {
    console.log(`[telegram-alert] Activo. Intervalo de ${LOOP_MS / 1000}s.`);
  }
  process.exitCode = await runWorker({
    name: "telegram-alert",
    intervalMs: LOOP_MS,
    once,
    tick: async () => {
      const sent = await checkDelayedOrders();
      if (sent > 0) {
        console.log(`[telegram-alert] ${sent} alerta(s) enviada(s).`);
      }
    },
  });
}

main().catch((err) => {
  console.error(
    "[telegram-alert] Error fatal:",
    err instanceof Error ? err.message : err,
  );
  process.exit(1);
});
