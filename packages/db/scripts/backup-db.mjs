#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { resolveRuntimePaths } from "../../../scripts/lib/bbspos-paths.mjs";

const DEFAULT_RETENTION_DAYS = 14;
const DEFAULT_TIME = "02:00";
const DEFAULT_MIN_FREE_MB = 500;
const FILE_PATTERN = /^bbspos-\d{8}-\d{6}\.db$/;
const MB = 1024 * 1024;

const paths = resolveRuntimePaths();

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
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

function loadEnv() {
  const candidates = [
    paths.envFile,
    path.join(paths.root, ".env"),
    path.join(paths.root, "apps", "admin", ".env"),
    path.join(paths.root, "packages", "db", "prisma", ".env"),
  ];
  for (const filePath of candidates) loadEnvFile(filePath);
}

function readJson(filePath, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath, value) {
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

function urlToPath(url) {
  const fallback = path.join(paths.dataDir, "bbspos.db");
  if (!url) return fallback;
  if (!url.startsWith("file:")) {
    throw new Error(`DATABASE_URL no es SQLite: ${url}`);
  }
  let value = url.slice(5);
  if (value.startsWith("//")) value = value.slice(2);
  value = value.replace(/\//g, path.sep);
  if (!path.isAbsolute(value)) {
    value = path.resolve(path.join(paths.root, "packages", "db", "prisma"), value);
  }
  return path.resolve(value);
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

function normalizeConfig(raw, configPath) {
  const defaults = {
    enabled: true,
    dir: paths.backupDir,
    time: DEFAULT_TIME,
    retentionDays: DEFAULT_RETENTION_DAYS,
    minFreeMb: DEFAULT_MIN_FREE_MB,
    verify: true,
    externalDir: null,
    alertOnFailure: true,
  };
  const config = { ...defaults, ...(raw && typeof raw === "object" ? raw : {}) };
  if (config.dir == null || String(config.dir).trim() === "") config.dir = paths.backupDir;
  config.dir = path.resolve(String(config.dir));
  config.time = String(config.time ?? DEFAULT_TIME);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(config.time)) {
    throw new Error(`backup config invalida (${configPath}): time debe ser HH:mm`);
  }
  config.retentionDays = Number(config.retentionDays);
  if (!Number.isInteger(config.retentionDays) || config.retentionDays < 1) {
    throw new Error(`backup config invalida (${configPath}): retentionDays debe ser entero >= 1`);
  }
  config.minFreeMb = Number(config.minFreeMb);
  if (!Number.isFinite(config.minFreeMb) || config.minFreeMb < 0) {
    throw new Error(`backup config invalida (${configPath}): minFreeMb debe ser >= 0`);
  }
  if (config.externalDir != null && String(config.externalDir).trim() !== "") {
    config.externalDir = path.resolve(String(config.externalDir));
  } else {
    config.externalDir = null;
  }
  config.verify = config.verify !== false;
  config.enabled = config.enabled !== false;
  config.alertOnFailure = config.alertOnFailure !== false;

  if (process.env.BBSPOS_BACKUP_DIR?.trim()) {
    config.dir = path.resolve(process.env.BBSPOS_BACKUP_DIR);
  }
  if (process.env.BBSPOS_BACKUP_RETENTION_DAYS?.trim()) {
    const value = Number(process.env.BBSPOS_BACKUP_RETENTION_DAYS);
    if (Number.isInteger(value) && value >= 1) config.retentionDays = value;
  }
  return config;
}

function loadConfig() {
  const explicit = process.env.BBSPOS_BACKUP_CONFIG?.trim();
  const configPath = explicit
    ? path.resolve(explicit)
    : path.join(paths.configDir, "backup.json");
  let raw = {};
  if (fs.existsSync(configPath)) {
    try {
      raw = JSON.parse(fs.readFileSync(configPath, "utf8").replace(/^\uFEFF/, ""));
    } catch (err) {
      throw new Error(`backup config invalida (${configPath}): ${err.message}`);
    }
  } else if (explicit) {
    throw new Error(`BBSPOS_BACKUP_CONFIG no existe: ${configPath}`);
  }
  const dbPath = urlToPath(process.env.DATABASE_URL || `file:${path.join(paths.dataDir, "bbspos.db")}`);
  const stateDir = path.join(paths.dataDir, "state");
  const runDir = path.join(paths.dataDir, "run");
  return {
    configPath,
    config: normalizeConfig(raw, configPath),
    dbPath,
    stateDir,
    statePath: path.join(stateDir, "backup-state.json"),
    failureMarkerPath: path.join(stateDir, "backup-failure.json"),
    lockPath: path.join(runDir, "backup.lock"),
    logPath: path.join(paths.logDir, "backup.log"),
  };
}

function createLogger(logPath) {
  fs.mkdirSync(path.dirname(logPath), { recursive: true });
  const write = (level, message, echo = false) => {
    const line = `[${new Date().toISOString()}] [${level}] ${message}\n`;
    try {
      fs.appendFileSync(logPath, line, "utf8");
    } catch {
      process.stderr.write(line);
    }
    if (echo) {
      if (level === "ERROR") process.stderr.write(line);
      else process.stdout.write(line);
    }
  };
  return {
    logPath,
    info: (message, echo = false) => write("INFO", message, echo),
    warn: (message, echo = false) => write("WARN", message, echo),
    error: (message, echo = false) => write("ERROR", message, echo),
  };
}

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

function acquireLock(lockPath) {
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  const info = { pid: process.pid, startedAt: new Date().toISOString() };
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const fd = fs.openSync(lockPath, "wx");
      try {
        fs.writeFileSync(fd, JSON.stringify(info, null, 2) + "\n", "utf8");
      } finally {
        fs.closeSync(fd);
      }
      return {
        ...info,
        release: () => {
          const current = readJson(lockPath);
          if (current?.pid === process.pid) fs.rmSync(lockPath, { force: true });
        },
      };
    } catch (err) {
      if (err?.code !== "EEXIST") throw err;
      const existing = readJson(lockPath);
      if (existing && isProcessAlive(Number(existing.pid))) return null;
      if (!existing) {
        try {
          const ageMs = Date.now() - fs.statSync(lockPath).mtimeMs;
          if (ageMs < 10_000) return null;
        } catch {
          continue;
        }
      }
      fs.rmSync(lockPath, { force: true });
    }
  }
  throw new Error(`No se pudo adquirir el lock de backup: ${lockPath}`);
}

