import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { Role } from "@bbspos/types";
import { authOptions } from "@/lib/auth";
import {
  getBackupSuggestions,
  getDataPaths,
  listBackups,
  readPendingRestore,
} from "@/lib/database";
import { DatabaseClient } from "./database-client";

export const dynamic = "force-dynamic";

export default async function DatabasePage() {
  const session = await getServerSession(authOptions);
  if (!session?.user) redirect("/login");
  if (
    session.user.role !== Role.ADMIN &&
    session.user.role !== Role.SUPER_ADMIN
  ) {
    redirect("/");
  }

  return (
    <DatabaseClient
      backups={listBackups()}
      pending={readPendingRestore()}
      canRestore={session.user.role === Role.SUPER_ADMIN}
      defaultBackupDir={getDataPaths().backupDir}
      suggestions={getBackupSuggestions()}
    />
  );
}
