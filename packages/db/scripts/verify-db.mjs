#!/usr/bin/env node
import fs from "node:fs";
import { PrismaClient } from "@prisma/client";

const file = process.argv[2];
if (!file || !fs.existsSync(file)) {
  console.error(`[verify-db] No existe el archivo: ${file ?? "(vacio)"}`);
  process.exit(1);
}

const url = `file:${file.replace(/\\/g, "/")}`;
const prisma = new PrismaClient({ datasources: { db: { url } } });

async function main() {
  const integrityRows = await prisma.$queryRawUnsafe("PRAGMA integrity_check");
  const integrity = Array.isArray(integrityRows)
    ? integrityRows[0]?.integrity_check
    : "unknown";

  const count = async (table) => {
    const rows = await prisma.$queryRawUnsafe(
      `SELECT COUNT(*) AS c FROM "${table}"`,
    );
    return Number(Array.isArray(rows) ? rows[0]?.c ?? 0 : 0);
  };

  const result = {
    ok: integrity === "ok",
    file,
    integrity,
    users: await count("User"),
    customers: await count("Customer"),
    accounts: await count("CustomerAccount"),
    orders: await count("Order"),
    ledger: await count("CustomerLedger"),
  };

  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exit(1);
}

main().catch((error) => {
  console.error(`[verify-db] ERROR: ${error.message}`);
  process.exit(1);
}).finally(() => prisma.$disconnect());
