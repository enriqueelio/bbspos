#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT, resolveRuntimePaths } from "./lib/bbspos-paths.mjs";
import {
  getCommandLine,
  isProcessAlive,
  matchesCommandLine,
  portOpen,
  sleep,
  stopOwnedProxy,
  taskkillTree,
} from "./lib/process-control.mjs";

const WORKER_SCRIPTS = {
  "telegram-alert": "scripts/telegram-alert-worker.ts",
  "daily-report": "scripts/daily-report-worker.ts",
  "menu-day-cleanup": "scripts/menu-day-cleanup-worker.ts",
};
const DEFAULT_WORKERS = ["telegram-alert", "daily-report", "menu-day-cleanup"];

function parseArgs(argv) {
  const out = {
    mode: "run",
    reason: "manual",
    timeoutMs: 120_000,
  };
  for (const arg of argv) {
    if (arg === "--once") out.mode = "once";
    else if (arg === "--status") out.mode = "status";
    else if (arg === "--stop-all") out.mode = "stop-all";
    else if (arg === "--maintenance-on") out.mode = "maintenance-on";
    else if (arg === "--maintenance-off") out.mode = "maintenance-off";
    else if (arg === "--daemon") out.mode = "daemon";
    else if (arg === "--wait-ready") out.mode = "wait-ready";
    else if (arg.startsWith("--timeout=")) {
      const value = Number(arg.slice("--timeout=".length));
      if (Number.isFinite(value) && value > 0) out.timeoutMs = value * 1000;
    } else if (arg.startsWith("--reason=")) out.reason = arg.slice("--reason=".length);
    else if (arg === "--help" || arg === "-h") out.mode = "help";
  }
  return out;
}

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

function loadEnv(paths) {
  const candidates = [
    paths.envFile,
    path.join(ROOT, ".env"),
    path.join(ROOT, "apps", "admin", ".env"),
    path.join(ROOT, "packages", "db", "prisma", ".env"),
  ];
  for (const filePath of candidates) loadEnvFile(filePath);
}

function readJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

function writeJsonAtomic(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const temp = `${filePath}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(value, null, 2) + "\n", "utf8");
  try {
    fs.renameSync(temp, filePath);
  } catch {
    try {
      fs.copyFileSync(temp, filePath);
    } finally {
      fs.rmSync(temp, { force: true });
    }
  }
}

function createLogger(paths, maxBytes = 5 * 1024 * 1024) {
  fs.mkdirSync(paths.logDir, { recursive: true });
  const logPath = path.join(paths.logDir, "watchdog.log");
  const line = (level, message) =>
    `[${new Date().toISOString()}] [${level}] ${message}\n`;
  const write = (level, message) => {
    const text = line(level, message);
    try {
      if (fs.existsSync(logPath) && fs.statSync(logPath).size > maxBytes) {
        const rotated = `${logPath}.1`;
        fs.rmSync(rotated, { force: true });
        fs.renameSync(logPath, rotated);
      }
      fs.appendFileSync(logPath, text, "utf8");
    } catch {
      void 0;
    }
    if (level === "ERROR") process.stderr.write(text);
    else process.stdout.write(text);
  };
  return {
    logPath,
    info: (message) => write("INFO", message),
    warn: (message) => write("WARN", message),
    error: (message) => write("ERROR", message),
  };
}

function defaultServerConfig() {
  return {
    host: "192.168.1.10",
    http: { store: 3000, admin: 3001, cajero: 3002, mesero: 3003 },
    https: { store: 8443, admin: 8444, cajero: 8445, mesero: 8446 },
  };
}

function readServerConfig() {
  const filePath = path.join(ROOT, "server.config.json");
  const parsed = readJson(filePath);
  return parsed && typeof parsed === "object" ? { ...defaultServerConfig(), ...parsed } : defaultServerConfig();
}

function dbPathFromEnv(paths) {
  const fallback = path.join(paths.dataDir, "bbspos.db");
  const url = process.env.DATABASE_URL;
  if (!url || !url.startsWith("file:")) return fallback;
  let value = url.slice(5);
  if (value.startsWith("//")) value = value.slice(2);
  value = value.replace(/\//g, path.sep);
  if (!path.isAbsolute(value)) {
    value = path.resolve(path.join(ROOT, "packages", "db", "prisma"), value);
  }
  return path.resolve(value);
}

function buildDefaultConfig(paths) {
  const server = readServerConfig();
  const host = server.host || "192.168.1.10";
  const appNames = ["store", "admin", "cajero", "mesero"];
  const apps = appNames.map((name) => {
    const httpPort = Number(server.http?.[name] ?? 3000);
    const httpsPort = Number(server.https?.[name] ?? 8443);
    return {
      name,
      httpPort,
      httpsPort,
      healthUrl: `http://127.0.0.1:${httpPort}/`,
    };
  });
  return {
    intervalMs: 15_000,
    startTimeoutMs: 45_000,
    healthTimeoutMs: 3_000,
    workerHeartbeatTimeoutMs: 60_000,
    stopTimeoutMs: 15_000,
    dbProbeIntervalMs: 30_000,
    maxRestartsPerWindow: 5,
    restartWindowMs: 30 * 60_000,
    backoffBaseMs: 5_000,
    backoffMaxMs: 60_000,
    dbPath: dbPathFromEnv(paths),
    dbProbeEnabled: true,
    notifications: { enabled: true },
    apps,
    proxy: {
      enabled: true,
      bindHost: host,
      ports: appNames.map((name) => Number(server.https?.[name] ?? 8443)),
      healthUrls: appNames.map((name) => ({
        url: `https://${host}:${Number(server.https?.[name] ?? 8443)}/`,
        rejectUnauthorized: false,
        acceptAnyStatus: true,
      })),
    },
    workers: {
      enabled: true,
      components: DEFAULT_WORKERS.map((name) => ({ name })),
    },
  };
}

function normalizeCommand(value) {
  if (!Array.isArray(value) || value.length === 0) return null;
  return value.map((item) => String(item));
}

