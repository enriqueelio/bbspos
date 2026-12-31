#!/usr/bin/env node
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveRuntimePaths } from "./lib/bbspos-paths.mjs";

const APPS = {
  store: { filter: "@bbspos/store", port: 3000 },
  admin: { filter: "@bbspos/admin", port: 3001 },
  cajero: { filter: "@bbspos/cajero", port: 3002 },
  mesero: { filter: "@bbspos/mesero", port: 3003 },
};

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--app" || arg === "-a") out.app = argv[++i];
    else if (arg === "--mode" || arg === "-m") out.mode = argv[++i];
    else if (arg.startsWith("--app=")) out.app = arg.slice(6);
    else if (arg.startsWith("--mode=")) out.mode = arg.slice(7);
  }
  return out;
}

const { app, mode: rawMode } = parseArgs(process.argv.slice(2));
const mode = (rawMode || "prod").toLowerCase();

if (!app || !APPS[app]) {
  console.error(`[start-server] app invalida: ${app ?? "(vacia)"}. Usa: store, admin, cajero, mesero.`);
  process.exit(1);
}
if (mode !== "dev" && mode !== "prod") {
  console.error(`[start-server] modo invalido: ${mode}. Usa: dev o prod.`);
  process.exit(1);
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(scriptDir, "..");
const info = APPS[app];
const runtimePaths = resolveRuntimePaths();
const stateDir = path.join(process.env.LOCALAPPDATA || os.homedir(), "bbspos");
const startFile = path.join(stateDir, `${app}.start.json`);
const logDir = path.join(runtimePaths.logDir, "apps");
const logFile = path.join(logDir, `${app}${mode === "prod" ? "" : "-dev"}.log`);
const hiddenLauncher = path.join(scriptDir, "start-server-hidden.vbs");
const wscript = path.join(process.env.WINDIR || "C:\\Windows", "System32", "wscript.exe");

fs.mkdirSync(stateDir, { recursive: true });
fs.mkdirSync(logDir, { recursive: true });

if (!fs.existsSync(hiddenLauncher)) {
  console.error(`[start-server] falta ${hiddenLauncher}.`);
  process.exit(1);
}
if (!fs.existsSync(wscript)) {
  console.error(`[start-server] no se encontro wscript.exe en ${wscript}.`);
  process.exit(1);
}

if (mode === "prod") {
  const buildId = path.join(root, "apps", app, ".next", "BUILD_ID");
  if (!fs.existsSync(buildId)) {
    console.error(`[start-server] falta compilar ${app} para produccion (${buildId}). Corre build-all-prod.bat.`);
    process.exit(2);
  }
}

function portInUse(port, timeoutMs = 700) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    let settled = false;
    const done = (value) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}

if (await portInUse(info.port)) {
  console.error(`[start-server] el puerto ${info.port} ya esta en uso. Deten el proceso que lo ocupa o usa stop-servers.ps1.`);
  process.exit(3);
}

fs.appendFileSync(logFile, `\n=== ${new Date().toISOString()} :: ${app} (${mode}) ===\n`);

const child = spawn(wscript, ["//nologo", hiddenLauncher, app, mode, logFile], {
  cwd: root,
  detached: true,
  windowsHide: true,
  stdio: "ignore",
});
child.unref();

fs.writeFileSync(
  startFile,
  JSON.stringify(
    {
      app,
      mode,
      port: info.port,
      log: logFile,
      launcher: "start-server-hidden.vbs",
      startedAt: new Date().toISOString(),
    },
    null,
    2,
  ) + "\n",
);

console.log(`[start-server] ${app} (${mode}) iniciado en el puerto ${info.port}.`);
console.log(`[start-server] Log: ${logFile}`);
