import { prisma } from "@bbspos/db";
import { NextResponse } from "next/server";
import { getRequiredSession } from "@/lib/session";

/** Salsas disponibles para las Alitas Mixtas (catálogo en BD, no hardcodeadas). */
export async function GET() {
  try {
    await getRequiredSession();
  } catch {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }
  const sauces = await prisma.alitaSauce.findMany({
    where: { available: true },
    orderBy: { name: "asc" },
  });
  return NextResponse.json(sauces);
}