function normalizeApp(app) {
  if (!app || typeof app !== "object" || !app.name) {
    throw new Error("Configuracion de app invalida");
  }
  const httpPort = app.httpPort == null ? null : Number(app.httpPort);
  const healthUrl =
    app.healthUrl ||
    (httpPort ? `http://127.0.0.1:${httpPort}/` : null);
  if (!healthUrl) throw new Error(`La app ${app.name} requiere healthUrl o httpPort`);
  return {
    ...app,
    name: String(app.name),
    httpPort,
    httpsPort: app.httpsPort == null ? null : Number(app.httpsPort),
    healthUrl,
    start: normalizeCommand(app.start),
    stop: normalizeCommand(app.stop),
    cwd: app.cwd || null,
  };
}

function normalizeHealthUrl(item) {
  if (typeof item === "string") return { url: item };
  if (item && typeof item === "object" && item.url) return { ...item };
  throw new Error("URL de salud invalida en configuracion");
}

function normalizeConfig(user, defaults) {
  const merged = { ...defaults, ...user };
  merged.notifications = { ...defaults.notifications, ...(user.notifications || {}) };
  merged.apps = Array.isArray(user.apps)
    ? user.apps.map(normalizeApp)
    : defaults.apps;

  if (user.proxy && typeof user.proxy === "object") {
    merged.proxy = { ...defaults.proxy, ...user.proxy };
    if (Array.isArray(merged.proxy.healthUrls)) {
      merged.proxy.healthUrls = merged.proxy.healthUrls.map(normalizeHealthUrl);
    }
  } else {
    merged.proxy = defaults.proxy;
  }
  merged.proxy.start = normalizeCommand(merged.proxy.start);
  merged.proxy.stop = normalizeCommand(merged.proxy.stop);
  merged.proxy.ports = Array.isArray(merged.proxy.ports)
    ? merged.proxy.ports.map(Number).filter(Number.isFinite)
    : [];
  merged.proxy.bindHost = merged.proxy.bindHost || "127.0.0.1";

  if (user.workers && typeof user.workers === "object") {
    merged.workers = { ...defaults.workers, ...user.workers };
  } else {
    merged.workers = defaults.workers;
  }
  merged.workers.enabled = merged.workers.enabled !== false;
  if (Array.isArray(merged.workers.components)) {
    merged.workers.components = merged.workers.components.map((item) =>
      typeof item === "string"
        ? { name: item, start: null }
        : { ...item, name: String(item.name), start: normalizeCommand(item.start) },
    );
  } else if (Array.isArray(merged.workers.names)) {
    merged.workers.components = merged.workers.names.map((name) => ({ name: String(name), start: null }));
  } else {
    merged.workers.components = DEFAULT_WORKERS.map((name) => ({ name, start: null }));
  }

  for (const key of [
    "intervalMs",
    "startTimeoutMs",
    "healthTimeoutMs",
    "workerHeartbeatTimeoutMs",
    "stopTimeoutMs",
    "dbProbeIntervalMs",
    "maxRestartsPerWindow",
    "restartWindowMs",
    "backoffBaseMs",
    "backoffMaxMs",
  ]) {
    const value = Number(merged[key]);
    if (!Number.isFinite(value) || value <= 0) {
      throw new Error(`watchdog config: ${key} debe ser un numero positivo`);
    }
    merged[key] = value;
  }
  if (user.dbPath) merged.dbPath = path.resolve(String(user.dbPath));
  merged.dbProbeEnabled = merged.dbProbeEnabled !== false;
  return merged;
}

function loadConfig(paths) {
  const explicit = process.env.BBSPOS_WATCHDOG_CONFIG?.trim();
  const configPath = explicit
    ? path.resolve(explicit)
    : path.join(paths.configDir, "watchdog.json");
  let user = {};
  if (fs.existsSync(configPath)) {
    try {
      user = JSON.parse(fs.readFileSync(configPath, "utf8"));
    } catch (err) {
      throw new Error(`watchdog config invalida (${configPath}): ${err instanceof Error ? err.message : err}`);
    }
  } else if (explicit) {
    throw new Error(`BBSPOS_WATCHDOG_CONFIG no existe: ${configPath}`);
  }
  const config = normalizeConfig(user, buildDefaultConfig(paths));
  if (process.env.BBSPOS_WATCHDOG_SKIP_PROXY === "1") config.proxy.enabled = false;
  return { config, configPath };
}

function childEnv(paths) {
  return {
    ...process.env,
    BBSPOS_DATA_DIR: paths.dataDir,
    BBSPOS_CONFIG_DIR: paths.configDir,
    BBSPOS_LOG_DIR: paths.logDir,
    BBSPOS_WORKER_STATE_DIR: paths.workerStateDir,
    BBSPOS_BACKUP_DIR: paths.backupDir,
    BBSPOS_TLS_DIR: paths.tlsDir,
  };
}

function getRunPaths(paths) {
  const runDir = path.join(paths.dataDir, "run");
  return {
    runDir,
    lockPath: path.join(runDir, "watchdog.lock"),
    maintenancePath: path.join(runDir, "maintenance.json"),
    statusPath: path.join(paths.dataDir, "state", "watchdog-status.json"),
  };
}

function readMaintenance(runPaths) {
  if (!fs.existsSync(runPaths.maintenancePath)) {
    return { active: false, reason: null, since: null };
  }
  const data = readJson(runPaths.maintenancePath);
  if (!data || typeof data !== "object") {
    return { active: true, reason: "archivo de mantenimiento invalido", since: null };
  }
  return {
    active: true,
    reason: data.reason || "sin motivo",
    since: data.since || null,
    updatedAt: data.updatedAt || null,
  };
}

function setMaintenance(runPaths, reason) {
  const now = new Date().toISOString();
  writeJsonAtomic(runPaths.maintenancePath, {
    active: true,
    reason: reason || "manual",
    since: now,
    updatedAt: now,
  });
}

function clearMaintenance(runPaths) {
  fs.rmSync(runPaths.maintenancePath, { force: true });
}

