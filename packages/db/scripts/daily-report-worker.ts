import "../src/worker-bootstrap";
import { runWorker } from "../src/worker-runtime";
import {
  buildReportMessage,
  collectReportStats,
  sendDailyReportToTelegram,
  targetReportDate,
} from "../src/daily-report";

const LOOP_MS = 60_000;

function argValue(prefix: string): string | undefined {
  return process.argv.find((a) => a.startsWith(prefix))?.split("=")[1];
}

async function main(): Promise<void> {
  const dry = argValue("--dry-run=");
  const date = argValue("--date=");

  if (dry) {
    console.log(buildReportMessage(dry, await collectReportStats(dry)));
    return;
  }

  if (date) {
    const res = await sendDailyReportToTelegram(date);
    console.log(`[daily-report] ${res.message}`);
    if (!res.ok) process.exitCode = 1;
    return;
  }

  const cutoff = process.env.DAILY_REPORT_HOUR || "23:20";
  console.log(`[daily-report] Activo. Hora de cierre ${cutoff}.`);
  process.exitCode = await runWorker({
    name: "daily-report",
    intervalMs: LOOP_MS,
    tick: async () => {
      const target = targetReportDate(new Date(), cutoff);
      const res = await sendDailyReportToTelegram(target);
      if (!res.ok) {
        throw new Error(`Fallo para ${target}: ${res.message}`);
      }
    },
  });
}

main().catch((err) => {
  console.error("[daily-report] Error fatal:", err instanceof Error ? err.message : err);
  process.exit(1);
});
