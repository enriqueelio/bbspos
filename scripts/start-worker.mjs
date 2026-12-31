#!/usr/bin/env node
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { ROOT, resolveRuntimePaths } from "./lib/bbspos-paths.mjs";

export const WORKERS = {
  "telegram-alert": "scripts/telegram-alert-worker.ts",
  "daily-report": "scripts/daily-report-worker.ts",
  "menu-day-cleanup": "scripts/menu-day-cleanup-worker.ts",
};

function parseArgs(argv) {
  const out = { name: null, extra: [] };
  for (const arg of argv) {
    if (!arg.startsWith("-") && !out.name) out.name = arg;
    else out.extra.push(arg);
  }
  return out;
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

function lockIsActive(lockPath) {
  if (!fs.existsSync(lockPath)) return null;
  try {
    const info = JSON.parse(fs.readFileSync(lockPath, "utf8"));
    return isProcessAlive(Number(info.pid)) ? info : null;
  } catch {
    return null;
  }
}

function findTsxCli() {
  const candidates = [
    path.join(ROOT, "packages", "db", "node_modules", "tsx", "dist", "cli.mjs"),
    path.join(ROOT, "node_modules", "tsx", "dist", "cli.mjs"),
  ];
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? null;
}

function launchWorker(name, paths, tsxCli, extraArgs = []) {
  const relativeScript = WORKERS[name];
  if (!relativeScript) throw new Error(`Worker desconocido: ${name}`);
  const dbDir = path.join(ROOT, "packages", "db");
  const scriptPath = path.join(dbDir, relativeScript);
  if (!fs.existsSync(scriptPath)) throw new Error(`Falta el script: ${scriptPath}`);

  fs.mkdirSync(paths.workerLogDir, { recursive: true });
  const lockPath = path.join(paths.workerStateDir, `${name}.lock`);
  const active = lockIsActive(lockPath);
  if (active) {
    console.log(`[start-worker] ${name} ya esta activo (PID ${active.pid}); no se lanza otro.`);
    return null;
  }

  const logFile = path.join(paths.workerLogDir, `${name}.log`);
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  const fd = fs.openSync(logFile, "a");
  const child = spawn(process.execPath, [tsxCli, scriptPath, ...extraArgs], {
    cwd: dbDir,
    env: process.env,
    detached: true,
    windowsHide: true,
    stdio: ["ignore", fd, fd],
  });
  fs.closeSync(fd);
  child.unref();
  console.log(`[start-worker] ${name} lanzado (PID ${child.pid}). Log: ${logFile}`);
  return child;
}

const { name, extra } = parseArgs(process.argv.slice(2));
if (!name) {
  console.error(`[start-worker] Uso: node scripts/start-worker.mjs <${Object.keys(WORKERS).join("|")}|all>`);
  process.exit(2);
}
const names = name === "all" ? Object.keys(WORKERS) : [name];
for (const workerName of names) {
  if (!WORKERS[workerName]) {
    console.error(`[start-worker] Worker desconocido: ${workerName}`);
    process.exit(2);
  }
}

const tsxCli = findTsxCli();
if (!tsxCli) {
  console.error("[start-worker] No se encontro tsx en packages/db/node_modules ni en la raiz.");
  process.exit(1);
}
const paths = resolveRuntimePaths();
for (const workerName of names) {
  try {
    launchWorker(workerName, paths, tsxCli, workerName === names[0] ? extra : []);
  } catch (err) {
    console.error(`[start-worker] ERROR ${workerName}: ${err instanceof Error ? err.message : err}`);
    process.exitCode = 1;
  }
}
