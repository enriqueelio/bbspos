import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { resolveWorkerStateDir } from "./env";

const WORKER_NAME = /^[a-z0-9][a-z0-9._-]*$/;

export class WorkerAlreadyRunningError extends Error {
  readonly worker: string;
  readonly pid: number | null;
  readonly lockPath: string;

  constructor(worker: string, pid: number | null, lockPath: string) {
    super(
      `El worker "${worker}" ya esta activo${pid ? ` (PID ${pid})` : ""}. Lock: ${lockPath}`,
    );
    this.name = "WorkerAlreadyRunningError";
    this.worker = worker;
    this.pid = pid;
    this.lockPath = lockPath;
  }
}

export interface WorkerLockInfo {
  worker: string;
  pid: number;
  id: string;
  startedAt: string;
}

export interface WorkerHeartbeat {
  worker: string;
  pid: number;
  status: "running" | "stopped";
  startedAt: string;
  updatedAt: string;
  intervalMs: number;
  once: boolean;
  lastTickAt: string | null;
  lastTickOk: boolean | null;
  consecutiveFailures: number;
  lastError: string | null;
}

export interface WorkerDefinition {
  name: string;
  intervalMs: number;
  tick: () => Promise<void> | void;
  once?: boolean;
  stateDir?: string;
  heartbeatMs?: number;
}

export interface WorkerPaths {
  stateDir: string;
  lockPath: string;
  heartbeatPath: string;
  stopPath: string;
}

export function getWorkerPaths(name: string, stateDir?: string): WorkerPaths {
  if (!WORKER_NAME.test(name)) {
    throw new Error(`Nombre de worker invalido: ${name}`);
  }
  const dir = path.resolve(stateDir ?? resolveWorkerStateDir());
  return {
    stateDir: dir,
    lockPath: path.join(dir, `${name}.lock`),
    heartbeatPath: path.join(dir, `${name}.heartbeat.json`),
    stopPath: path.join(dir, `${name}.stop.json`),
  };
}

export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

function readJsonFile<T>(filePath: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
  } catch {
    return null;
  }
}