function appendHistory(state, entry) {
  const history = Array.isArray(state.history) ? state.history : [];
  history.push(entry);
  state.history = history.slice(-50);
  return state;
}

function recordSkipped(ctx, reason) {
  const at = new Date().toISOString();
  const state = readJson(ctx.statePath, { version: 1, history: [] }) || { version: 1, history: [] };
  state.lastAttemptAt = at;
  state.lastResult = "skipped";
  state.lastSkippedAt = at;
  state.lastError = reason;
  appendHistory(state, { at, result: "skipped", reason });
  writeJsonAtomic(ctx.statePath, state);
}

function recordFailure(ctx, logger, error, extra = {}) {
  const at = new Date().toISOString();
  const state = readJson(ctx.statePath, { version: 1, history: [] }) || { version: 1, history: [] };
  state.lastAttemptAt = at;
  state.lastResult = "failure";
  state.lastFailureAt = at;
  state.lastError = error;
  appendHistory(state, { at, result: "failure", error, ...extra });
  writeJsonAtomic(ctx.statePath, state);
  writeJsonAtomic(ctx.failureMarkerPath, {
    at,
    error,
    log: logger.logPath,
    ...extra,
  });
  logger.error(`Respaldo fallido: ${error}`, true);
  return state;
}

async function sendTelegramAlert(ctx, config, logger, error) {
  if (!config.alertOnFailure) return;
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) return;
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: `🚨 BBSPOS respaldo fallido: ${error}\nLog: ${logger.logPath}`,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) logger.warn(`Telegram respondio ${res.status}`);
  } catch (err) {
    logger.warn(`No se pudo enviar alerta Telegram: ${err.message}`);
  }
}

async function integrityCheck(filePath) {
  const client = new PrismaClient({
    datasources: { db: { url: toFileUrl(filePath) } },
  });
  try {
    const rows = await client.$queryRawUnsafe("PRAGMA integrity_check");
    const integrity = Array.isArray(rows) ? rows[0]?.integrity_check : "unknown";
    let orders = 0;
    try {
      const countRows = await client.$queryRawUnsafe('SELECT COUNT(*) AS c FROM "Order"');
      orders = Number(Array.isArray(countRows) ? countRows[0]?.c ?? 0 : 0);
    } catch {
      orders = 0;
    }
    return { integrity, orders };
  } finally {
    await client.$disconnect();
  }
}

