"use server";

import { revalidatePath } from "next/cache";
import {
  prisma,
  acquireLunchHold,
  lunchStockByItem,
  reconcileCartLunchHolds,
  releaseLunchHold,
  todayKey,
} from "@bbspos/db";
import type { LunchStockState } from "@bbspos/types";
import { getRequiredSession } from "@/lib/session";

/** Estado de la jornada de un plato tal como lo ve esta caja (su propio
 *  apartado no le resta del disponible). */
async function stockForThisCart(
  cartId: string,
  menuItemId: string,
): Promise<LunchStockState | null> {
  const item = await prisma.menuItem.findUnique({
    where: { id: menuItemId },
    select: { id: true, name: true },
  });
  if (!item) return null;
  const rows = await lunchStockByItem(
    [{ id: item.id, name: item.name }],
    todayKey(),
    { excludeCartId: cartId || null },
  );
  return rows.get(item.id) ?? null;
}

/** Aparta una unidad para el ticket en curso del mesero. */
export async function holdLunchUnits(
  cartId: string,
  menuItemId: string,
  quantity = 1,
): Promise<LunchStockState> {
  await getRequiredSession();
  if (!cartId) {
    throw new Error("El ticket no tiene identidad de caja. Recarga la página.");
  }
  const state = await acquireLunchHold(cartId, menuItemId, quantity);
  revalidatePath("/");
  return state;
}

/** Devuelve unidades al común cuando el mesero quita o reduce una línea. */
export async function unholdLunchUnits(
  cartId: string,
  menuItemId: string,
  quantity = 1,
): Promise<LunchStockState | null> {
  await getRequiredSession();
  if (!cartId) return null;
  await releaseLunchHold(cartId, menuItemId, quantity);
  revalidatePath("/");
  return stockForThisCart(cartId, menuItemId);
}

/** Reconcilia los apartados de la caja con las líneas actuales del ticket. */
export async function syncLunchHolds(
  cartId: string,
  lines: { menuItemId: string; quantity: number }[],
): Promise<{ lost: string[] }> {
  await getRequiredSession();
  if (!cartId) return { lost: [] };
  const result = await reconcileCartLunchHolds(cartId, lines);
  revalidatePath("/");
  return { lost: result.lost };
}