function acquireWatchdogLock(runPaths) {
  fs.mkdirSync(runPaths.runDir, { recursive: true });
  const info = {
    pid: process.pid,
    id: crypto.randomUUID(),
    startedAt: new Date().toISOString(),
  };
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const fd = fs.openSync(runPaths.lockPath, "wx");
      try {
        fs.writeFileSync(fd, JSON.stringify(info, null, 2) + "\n", "utf8");
      } finally {
        fs.closeSync(fd);
      }
      return {
        ...info,
        release: () => {
          const current = readJson(runPaths.lockPath);
          if (current && current.id === info.id) {
            fs.rmSync(runPaths.lockPath, { force: true });
          }
        },
      };
    } catch (err) {
      if (err?.code !== "EEXIST") throw err;
      const existing = readJson(runPaths.lockPath);
      if (existing && isProcessAlive(Number(existing.pid))) {
        throw new Error(`watchdog ya esta activo (PID ${existing.pid}). Lock: ${runPaths.lockPath}`);
      }
      if (!existing) {
        let ageMs = Infinity;
        try {
          ageMs = Date.now() - fs.statSync(runPaths.lockPath).mtimeMs;
        } catch {
          continue;
        }
        if (ageMs < 10_000) {
          throw new Error(`lock de watchdog reciente pero ilegible: ${runPaths.lockPath}`);
        }
      }
      fs.rmSync(runPaths.lockPath, { force: true });
    }
  }
  throw new Error(`No se pudo adquirir lock de watchdog: ${runPaths.lockPath}`);
}