function checkHeader(filePath) {
  if (!fs.existsSync(filePath)) throw new Error(`No existe la base: ${filePath}`);
  const info = fs.statSync(filePath);
  if (!info.isFile() || info.size === 0) throw new Error(`La base esta vacia: ${filePath}`);
  const header = Buffer.alloc(16);
  const fd = fs.openSync(filePath, "r");
  try {
    fs.readSync(fd, header, 0, 16, 0);
  } finally {
    fs.closeSync(fd);
  }
  if (header.toString("utf8") !== "SQLite format 3\u0000") {
    throw new Error(`Cabecera SQLite invalida: ${filePath}`);
  }
  return info.size;
}

function preflightDir(label, dir, minFreeMb, sourceBytes) {
  if (!dir) return;
  try {
    fs.mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, `.bbspos-write-test-${process.pid}-${Date.now()}`);
    fs.writeFileSync(probe, "ok", "utf8");
    fs.rmSync(probe, { force: true });
  } catch (err) {
    throw new Error(`Carpeta destino ${label} no disponible o sin permisos (${dir}): ${err.message}`);
  }
  try {
    const stats = fs.statfsSync(dir);
    const freeBytes = Number(stats.bavail) * Number(stats.bsize);
    const required = sourceBytes * 1.05 + minFreeMb * MB;
    if (Number.isFinite(freeBytes) && freeBytes < required) {
      const freeMb = Math.round(freeBytes / MB);
      const reqMb = Math.ceil(required / MB);
      throw new Error(
        `Espacio insuficiente en ${label} (${dir}): libres ${freeMb} MB, requeridos ${reqMb} MB (incluye minimo ${minFreeMb} MB).`,
      );
    }
  } catch (err) {
    if (err.message?.startsWith("Espacio insuficiente")) throw err;
  }
}

function pruneRetention(dir, retentionDays, logger, protectedNames = []) {
  const removed = [];
  if (!dir || !fs.existsSync(dir)) return removed;
  const cutoff = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
  for (const name of fs.readdirSync(dir)) {
    if (!FILE_PATTERN.test(name)) continue;
    if (protectedNames.includes(name)) continue;
    const full = path.join(dir, name);
    try {
      const info = fs.statSync(full);
      if (info.mtimeMs < cutoff) {
        fs.unlinkSync(full);
        removed.push(name);
      }
    } catch (err) {
      logger.warn(`No se pudo aplicar retencion a ${full}: ${err.message}`);
    }
  }
  return removed;
}

async function performBackup(config, ctx, logger) {
  if (!config.enabled) {
    return { skipped: true, reason: "respaldo deshabilitado en backup.json" };
  }
  const sourceBytes = checkHeader(ctx.dbPath);
  preflightDir("principal", config.dir, config.minFreeMb, sourceBytes);
  if (config.externalDir) {
    if (path.resolve(config.externalDir).toLowerCase() === path.resolve(config.dir).toLowerCase()) {
      throw new Error("externalDir no puede ser igual a dir");
    }
    preflightDir("externa", config.externalDir, config.minFreeMb, sourceBytes);
  }

  let finalName;
  let finalTarget;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    finalName = `bbspos-${localStamp(new Date())}.db`;
    finalTarget = path.join(config.dir, finalName);
    if (!fs.existsSync(finalTarget)) break;
    await new Promise((resolve) => setTimeout(resolve, 1000));
    finalTarget = null;
  }
  if (!finalTarget) throw new Error("No se encontro un nombre libre para el backup");

  try {
    const prisma = new PrismaClient({
      datasources: { db: { url: toFileUrl(ctx.dbPath) } },
    });
    try {
      await prisma.$queryRawUnsafe("PRAGMA busy_timeout = 15000");
      await prisma.$queryRawUnsafe(`VACUUM INTO '${sqlLiteral(finalTarget)}'`);
    } finally {
      await prisma.$disconnect();
    }

    const stat = fs.statSync(finalTarget);
    if (!stat.isFile() || stat.size === 0) {
      throw new Error(`El backup quedo vacio: ${finalTarget}`);
    }
    const check = await integrityCheck(finalTarget);
    if (config.verify && check.integrity !== "ok") {
      throw new Error(`Integridad del backup invalida: ${check.integrity}`);
    }

    let externalPath = null;
    if (config.externalDir) {
      const externalTarget = path.join(config.externalDir, finalName);
      fs.copyFileSync(finalTarget, externalTarget, fs.constants.COPYFILE_EXCL);
      const externalCheck = await integrityCheck(externalTarget);
      if (config.verify && externalCheck.integrity !== "ok") {
        fs.rmSync(externalTarget, { force: true });
        throw new Error(`Integridad de la copia externa invalida: ${externalCheck.integrity}`);
      }
      externalPath = externalTarget;
    }

    const removed = pruneRetention(config.dir, config.retentionDays, logger, [finalName]);
    const removedExternal = config.externalDir
      ? pruneRetention(config.externalDir, config.retentionDays, logger, [finalName])
      : [];

    return {
      skipped: false,
      name: finalName,
      backup: finalTarget,
      bytes: stat.size,
      integrity: check.integrity,
      orders: check.orders,
      retentionDays: config.retentionDays,
      removed,
      externalPath,
      removedExternal,
    };
  } catch (err) {
    try {
      if (fs.existsSync(finalTarget)) {
        const check = await integrityCheck(finalTarget).catch(() => null);
        if (!check || check.integrity !== "ok") fs.rmSync(finalTarget, { force: true });
      }
    } catch {
      fs.rmSync(finalTarget, { force: true });
    }
    throw err;
  }
}

