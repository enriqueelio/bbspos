import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
);

export function resolveRuntimePaths(env = process.env) {
  const dataDir = env.BBSPOS_DATA_DIR?.trim()
    ? path.resolve(env.BBSPOS_DATA_DIR)
    : process.platform === "win32"
      ? path.resolve("C:/bbspos-data")
      : path.join(os.tmpdir(), "bbspos-data");
  const configDir = env.BBSPOS_CONFIG_DIR?.trim()
    ? path.resolve(env.BBSPOS_CONFIG_DIR)
    : path.join(dataDir, "config");
  const logDir = env.BBSPOS_LOG_DIR?.trim()
    ? path.resolve(env.BBSPOS_LOG_DIR)
    : path.join(dataDir, "logs");
  const workerStateDir = env.BBSPOS_WORKER_STATE_DIR?.trim()
    ? path.resolve(env.BBSPOS_WORKER_STATE_DIR)
    : path.join(dataDir, "run", "workers");
  const backupDir = env.BBSPOS_BACKUP_DIR?.trim()
    ? path.resolve(env.BBSPOS_BACKUP_DIR)
    : path.join(dataDir, "backups");
  const tlsDir = env.BBSPOS_TLS_DIR?.trim()
    ? path.resolve(env.BBSPOS_TLS_DIR)
    : path.join(configDir, "tls");
  return {
    root: ROOT,
    dataDir,
    configDir,
    logDir,
    workerLogDir: path.join(logDir, "workers"),
    workerStateDir,
    backupDir,
    tlsDir,
    envFile: env.BBSPOS_ENV_FILE?.trim()
      ? path.resolve(env.BBSPOS_ENV_FILE)
      : path.join(configDir, "bbspos.env"),
  };
}
