"use client";

import { useSyncExternalStore } from "react";
import {
  cartToppingsKey,
  type BobaType,
  type CartItem,
  type CartTopping,
  type CategoryKey,
  type Flavor,
  type FlavorCategory,
  type Size,
} from "@bbspos/types";
import {
  CART_ID_STORAGE_KEY,
  mirrorCartIdCookie,
} from "@/lib/cart-id";

export type PosDeliveryType = "MESA" | "LLEVAR" | "DELIVERY";

export interface AddPosItemInput {
  size: Size;
  flavor: Flavor;
  category: FlavorCategory;
  bobaType: BobaType;
  unitPrice: number;
  toppings: CartTopping[];
}

export interface AddPosMenuItemInput {
  menuItemId: string;
  name: string;
  category: CategoryKey;
  /** Nombre de la categoría (Category.name), para la UI del ticket. */
  categoryName: string;
  unitPrice: number;
  /** Id de la variante (MenuItemOption) elegida, p.ej. un tamaño de alitas.
   *  El server lo usa para recalcular el precio sin confiar en unitPrice. */
  optionId?: string | null;
  optionName: string | null;
  /** Detalle elegido por el cajero (p.ej. salsas de las Alitas Mixtas); se
   *  imprime en la comanda y se guarda en el pedido. */
  detail?: string | null;
}

export interface PosCartSnapshot {
  items: CartItem[];
  customerName: string;
  /** Cliente vinculado elegido en el autocompletado; null si es texto libre. */
  customerId: string | null;
  deliveryType: PosDeliveryType | "";
  notes: string;
  /** Hora pactada de una reserva en ISO 8601; "" = pedido normal sin reserva. */
  scheduledFor: string;
  /** Minutos antes de la hora pactada en que hay que avisar/iluminar la
   *  reserva en la cola (se configura por reserva al crearla; default 30). */
  reserveLeadMin: number;
  /** Id del pedido que se está editando (reserva sin confirmar cargada desde
   *  la cola); null = venta nueva. Al enviar reemplaza ítems/campos del pedido
   *  en vez de crear uno nuevo. */
  editingOrderId: string | null;
}

const listeners = new Set<() => void>();

const STORAGE_KEY = "bbspos-pos-cart";

// Los ítems guardados antes de la unión discriminada no traen `kind`: eran
// siempre bebidas. Se normalizan a "DRINK" para que las sesiones previas
// sigan funcionando sin perder el carrito.
function normalizeStoredItem(item: unknown): CartItem | null {
  if (!item || typeof item !== "object") return null;
  const raw = item as Record<string, unknown>;
  if (raw.kind === "MENU_ITEM") {
    return {
      ...(raw as object),
      optionId: "optionId" in raw ? raw.optionId : null,
      optionName: "optionName" in raw ? raw.optionName : null,
      detail: "detail" in raw ? raw.detail : null,
    } as CartItem;
  }
  const toppings = Array.isArray(raw.toppings)
    ? raw.toppings
        .filter(
          (t): t is Record<string, unknown> =>
            Boolean(t) && typeof t === "object",
        )
        .map((t) => {
          const qty =
            typeof t.qty === "number" &&
            Number.isSafeInteger(t.qty) &&
            t.qty > 0
              ? t.qty
              : 1;
          return { ...t, qty };
        })
    : raw.toppings;
  return {
    ...raw,
    kind: "DRINK",
    toppings,
  } as unknown as CartItem;
}

function loadFromStorage(): Partial<PosCartSnapshot> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Partial<PosCartSnapshot>;
    return parsed;
  } catch {
    return {};
  }
}

function persistState() {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    // Almacenamiento no disponible: se ignora.
  }
}

const stored = loadFromStorage();
let items: CartItem[] = Array.isArray(stored.items)
  ? stored.items
      .map(normalizeStoredItem)
      .filter((i): i is CartItem => Boolean(i))
  : [];
let customerName =
  typeof stored.customerName === "string" ? stored.customerName : "";
