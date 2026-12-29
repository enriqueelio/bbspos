export const CART_ID_STORAGE_KEY = "bbspos-pos-cart-id";
export const CART_ID_COOKIE = "bbspos_pos_cart_id";

function safeOwnerId(ownerId: string): string {
  const normalized = ownerId.trim().replace(/[^A-Za-z0-9_-]/g, "_");
  return normalized || "anon";
}

export function cartIdStorageKey(ownerId: string): string {
  return `${CART_ID_STORAGE_KEY}:${safeOwnerId(ownerId)}`;
}

export function cartIdCookieName(ownerId: string): string {
  return `${CART_ID_COOKIE}_${safeOwnerId(ownerId)}`;
}

export function mirrorCartIdCookie(cartId: string, ownerId: string) {
  if (typeof document === "undefined" || !cartId || !ownerId) return;
  document.cookie = `${cartIdCookieName(ownerId)}=${encodeURIComponent(cartId)}; path=/; max-age=31536000; samesite=lax`;
}