function httpHealth(healthUrl, options, timeoutMs) {
  const { rejectUnauthorized = false, acceptAnyStatus = false } = options || {};
  return new Promise((resolve) => {
    let url;
    try {
      url = new URL(healthUrl);
    } catch (err) {
      resolve({ ok: false, url: healthUrl, error: `URL invalida: ${err instanceof Error ? err.message : err}` });
      return;
    }
    const lib = url.protocol === "https:" ? https : http;
    let settled = false;
    let req = null;
    const done = (value) => {
      if (settled) return;
      settled = true;
      resolve({ url: healthUrl, ...value });
    };
    const timer = setTimeout(() => {
      try {
        req?.destroy();
      } catch {
        void 0;
      }
      done({ ok: false, error: "timeout" });
    }, timeoutMs);
    try {
      req = lib.request(
        url,
        {
          method: "GET",
          rejectUnauthorized,
          headers: { "User-Agent": "BBSPOS-Watchdog" },
        },
        (res) => {
          clearTimeout(timer);
          res.resume();
          const status = Number(res.statusCode || 0);
          const ok = acceptAnyStatus ? status > 0 : status >= 200 && status < 500;
          done({ ok, status });
        },
      );
      req.on("error", (err) => {
        clearTimeout(timer);
        done({ ok: false, error: err instanceof Error ? err.message : String(err) });
      });
      req.end();
    } catch (err) {
      clearTimeout(timer);
      done({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });
}

async function checkHealthList(items, timeoutMs, defaults = {}) {
  const urls = (items || []).map((item) => ({
    ...defaults,
    ...(typeof item === "string" ? { url: item } : item),
  }));
  if (urls.length === 0) return { ok: true, results: [] };
  const results = await Promise.all(
    urls.map((item) => httpHealth(item.url, item, timeoutMs)),
  );
  const bad = results.find((result) => !result.ok);
  if (!bad) return { ok: true, results };
  const detail = bad.error || `HTTP ${bad.status}`;
  return { ok: false, error: `${bad.url}: ${detail}`, results };
}

function workerPaths(paths, name) {
  return {
    lockPath: path.join(paths.workerStateDir, `${name}.lock`),
    heartbeatPath: path.join(paths.workerStateDir, `${name}.heartbeat.json`),
    stopPath: path.join(paths.workerStateDir, `${name}.stop.json`),
  };
}

function checkWorker(component, paths, config) {
  const wp = workerPaths(paths, component.name);
  const lock = readJson(wp.lockPath);
  const heartbeat = readJson(wp.heartbeatPath);
  if (!lock) return { ok: false, error: "worker no iniciado (sin lock)" };
  const pid = Number(lock.pid);
  if (!isProcessAlive(pid)) return { ok: false, error: `PID ${pid} no activo`, pid };
  if (!heartbeat) return { ok: false, error: "heartbeat ausente", pid };
  if (Number(heartbeat.pid) !== pid) {
    return { ok: false, error: "PID de heartbeat no coincide con el lock", pid };
  }
  if (heartbeat.status !== "running") {
    return { ok: false, error: `estado ${heartbeat.status}`, pid, heartbeatAt: heartbeat.updatedAt };
  }
  const updatedMs = Date.parse(heartbeat.updatedAt || "");
  const ageMs = Date.now() - updatedMs;
  if (!Number.isFinite(updatedMs) || ageMs > config.workerHeartbeatTimeoutMs) {
    return {
      ok: false,
      error: `heartbeat vencido (${Number.isFinite(ageMs) ? ageMs : "?"} ms)`,
      pid,
      heartbeatAt: heartbeat.updatedAt || null,
    };
  }
  return {
    ok: true,
    pid,
    heartbeatAt: heartbeat.updatedAt,
    lastTickAt: heartbeat.lastTickAt || null,
    lastError: heartbeat.lastError || null,
  };
}

function createComponentState(kind, name) {
  return {
    kind,
    name,
    status: "pending",
    healthy: false,
    pid: null,
    lastCheckAt: null,
    lastHealthyAt: null,
    lastStartAt: null,
    lastError: null,
    consecutiveFailures: 0,
    recentRestarts: [],
    nextRetryAt: null,
    heartbeatAt: null,
    lastTickAt: null,
  };
}

function isActiveLock(lockPath) {
  const lock = readJson(lockPath);
  return lock && isProcessAlive(Number(lock.pid)) ? lock : null;
}

function writeStopRequest(stopPath, pid) {
  writeJsonAtomic(stopPath, { pid: Number(pid), requestedAt: new Date().toISOString() });
}

function cleanupDeadWorkerFiles(wp, pid) {
  const lock = readJson(wp.lockPath);
  if (lock && !isProcessAlive(Number(lock.pid))) {
    fs.rmSync(wp.lockPath, { force: true });
  }
  const stop = readJson(wp.stopPath);
  if (stop) {
    const stopPid = Number(stop.pid);
    if (stopPid === Number(pid) || !isProcessAlive(stopPid)) {
      fs.rmSync(wp.stopPath, { force: true });
    }
  }
}

async function stopWorkersBatch(components, paths, config, logger, forceAll = false) {
  if (!components || components.length === 0) return { stopped: [] };
  const targets = [];
  for (const component of components) {
    const wp = workerPaths(paths, component.name);
    const lock = isActiveLock(wp.lockPath);
    if (lock) targets.push({ component, wp, pid: Number(lock.pid) });
  }
  if (targets.length === 0) return { stopped: [] };
  for (const target of targets) {
    try {
      writeStopRequest(target.wp.stopPath, target.pid);
    } catch (err) {
      logger.warn(`no se pudo escribir solicitud de parada para ${target.component.name}: ${err instanceof Error ? err.message : err}`);
    }
  }
  const deadline = Date.now() + Math.min(config.stopTimeoutMs, 15_000);
  while (Date.now() < deadline) {
    if (targets.every((target) => !isProcessAlive(target.pid))) break;
    await sleep(200);
  }
  const stopped = [];
  for (const target of targets) {
    const { component, wp, pid } = target;
    if (isProcessAlive(pid)) {
      const script = WORKER_SCRIPTS[component.name];
      const patterns = script ? [script, path.basename(script), component.name] : [component.name];
      const commandLine = getCommandLine(pid);
      if (matchesCommandLine(commandLine, patterns)) {
        taskkillTree(pid, true);
        logger.warn(`worker ${component.name}: parada forzada PID ${pid}`);
        await sleep(200);
      } else {
        logger.error(
          `worker ${component.name}: PID ${pid} no coincide con el proceso esperado; no se mata`,
        );
      }
    }
    if (!isProcessAlive(pid)) {
      cleanupDeadWorkerFiles(wp, pid);
      stopped.push(component.name);
    }
  }
  if (forceAll) {
    for (const component of components) cleanupDeadWorkerFiles(workerPaths(paths, component.name), 0);
  }
  return { stopped };
}

function spawnDetached(command, options, logger, label) {
  const [exe, ...args] = command;
  fs.mkdirSync(path.dirname(options.logFile), { recursive: true });
  const fd = fs.openSync(options.logFile, "a");
  try {
    fs.writeSync(fd, `\n=== ${new Date().toISOString()} :: ${label} ===\n`);
    const child = spawn(exe, args, {
      cwd: options.cwd,
      env: options.env,
      detached: true,
      windowsHide: true,
      stdio: ["ignore", fd, fd],
    });
    child.on("error", (err) => {
      logger.error(`${label}: no se pudo lanzar: ${err.message}`);
    });
    child.unref();
    return child.pid ?? null;
  } finally {
    fs.closeSync(fd);
  }
}

function runStopCommand(command, options, logger, label) {
  const [exe, ...args] = command;
  const result = spawnSync(exe, args, {
    cwd: options.cwd,
    env: options.env,
    encoding: "utf8",
    timeout: Math.max(20_000, options.timeoutMs || 20_000),
    windowsHide: true,
  });
  if (result.error) {
    logger.warn(`${label}: error al ejecutar parada: ${result.error.message}`);
    return false;
  }
  if (result.status !== 0) {
    logger.warn(
      `${label}: comando de parada salio con codigo ${result.status}: ${(result.stderr || result.stdout || "").trim()}`,
    );
    return false;
  }
  return true;
}

async function stopProxy(config, paths, logger) {
  const proxy = config.proxy;
  if (!proxy.enabled) return false;
  if (proxy.stop) {
    const ok = runStopCommand(
      proxy.stop,
      { cwd: ROOT, env: childEnv(paths), timeoutMs: config.stopTimeoutMs },
      logger,
      "proxy",
    );
    if (!ok) return false;
  } else {
    const result = stopOwnedProxy(ROOT, proxy.ports || []);
    if (!result.ok) {
      logger.warn(`proxy: error al detener: ${result.error}`);
      return false;
    }
    if (result.pids.length > 0) logger.info(`proxy: detenido PID ${result.pids.join(", ")}`);
  }
  const deadline = Date.now() + Math.min(config.stopTimeoutMs, 10_000);
  while (Date.now() < deadline) {
    const any = await Promise.all(
      (proxy.ports || []).map((port) => portOpen(port, proxy.bindHost || "127.0.0.1", 300)),
    );
    if (!any.some(Boolean)) break;
    await sleep(200);
  }
  return true;
}

async function stopApp(app, config, paths, logger) {
  if (app.stop) {
    const ok = runStopCommand(
      app.stop,
      {
        cwd: app.cwd ? path.resolve(ROOT, app.cwd) : ROOT,
        env: childEnv(paths),
        timeoutMs: config.stopTimeoutMs,
      },
      logger,
      `app ${app.name}`,
    );
    if (!ok) return false;
  } else {
    const stopScript = path.join(ROOT, "scripts", "stop-servers.ps1");
    const result = spawnSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        stopScript,
        "-App",
        app.name,
        "-Quiet",
      ],
      {
        cwd: ROOT,
        env: childEnv(paths),
        encoding: "utf8",
        timeout: 30_000,
        windowsHide: true,
      },
    );
    if (result.error || result.status !== 0) {
      logger.warn(
        `app ${app.name}: stop-servers fallo: ${result.error?.message || (result.stderr || result.stdout || "").trim()}`,
      );
      return false;
    }
  }
  if (app.httpPort) {
    const deadline = Date.now() + Math.min(config.stopTimeoutMs, 10_000);
    while (Date.now() < deadline) {
      if (!(await portOpen(app.httpPort, "127.0.0.1", 300))) break;
      await sleep(200);
    }
  }
  return true;
}

async function stopAllComponents(config, paths, logger) {
  const workers = config.workers.enabled ? config.workers.components : [];
  await stopWorkersBatch(workers, paths, config, logger, true);
  await stopProxy(config, paths, logger);
  for (const app of config.apps) {
    await stopApp(app, config, paths, logger);
  }
}

async function hasActiveComponents(config, paths) {
  const checks = [];
  for (const app of config.apps) {
    if (app.httpPort) checks.push(portOpen(app.httpPort, "127.0.0.1", 250));
  }
  if (config.proxy.enabled) {
    for (const port of config.proxy.ports || []) {
      checks.push(portOpen(port, config.proxy.bindHost || "127.0.0.1", 250));
    }
  }
  for (const worker of config.workers.enabled ? config.workers.components : []) {
    const lockPath = workerPaths(paths, worker.name).lockPath;
    if (isActiveLock(lockPath)) return true;
  }
  if (checks.length === 0) return false;
  const results = await Promise.all(checks);
  return results.some(Boolean);
}

async function probeDatabase(dbPath) {
  if (!fs.existsSync(dbPath)) {
    return { ok: false, path: dbPath, integrity: null, appliedMigrations: null, error: "No existe la base" };
  }
  const size = fs.statSync(dbPath).size;
  if (size === 0) {
    return { ok: false, path: dbPath, integrity: null, appliedMigrations: null, error: "La base esta vacia" };
  }
  const header = Buffer.alloc(16);
  const fd = fs.openSync(dbPath, "r");
  try {
    fs.readSync(fd, header, 0, 16, 0);
  } finally {
    fs.closeSync(fd);
  }
  if (header.toString("utf8") !== "SQLite format 3\u0000") {
    return { ok: false, path: dbPath, integrity: null, appliedMigrations: null, error: "Cabecera SQLite invalida" };
  }

  try {
    const sqlite = await import("node:sqlite");
    const db = new sqlite.DatabaseSync(dbPath, { readOnly: true });
    try {
      const rows = db.prepare("PRAGMA quick_check").all();
      const values = rows.map((row) => String(Object.values(row)[0]));
      const integrity = values.every((value) => value === "ok") ? "ok" : values.join("; ");
      let appliedMigrations = null;
      try {
        const row = db
          .prepare(
            "SELECT COUNT(*) AS c FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL",
          )
          .get();
        appliedMigrations = Number(row?.c ?? 0);
      } catch {
        appliedMigrations = null;
      }
      return {
        ok: integrity === "ok",
        path: dbPath,
        integrity,
        appliedMigrations,
        error: integrity === "ok" ? null : integrity,
      };
    } finally {
      db.close();
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (!message.includes("node:sqlite") && !message.includes("Cannot find module")) {
      return { ok: false, path: dbPath, integrity: null, appliedMigrations: null, error: message };
    }
  }

  try {
    const require = createRequire(path.join(ROOT, "packages", "db", "package.json"));
    const { PrismaClient } = require("@prisma/client");
    const client = new PrismaClient({
      datasources: { db: { url: `file:${dbPath.replace(/\\/g, "/")}` } },
    });
    try {
      const rows = await client.$queryRawUnsafe("PRAGMA quick_check");
      const integrity = Array.isArray(rows) ? String(rows[0]?.quick_check ?? "unknown") : "unknown";
      return {
        ok: integrity === "ok",
        path: dbPath,
        integrity,
        appliedMigrations: null,
        error: integrity === "ok" ? null : integrity,
      };
    } finally {
      await client.$disconnect();
    }
  } catch (err) {
    return {
      ok: false,
      path: dbPath,
      integrity: null,
      appliedMigrations: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function backoffDelay(state, config) {
  const attempts = Math.max(0, state.recentRestarts.length - 1);
  return Math.min(config.backoffBaseMs * 2 ** Math.min(attempts, 6), config.backoffMaxMs);
}

function pruneRestarts(state, config, now) {
  state.recentRestarts = state.recentRestarts.filter(
    (ts) => now - ts < config.restartWindowMs,
  );
}

function markHealthOk(state, check, nowIso) {
  state.healthy = true;
  state.status = "running";
  state.lastHealthyAt = nowIso;
  state.lastError = check.lastError || null;
  state.consecutiveFailures = 0;
  state.nextRetryAt = null;
  if (check.pid != null) state.pid = check.pid;
  state.heartbeatAt = check.heartbeatAt || null;
  state.lastTickAt = check.lastTickAt || null;
}

function startCommandForApp(app, paths) {
  if (app.start) {
    return {
      command: app.start,
      cwd: app.cwd ? path.resolve(ROOT, app.cwd) : ROOT,
      logFile: path.join(paths.logDir, "apps", `${app.name}.log`),
    };
  }
  return {
    command: [
      process.execPath,
      path.join(ROOT, "scripts", "start-server.mjs"),
      "--app",
      app.name,
      "--mode",
      "prod",
    ],
    cwd: ROOT,
    logFile: path.join(paths.logDir, "apps", `${app.name}.log`),
  };
}

function startCommandForProxy(config, paths) {
  if (config.proxy.start) {
    return {
      command: config.proxy.start,
      cwd: ROOT,
      logFile: path.join(paths.logDir, "proxy.log"),
    };
  }
  return {
    command: [process.execPath, path.join(ROOT, "scripts", "https-proxy", "proxy.mjs")],
    cwd: ROOT,
    logFile: path.join(paths.logDir, "proxy.log"),
  };
}

function startCommandForWorker(worker, paths) {
  if (worker.start) {
    return {
      command: worker.start,
      cwd: ROOT,
      logFile: path.join(paths.logDir, "workers", `${worker.name}.log`),
    };
  }
  return {
    command: [
      process.execPath,
      path.join(ROOT, "scripts", "start-worker.mjs"),
      worker.name,
    ],
    cwd: ROOT,
    logFile: path.join(paths.logDir, "workers", `${worker.name}.launcher.log`),
  };
}

async function reconcileComponent(kind, component, state, config, ctx, hooks) {
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  pruneRestarts(state, config, now);
  let check;
  try {
    check = await hooks.check();
  } catch (err) {
    check = { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
  state.lastCheckAt = nowIso;
  state.healthy = Boolean(check.ok);

  if (check.ok) {
    markHealthOk(state, check, nowIso);
    return;
  }

  state.pid = check.pid ?? null;
  state.heartbeatAt = check.heartbeatAt ?? null;
  state.lastTickAt = check.lastTickAt ?? null;
  state.lastError = check.error || "sin respuesta";
  const wasFailed = state.status === "failed";

  if (ctx.safeMode.active) {
    state.status = "blocked";
    state.nextRetryAt = null;
    return;
  }

  const canStart = hooks.canStart ? hooks.canStart() : { ok: true };
  if (!canStart.ok) {
    state.status = "waiting";
    state.nextRetryAt = null;
    state.lastError = `${state.lastError}; ${canStart.reason}`;
    return;
  }

  if (state.status === "starting" && state.lastStartAt) {
    const deadline = Date.parse(state.lastStartAt) + config.startTimeoutMs;
    if (now < deadline) return;
    state.consecutiveFailures += 1;
    state.lastError = `tiempo de arranque agotado (${config.startTimeoutMs} ms)`;
    state.nextRetryAt = new Date(now + backoffDelay(state, config)).toISOString();
    state.status = "backoff";
    ctx.logger.warn(`${kind} ${component.name}: ${state.lastError}`);
    return;
  }

  if (
    state.status === "running" ||
    state.status === "backoff" ||
    state.status === "starting"
  ) {
    if (!state.nextRetryAt) {
      state.consecutiveFailures += 1;
      const delay = backoffDelay(state, config);
      state.nextRetryAt = new Date(now + delay).toISOString();
      state.status = "backoff";
      state.lastError = `${state.lastError}; reintento en ${delay} ms`;
      return;
    }
    if (now < Date.parse(state.nextRetryAt)) {
      state.status = "backoff";
      return;
    }
  }

  pruneRestarts(state, config, now);
  if (state.recentRestarts.length >= config.maxRestartsPerWindow) {
    const oldest = Math.min(...state.recentRestarts);
    const until = oldest + config.restartWindowMs;
    state.nextRetryAt = new Date(until).toISOString();
    state.status = "failed";
    state.lastError = `limite de ${config.maxRestartsPerWindow} reinicios en ${Math.round(
      config.restartWindowMs / 60_000,
    )} min alcanzado`;
    if (!wasFailed) {
      ctx.logger.error(`${kind} ${component.name}: ${state.lastError}`);
      ctx.onLimitReached?.(kind, component.name, state);
    }
    return;
  }

  try {
    await hooks.stop();
  } catch (err) {
    const failedAt = Date.now();
    state.recentRestarts.push(failedAt);
    state.consecutiveFailures += 1;
    state.lastError = `no se pudo detener antes de reiniciar: ${err instanceof Error ? err.message : err}`;
    const delay = backoffDelay(state, config);
    state.nextRetryAt = new Date(failedAt + delay).toISOString();
    state.status = "backoff";
    ctx.logger.warn(`${kind} ${component.name}: ${state.lastError}`);
    return;
  }

  try {
    await hooks.start();
    const startedAt = Date.now();
    state.recentRestarts.push(startedAt);
    state.lastStartAt = new Date(startedAt).toISOString();
    state.lastError = null;
    state.pid = null;
    state.heartbeatAt = null;
    state.status = "starting";
    state.nextRetryAt = null;
    ctx.logger.info(`${kind} ${component.name}: iniciado`);
  } catch (err) {
    const failedAt = Date.now();
    state.recentRestarts.push(failedAt);
    state.lastStartAt = new Date(failedAt).toISOString();
    state.consecutiveFailures += 1;
    state.lastError = err instanceof Error ? err.message : String(err);
    const delay = backoffDelay(state, config);
    state.nextRetryAt = new Date(failedAt + delay).toISOString();
    state.status = "backoff";
    ctx.logger.error(`${kind} ${component.name}: fallo al iniciar: ${state.lastError}`);
  }
}

function buildStatus(ctx) {
  const now = new Date().toISOString();
  let mode = "running";
  if (ctx.maintenance.active) mode = "maintenance";
  else if (ctx.safeMode.active) mode = "safe-mode";
  return {
    pid: process.pid,
    startedAt: ctx.startedAt,
    updatedAt: now,
    mode,
    maintenance: ctx.maintenance,
    safeMode: ctx.safeMode,
    database: ctx.database,
    apps: ctx.appStates,
    proxy: ctx.proxyState,
    workers: ctx.workerStates,
    log: ctx.logger.logPath,
    config: ctx.configPath,
  };
}

async function notifyTelegram(config, logger, text) {
  if (config.notifications?.enabled === false) return;
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) return;
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) logger.warn(`Telegram respondio ${res.status}`);
  } catch (err) {
    logger.warn(`No se pudo enviar alerta Telegram: ${err instanceof Error ? err.message : err}`);
  }
}

function createContext(config, configPath, logger, paths) {
  const ctx = {
    startedAt: new Date().toISOString(),
    configPath,
    logger,
    maintenance: { active: false, reason: null, since: null },
    safeMode: { active: false, reason: null, since: null },
    database: { ok: null, path: config.dbPath, integrity: null, appliedMigrations: null, checkedAt: null, error: null },
    databaseCheckedAt: 0,
    appStates: {},
    proxyState: null,
    workerStates: {},
    alertedSafeMode: false,
    alertedFailed: new Set(),
    onLimitReached: (kind, name, state) => {
      void notifyTelegram(
        config,
        logger,
        `🚨 BBSPOS watchdog: ${kind} ${name} alcanzo el limite de reinicios. ${state.lastError || ""}`,
      );
    },
  };
  for (const app of config.apps) {
    ctx.appStates[app.name] = createComponentState("app", app.name);
  }
  if (config.proxy.enabled) ctx.proxyState = createComponentState("proxy", "proxy");
  if (config.workers.enabled) {
    for (const worker of config.workers.components) {
      ctx.workerStates[worker.name] = createComponentState("worker", worker.name);
    }
  }
  return ctx;
}

async function refreshDatabase(ctx, config) {
  if (!config.dbProbeEnabled) {
    ctx.database = {
      ok: true,
      path: config.dbPath,
      integrity: "skipped",
      appliedMigrations: null,
      checkedAt: new Date().toISOString(),
      error: null,
    };
    ctx.databaseCheckedAt = Date.now();
    if (ctx.safeMode.active) {
      ctx.logger.info("Probe de base deshabilitado; sale de modo seguro");
      ctx.safeMode = { active: false, reason: null, since: null };
      ctx.alertedSafeMode = false;
    }
    return;
  }
  const now = Date.now();
  if (now - ctx.databaseCheckedAt < config.dbProbeIntervalMs) return;
  ctx.databaseCheckedAt = now;
  const result = await probeDatabase(config.dbPath);
  ctx.database = { ...result, checkedAt: new Date().toISOString() };
  if (!result.ok) {
    const wasActive = ctx.safeMode.active;
    if (!wasActive) {
      ctx.safeMode = {
        active: true,
        reason: `Base de datos no saludable: ${result.error || "error desconocido"}`,
        since: new Date().toISOString(),
      };
      ctx.logger.error(`MODO SEGURO: ${ctx.safeMode.reason}. No se reiniciaran servicios.`);
      if (!ctx.alertedSafeMode) {
        ctx.alertedSafeMode = true;
        void notifyTelegram(config, ctx.logger, `🚨 BBSPOS watchdog en MODO SEGURO: ${ctx.safeMode.reason}`);
      }
    }
    return;
  }
  if (ctx.safeMode.active) {
    ctx.safeMode = { active: false, reason: null, since: null };
    ctx.alertedSafeMode = false;
    ctx.logger.info(`Base de datos recuperada (integridad ${result.integrity}).`);
  }
}

async function reconcileApps(ctx, config, paths) {
  for (const app of config.apps) {
    const state = ctx.appStates[app.name];
    await reconcileComponent(
      "app",
      app,
      state,
      config,
      ctx,
      {
        check: async () => {
          const res = await httpHealth(
            app.healthUrl,
            { acceptAnyStatus: app.acceptAnyStatus === true },
            config.healthTimeoutMs,
          );
          if (res.ok) return { ok: true };
          return { ok: false, error: res.error || `HTTP ${res.status}` };
        },
        canStart: () => ({ ok: true }),
        stop: async () => {
          const ok = await stopApp(app, config, paths, ctx.logger);
          if (!ok) throw new Error("no se pudo detener la app");
        },
        start: async () => {
          const start = startCommandForApp(app, paths);
          spawnDetached(start.command, { cwd: start.cwd, env: childEnv(paths), logFile: start.logFile }, ctx.logger, `app ${app.name}`);
        },
      },
    );
  }
}

async function reconcileProxy(ctx, config, paths) {
  if (!config.proxy.enabled || !ctx.proxyState) return;
  const proxy = config.proxy;
  await reconcileComponent("proxy", proxy, ctx.proxyState, config, ctx, {
    check: async () => {
      const res = await checkHealthList(proxy.healthUrls, config.healthTimeoutMs, {
        rejectUnauthorized: false,
        acceptAnyStatus: true,
      });
      return res.ok ? { ok: true } : { ok: false, error: res.error };
    },
    canStart: () => {
      const notReady = config.apps
        .filter((app) => ctx.appStates[app.name]?.status !== "running")
        .map((app) => app.name);
      if (notReady.length > 0) {
        return { ok: false, reason: `esperando apps: ${notReady.join(", ")}` };
      }
      return { ok: true };
    },
    stop: async () => {
      const ok = await stopProxy(config, paths, ctx.logger);
      if (!ok) throw new Error("no se pudo detener el proxy");
    },
    start: async () => {
      const start = startCommandForProxy(config, paths);
      spawnDetached(start.command, { cwd: start.cwd, env: childEnv(paths), logFile: start.logFile }, ctx.logger, "proxy");
    },
  });
}

async function reconcileWorkers(ctx, config, paths) {
  if (!config.workers.enabled) return;
  for (const worker of config.workers.components) {
    const state = ctx.workerStates[worker.name];
    await reconcileComponent(
      "worker",
      worker,
      state,
      config,
      ctx,
      {
        check: async () => checkWorker(worker, paths, config),
        canStart: () => {
          if (config.proxy.enabled && ctx.proxyState?.status !== "running") {
            return { ok: false, reason: "esperando proxy" };
          }
          return { ok: true };
        },
        stop: async () => {
          const result = await stopWorkersBatch([worker], paths, config, ctx.logger);
          if (result.stopped.length === 0 && isActiveLock(workerPaths(paths, worker.name).lockPath)) {
            throw new Error("no se pudo detener el worker anterior");
          }
        },
        start: async () => {
          const start = startCommandForWorker(worker, paths);
          spawnDetached(start.command, { cwd: start.cwd, env: childEnv(paths), logFile: start.logFile }, ctx.logger, `worker ${worker.name}`);
        },
      },
    );
  }
}

function markComponentsStopped(ctx, config) {
  for (const app of config.apps) {
    const state = ctx.appStates[app.name];
    state.healthy = false;
    state.status = "stopped";
    state.pid = null;
    state.nextRetryAt = null;
    state.lastError = null;
  }
  if (ctx.proxyState) {
    ctx.proxyState.healthy = false;
    ctx.proxyState.status = "stopped";
    ctx.proxyState.nextRetryAt = null;
    ctx.proxyState.lastError = null;
  }
  for (const state of Object.values(ctx.workerStates)) {
    state.healthy = false;
    state.status = "stopped";
    state.pid = null;
    state.nextRetryAt = null;
    state.lastError = null;
  }
}

async function tick(ctx, config, paths, runPaths, options = {}) {
  const wasMaintenanceActive = ctx.maintenance.active;
  ctx.maintenance = readMaintenance(runPaths);
  if (ctx.maintenance.active) {
    const justActivated = !wasMaintenanceActive;
    const needStop =
      options.forceMaintenanceStop === true ||
      justActivated ||
      (await hasActiveComponents(config, paths));
    if (needStop) {
      ctx.logger.info(`Modo mantenimiento activo (${ctx.maintenance.reason}); deteniendo servicios.`);
      await stopAllComponents(config, paths, ctx.logger);
      markComponentsStopped(ctx, config);
      ctx.databaseCheckedAt = 0;
    }
    if (options.writeStatus !== false) {
      writeJsonAtomic(runPaths.statusPath, buildStatus(ctx));
    }
    return;
  }

  await refreshDatabase(ctx, config);
  await reconcileApps(ctx, config, paths);
  await reconcileProxy(ctx, config, paths);
  await reconcileWorkers(ctx, config, paths);
  if (options.writeStatus !== false) {
    writeJsonAtomic(runPaths.statusPath, buildStatus(ctx));
  }
}

async function runLoop(config, configPath, paths, logger, once) {
  const runPaths = getRunPaths(paths);
  const lock = acquireWatchdogLock(runPaths);
  const ctx = createContext(config, configPath, logger, paths);
  logger.info(`Watchdog iniciado PID ${process.pid}. Log: ${logger.logPath}`);
  let stopping = false;
  let wake = null;
  let timer = null;
  const stop = () => {
    stopping = true;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (wake) {
      const resolve = wake;
      wake = null;
      resolve();
    }
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  if (process.platform === "win32") process.once("SIGBREAK", stop);

  const wait = (ms) =>
    new Promise((resolve) => {
      wake = resolve;
      timer = setTimeout(() => {
        timer = null;
        wake = null;
        resolve();
      }, ms);
    });

  try {
    do {
      await tick(ctx, config, paths, runPaths);
      if (once) break;
      if (stopping) break;
      await wait(config.intervalMs);
    } while (!stopping);
  } finally {
    if (timer) clearTimeout(timer);
    process.removeListener("SIGINT", stop);
    process.removeListener("SIGTERM", stop);
    if (process.platform === "win32") process.removeListener("SIGBREAK", stop);
    try {
      writeJsonAtomic(runPaths.statusPath, {
        ...buildStatus(ctx),
        stoppedAt: new Date().toISOString(),
        watchdogRunning: false,
      });
    } catch {
      void 0;
    }
    lock.release();
    logger.info("Watchdog detenido.");
  }
}

function printHelp() {
  console.log(`Uso: node scripts/watchdog.mjs [opcion]
  (sin opciones)        ejecuta el watchdog en bucle
  --once                ejecuta un ciclo y sale
  --daemon              garantiza que el watchdog quede ejecutandose en segundo plano
  --wait-ready          espera a que apps, proxy y workers esten listos (--timeout=120)
  --status              imprime el estado JSON y el lock del watchdog
  --maintenance-on      activa modo mantenimiento (--reason=texto)
  --maintenance-off     desactiva modo mantenimiento
  --stop-all            detiene workers, proxy y apps en orden`);
}

function lockActive(runPaths) {
  const lock = readJson(runPaths.lockPath);
  return Boolean(lock && isProcessAlive(Number(lock.pid)));
}

async function waitReady(config, runPaths, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastPending = [];
  while (Date.now() < deadline) {
    const status = readJson(runPaths.statusPath);
    if (status && status.mode === "running" && lockActive(runPaths)) {
      const pending = [];
      for (const app of config.apps) {
        const state = status.apps?.[app.name];
        if (!state || state.status !== "running") pending.push(`app:${app.name}`);
      }
      if (config.proxy.enabled && status.proxy?.status !== "running") pending.push("proxy");
      if (config.workers.enabled) {
        for (const worker of config.workers.components) {
          const state = status.workers?.[worker.name];
          if (!state || state.status !== "running") pending.push(`worker:${worker.name}`);
        }
      }
      if (pending.length === 0) {
        console.log("[watchdog] Servicios listos.");
        return 0;
      }
      lastPending = pending;
    } else if (status) {
      lastPending = [`modo:${status.mode}`];
    } else {
      lastPending = ["sin estado del watchdog"];
    }
    await sleep(1000);
  }
  console.error(`[watchdog] Tiempo de espera agotado. Pendientes: ${lastPending.join(", ") || "desconocido"}`);
  return 1;
}

async function ensureDaemon(paths, runPaths) {
  if (lockActive(runPaths)) {
    console.log("[watchdog] ya esta activo.");
    return 0;
  }
  const script = fileURLToPath(import.meta.url);
  const child = spawn(process.execPath, [script], {
    cwd: ROOT,
    env: childEnv(paths),
    detached: true,
    windowsHide: true,
    stdio: "ignore",
  });
  child.unref();
  const deadline = Date.now() + 8_000;
  while (Date.now() < deadline) {
    if (lockActive(runPaths)) {
      console.log(`[watchdog] iniciado en segundo plano (PID ${readJson(runPaths.lockPath)?.pid}).`);
      return 0;
    }
    await sleep(200);
  }
  console.error("[watchdog] No se pudo iniciar el watchdog en segundo plano.");
  return 1;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.mode === "help") {
    printHelp();
    return;
  }
  const paths = resolveRuntimePaths();
  loadEnv(paths);
  const runPaths = getRunPaths(paths);
  const logger = createLogger(paths);

  if (opts.mode === "maintenance-on") {
    setMaintenance(runPaths, opts.reason);
    console.log(`[watchdog] Modo mantenimiento activado: ${opts.reason}`);
    return;
  }
  if (opts.mode === "maintenance-off") {
    clearMaintenance(runPaths);
    console.log("[watchdog] Modo mantenimiento desactivado.");
    return;
  }
  if (opts.mode === "status") {
    const status = readJson(runPaths.statusPath) || { exists: false };
    const lock = readJson(runPaths.lockPath);
    const running = Boolean(lock && isProcessAlive(Number(lock.pid)));
    console.log(JSON.stringify({ watchdogRunning: running, lock, status }, null, 2));
    return;
  }

  const { config, configPath } = loadConfig(paths);

  if (opts.mode === "stop-all") {
    await stopAllComponents(config, paths, logger);
    console.log("[watchdog] Servicios detenidos.");
    return;
  }
  if (opts.mode === "daemon") {
    process.exitCode = await ensureDaemon(paths, runPaths);
    return;
  }
  if (opts.mode === "wait-ready") {
    process.exitCode = await waitReady(config, runPaths, opts.timeoutMs);
    return;
  }

  await runLoop(config, configPath, paths, logger, opts.mode === "once");
}

main().catch((err) => {
  console.error(`[watchdog] ERROR: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
