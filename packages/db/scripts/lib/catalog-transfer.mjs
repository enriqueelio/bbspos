import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { resolveRuntimePaths } from "../../../../scripts/lib/bbspos-paths.mjs";

export const SNAPSHOT_FORMAT = "bbspos-catalog-snapshot";
export const SNAPSHOT_VERSION = 1;

export const CATALOG_TABLES = [
  { name: "Category", delegate: "category", orderBy: "key" },
  { name: "AlitaSauce", delegate: "alitaSauce", orderBy: "id" },
  { name: "Size", delegate: "size", orderBy: "id" },
  { name: "BobaType", delegate: "bobaType", orderBy: "id" },
  { name: "Flavor", delegate: "flavor", orderBy: "id" },
  { name: "FlavorCategoryLink", delegate: "flavorCategoryLink", orderBy: "id" },
  { name: "Topping", delegate: "topping", orderBy: "id" },
  { name: "DrinkPrice", delegate: "drinkPrice", orderBy: "id" },
  { name: "MenuItem", delegate: "menuItem", orderBy: "id" },
  { name: "MenuItemOption", delegate: "menuItemOption", orderBy: "id" },
];

export const DELETE_ORDER = [
  "DrinkPrice",
  "FlavorCategoryLink",
  "MenuItemOption",
  "MenuItem",
  "Topping",
  "Size",
  "Flavor",
  "BobaType",
  "AlitaSauce",
  "Category",
];

export const INSERT_ORDER = [
  "Category",
  "AlitaSauce",
  "Size",
  "BobaType",
  "Flavor",
  "FlavorCategoryLink",
  "Topping",
  "DrinkPrice",
  "MenuItem",
  "MenuItemOption",
];

const TABLE_BY_NAME = new Map(CATALOG_TABLES.map((t) => [t.name, t]));
const DATE_FIELDS = new Set(["createdAt", "updatedAt"]);
const FLAVOR_CATEGORIES = new Set(["MILK", "WATER", "SPECIAL"]);
const BOBA_KINDS = new Set(["TAPIOCA", "POPPING"]);

export function loadEnv(paths = resolveRuntimePaths()) {
  const candidates = [
    paths.envFile,
    path.join(paths.root, ".env"),
    path.join(paths.root, "apps", "admin", ".env"),
    path.join(paths.root, "packages", "db", "prisma", ".env"),
  ];
  for (const filePath of candidates) {
    if (!fs.existsSync(filePath)) continue;
    const content = fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
      if (!match) continue;
      const key = match[1];
      if (Object.prototype.hasOwnProperty.call(process.env, key)) continue;
      let value = match[2].trim();
      if (
        value.length >= 2 &&
        ((value.startsWith('"') && value.endsWith('"')) ||
          (value.startsWith("'") && value.endsWith("'")))
      ) {
        value = value.slice(1, -1);
      }
      process.env[key] = value;
    }
  }
}

export function dbPathFromUrl(url, paths = resolveRuntimePaths()) {
  const fallback = path.join(paths.dataDir, "bbspos.db");
  if (!url) return fallback;
  if (!url.startsWith("file:")) throw new Error("DATABASE_URL no es SQLite.");
  let value = url.slice(5);
  if (value.startsWith("//")) value = value.slice(2);
  value = value.replace(/\//g, path.sep);
  if (!path.isAbsolute(value)) {
    value = path.resolve(path.join(paths.root, "packages", "db", "prisma"), value);
  }
  return path.resolve(value);
}

export function toFileUrl(filePath) {
  return `file:${filePath.replace(/\\/g, "/")}`;
}

export function sha256Buffer(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

export function sha256File(filePath) {
  return sha256Buffer(fs.readFileSync(filePath));
}

export function sha256Text(text) {
  return sha256Buffer(Buffer.from(text, "utf8"));
}

export function sqlLiteral(filePath) {
  return filePath.replace(/\\/g, "/").replace(/'/g, "''");
}

export function localStamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

export function writeJsonAtomic(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const temp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(value, null, 2) + "\n", "utf8");
  try {
    fs.renameSync(temp, filePath);
  } catch {
    fs.copyFileSync(temp, filePath);
    fs.rmSync(temp, { force: true });
  }
}

export function readJsonFile(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, ""));
}

export async function createConsistentSnapshot(dbPath, prefix = "bbspos-catalog-src") {
  if (!fs.existsSync(dbPath)) throw new Error(`No existe la base SQLite: ${dbPath}`);
  const tempPath = path.join(
    os.tmpdir(),
    `${prefix}-${process.pid}-${crypto.randomUUID()}.db`,
  );
  const prisma = new PrismaClient({ datasources: { db: { url: toFileUrl(dbPath) } } });
  try {
    await prisma.$queryRawUnsafe("PRAGMA busy_timeout = 15000");
    await prisma.$queryRawUnsafe(`VACUUM INTO '${sqlLiteral(tempPath)}'`);
  } finally {
    await prisma.$disconnect();
  }
  return tempPath;
}