// Cliente vinculado (autocompletado): se persiste con el resto del carrito.
let customerId =
  typeof stored.customerId === "string" && stored.customerId
    ? stored.customerId
    : null;
// El tipo de entrega arranca sin ninguno preseleccionado; el cliente/mesero
// elige "Para mesa" o "Para llevar" (o se toma por defecto al enviar).
let deliveryType: PosDeliveryType | "" = "";
let notes = typeof stored.notes === "string" ? stored.notes : "";
let scheduledFor = typeof stored.scheduledFor === "string" ? stored.scheduledFor : "";
let reserveLeadMin =
  typeof stored.reserveLeadMin === "number" && stored.reserveLeadMin > 0
    ? stored.reserveLeadMin
    : 30;
let editingOrderId =
  typeof stored.editingOrderId === "string" && stored.editingOrderId
    ? stored.editingOrderId
    : null;

/** Identidad de esta caja para el apartado de cupo de los almuerzos. Distingue
 *  "las unidades que esta caja tiene en el ticket" de "las que tienen las
 *  demás", y es lo que se manda al servidor para apartar y soltar. Vive fuera
 *  del snapshot del carrito a propósito: el carrito se vacía al confirmar un
 *  pedido y el ticket siguiente vuelve a apartar con la misma identidad. */
