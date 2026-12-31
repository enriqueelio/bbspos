import fs from "node:fs";
import os from "node:os";
import path from "node:path";

function findProjectRoot(start: string): string {
  let dir = path.resolve(start);
  while (dir !== path.dirname(dir)) {
    if (
      fs.existsSync(path.join(dir, "pnpm-workspace.yaml")) &&
      fs.existsSync(path.join(dir, "server.config.json"))
    ) {
      return dir;
    }
    dir = path.dirname(dir);
  }
  if (
    fs.existsSync(path.join(dir, "pnpm-workspace.yaml")) &&
    fs.existsSync(path.join(dir, "server.config.json"))
  ) {
    return dir;
  }
  return path.resolve(start);
}

export const PROJECT_ROOT = findProjectRoot(
  process.env.BBSPOS_PROJECT_ROOT?.trim() || process.cwd(),
);

export function resolveDataDir(): string {
  const configured = process.env.BBSPOS_DATA_DIR?.trim();
  if (configured) return path.resolve(configured);
  if (process.platform === "win32") return path.resolve("C:/bbspos-data");
  return path.join(os.tmpdir(), "bbspos-data");
}

export function resolveConfigDir(): string {
  const configured = process.env.BBSPOS_CONFIG_DIR?.trim();
  return configured ? path.resolve(configured) : path.join(resolveDataDir(), "config");
}

export function resolveLogDir(): string {
  const configured = process.env.BBSPOS_LOG_DIR?.trim();
  return configured ? path.resolve(configured) : path.join(resolveDataDir(), "logs");
}

export function resolveWorkerStateDir(): string {
  const configured = process.env.BBSPOS_WORKER_STATE_DIR?.trim();
  return configured
    ? path.resolve(configured)
    : path.join(resolveDataDir(), "run", "workers");
}

export function resolveBackupDir(): string {
  const configured = process.env.BBSPOS_BACKUP_DIR?.trim();
  return configured ? path.resolve(configured) : path.join(resolveDataDir(), "backups");
}

export function loadEnvFile(filePath: string): boolean {
  if (!fs.existsSync(filePath)) return false;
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
      const quote = value[0];
      value = value.slice(1, -1);
      if (quote === '"') {
        value = value
          .replace(/\\n/g, "\n")
          .replace(/\\r/g, "\r")
          .replace(/\\t/g, "\t")
          .replace(/\\"/g, '"')
          .replace(/\\\\/g, "\\");
      }
    }
    process.env[key] = value;
  }
  return true;
}

export function loadWorkerEnv(): string[] {
  const explicit = process.env.BBSPOS_ENV_FILE?.trim();
  if (explicit) {
    const filePath = path.resolve(explicit);
    if (!fs.existsSync(filePath)) {
      throw new Error(`BBSPOS_ENV_FILE no existe: ${filePath}`);
    }
    loadEnvFile(filePath);
    return [filePath];
  }

  const candidates = [
    path.join(resolveConfigDir(), "bbspos.env"),
    path.join(PROJECT_ROOT, ".env"),
    path.join(PROJECT_ROOT, "apps", "admin", ".env"),
    path.join(PROJECT_ROOT, "packages", "db", "prisma", ".env"),
  ];
  const loaded: string[] = [];
  for (const filePath of candidates) {
    if (loadEnvFile(filePath)) loaded.push(filePath);
  }
  return loaded;
}