export async function createTargetBackup(dbPath, backupDir, stamp = localStamp()) {
  fs.mkdirSync(backupDir, { recursive: true });
  let name = `pre-catalog-import-${stamp}.db`;
  let target = path.join(backupDir, name);
  let suffix = 1;
  while (fs.existsSync(target)) {
    name = `pre-catalog-import-${stamp}-${suffix}.db`;
    target = path.join(backupDir, name);
    suffix += 1;
  }
  const prisma = new PrismaClient({ datasources: { db: { url: toFileUrl(dbPath) } } });
  try {
    await prisma.$queryRawUnsafe("PRAGMA busy_timeout = 15000");
    await prisma.$queryRawUnsafe(`VACUUM INTO '${sqlLiteral(target)}'`);
  } finally {
    await prisma.$disconnect();
  }
  return target;
}

export async function readCatalogTables(db) {
  const tables = {};
  for (const table of CATALOG_TABLES) {
    tables[table.name] = await db[table.delegate].findMany({
      orderBy: { [table.orderBy]: "asc" },
    });
  }
  return tables;
}

export async function readTableColumns(db, tableName) {
  const rows = await db.$queryRawUnsafe(`PRAGMA table_info("${tableName}")`);
  return rows.map((r) => String(r.name));
}

export async function readTargetCounts(db) {
  const counts = {};
  for (const table of CATALOG_TABLES) {
    const rows = await db.$queryRawUnsafe(`SELECT COUNT(*) AS c FROM "${table.name}"`);
    counts[table.name] = Number(rows[0]?.c ?? 0);
  }
  return counts;
}

function fail(message) {
  throw new Error(message);
}

function assertUnique(rows, keyFn, label) {
  const seen = new Set();
  for (const row of rows) {
    const key = keyFn(row);
    if (seen.has(key)) fail(`${label}: valor duplicado ${JSON.stringify(key)}`);
    seen.add(key);
  }
}

function assertRefs(rows, field, validSet, label) {
  for (const row of rows) {
    if (!validSet.has(row[field])) {
      fail(`${label}: referencia inexistente ${field}=${JSON.stringify(row[field])}`);
    }
  }
}

export function assertCatalogIntegrity(tables) {
  for (const table of CATALOG_TABLES) {
    if (!Array.isArray(tables[table.name])) fail(`Falta la tabla ${table.name} en catalog.json`);
  }

  assertUnique(tables.Category, (r) => r.key, "Category.key");
  assertUnique(tables.Category, (r) => r.slug, "Category.slug");
  assertUnique(tables.AlitaSauce, (r) => r.name, "AlitaSauce.name");
  assertUnique(tables.Size, (r) => r.name, "Size.name");
  assertUnique(tables.BobaType, (r) => r.name, "BobaType.name");
  assertUnique(tables.Flavor, (r) => r.name, "Flavor.name");
  assertUnique(tables.Topping, (r) => r.name, "Topping.name");
  assertUnique(tables.MenuItemOption, (r) => `${r.menuItemId}\u0000${r.name}`, "MenuItemOption.menuItemId+name");
  assertUnique(tables.DrinkPrice, (r) => `${r.category}\u0000${r.sizeId}\u0000${r.bobaTypeId}`, "DrinkPrice.category+sizeId+bobaTypeId");

  const categoryKeys = new Set(tables.Category.map((r) => r.key));
  const sizeIds = new Set(tables.Size.map((r) => r.id));
  const bobaIds = new Set(tables.BobaType.map((r) => r.id));
  const flavorIds = new Set(tables.Flavor.map((r) => r.id));
  const menuItemIds = new Set(tables.MenuItem.map((r) => r.id));

  for (const row of tables.MenuItem) {
    if (!categoryKeys.has(row.category)) {
      fail(`MenuItem.category inexistente: ${JSON.stringify(row.category)} (${row.name})`);
    }
  }
  for (const row of tables.FlavorCategoryLink) {
    if (!flavorIds.has(row.flavorId)) fail(`FlavorCategoryLink.flavorId inexistente: ${row.flavorId}`);
    if (!FLAVOR_CATEGORIES.has(row.category)) fail(`FlavorCategoryLink.category invalida: ${row.category}`);
  }
  for (const row of tables.BobaType) {
    if (!BOBA_KINDS.has(row.kind)) fail(`BobaType.kind invalida: ${row.kind}`);
  }
  for (const row of tables.DrinkPrice) {
    if (!sizeIds.has(row.sizeId)) fail(`DrinkPrice.sizeId inexistente: ${row.sizeId}`);
    if (!bobaIds.has(row.bobaTypeId)) fail(`DrinkPrice.bobaTypeId inexistente: ${row.bobaTypeId}`);
    if (!FLAVOR_CATEGORIES.has(row.category)) fail(`DrinkPrice.category invalida: ${row.category}`);
  }
  for (const row of tables.MenuItemOption) {
    if (!menuItemIds.has(row.menuItemId)) fail(`MenuItemOption.menuItemId inexistente: ${row.menuItemId}`);
  }
}

