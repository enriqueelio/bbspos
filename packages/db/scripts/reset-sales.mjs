#!/usr/bin/env node
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";

const args = new Set(process.argv.slice(2));
const execute = args.has("--yes");
const purgeCustomers = args.has("--purge-customers");
const resetLunch = args.has("--reset-lunch");
const noBackup = args.has("--no-backup");

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const prisma = new PrismaClient();

const TABLES = [
  "order",
  "orderItem",
  "orderItemTopping",
  "customerLedger",
  "customerReward",
  "cashMovement",
  "cashClose",
  "lunchHold",
  "dailyReportLog",
  "customer",
  "customerAccount",
  "lunchQuota",
  "lunchAdjust",
];

async function snapshot() {
  const entries = await Promise.all(
    TABLES.map(async (table) => [table, await prisma[table].count()]),
  );
  return Object.fromEntries(entries);
}

async function main() {
  const before = await snapshot();

  const plan = {
    mode: execute ? "execute" : "dry-run",
    purgeCustomers,
    resetLunch,
    before,
    keeps: [
      "usuarios",
      "catalogo (tamanos, sabores, boba, precios, toppings)",
      "categorias, platillos y opciones",
      "reglas de lealtad",
      "configuracion de impresora y QR",
    ],
    deletes: [
      "pedidos e items",
      "libro de cuenta corriente",
      "recompensas/canjes",
      "cierres y movimientos de caja",
      "apartados de almuerzo",
      "registro de reportes diarios",
    ],
    customerPolicy: purgeCustomers
      ? "borrar clientes y cuentas"
      : "conservar clientes, metricas en cero y saldo en cero",
  };

  if (!execute) {
    console.log(JSON.stringify({ ...plan, note: "Usa --yes para ejecutar." }, null, 2));
    return;
  }

  if (!noBackup) {
    console.log("[reset-sales] creando backup previo...");
    execFileSync(process.execPath, [path.join(scriptDir, "backup-db.mjs")], {
      stdio: "inherit",
      env: process.env,
    });
  }

  await prisma.$transaction(
    async (tx) => {
      await tx.customerLedger.deleteMany();
      await tx.customerReward.deleteMany();
      await tx.orderItemTopping.deleteMany();
      await tx.orderItem.deleteMany();
      await tx.cashMovement.deleteMany();
      await tx.cashClose.deleteMany();
      await tx.lunchHold.deleteMany();
      await tx.order.deleteMany();
      await tx.dailyReportLog.deleteMany();

      if (resetLunch) {
        await tx.lunchAdjust.deleteMany();
        await tx.lunchQuota.deleteMany();
      }

      if (purgeCustomers) {
        await tx.customerAccount.deleteMany();
        await tx.customer.deleteMany();
      } else {
        await tx.customer.updateMany({
          data: {
            totalVisits: 0,
            totalSpent: 0,
            points: 0,
            lastVisitAt: null,
          },
        });
        await tx.customerAccount.updateMany({ data: { balance: 0 } });
      }
    },
    { timeout: 60000 },
  );

  const after = await snapshot();
  console.log(
    JSON.stringify(
      {
        ok: true,
        at: new Date().toISOString(),
        purgeCustomers,
        resetLunch,
        before,
        after,
      },
      null,
      2,
    ),
  );
}

main()
  .catch((error) => {
    console.error(`[reset-sales] ERROR: ${error.message}`);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
