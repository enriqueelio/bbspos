import { execFileSync, spawnSync } from "node:child_process";
import net from "node:net";

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

export function portOpen(port, host = "127.0.0.1", timeoutMs = 500) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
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

function psQuote(value) {
  return String(value).replace(/'/g, "''");
}

export function powershell(script, timeout = 15_000) {
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  return execFileSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-EncodedCommand",
      encoded,
    ],
    {
      encoding: "utf8",
      windowsHide: true,
      timeout,
      stdio: ["ignore", "pipe", "pipe"],
    },
  ).trim();
}

export function getCommandLine(pid) {
  if (!isProcessAlive(pid)) return "";
  try {
    return powershell(
      `$p = Get-CimInstance Win32_Process -Filter "ProcessId = ${Number(pid)}" -ErrorAction SilentlyContinue; if ($p) { $p.CommandLine }`,
      8_000,
    );
  } catch {
    return "";
  }
}

export function matchesCommandLine(commandLine, patterns) {
  if (!commandLine) return false;
  const normalized = commandLine.toLowerCase().replace(/\//g, "\\");
  return patterns.some((pattern) =>
    normalized.includes(String(pattern).toLowerCase().replace(/\//g, "\\")),
  );
}

export function taskkillTree(pid, force = true) {
  const args = ["/PID", String(pid), "/T"];
  if (force) args.push("/F");
  const result = spawnSync("taskkill.exe", args, {
    stdio: "ignore",
    windowsHide: true,
    timeout: 10_000,
  });
  return result.status === 0;
}

export function stopOwnedProxy(root, ports) {
  const portList = ports.map((port) => Number(port)).filter(Number.isFinite);
  const script = `
$ErrorActionPreference = 'SilentlyContinue'
$root = '${psQuote(root)}'
$ports = @(${portList.join(",")})
$found = @{}
$procs = Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue
foreach ($p in $procs) {
  $cmd = [string]$p.CommandLine
  if ($cmd -and $cmd.ToLower().Replace('/','\\') -like '*https-proxy\\proxy.mjs*' -and $cmd -like "*$root*") {
    $found[[int]$p.ProcessId] = $true
  }
}
foreach ($port in $ports) {
  $conns = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
  foreach ($c in $conns) {
    $procId = [int]$c.OwningProcess
    if ($procId -le 0) { continue }
    $p = Get-CimInstance Win32_Process -Filter "ProcessId = $procId" -ErrorAction SilentlyContinue
    $cmd = [string]$p.CommandLine
    if ($cmd -and $cmd.ToLower().Replace('/','\\') -like '*https-proxy\\proxy.mjs*' -and $cmd -like "*$root*") {
      $found[$procId] = $true
    }
  }
}
$stopped = @()
foreach ($procId in @($found.Keys)) {
  & taskkill.exe /PID $procId /T /F 2>$null | Out-Null
  $stopped += $procId
}
$stopped -join ','
`;
  try {
    const out = powershell(script, 20_000);
    const pids = out
      .split(/[\s,]+/)
      .map((value) => Number(value))
      .filter((value) => Number.isInteger(value) && value > 0);
    return { pids, ok: true };
  } catch (err) {
    return { pids: [], ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