export function buildTablesSummary(tables) {
  const summary = {};
  for (const table of CATALOG_TABLES) {
    const rows = tables[table.name];
    summary[table.name] = {
      count: rows.length,
      sha256: sha256Text(JSON.stringify(rows)),
    };
  }
  return summary;
}

export function listMediaFiles(publicDir) {
  const files = [];
  const slideshow = path.join(publicDir, "slideshow.json");
  if (!fs.existsSync(slideshow)) fail(`No existe ${slideshow}`);
  files.push({ rel: "slideshow.json", abs: slideshow });
  const imagesDir = path.join(publicDir, "images");
  if (!fs.existsSync(imagesDir)) fail(`No existe ${imagesDir}`);
  const walk = (dir, relBase) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, entry.name);
      const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(abs, rel);
      else if (entry.isFile()) files.push({ rel, abs });
    }
  };
  walk(imagesDir, "images");
  files.sort((a, b) => a.rel.localeCompare(b.rel));
  return files;
}

export function buildMediaManifest(publicDir) {
  const files = listMediaFiles(publicDir).map((file) => ({
    path: file.rel,
    bytes: fs.statSync(file.abs).size,
    sha256: sha256File(file.abs),
  }));
  return {
    fileCount: files.length,
    totalBytes: files.reduce((sum, f) => sum + f.bytes, 0),
    files,
  };
}

function normalizeLocalAsset(url) {
  if (typeof url !== "string" || !url.trim()) return null;
  const value = url.trim();
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) || value.startsWith("//") || value.startsWith("data:")) {
    return null;
  }
  const clean = value.split(/[?#]/)[0].replace(/^\/+/, "");
  if (!clean) return null;
  return clean.replace(/\\/g, "/");
}

export function assertMediaReferences(tables, slideshow, mediaRelSet) {
  for (const table of CATALOG_TABLES) {
    for (const row of tables[table.name]) {
      if (!("imageUrl" in row)) continue;
      const rel = normalizeLocalAsset(row.imageUrl);
      if (!rel) continue;
      const inBundle = rel.startsWith("images/")
        ? mediaRelSet.has(rel)
        : mediaRelSet.has(`images/${rel}`);
      if (!inBundle) {
        fail(`${table.name}.imageUrl apunta a un archivo ausente del bundle: ${row.imageUrl}`);
      }
    }
  }
  const images = Array.isArray(slideshow?.images) ? slideshow.images : [];
  for (const item of images) {
    const rel = normalizeLocalAsset(item?.src);
    if (!rel) continue;
    const inBundle = rel.startsWith("images/")
      ? mediaRelSet.has(rel)
      : mediaRelSet.has(`images/${rel}`);
    if (!inBundle) fail(`slideshow.json apunta a un archivo ausente del bundle: ${item?.src}`);
  }
}

export function assertSafeRelativePath(rel) {
  const normalized = String(rel).replace(/\\/g, "/");
  if (
    !normalized ||
    normalized.startsWith("/") ||
    /^[a-zA-Z]:/.test(normalized) ||
    normalized.split("/").some((part) => part === ".." || part === "")
  ) {
    fail(`Ruta de medio invalida en el manifiesto: ${rel}`);
  }
  return normalized;
}

export function preparePrismaRows(tableName, rows) {
  return rows.map((row) => {
    const out = {};
    for (const [key, value] of Object.entries(row)) {
      if (DATE_FIELDS.has(key) && value != null) out[key] = new Date(value);
      else out[key] = value;
    }
    return out;
  });
}

export async function insertRowsChunked(db, tableName, rows) {
  if (rows.length === 0) return;
  const table = TABLE_BY_NAME.get(tableName);
  if (!table) fail(`Tabla de catalogo desconocida: ${tableName}`);
  const data = preparePrismaRows(tableName, rows);
  const columnsPerRow = Math.max(1, Object.keys(data[0] || {}).length);
  const chunkSize = Math.max(10, Math.floor(400 / columnsPerRow));
  for (let i = 0; i < data.length; i += chunkSize) {
    await db[table.delegate].createMany({ data: data.slice(i, i + chunkSize) });
  }
}

export async function deleteCatalogRows(db) {
  for (const tableName of DELETE_ORDER) {
    const table = TABLE_BY_NAME.get(tableName);
    await db[table.delegate].deleteMany();
  }
}

export function copyDirContents(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  fs.cpSync(src, dest, { recursive: true });
}
