#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";

const DEFAULT_DB = "C:/bbspos-data/bbspos.db";
const DEFAULT_DIR = "C:/bbspos-data/backups";
const DEFAULT_RETENTION_DAYS = 14;
const FILE_PATTERN = /^bbspos-\d{8}-\d{6}\.db$/;

function urlToPath(url) {
  if (!url) return DEFAULT_DB;
  if (!url.startsWith("file:")) {
    throw new Error(`DATABASE_URL no es SQLite: ${url}`);
  }
  let value = url.slice(5);
  if (value.startsWith("//")) value = value.slice(2);
  return value.replace(/\//g, path.sep);
}

function toFileUrl(filePath) {
  return `file:${filePath.replace(/\\/g, "/")}`;
}

function localStamp(date) {
  const pad = (n) => String(n).padStart(2, "0");
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

function sqlLiteral(filePath) {
  return filePath.replace(/\\/g, "/").replace(/'/g, "''");
}

async function integrityCheck(filePath) {
  const client = new PrismaClient({
    datasources: { db: { url: toFileUrl(filePath) } },
  });
  try {
    const rows = await client.$queryRawUnsafe("PRAGMA integrity_check");
    const orders = await client.$queryRawUnsafe('SELECT COUNT(*) AS c FROM "Order"');
    const integrity = Array.isArray(rows) ? rows[0]?.integrity_check : "unknown";
    return {
      integrity,
      orders: Number(Array.isArray(orders) ? orders[0]?.c ?? 0 : 0),
    };
  } finally {
    await client.$disconnect();
  }
}

async function main() {
  const dbPath = path.resolve(
    urlToPath(process.env.DATABASE_URL || `file:${DEFAULT_DB}`),
  );
  const backupDir = path.resolve(
    process.env.BBSPOS_BACKUP_DIR || DEFAULT_DIR,
  );
  const retentionDays = Number(
    process.env.BBSPOS_BACKUP_RETENTION_DAYS || DEFAULT_RETENTION_DAYS,
  );

  if (!fs.existsSync(dbPath)) {
    throw new Error(`No existe la base: ${dbPath}`);
  }
  fs.mkdirSync(backupDir, { recursive: true });

  const target = path.join(backupDir, `bbspos-${localStamp(new Date())}.db`);
  if (fs.existsSync(target)) {
    throw new Error(`Ya existe el backup: ${target}`);
  }

  const prisma = new PrismaClient({
    datasources: { db: { url: toFileUrl(dbPath) } },
  });
  try {
    await prisma.$queryRawUnsafe("PRAGMA busy_timeout = 15000");
    await prisma.$queryRawUnsafe(`VACUUM INTO '${sqlLiteral(target)}'`);
  } finally {
    await prisma.$disconnect();
  }

  const stat = fs.statSync(target);
  if (stat.size === 0) {
    throw new Error(`El backup quedo vacio: ${target}`);
  }

  const check = await integrityCheck(target);
  if (check.integrity !== "ok") {
    throw new Error(`Integridad del backup invalida: ${check.integrity}`);
  }

  const cutoff = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
  const removed = [];
  for (const name of fs.readdirSync(backupDir)) {
    if (!FILE_PATTERN.test(name)) continue;
    const full = path.join(backupDir, name);
    const info = fs.statSync(full);
    if (info.mtimeMs < cutoff) {
      fs.unlinkSync(full);
      removed.push(name);
    }
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        at: new Date().toISOString(),
        source: dbPath,
        backup: target,
        bytes: stat.size,
        integrity: check.integrity,
        orders: check.orders,
        retentionDays,
        removed,
      },
      null,
      2,
    ),
  );
}

main().catch((error) => {
  console.error(`[backup-db] ERROR: ${error.message}`);
  process.exit(1);
});
