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
  assertMediaReferences,
  buildMediaManifest,
  buildTablesSummary,
  createConsistentSnapshot,
  dbPathFromUrl,
  loadEnv,
  readCatalogTables,
  readJsonFile,
  readTableColumns,
  sha256File,
  sha256Text,
  toFileUrl,
  writeJsonAtomic,
} from "./lib/catalog-transfer.mjs";

function parseArgs(argv) {
  const out = { force: false, help: false };
  for (const arg of argv) {
    if (arg === "--help" || arg === "-h") out.help = true;
    else if (arg === "--force") out.force = true;
    else if (arg.startsWith("--out=")) out.out = arg.slice("--out=".length);
    else if (arg.startsWith("--db=")) out.db = arg.slice("--db=".length);
    else if (arg.startsWith("--public-dir=")) out.publicDir = arg.slice("--public-dir=".length);
    else if (!arg.startsWith("--") && !out.out) out.out = arg;
    else {
      console.error(`[catalog-export] argumento desconocido: ${arg}`);
      process.exit(2);
    }
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
if (args.help || !args.out) {
  console.log(`Uso: node packages/db/scripts/export-catalog.mjs --out=CARPETA [opciones]

Exporta solo catalogo y menu (sin usuarios, ventas ni configuracion operativa)
mas las imagenes y slideshow usados por la tienda. Genera un snapshot consistente
(VACUUM INTO) antes de leer.

Opciones:
  --out=CARPETA        Carpeta destino del bundle (manifest.json, catalog.json, media/)
  --db=RUTA            Base SQLite fuente (por defecto DATABASE_URL o dataDir/bbspos.db)
  --public-dir=RUTA    Carpeta public de store (por defecto apps/store/public)
  --force              Reemplaza --out si ya existe y no esta vacia
  --help               Esta ayuda`);
  process.exit(args.help ? 0 : 2);
}

const paths = resolveRuntimePaths();
loadEnv(paths);
const dbPath = path.resolve(args.db || dbPathFromUrl(process.env.DATABASE_URL, paths));
const publicDir = path.resolve(args.publicDir || path.join(paths.root, "apps", "store", "public"));
const outDir = path.resolve(args.out);
if (outDir === paths.root || outDir === path.dirname(outDir) || outDir === publicDir) {
  console.error(`[catalog-export] destino rechazado por seguridad: ${outDir}`);
  process.exit(2);
}

const stamp = Date.now();
const stagingDir = `${outDir}.tmp-${process.pid}-${stamp}`;
let snapshotPath = null;

async function main() {
  console.log(`[catalog-export] Fuente: ${dbPath}`);
  console.log(`[catalog-export] Multimedia: ${publicDir}`);
  console.log(`[catalog-export] Destino: ${outDir}`);

  snapshotPath = await createConsistentSnapshot(dbPath, "bbspos-catalog-src");
  const prisma = new PrismaClient({ datasources: { db: { url: toFileUrl(snapshotPath) } } });
  let tables;
  let columns;
  let media;
  let slideshow;
  try {
    await prisma.$queryRawUnsafe("PRAGMA busy_timeout = 15000");
    tables = await readCatalogTables(prisma);
    columns = {};
    for (const table of CATALOG_TABLES) {
      columns[table.name] = await readTableColumns(prisma, table.name);
    }
  } finally {
    await prisma.$disconnect();
  }

  assertCatalogIntegrity(tables);
  slideshow = readJsonFile(path.join(publicDir, "slideshow.json"));
  media = buildMediaManifest(publicDir);
  const mediaSet = new Set(media.files.map((f) => f.path));
  assertMediaReferences(tables, slideshow, mediaSet);

  const catalogText = JSON.stringify(tables, null, 2) + "\n";
  const catalogSha256 = sha256Text(catalogText);
  const tableSummary = buildTablesSummary(tables);
  const manifest = {
    format: SNAPSHOT_FORMAT,
    formatVersion: SNAPSHOT_VERSION,
    exportedAt: new Date().toISOString(),
    source: {
      databaseFile: path.basename(dbPath),
      publicDir: publicDir.replace(/\\/g, "/"),
    },
    schema: {
      tables: columns,
    },
    tables: tableSummary,
    catalogSha256,
    media,
  };

  if (fs.existsSync(outDir)) {
    const entries = fs.readdirSync(outDir);
    if (entries.length > 0 && !args.force) {
      throw new Error(`El destino ya existe y no esta vacio: ${outDir}. Usa --force para reemplazarlo.`);
    }
  }
  if (fs.existsSync(stagingDir)) fs.rmSync(stagingDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(stagingDir, "media"), { recursive: true });
  fs.writeFileSync(path.join(stagingDir, "catalog.json"), catalogText, "utf8");

  for (const file of media.files) {
    const src = path.join(publicDir, file.path.split("/").join(path.sep));
    const dest = path.join(stagingDir, "media", file.path.split("/").join(path.sep));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
    const actual = sha256File(dest);
    if (actual !== file.sha256) {
      throw new Error(`El archivo multimedia cambio durante la exportacion: ${file.path}`);
    }
  }

  writeJsonAtomic(path.join(stagingDir, "manifest.json"), manifest);

  if (fs.existsSync(outDir)) fs.rmSync(outDir, { recursive: true, force: true });
  fs.renameSync(stagingDir, outDir);

  const summary = {
    ok: true,
    outDir,
    exportedAt: manifest.exportedAt,
    catalogSha256,
    tables: Object.fromEntries(
      Object.entries(tableSummary).map(([name, info]) => [name, info.count]),
    ),
    mediaFiles: media.fileCount,
    mediaBytes: media.totalBytes,
  };
  console.log(JSON.stringify(summary, null, 2));
}

main()
  .catch((err) => {
    console.error(`[catalog-export] ERROR: ${err instanceof Error ? err.message : err}`);
    process.exitCode = 1;
  })
  .finally(() => {
    if (snapshotPath) fs.rmSync(snapshotPath, { force: true });
    if (fs.existsSync(stagingDir)) fs.rmSync(stagingDir, { recursive: true, force: true });
  });
