// Identidad de la caja para el apartado de cupo de los almuerzos.
// Vive en localStorage y se refleja en cookie para que el server component del
// catálogo sepa qué apartados son propios de esta caja.

export const CART_ID_STORAGE_KEY = "bbspos-pos-cart-id";
export const CART_ID_COOKIE = "bbspos_pos_cart_id";

export function mirrorCartIdCookie(cartId: string) {
  if (typeof document === "undefined" || !cartId) return;
  document.cookie = `${CART_ID_COOKIE}=${encodeURIComponent(cartId)}; path=/; max-age=31536000; samesite=lax`;
}