function writeJsonAtomic(filePath: string, value: unknown): void {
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

export function readWorkerLock(
  name: string,
  stateDir?: string,
): WorkerLockInfo | null {
  return readJsonFile<WorkerLockInfo>(getWorkerPaths(name, stateDir).lockPath);
}

export function readWorkerHeartbeat(
  name: string,
  stateDir?: string,
): WorkerHeartbeat | null {
  return readJsonFile<WorkerHeartbeat>(
    getWorkerPaths(name, stateDir).heartbeatPath,
  );
}

function acquireWorkerLock(
  name: string,
  stateDir: string,
): WorkerLockInfo & { release: () => void } {
  const paths = getWorkerPaths(name, stateDir);
  fs.mkdirSync(paths.stateDir, { recursive: true });
  const info: WorkerLockInfo = {
    worker: name,
    pid: process.pid,
    id: crypto.randomUUID(),
    startedAt: new Date().toISOString(),
  };

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const fd = fs.openSync(paths.lockPath, "wx");
      try {
        fs.writeFileSync(fd, JSON.stringify(info, null, 2) + "\n", "utf8");
      } finally {
        fs.closeSync(fd);
      }
      return {
        ...info,
        release: () => {
          const current = readWorkerLock(name, stateDir);
          if (current && current.id === info.id) {
            fs.rmSync(paths.lockPath, { force: true });
          }
        },
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      const existing = readWorkerLock(name, stateDir);
      if (existing && isProcessAlive(existing.pid)) {
        throw new WorkerAlreadyRunningError(name, existing.pid, paths.lockPath);
      }
      if (!existing) {
        let ageMs = Infinity;
        try {
          ageMs = Date.now() - fs.statSync(paths.lockPath).mtimeMs;
        } catch {
          continue;
        }
        if (ageMs < 10_000) {
          throw new WorkerAlreadyRunningError(name, null, paths.lockPath);
        }
      }
      fs.rmSync(paths.lockPath, { force: true });
    }
  }
  throw new WorkerAlreadyRunningError(name, null, paths.lockPath);
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export async function runWorker(def: WorkerDefinition): Promise<number> {
  const once = def.once ?? false;
  if (!Number.isFinite(def.intervalMs) || def.intervalMs < 100) {
    throw new Error(`Intervalo invalido para worker "${def.name}": ${def.intervalMs}`);
  }

  const stateDir = def.stateDir ?? resolveWorkerStateDir();
  const paths = getWorkerPaths(def.name, stateDir);
  const lock = acquireWorkerLock(def.name, stateDir);
  const startedAt = new Date().toISOString();
  let lastTickAt: string | null = null;
  let lastTickOk: boolean | null = null;
  let consecutiveFailures = 0;
  let lastError: string | null = null;
  let stopping = false;
  let exitCode = 0;
  let timer: NodeJS.Timeout | null = null;
  let wake: (() => void) | null = null;

  const writeHeartbeat = (status: WorkerHeartbeat["status"]): void => {
    const heartbeat: WorkerHeartbeat = {
      worker: def.name,
      pid: process.pid,
      status,
      startedAt,
      updatedAt: new Date().toISOString(),
      intervalMs: def.intervalMs,
      once,
      lastTickAt,
      lastTickOk,
      consecutiveFailures,
      lastError,
    };
    writeJsonAtomic(paths.heartbeatPath, heartbeat);
  };

  const updateHeartbeatSafe = (status: WorkerHeartbeat["status"]): void => {
    try {
      writeHeartbeat(status);
    } catch (err) {
      console.error(`[${def.name}] no se pudo escribir heartbeat: ${errorMessage(err)}`);
    }
  };

  try {
    writeHeartbeat("running");
  } catch (err) {
    lock.release();
    throw err;
  }

  const heartbeatMs = Math.max(
    1_000,
    Math.min(def.heartbeatMs ?? 10_000, def.intervalMs),
  );

  const stopHandler = (): void => {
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

  const heartbeatTimer = once
    ? null
    : setInterval(() => updateHeartbeatSafe("running"), heartbeatMs);
  const stopRequestTimer = once
    ? null
    : setInterval(() => {
        if (stopping) return;
        const request = readJsonFile<{ pid?: number }>(paths.stopPath);
        if (request?.pid === process.pid) stopHandler();
      }, 1_000);

  process.once("SIGINT", stopHandler);
  process.once("SIGTERM", stopHandler);
  if (process.platform === "win32") process.once("SIGBREAK", stopHandler);

  const executeTick = async (): Promise<void> => {
    lastTickAt = new Date().toISOString();
    try {
      await def.tick();
      consecutiveFailures = 0;
      lastTickOk = true;
      lastError = null;
    } catch (err) {
      consecutiveFailures += 1;
      lastTickOk = false;
      lastError = errorMessage(err);
      console.error(`[${def.name}] error: ${lastError}`);
      if (once) exitCode = 1;
    }
    updateHeartbeatSafe("running");
  };

  const waitInterval = (): Promise<void> =>
    new Promise((resolve) => {
      wake = resolve;
      timer = setTimeout(() => {
        timer = null;
        wake = null;
        resolve();
      }, def.intervalMs);
    });

  try {
    await executeTick();
    while (!once && !stopping) {
      await waitInterval();
      if (stopping) break;
      await executeTick();
    }
  } finally {
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    if (stopRequestTimer) clearInterval(stopRequestTimer);
    if (timer) clearTimeout(timer);
    process.removeListener("SIGINT", stopHandler);
    process.removeListener("SIGTERM", stopHandler);
    if (process.platform === "win32") process.removeListener("SIGBREAK", stopHandler);
    updateHeartbeatSafe("stopped");
    try {
      const request = readJsonFile<{ pid?: number }>(paths.stopPath);
      if (request?.pid === process.pid) fs.rmSync(paths.stopPath, { force: true });
    } catch {
      void 0;
    }
    try {
      lock.release();
    } catch (err) {
      console.error(`[${def.name}] no se pudo liberar el lock: ${errorMessage(err)}`);
    }
  }

  return exitCode;
}
