import { getServerSession } from "next-auth";
import { prisma } from "@bbspos/db";
import { authOptions } from "@/lib/auth";
import type { Role } from "@bbspos/types";
import { hasOrderAccess } from "@/lib/session-access";

export { hasOrderAccess };

export async function getActiveOrderUser(userId: string | null | undefined) {
  if (!userId) return null;
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, role: true, active: true },
  });
  if (!user || !user.active || !hasOrderAccess(user.role)) return null;
  return { id: user.id, role: user.role as Role };
}

export async function getRequiredSession() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    throw new Error("No autorizado");
  }
  const activeUser = await getActiveOrderUser(session.user.id);
  if (!activeUser) {
    throw new Error("No autorizado");
  }
  session.user.id = activeUser.id;
  session.user.role = activeUser.role;
  return session;
}
