#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { resolveRuntimePaths } from "../../../scripts/lib/bbspos-paths.mjs";
import {
  CATALOG_TABLES,
  SNAPSHOT_FORMAT,
  SNAPSHOT_VERSION,
  assertCatalogIntegrity,
  assertSafeRelativePath,
  buildTablesSummary,
  dbPathFromUrl,
  loadEnv,
  readCatalogTables,
  readJsonFile,
  sha256File,
  toFileUrl,
} from "./lib/catalog-transfer.mjs";

function parseArgs(argv) {
  const out = { help: false };
  for (const arg of argv) {
    if (arg === "--help" || arg === "-h") out.help = true;
    else if (arg.startsWith("--bundle=")) out.bundle = arg.slice("--bundle=".length);
    else if (arg.startsWith("--db=")) out.db = arg.slice("--db=".length);
    else if (arg.startsWith("--public-dir=")) out.publicDir = arg.slice("--public-dir=".length);
    else if (!arg.startsWith("--") && !out.bundle) out.bundle = arg;
    else {
      console.error(`[verify-catalog-transfer] argumento desconocido: ${arg}`);
      process.exit(2);
    }
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
if (args.help || !args.bundle) {
  console.log(`Uso: node packages/db/scripts/verify-catalog-transfer.mjs --bundle=CARPETA [opciones]

Verifica que la base destino y la carpeta public coincidan con el manifiesto del bundle.

Opciones:
  --bundle=CARPETA      Bundle de catalogo exportado
  --db=RUTA             Base destino (por defecto DATABASE_URL o dataDir/bbspos.db)
  --public-dir=RUTA     Carpeta public de store (por defecto apps/store/public)
  --help                Esta ayuda`);
  process.exit(args.help ? 0 : 2);
}

const paths = resolveRuntimePaths();
loadEnv(paths);
const bundleDir = path.resolve(args.bundle);
const dbPath = path.resolve(args.db || dbPathFromUrl(process.env.DATABASE_URL, paths));
const publicDir = path.resolve(args.publicDir || path.join(paths.root, "apps", "store", "public"));

async function main() {
  const manifest = readJsonFile(path.join(bundleDir, "manifest.json"));
  const catalogPath = path.join(bundleDir, "catalog.json");
  const catalog = readJsonFile(catalogPath);
  if (manifest?.format !== SNAPSHOT_FORMAT || manifest?.formatVersion !== SNAPSHOT_VERSION) {
    throw new Error("Bundle con formato/version no reconocido.");
  }
  if (sha256File(catalogPath) !== manifest.catalogSha256) {
    throw new Error("catalog.json no coincide con catalogSha256 del manifiesto.");
  }
  assertCatalogIntegrity(catalog);
  const expected = buildTablesSummary(catalog);
  for (const table of CATALOG_TABLES) {
    if (Number(manifest.tables?.[table.name]?.count) !== expected[table.name].count) {
      throw new Error(`Manifiesto: conteo distinto en ${table.name}`);
    }
    if (manifest.tables?.[table.name]?.sha256 !== expected[table.name].sha256) {
      throw new Error(`Manifiesto: hash distinto en ${table.name}`);
    }
  }

  if (!fs.existsSync(dbPath)) throw new Error(`No existe la base destino: ${dbPath}`);
  const prisma = new PrismaClient({ datasources: { db: { url: toFileUrl(dbPath) } } });
  let actual;
  try {
    await prisma.$queryRawUnsafe("PRAGMA busy_timeout = 15000");
    actual = await readCatalogTables(prisma);
  } finally {
    await prisma.$disconnect();
  }
  const actualSummary = buildTablesSummary(actual);
  const differences = [];
  for (const table of CATALOG_TABLES) {
    if (actualSummary[table.name].count !== expected[table.name].count) {
      differences.push(
        `${table.name}: cantidad destino ${actualSummary[table.name].count} != origen ${expected[table.name].count}`,
      );
    } else if (actualSummary[table.name].sha256 !== expected[table.name].sha256) {
      differences.push(`${table.name}: hash destino != origen`);
    }
  }

  const mediaFiles = manifest.media?.files || [];
  let mediaOk = 0;
  for (const file of mediaFiles) {
    const rel = assertSafeRelativePath(file.path);
    const target = path.join(publicDir, rel.split("/").join(path.sep));
    if (!target.startsWith(publicDir + path.sep)) {
      differences.push(`Ruta multimedia fuera de public: ${rel}`);
      continue;
    }
    if (!fs.existsSync(target)) {
      differences.push(`Falta multimedia destino: ${rel}`);
      continue;
    }
    if (sha256File(target) !== file.sha256) {
      differences.push(`Multimedia distinta en destino: ${rel}`);
      continue;
    }
    mediaOk += 1;
  }

  const report = {
    ok: differences.length === 0,
    bundle: bundleDir,
    db: dbPath,
    catalogSha256: manifest.catalogSha256,
    tables: Object.fromEntries(
      CATALOG_TABLES.map((t) => [t.name, actualSummary[t.name].count]),
    ),
    mediaFiles: mediaFiles.length,
    mediaVerified: mediaOk,
    differences,
  };
  console.log(JSON.stringify(report, null, 2));
  if (differences.length > 0) process.exit(1);
}

main().catch((err) => {
  console.error(`[verify-catalog-transfer] ERROR: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
