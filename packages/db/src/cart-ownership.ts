import type { DbClient } from "./menu-day";

const CART_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/;

export class CartOwnershipError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CartOwnershipError";
  }
}

export function normalizeCartId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!CART_ID_PATTERN.test(trimmed)) return null;
  return trimmed;
}

export async function ensureCartOwned(
  db: DbClient,
  rawCartId: unknown,
  userId: string,
): Promise<string> {
  if (!userId) {
    throw new CartOwnershipError("No autorizado");
  }
  const cartId = normalizeCartId(rawCartId);
  if (!cartId) {
    throw new CartOwnershipError(
      "El ticket no tiene una identidad válida. Recarga la página.",
    );
  }

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const existing = await db.cartSession.findUnique({
      where: { cartId },
      select: { userId: true },
    });
    if (existing) {
      if (existing.userId !== userId) {
        throw new CartOwnershipError(
          "Este ticket pertenece a otro usuario. Limpia el carrito o recarga la página.",
        );
      }
      return cartId;
    }
    try {
      await db.cartSession.create({ data: { cartId, userId } });
      return cartId;
    } catch (error) {
      const code =
        typeof error === "object" && error !== null && "code" in error
          ? (error as { code?: unknown }).code
          : null;
      if (code !== "P2002") throw error;
    }
  }

  throw new CartOwnershipError(
    "No se pudo confirmar la identidad del ticket. Intenta de nuevo.",
  );
}
