#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { resolveRuntimePaths } from "../../../scripts/lib/bbspos-paths.mjs";
import {
  CATALOG_TABLES,
  INSERT_ORDER,
  SNAPSHOT_FORMAT,
  SNAPSHOT_VERSION,
  assertCatalogIntegrity,
  assertMediaReferences,
  assertSafeRelativePath,
  buildTablesSummary,
  createTargetBackup,
  dbPathFromUrl,
  deleteCatalogRows,
  insertRowsChunked,
  loadEnv,
  localStamp,
  readJsonFile,
  readTableColumns,
  readTargetCounts,
  sha256File,
  sha256Text,
  toFileUrl,
  writeJsonAtomic,
} from "./lib/catalog-transfer.mjs";

function parseArgs(argv) {
  const out = { replace: false, help: false };
  for (const arg of argv) {
    if (arg === "--help" || arg === "-h") out.help = true;
    else if (arg === "--replace") out.replace = true;
    else if (arg.startsWith("--bundle=")) out.bundle = arg.slice("--bundle=".length);
    else if (arg.startsWith("--db=")) out.db = arg.slice("--db=".length);
    else if (arg.startsWith("--public-dir=")) out.publicDir = arg.slice("--public-dir=".length);
    else if (arg.startsWith("--backup-dir=")) out.backupDir = arg.slice("--backup-dir=".length);
    else if (arg.startsWith("--confirm-replace=")) out.confirmReplace = arg.slice("--confirm-replace=".length);
    else if (!arg.startsWith("--") && !out.bundle) out.bundle = arg;
    else {
      console.error(`[catalog-import] argumento desconocido: ${arg}`);
      process.exit(2);
    }
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
if (args.help || !args.bundle) {
  console.log(`Uso: node packages/db/scripts/import-catalog.mjs --bundle=CARPETA [opciones]

Importa un bundle generado por export-catalog.mjs a una base ya migrada.
Bloquea una segunda importacion si el catalogo destino ya tiene datos.
Para reemplazar un catalogo existente exige --replace y --confirm-replace=REEMPLAZAR
(crea un backup previo de la base y de las imagenes que cambien).

Opciones:
  --bundle=CARPETA          Carpeta del bundle (manifest.json, catalog.json, media/)
  --db=RUTA                 Base SQLite destino (por defecto DATABASE_URL o dataDir/bbspos.db)
  --public-dir=RUTA         Carpeta public de store (por defecto apps/store/public)
  --backup-dir=RUTA         Carpeta para backups previos (por defecto configuracion de backup)
  --replace                 Permite reemplazar catalogo existente (con confirmacion)
  --confirm-replace=TEXTO   Debe ser exactamente REEMPLAZAR
  --help                    Esta ayuda`);
  process.exit(args.help ? 0 : 2);
}

const paths = resolveRuntimePaths();
loadEnv(paths);
const bundleDir = path.resolve(args.bundle);
const dbPath = path.resolve(args.db || dbPathFromUrl(process.env.DATABASE_URL, paths));
const publicDir = path.resolve(args.publicDir || path.join(paths.root, "apps", "store", "public"));
const backupRoot = path.resolve(args.backupDir || paths.backupDir);
const statePath = path.join(path.dirname(dbPath), "state", "catalog-import-state.json");
const stamp = localStamp();
let stagingRoot = null;

function fail(message) {
  throw new Error(message);
}

function loadBundle() {
  const manifestPath = path.join(bundleDir, "manifest.json");
  const catalogPath = path.join(bundleDir, "catalog.json");
  if (!fs.existsSync(manifestPath)) fail(`No existe ${manifestPath}`);
  if (!fs.existsSync(catalogPath)) fail(`No existe ${catalogPath}`);
  const manifest = readJsonFile(manifestPath);
  if (manifest?.format !== SNAPSHOT_FORMAT) fail("El manifiesto no corresponde a un snapshot de catalogo BBSPOS.");
  if (manifest?.formatVersion !== SNAPSHOT_VERSION) {
    fail(`Version de snapshot no soportada: ${manifest?.formatVersion}`);
  }
  const catalogText = fs.readFileSync(catalogPath, "utf8");
  const catalogHash = sha256Text(catalogText);
  if (catalogHash !== manifest.catalogSha256) {
    fail("catalog.json no coincide con catalogSha256 del manifiesto.");
  }
  let tables;
  try {
    tables = JSON.parse(catalogText);
  } catch (err) {
    fail(`catalog.json invalido: ${err instanceof Error ? err.message : err}`);
  }
  const known = new Set(CATALOG_TABLES.map((t) => t.name));
  for (const key of Object.keys(tables || {})) {
    if (!known.has(key)) fail(`Tabla no permitida en el snapshot: ${key}`);
  }
  for (const table of CATALOG_TABLES) {
    if (!Array.isArray(tables?.[table.name])) fail(`Falta la tabla ${table.name} en catalog.json`);
  }
  assertCatalogIntegrity(tables);
  const summary = buildTablesSummary(tables);
  for (const table of CATALOG_TABLES) {
    const expected = manifest.tables?.[table.name];
    if (!expected) fail(`El manifiesto no declara la tabla ${table.name}`);
    if (Number(expected.count) !== summary[table.name].count) {
      fail(`Conteo de ${table.name} no coincide: manifiesto ${expected.count}, catalogo ${summary[table.name].count}`);
    }
    if (expected.sha256 !== summary[table.name].sha256) {
      fail(`Hash de ${table.name} no coincide con el manifiesto.`);
    }
  }
  const columns = manifest.schema?.tables || {};
  for (const table of CATALOG_TABLES) {
    const cols = columns[table.name];
    if (!Array.isArray(cols) || cols.length === 0) fail(`El manifiesto no declara columnas de ${table.name}`);
    const colSet = new Set(cols);
    for (const row of tables[table.name]) {
      const keys = Object.keys(row);
      if (keys.length !== colSet.size || keys.some((k) => !colSet.has(k))) {
        fail(`${table.name}: las columnas de una fila no coinciden con el manifiesto.`);
      }
    }
  }

  const files = manifest.media?.files;
  if (!Array.isArray(files) || files.length === 0) fail("El manifiesto no contiene archivos multimedia.");
  if (Number(manifest.media.fileCount) !== files.length) fail("media.fileCount no coincide con la lista.");
  const mediaRoot = path.join(bundleDir, "media");
  const mediaRelSet = new Set();
  let totalBytes = 0;
  for (const file of files) {
    const rel = assertSafeRelativePath(file.path);
    if (mediaRelSet.has(rel)) fail(`Archivo multimedia duplicado en manifiesto: ${rel}`);
    mediaRelSet.add(rel);
    const src = path.join(mediaRoot, rel.split("/").join(path.sep));
    if (!src.startsWith(mediaRoot + path.sep)) fail(`Ruta multimedia fuera del bundle: ${rel}`);
    if (!fs.existsSync(src)) fail(`Falta el archivo multimedia: ${rel}`);
    const stat = fs.statSync(src);
    if (!stat.isFile()) fail(`No es un archivo multimedia: ${rel}`);
    if (Number(file.bytes) !== stat.size) fail(`Tamano incorrecto para ${rel}`);
    if (sha256File(src) !== file.sha256) fail(`Hash incorrecto para ${rel}`);
    totalBytes += stat.size;
  }
  if (Number(manifest.media.totalBytes) !== totalBytes) fail("media.totalBytes no coincide.");
  if (!mediaRelSet.has("slideshow.json")) fail("El bundle no incluye slideshow.json.");
  const slideshow = readJsonFile(path.join(mediaRoot, "slideshow.json"));
  assertMediaReferences(tables, slideshow, mediaRelSet);

  return { manifest, tables, files, mediaRelSet };
}

async function main() {
  const bundle = loadBundle();
  if (!fs.existsSync(dbPath)) fail(`No existe la base destino: ${dbPath}`);
  const targetStaging = path.join(
    publicDir,
    `.catalog-import-${stamp}-${process.pid}`,
  );

  const prisma = new PrismaClient({ datasources: { db: { url: toFileUrl(dbPath) } } });
  let preImportBackup = null;
  let mediaBackupDir = null;
  let dbCommitted = false;
  try {
    await prisma.$queryRawUnsafe("PRAGMA busy_timeout = 15000");
    for (const table of CATALOG_TABLES) {
      const targetCols = new Set(await readTableColumns(prisma, table.name));
      const manifestCols = bundle.manifest.schema.tables[table.name];
      for (const col of manifestCols) {
        if (!targetCols.has(col)) {
          fail(`La base destino no tiene la columna ${table.name}.${col}. Aplica migraciones antes de importar.`);
        }
      }
      for (const row of bundle.tables[table.name]) {
        for (const key of Object.keys(row)) {
          if (!targetCols.has(key)) fail(`Columna desconocida ${table.name}.${key}`);
        }
      }
    }

    const counts = await readTargetCounts(prisma);
    const nonCategoryTotal = Object.entries(counts)
      .filter(([name]) => name !== "Category")
      .reduce((sum, [, count]) => sum + count, 0);
    if (nonCategoryTotal > 0) {
      if (!args.replace) {
        fail(
          `El catalogo destino ya tiene datos (${JSON.stringify(counts)}). ` +
            "Se bloquea una segunda importacion; usa --replace --confirm-replace=REEMPLAZAR con backup.",
        );
      }
      if (args.confirmReplace !== "REEMPLAZAR") {
        fail("Para reemplazar un catalogo existente debes pasar --confirm-replace=REEMPLAZAR.");
      }
      preImportBackup = await createTargetBackup(dbPath, backupRoot, stamp);
      console.log(`[catalog-import] Backup previo de la base: ${preImportBackup}`);
    } else if (counts.Category > 0) {
      console.log(`[catalog-import] Se reemplazaran ${counts.Category} categorias base de las migraciones.`);
    }

    fs.mkdirSync(targetStaging, { recursive: true });
    stagingRoot = targetStaging;
    const mediaRoot = path.join(bundleDir, "media");
    for (const file of bundle.files) {
      const rel = assertSafeRelativePath(file.path);
      const src = path.join(mediaRoot, rel.split("/").join(path.sep));
      const staged = path.join(targetStaging, rel.split("/").join(path.sep));
      fs.mkdirSync(path.dirname(staged), { recursive: true });
      fs.copyFileSync(src, staged);
      if (sha256File(staged) !== file.sha256) fail(`La copia temporal multimedia no coincide: ${rel}`);
    }

    await prisma.$transaction(
      async (tx) => {
        await deleteCatalogRows(tx);
        for (const tableName of INSERT_ORDER) {
          await insertRowsChunked(tx, tableName, bundle.tables[tableName]);
        }
        for (const table of CATALOG_TABLES) {
          const rows = await tx.$queryRawUnsafe(`SELECT COUNT(*) AS c FROM "${table.name}"`);
          const actual = Number(rows[0]?.c ?? 0);
          if (actual !== bundle.tables[table.name].length) {
            fail(`Verificacion transaccional fallo en ${table.name}: ${actual} != ${bundle.tables[table.name].length}`);
          }
        }
      },
      { timeout: 90_000, maxWait: 15_000 },
    );
    dbCommitted = true;

    const applied = [];
    const overwritten = [];
    const created = [];
    const toApply = [];
    for (const file of bundle.files) {
      const rel = assertSafeRelativePath(file.path);
      const finalPath = path.join(publicDir, rel.split("/").join(path.sep));
      if (!finalPath.startsWith(publicDir + path.sep)) fail(`Ruta final fuera de public: ${rel}`);
      if (fs.existsSync(finalPath)) {
        if (sha256File(finalPath) === file.sha256) continue;
        overwritten.push({ rel, finalPath, expected: file.sha256 });
      } else {
        created.push({ rel, finalPath, expected: file.sha256 });
      }
      toApply.push({ rel, finalPath, expected: file.sha256 });
    }

    if (overwritten.length > 0) {
      mediaBackupDir = path.join(backupRoot, `media-pre-catalog-import-${stamp}`);
      for (const item of overwritten) {
        const backupPath = path.join(mediaBackupDir, item.rel.split("/").join(path.sep));
        fs.mkdirSync(path.dirname(backupPath), { recursive: true });
        fs.copyFileSync(item.finalPath, backupPath);
        item.backupPath = backupPath;
      }
    }

    try {
      for (const item of toApply) {
        const staged = path.join(targetStaging, item.rel.split("/").join(path.sep));
        fs.mkdirSync(path.dirname(item.finalPath), { recursive: true });
        fs.copyFileSync(staged, item.finalPath);
        if (sha256File(item.finalPath) !== item.expected) {
          fail(`El archivo aplicado no coincide con el manifiesto: ${item.rel}`);
        }
        applied.push(item.rel);
      }
    } catch (err) {
      for (const item of overwritten) {
        if (item.backupPath && fs.existsSync(item.backupPath)) {
          try {
            fs.copyFileSync(item.backupPath, item.finalPath);
          } catch {
            void 0;
          }
        }
      }
      for (const item of created) {
        fs.rmSync(item.finalPath, { force: true });
      }
      throw new Error(
        `Fallo aplicando multimedia tras importar la base: ${err instanceof Error ? err.message : err}. ` +
          "La base quedo importada; revisa el backup previo si necesitas revertir.",
      );
    }

    const summary = {
      ok: true,
      importedAt: new Date().toISOString(),
      bundle: bundleDir,
      exportedAt: bundle.manifest.exportedAt,
      catalogSha256: bundle.manifest.catalogSha256,
      tables: Object.fromEntries(
        CATALOG_TABLES.map((t) => [t.name, bundle.tables[t.name].length]),
      ),
      mediaFilesApplied: applied.length,
      mediaFilesUnchanged: bundle.files.length - applied.length,
      preImportBackup,
      mediaBackupDir: overwritten.length > 0 ? mediaBackupDir : null,
      replacedExistingCatalog: nonCategoryTotal > 0,
    };
    writeJsonAtomic(statePath, summary);
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    await prisma.$disconnect();
    if (stagingRoot) fs.rmSync(stagingRoot, { recursive: true, force: true });
    if (!dbCommitted && fs.existsSync(targetStaging)) {
      fs.rmSync(targetStaging, { recursive: true, force: true });
    }
  }
}

main().catch((err) => {
  console.error(`[catalog-import] ERROR: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
