import fs, { constants } from "node:fs";
import { copyFile, mkdir, readdir, stat } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type {
  BackupRow,
  FolderEntry,
  FolderListing,
  PendingRestore,
} from "./database-types";

const execFileAsync = promisify(execFile);

const BACKUP_NAME = /^bbspos-\d{8}-\d{6}\.db$/;

const DATE_FORMATTER = new Intl.DateTimeFormat("es-BO", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "America/La_Paz",
});

export interface DataPaths {
  root: string;
  dbPath: string;
  dataDir: string;
  backupDir: string;
  requestPath: string;
}

export interface BackupCopyResult {
  backupPath: string;
  backupName: string;
  bytes: number;
  extraPath: string | null;
}

export function formatDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return DATE_FORMATTER.format(date);
}

function findRoot(): string {
  let dir = process.cwd();
  for (let i = 0; i < 8; i += 1) {
    const isRoot =
      fs.existsSync(path.join(dir, "server.config.json")) &&
      fs.existsSync(path.join(dir, "scripts", "backup-db.bat"));
    if (isRoot) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error("No se encontró la raíz del proyecto bbspos.");
}

export function getDataPaths(): DataPaths {
  const url = process.env.DATABASE_URL;
  if (!url?.startsWith("file:")) {
    throw new Error("DATABASE_URL no está configurada como SQLite.");
  }
  let raw = url.slice(5);
  if (raw.startsWith("//")) raw = raw.slice(2);
  const dbPath = path.resolve(raw);
  const dataDir = path.dirname(dbPath);
  let configuredBackupDir: string | null = null;
  const configDir = process.env.BBSPOS_CONFIG_DIR?.trim()
    ? path.resolve(process.env.BBSPOS_CONFIG_DIR)
    : path.join(dataDir, "config");
  const configPath = process.env.BBSPOS_BACKUP_CONFIG?.trim()
    ? path.resolve(process.env.BBSPOS_BACKUP_CONFIG)
    : path.join(configDir, "backup.json");
  try {
    const raw = JSON.parse(
      fs.readFileSync(configPath, "utf8").replace(/^\uFEFF/, ""),
    ) as { dir?: unknown };
    if (typeof raw.dir === "string" && path.isAbsolute(raw.dir)) {
      configuredBackupDir = path.resolve(raw.dir);
    }
  } catch {
    configuredBackupDir = null;
  }
  const backupDir = process.env.BBSPOS_BACKUP_DIR
    ? path.resolve(process.env.BBSPOS_BACKUP_DIR)
    : (configuredBackupDir ?? path.join(dataDir, "backups"));
  return {
    root: findRoot(),
    dbPath,
    dataDir,
    backupDir,
    requestPath: path.join(dataDir, "restore-request.json"),
  };
}

export function isValidBackupName(name: string): boolean {
  return BACKUP_NAME.test(name);
}

export function resolveBackupPath(name: string): string {
  const { backupDir } = getDataPaths();
  if (!isValidBackupName(name)) {
    throw new Error("El nombre del backup no es válido.");
  }
  const full = path.resolve(backupDir, name);
  if (path.dirname(full).toLowerCase() !== path.resolve(backupDir).toLowerCase()) {
    throw new Error("El backup está fuera de la carpeta permitida.");
  }
  if (!fs.existsSync(full)) {
    throw new Error("El backup ya no existe.");
  }
  return full;
}

export function listBackups(): BackupRow[] {
  const { backupDir } = getDataPaths();
  if (!fs.existsSync(backupDir)) return [];

  return fs
    .readdirSync(backupDir)
    .filter((name) => isValidBackupName(name))
    .map((name) => {
      const full = path.join(backupDir, name);
      const info = fs.statSync(full);
      return {
        name,
        sizeBytes: info.size,
        modifiedAt: info.mtime.toISOString(),
        displayModifiedAt: formatDateTime(info.mtime.toISOString()),
      };
    })
    .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
}

async function listDrives(): Promise<string[]> {
  const drives: string[] = [];
  for (let code = 65; code <= 90; code += 1) {
    const root = `${String.fromCharCode(code)}:\\`;
    try {
      const info = await stat(root);
      if (info.isDirectory()) drives.push(root);
    } catch {
      // La unidad no existe o no está accesible.
    }
  }
  return drives;
}

export async function listFolder(requested?: string): Promise<FolderListing> {
  const paths = getDataPaths();
  const requestedPath = requested?.trim();
  if (requestedPath && !path.isAbsolute(requestedPath)) {
    throw new Error("La ruta debe ser absoluta.");
  }

  let current = requestedPath ? path.resolve(requestedPath) : paths.backupDir;
  let warning: string | undefined;

  const info = await stat(current).catch(() => null);
  if (!info?.isDirectory()) {
    if (!requestedPath) {
      throw new Error(`No existe la carpeta de backups: ${current}`);
    }
    warning = `No se pudo abrir ${current}. Se muestra ${paths.backupDir}.`;
    current = paths.backupDir;
  }

  const entries = await readdir(current, { withFileTypes: true }).catch(
    (error: NodeJS.ErrnoException) => {
      throw new Error(`No se pudo leer ${current}: ${error.message}`);
    },
  );

  const directories: FolderEntry[] = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => ({
      name: entry.name,
      path: path.join(current, entry.name),
    }))
    .sort((a, b) =>
      a.name.localeCompare(b.name, "es", { sensitivity: "base" }),
    );

  const parentPath = path.dirname(current);
  return {
    path: current,
    parent: parentPath === current ? null : parentPath,
    directories,
    drives: await listDrives(),
    ...(warning ? { warning } : {}),
  };
}

