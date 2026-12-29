"use server";

import { revalidatePath } from "next/cache";
import {
  prisma,
  acquireLunchHold,
  ensureCartOwned,
  lunchStockByItem,
  reconcileCartLunchHolds,
  releaseLunchHold,
  todayKey,
} from "@bbspos/db";
import type { LunchStockState } from "@bbspos/types";
import { getRequiredSession } from "@/lib/session";

const MAX_SYNC_LINES = 200;
const MAX_HOLD_QUANTITY = 100;

function validMenuItemId(raw: unknown): string {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    throw new Error("El plato seleccionado no es válido.");
  }
  return raw.trim();
}

function validQuantity(raw: unknown): number {
  if (
    typeof raw !== "number" ||
    !Number.isInteger(raw) ||
    raw < 1 ||
    raw > MAX_HOLD_QUANTITY
  ) {
    throw new Error("La cantidad no es válida.");
  }
  return raw;
}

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
    { excludeCartId: cartId },
  );
  return rows.get(item.id) ?? null;
}

/** Aparta una unidad para el ticket en curso del mesero. */
export async function holdLunchUnits(
  cartId: string,
  menuItemId: string,
  quantity = 1,
): Promise<LunchStockState> {
  const session = await getRequiredSession();
  const ownedCartId = await ensureCartOwned(prisma, cartId, session.user.id);
  const validItemId = validMenuItemId(menuItemId);
  const validQty = validQuantity(quantity);
  const state = await acquireLunchHold(ownedCartId, validItemId, validQty);
  revalidatePath("/");
  return state;
}

/** Devuelve unidades al común cuando el mesero quita o reduce una línea. */
export async function unholdLunchUnits(
  cartId: string,
  menuItemId: string,
  quantity = 1,
): Promise<LunchStockState | null> {
  const session = await getRequiredSession();
  const ownedCartId = await ensureCartOwned(prisma, cartId, session.user.id);
  const validItemId = validMenuItemId(menuItemId);
  const validQty = validQuantity(quantity);
  await releaseLunchHold(ownedCartId, validItemId, validQty);
  revalidatePath("/");
  return stockForThisCart(ownedCartId, validItemId);
}

/** Reconcilia los apartados de la caja con las líneas actuales del ticket. */
export async function syncLunchHolds(
  cartId: string,
  lines: { menuItemId: string; quantity: number }[],
): Promise<{ lost: string[] }> {
  const session = await getRequiredSession();
  const ownedCartId = await ensureCartOwned(prisma, cartId, session.user.id);
  if (!Array.isArray(lines)) {
    throw new Error("Las líneas del carrito no son válidas.");
  }
  if (lines.length > MAX_SYNC_LINES) {
    throw new Error("El carrito tiene demasiadas líneas.");
  }
  const normalized = lines.map((line) => ({
    menuItemId: validMenuItemId(line?.menuItemId),
    quantity: validQuantity(line?.quantity),
  }));
  const result = await reconcileCartLunchHolds(ownedCartId, normalized);
  revalidatePath("/");
  return { lost: result.lost };
}
