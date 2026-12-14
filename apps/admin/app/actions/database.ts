"use server";

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { revalidatePath } from "next/cache";
import { Role } from "@bbspos/types";
import { getRequiredSession } from "@/lib/session";
import type { FolderListing } from "@/lib/database-types";
import {
  createBackupCopy,
  getDataPaths,
  listFolder,
  readPendingRestore,
  resolveBackupPath,
} from "@/lib/database";

const execFileAsync = promisify(execFile);

export interface DatabaseActionResult {
  ok: boolean;
  message: string;
}

export type ListFolderResult =
  | { ok: true; listing: FolderListing }
  | { ok: false; message: string };

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Ocurrió un error inesperado.";
}

async function requireAdmin() {
  const session = await getRequiredSession();
  if (
    session.user.role !== Role.ADMIN &&
    session.user.role !== Role.SUPER_ADMIN
  ) {
    throw new Error("Solo los administradores pueden gestionar la base de datos.");
  }
  return session;
}

async function requireSuperAdmin() {
  const session = await getRequiredSession();
  if (session.user.role !== Role.SUPER_ADMIN) {
    throw new Error("Solo el Super Admin puede restaurar la base de datos.");
  }
  return session;
}

function parseJsonOutput(text: string): Record<string, unknown> {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end === -1 || end < start) {
    throw new Error("El script no devolvió una respuesta válida.");
  }
  return JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
}

async function runNodeScript(
  script: string,
  args: string[] = [],
  extraEnv: Record<string, string> = {},
): Promise<string> {
  const { root } = getDataPaths();
  const { stdout } = await execFileAsync(process.execPath, [script, ...args], {
    cwd: root,
    env: { ...process.env, ...extraEnv },
    timeout: 120_000,
    maxBuffer: 10 * 1024 * 1024,
    windowsHide: true,
  });
  return stdout;
}

export async function createBackupAction(
  destination?: string,
): Promise<DatabaseActionResult> {
  try {
    await requireAdmin();
    const result = await createBackupCopy(destination);
    revalidatePath("/database");
    const size = (result.bytes / 1024 / 1024).toFixed(2);
    const message = result.extraPath
      ? `Copia creada: ${result.backupName} (${size} MB). Guardada en ${path.dirname(result.extraPath)} y en la carpeta de backups del admin.`
      : `Copia creada: ${result.backupName} (${size} MB) en ${path.dirname(result.backupPath)}.`;
    return { ok: true, message };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

export async function listFolderAction(
  requested?: string,
): Promise<ListFolderResult> {
  try {
    await requireAdmin();
    return { ok: true, listing: await listFolder(requested) };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

export async function scheduleRestoreAction(
  backupName: string,
): Promise<DatabaseActionResult> {
  try {
    const session = await requireSuperAdmin();
    const paths = getDataPaths();
    const backupPath = resolveBackupPath(backupName);

    const stdout = await runNodeScript(
      path.join(paths.root, "packages", "db", "scripts", "verify-db.mjs"),
      [backupPath],
    );
    const check = parseJsonOutput(stdout);
    if (check.ok !== true) {
      throw new Error("El backup no pasó la verificación de integridad.");
    }

    const request = {
      name: backupName,
      requestedBy: session.user.name || session.user.id,
      at: new Date().toISOString(),
    };
    await writeFile(paths.requestPath, JSON.stringify(request, null, 2), "utf8");
    revalidatePath("/database");
    return {
      ok: true,
      message:
        "Restauración programada. Reinicia los servidores para aplicarla.",
    };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

export async function cancelRestoreAction(): Promise<DatabaseActionResult> {
  try {
    await requireAdmin();
    const paths = getDataPaths();
    await rm(paths.requestPath, { force: true });
    revalidatePath("/database");
    return { ok: true, message: "Restauración pendiente cancelada." };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

export async function restartAndApplyAction(): Promise<DatabaseActionResult> {
  try {
    await requireSuperAdmin();
    const pending = readPendingRestore();
    if (!pending) {
      throw new Error("No hay una restauración pendiente.");
    }
    if (!pending.exists) {
      throw new Error("El backup de la restauración pendiente ya no existe.");
    }

    const paths = getDataPaths();
    await execFileAsync(
      "powershell.exe",
      [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        path.join(paths.root, "scripts", "launch-restart.ps1"),
      ],
      {
        cwd: paths.root,
        timeout: 30_000,
        windowsHide: true,
      },
    );
    return {
      ok: true,
      message:
        "Reinicio lanzado. La página se desconectará y volverá en unos segundos.",
    };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}