export function getBackupSuggestions(): string[] {
  const paths = getDataPaths();
  const candidates = [
    paths.backupDir,
    path.join(paths.dataDir, "historico"),
    path.join(os.homedir(), "Documents", "BBSPOS Backups"),
  ];
  return Array.from(new Set(candidates.map((dir) => path.resolve(dir))));
}

function sameDirectory(a: string, b: string): boolean {
  const left = path.resolve(a);
  const right = path.resolve(b);
  return process.platform === "win32"
    ? left.toLowerCase() === right.toLowerCase()
    : left === right;
}

async function copyWithUniqueName(
  source: string,
  destinationDir: string,
  name: string,
): Promise<string> {
  const extension = path.extname(name);
  const stem = path.basename(name, extension);
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const candidate = path.join(
      destinationDir,
      attempt === 0 ? name : `${stem}-${attempt}${extension}`,
    );
    try {
      await copyFile(source, candidate, constants.COPYFILE_EXCL);
      return candidate;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
  throw new Error(
    "No se pudo guardar la copia: hay demasiados archivos con el mismo nombre.",
  );
}

function parseBackupOutput(text: string): Record<string, unknown> {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end === -1 || end < start) {
    throw new Error("El backup no devolvió una respuesta válida.");
  }
  return JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
}

export async function createBackupCopy(
  destination?: string,
): Promise<BackupCopyResult> {
  const paths = getDataPaths();
  const requested = destination?.trim();
  if (requested && !path.isAbsolute(requested)) {
    throw new Error(
      "La carpeta debe ser una ruta absoluta, por ejemplo C:\\Backups.",
    );
  }

  const targetDir = requested ? path.resolve(requested) : paths.backupDir;
  if (requested && !sameDirectory(targetDir, paths.backupDir)) {
    const existing = await stat(targetDir).catch(() => null);
    if (existing && !existing.isDirectory()) {
      throw new Error("La ruta indicada es un archivo, no una carpeta.");
    }
    await mkdir(targetDir, { recursive: true });
  }

  const { stdout } = await execFileAsync(
    process.execPath,
    [path.join(paths.root, "packages", "db", "scripts", "backup-db.mjs")],
    {
      cwd: paths.root,
      env: { ...process.env, BBSPOS_BACKUP_DIR: paths.backupDir },
      timeout: 120_000,
      maxBuffer: 10 * 1024 * 1024,
      windowsHide: true,
    },
  );

  const result = parseBackupOutput(stdout);
  const backupPath = String(result.backup ?? "");
  if (!backupPath) {
    throw new Error("No se pudo determinar el archivo de backup creado.");
  }
  const bytes = Number(result.bytes ?? 0);

  let extraPath: string | null = null;
  if (!sameDirectory(targetDir, paths.backupDir)) {
    extraPath = await copyWithUniqueName(
      backupPath,
      targetDir,
      path.basename(backupPath),
    );
  }

  return {
    backupPath,
    backupName: path.basename(backupPath),
    bytes,
    extraPath,
  };
}

export function readPendingRestore(): PendingRestore | null {
  const { requestPath, backupDir } = getDataPaths();
  if (!fs.existsSync(requestPath)) return null;

  try {
    const parsed = JSON.parse(fs.readFileSync(requestPath, "utf8")) as {
      name?: unknown;
      requestedBy?: unknown;
      at?: unknown;
    };
    if (typeof parsed.name !== "string" || !isValidBackupName(parsed.name)) {
      return null;
    }
    const requestedAt =
      typeof parsed.at === "string" && !Number.isNaN(Date.parse(parsed.at))
        ? parsed.at
        : new Date().toISOString();
    return {
      name: parsed.name,
      requestedBy:
        typeof parsed.requestedBy === "string"
          ? parsed.requestedBy
          : "Desconocido",
      requestedAt,
      displayRequestedAt: formatDateTime(requestedAt),
      exists: fs.existsSync(path.join(backupDir, parsed.name)),
    };
  } catch {
    return null;
  }
}