async function main() {
  const args = process.argv.slice(2);
  const ctx = loadConfig();
  const logger = createLogger(ctx.logPath);

  if (args.includes("--print-config")) {
    console.log(
      JSON.stringify(
        {
          configPath: ctx.configPath,
          config: ctx.config,
          dbPath: ctx.dbPath,
          statePath: ctx.statePath,
          failureMarkerPath: ctx.failureMarkerPath,
          lockPath: ctx.lockPath,
          logPath: ctx.logPath,
        },
        null,
        2,
      ),
    );
    return;
  }

  const lock = acquireLock(ctx.lockPath);
  if (!lock) {
    logger.warn("Respaldo omitido: ya hay otro respaldo o restauracion en curso.");
    recordSkipped(ctx, "lock de backup activo");
    console.log(JSON.stringify({ ok: true, skipped: true, reason: "lock de backup activo" }, null, 2));
    return;
  }

  const startedAt = Date.now();
  logger.info(`Inicio de respaldo. Origen: ${ctx.dbPath}; destino: ${ctx.config.dir}`);
  try {
    const result = await performBackup(ctx.config, ctx, logger);
    const durationMs = Date.now() - startedAt;
    const at = new Date().toISOString();
    if (result.skipped) {
      recordSkipped(ctx, result.reason);
      logger.warn(result.reason);
      console.log(JSON.stringify({ ok: true, skipped: true, reason: result.reason }, null, 2));
      return;
    }

    const state = readJson(ctx.statePath, { version: 1, history: [] }) || { version: 1, history: [] };
    state.lastAttemptAt = at;
    state.lastResult = "success";
    state.lastSuccessAt = at;
    state.lastDurationMs = durationMs;
    state.lastBackup = result;
    state.lastError = null;
    state.retentionDays = ctx.config.retentionDays;
    state.dir = ctx.config.dir;
    appendHistory(state, {
      at,
      result: "success",
      backup: result.backup,
      name: result.name,
      bytes: result.bytes,
      durationMs,
    });
    writeJsonAtomic(ctx.statePath, state);
    fs.rmSync(ctx.failureMarkerPath, { force: true });

    logger.info(
      `Respaldo completado: ${result.backup} (${result.bytes} bytes, integridad ${result.integrity}, duracion ${durationMs} ms).`,
    );
    console.log(
      JSON.stringify(
        {
          ok: true,
          at,
          source: ctx.dbPath,
          backup: result.backup,
          bytes: result.bytes,
          integrity: result.integrity,
          orders: result.orders,
          retentionDays: result.retentionDays,
          removed: result.removed,
          externalPath: result.externalPath,
          removedExternal: result.removedExternal,
          durationMs,
        },
        null,
        2,
      ),
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const durationMs = Date.now() - startedAt;
    recordFailure(ctx, logger, message, { durationMs });
    logger.error(`Duracion: ${durationMs} ms.`);
    await sendTelegramAlert(ctx, ctx.config, logger, message);
    process.exitCode = 1;
  } finally {
    lock.release();
  }
}

loadEnv();
main().catch(async (err) => {
  const message = err instanceof Error ? err.message : String(err);
  try {
    const ctx = loadConfig();
    const logger = createLogger(ctx.logPath);
    recordFailure(ctx, logger, message);
  } catch {
    process.stderr.write(`[backup-db] ERROR: ${message}\n`);
  }
  process.exit(1);
});