function newCartId() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `cart-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

let memoryCartId = "";

function loadCartId(): string {
  if (typeof window === "undefined") return "";
  try {
    const saved = window.localStorage.getItem(CART_ID_STORAGE_KEY);
    if (saved) {
      mirrorCartIdCookie(saved);
      return saved;
    }
    const fresh = newCartId();
    window.localStorage.setItem(CART_ID_STORAGE_KEY, fresh);
    mirrorCartIdCookie(fresh);
    return fresh;
  } catch {
    // Sin almacenamiento el id solo vive en memoria: el apartado funciona
    // igual mientras la pestaña no se recargue.
    if (!memoryCartId) {
      memoryCartId = newCartId();
      mirrorCartIdCookie(memoryCartId);
    }
    return memoryCartId;
  }
}

const cartId = loadCartId();

let snapshot: PosCartSnapshot = {
  items,
  customerName,
  customerId,
  deliveryType,
  notes,
  scheduledFor,
  reserveLeadMin,
  editingOrderId,
};

function currentState(): PosCartSnapshot {
  return {
    items,
    customerName,
    customerId,
    deliveryType,
    notes,
    scheduledFor,
    reserveLeadMin,
    editingOrderId,
  };
}

function emit() {
  snapshot = currentState();
  for (const listener of listeners) listener();
}

/** El carrito vivo, leído del módulo y no del snapshot de React. Necesario en
 *  los efectos que corren al montar: `usePosCart` devuelve el snapshot vacío del
 *  servidor mientras hidrata, así que ahí `cart.items` todavía es `[]` aunque el
 *  navegador ya tenga el ticket guardado. Reconciliar los apartados con ese
 *  carrito vacío soltaba el cupo de la caja en cada recarga. */
export function getPosState(): PosCartSnapshot {
  return currentState();
}

export function addPosItem(input: AddPosItemInput, quantity = 1) {
  const qty = Math.max(1, Math.trunc(quantity));
  const toppingKey = cartToppingsKey(input.toppings);
  const id = [
    input.category,
    input.size.name,
    input.flavor.name,
    input.bobaType.name,
    toppingKey,
  ].join("-");
  const existing = items.find((i) => i.id === id);
  if (existing) {
    items = items.map((i) =>
      i.id === id ? { ...i, quantity: i.quantity + qty } : i,
    );
  } else {
    const item: CartItem = {
      kind: "DRINK",
      id,
      size: input.size,
      flavor: input.flavor,
      category: input.category,
      bobaType: input.bobaType,
      unitPrice: input.unitPrice,
      toppings: input.toppings,
      quantity: qty,
    };
    items = [...items, item];
  }
  emit();
  persistState();
}

export function addPosMenuItem(input: AddPosMenuItemInput) {
  const id = `menu-item-${input.menuItemId}-${input.optionName ?? ""}-${
    input.detail ?? ""
  }`;
  const existing = items.find((i) => i.id === id);
  if (existing) {
    items = items.map((i) =>
      i.id === id ? { ...i, quantity: i.quantity + 1 } : i,
    );
  } else {
    const item: CartItem = {
      kind: "MENU_ITEM",
      id,
      menuItemId: input.menuItemId,
      name: input.name,
      category: input.category,
      categoryName: input.categoryName,
      unitPrice: input.unitPrice,
      optionId: input.optionId ?? null,
      optionName: input.optionName,
      detail: input.detail ?? null,
      quantity: 1,
    };
    items = [...items, item];
  }
  emit();
  persistState();
}

export function updatePosQuantity(id: string, quantity: number) {
  items = items.map((i) =>
    i.id === id ? { ...i, quantity: Math.max(1, quantity) } : i,
  );
  emit();
  persistState();
}

export function removePosItem(id: string) {
  items = items.filter((i) => i.id !== id);
  emit();
  persistState();
}

export function setPosCustomerName(name: string) {
  customerName = name;
  emit();
  persistState();
}

/** Fija (o limpia con null) el cliente elegido en el autocompletado. */
export function setPosCustomerId(id: string | null) {
  customerId = id;
  emit();
  persistState();
}

export function setPosDeliveryType(type: PosDeliveryType) {
  deliveryType = type;
  emit();
  persistState();
}

export function setPosNotes(text: string) {
  notes = text;
  emit();
  persistState();
}

/** Fija (ISO string) o limpia (con "" ) la hora pactada de una reserva. */
export function setPosScheduledFor(iso: string) {
  scheduledFor = iso;
  emit();
  persistState();
}

/** Minutos antes de la hora pactada para avisar de la reserva (>= 1). */
export function setPosReserveLeadMin(min: number) {
  reserveLeadMin = Math.max(1, Math.trunc(min));
  emit();
  persistState();
}

/** Reemplaza todos los ítems del carrito de una vez (al cargar una reserva
 *  para editar). Los ítems vienen reconstruidos desde los datos del pedido. */
export function setPosItems(newItems: CartItem[]) {
  items = [...newItems];
  emit();
  persistState();
}

/** Marca que el carrito está editando el pedido con `id` (reserva sin
 *  confirmar); null vuelve a modo venta nueva. */
export function setPosEditingOrder(id: string | null) {
  editingOrderId = id;
  emit();
  persistState();
}

export function clearPosCart() {
  items = [];
  customerName = "";
  customerId = null;
  deliveryType = "";
  notes = "";
  scheduledFor = "";
  reserveLeadMin = 30;
  editingOrderId = null;
  emit();
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Almacenamiento no disponible: se ignora.
    }
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// Snapshot fijo para el servidor (SSR/hidratación): el carrito vive en
// localStorage del navegador y el SSR debe renderizar SIEMPRE el estado vacío.
// Tras hidratar, useSyncExternalStore cambia a getSnapshot y el carrito se
// pinta con un update normal (nunca con un mismatch de hidratación).
const SERVER_SNAPSHOT: PosCartSnapshot = {
  items: [],
  customerName: "",
  customerId: null,
  deliveryType: "",
  notes: "",
  scheduledFor: "",
  reserveLeadMin: 30,
  editingOrderId: null,
};

export function usePosCart() {
  const state = useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => SERVER_SNAPSHOT,
  );
  return {
    ...state,
    /** Identidad de esta caja para el apartado de cupo de almuerzos. */
    cartId,
    addItem: addPosItem,
    addMenuItem: addPosMenuItem,
    updateQuantity: updatePosQuantity,
    removeItem: removePosItem,
    setCustomerName: setPosCustomerName,
    setCustomerId: setPosCustomerId,
    setDeliveryType: setPosDeliveryType,
    setNotes: setPosNotes,
    setScheduledFor: setPosScheduledFor,
    setReserveLeadMin: setPosReserveLeadMin,
    setItems: setPosItems,
    setEditingOrder: setPosEditingOrder,
    clear: clearPosCart,
  };
}