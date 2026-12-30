"use client";

import { useEffect, useSyncExternalStore } from "react";
import {
  FlavorCategory,
  type BobaType,
  type CartItem,
  type CartTopping,
  type CategoryKey,
  type Flavor,
  type FlavorCategory as FlavorCategoryType,
  type Size,
} from "@bbspos/types";
import {
  CART_ID_STORAGE_KEY,
  cartIdStorageKey,
  mirrorCartIdCookie,
} from "@/lib/cart-id";

export type PosDeliveryType = "MESA" | "LLEVAR";

export interface AddPosItemInput {
  size: Size;
  flavor: Flavor;
  category: FlavorCategoryType;
  bobaType: BobaType;
  unitPrice: number;
  toppings: CartTopping[];
}

export interface AddPosMenuItemInput {
  menuItemId: string;
  name: string;
  category: CategoryKey;
  categoryName: string;
  unitPrice: number;
  optionId?: string | null;
  optionName: string | null;
  detail?: string | null;
}

export interface PosCartSnapshot {
  items: CartItem[];
  notes: string;
  tableLabel: string;
  deliveryType: PosDeliveryType;
  recovered: boolean;
}

interface StoredCartFields {
  items: CartItem[];
  notes: string;
  tableLabel: string;
  deliveryType: PosDeliveryType;
}

interface InternalSnapshot extends PosCartSnapshot {
  ownerId: string | null;
}

interface StoredCartPayload extends StoredCartFields {
  version: 1;
  ownerId: string;
}

const STORAGE_KEY = "bbspos-pos-cart";
const STORAGE_VERSION = 1;
const EMPTY_FIELDS: StoredCartFields = {
  items: [],
  notes: "",
  tableLabel: "",
  deliveryType: "MESA",
};
const EMPTY_SNAPSHOT: InternalSnapshot = {
  ownerId: null,
  ...EMPTY_FIELDS,
  recovered: false,
};

const FLAVOR_CATEGORIES = new Set<string>(Object.values(FlavorCategory));

const listeners = new Set<() => void>();
let activeOwnerId: string | null = null;
let hydratedOwnerId: string | null = null;
let snapshot: InternalSnapshot = EMPTY_SNAPSHOT;

/** Identidad de esta caja para el apartado de cupo de los almuerzos. Vive
 *  fuera del snapshot del carrito: vaciar el ticket no cambia la caja. */
function newCartId() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `cart-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

const memoryCartIds = new Map<string, string>();
let activeCartId = "";

function loadCartId(ownerId: string): string {
  if (typeof window === "undefined" || !ownerId) return "";
  const ownKey = cartIdStorageKey(ownerId);
  try {
    const saved = window.localStorage.getItem(ownKey);
    if (saved) {
      mirrorCartIdCookie(saved, ownerId);
      return saved;
    }
    const legacy = window.localStorage.getItem(CART_ID_STORAGE_KEY);
    const cartId = legacy || newCartId();
    window.localStorage.setItem(ownKey, cartId);
    if (legacy) window.localStorage.removeItem(CART_ID_STORAGE_KEY);
    mirrorCartIdCookie(cartId, ownerId);
    return cartId;
  } catch {
    let cartId = memoryCartIds.get(ownerId);
    if (!cartId) {
      cartId = newCartId();
      memoryCartIds.set(ownerId, cartId);
    }
    mirrorCartIdCookie(cartId, ownerId);
    return cartId;
  }
}

/** El carrito vivo leído del módulo, para efectos que corren antes de que
 *  `usePosCart` termine de hidratar. */
export function getPosState(): PosCartSnapshot {
  return {
    items: snapshot.items,
    notes: snapshot.notes,
    tableLabel: snapshot.tableLabel,
    deliveryType: snapshot.deliveryType,
    recovered: snapshot.recovered,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function storedKey(ownerId: string): string {
  return `${STORAGE_KEY}:${ownerId}`;
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

function optionalString(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return null;
  return typeof value === "string" ? value : undefined;
}

function nonNegativeNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : null;
}

function positiveQuantity(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const quantity = Math.trunc(value);
  return quantity >= 1 ? quantity : null;
}

function normalizeTopping(raw: unknown): CartTopping | null {
  if (!isRecord(raw)) return null;
  const id = nonEmptyString(raw.id);
  const name = nonEmptyString(raw.name);
  const price = nonNegativeNumber(raw.price);
  if (!id || !name || price === null) return null;
  return { id, name, price, qty: positiveQuantity(raw.qty) ?? 1 };
}

function normalizeDrink(raw: Record<string, unknown>): CartItem | null {
  if (raw.kind !== undefined && raw.kind !== "DRINK") return null;
  if (!isRecord(raw.size) || !isRecord(raw.flavor) || !isRecord(raw.bobaType)) {
    return null;
  }
  const id = nonEmptyString(raw.id);
  const sizeId = nonEmptyString(raw.size.id);
  const sizeName = nonEmptyString(raw.size.name);
  const flavorId = nonEmptyString(raw.flavor.id);
  const flavorName = nonEmptyString(raw.flavor.name);
  const bobaId = nonEmptyString(raw.bobaType.id);
  const bobaName = nonEmptyString(raw.bobaType.name);
  const category =
    typeof raw.category === "string" && FLAVOR_CATEGORIES.has(raw.category)
      ? (raw.category as FlavorCategoryType)
      : null;
  const unitPrice = nonNegativeNumber(raw.unitPrice);
  const quantity = positiveQuantity(raw.quantity);

  if (
    !id ||
    !sizeId ||
    !sizeName ||
    !flavorId ||
    !flavorName ||
    !bobaId ||
    !bobaName ||
    !category ||
    unitPrice === null ||
    quantity === null ||
    !Array.isArray(raw.flavor.categories) ||
    !Array.isArray(raw.toppings)
  ) {
    return null;
  }

  const flavorCategories = raw.flavor.categories.filter(
    (value): value is FlavorCategoryType =>
      typeof value === "string" && FLAVOR_CATEGORIES.has(value),
  );
  if (flavorCategories.length === 0) return null;

  const toppings: CartTopping[] = [];
  for (const rawTopping of raw.toppings) {
    const topping = normalizeTopping(rawTopping);
    if (!topping) return null;
    toppings.push(topping);
  }

  const size: Size = {
    id: sizeId,
    name: sizeName,
    oz:
      typeof raw.size.oz === "number" && Number.isFinite(raw.size.oz)
        ? raw.size.oz
        : 0,
    available: raw.size.available !== false,
    imageUrl:
      typeof raw.size.imageUrl === "string" ? raw.size.imageUrl : null,
  };
  const flavor: Flavor = {
    id: flavorId,
    name: flavorName,
    categories: flavorCategories,
    available: raw.flavor.available !== false,
    imageUrl:
      typeof raw.flavor.imageUrl === "string" ? raw.flavor.imageUrl : null,
  };
  const bobaType: BobaType = {
    id: bobaId,
    name: bobaName,
    kind: raw.bobaType.kind === "POPPING" ? "POPPING" : "TAPIOCA",
    available: raw.bobaType.available !== false,
    imageUrl:
      typeof raw.bobaType.imageUrl === "string"
        ? raw.bobaType.imageUrl
        : null,
  };

  return {
    kind: "DRINK",
    id,
    size,
    flavor,
    category,
    bobaType,
    unitPrice,
    toppings,
    quantity,
  };
}

function normalizeMenuItem(raw: Record<string, unknown>): CartItem | null {
  const id = nonEmptyString(raw.id);
  const menuItemId = nonEmptyString(raw.menuItemId);
  const name = nonEmptyString(raw.name);
  const category = nonEmptyString(raw.category);
  const unitPrice = nonNegativeNumber(raw.unitPrice);
  const quantity = positiveQuantity(raw.quantity);
  const optionId = optionalString(raw.optionId);
  const optionName = optionalString(raw.optionName);
  const detail = optionalString(raw.detail);

  if (
    !id ||
    !menuItemId ||
    !name ||
    !category ||
    unitPrice === null ||
    quantity === null ||
    optionId === undefined ||
    optionName === undefined ||
    detail === undefined
  ) {
    return null;
  }

  const categoryName = nonEmptyString(raw.categoryName) ?? category;

  return {
    kind: "MENU_ITEM",
    id,
    menuItemId,
    name,
    category,
    categoryName,
    unitPrice,
    optionId,
    optionName,
    detail,
    quantity,
  };
}

function normalizeStoredItem(raw: unknown): CartItem | null {
  if (!isRecord(raw)) return null;
  if (raw.kind === "MENU_ITEM") return normalizeMenuItem(raw);
  if (raw.kind === "DRINK" || raw.kind === undefined) {
    return normalizeDrink(raw);
  }
  return null;
}

function parseStoredFields(
  raw: string,
  ownerId: string,
  allowLegacy: boolean,
): StoredCartFields | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;

  let data: Record<string, unknown>;
  if ("version" in parsed) {
    if (parsed.version !== STORAGE_VERSION || parsed.ownerId !== ownerId) {
      return null;
    }
    data = parsed;
  } else if (allowLegacy) {
    data = parsed;
  } else {
    return null;
  }

  if (!Array.isArray(data.items)) return null;

  const items = data.items
    .map(normalizeStoredItem)
    .filter((item): item is CartItem => Boolean(item));

  return {
    items,
    notes:
      typeof data.notes === "string"
        ? data.notes
        : typeof data.customerName === "string"
          ? data.customerName
          : "",
    tableLabel: typeof data.tableLabel === "string" ? data.tableLabel : "",
    deliveryType: data.deliveryType === "LLEVAR" ? "LLEVAR" : "MESA",
  };
}

function readStoredState(
  ownerId: string,
): StoredCartFields & { migratedLegacy: boolean } {
  if (typeof window === "undefined") {
    return { ...EMPTY_FIELDS, migratedLegacy: false };
  }

  let ownRaw: string | null = null;
  let legacyRaw: string | null = null;
  try {
    ownRaw = window.localStorage.getItem(storedKey(ownerId));
    if (ownRaw === null) {
      legacyRaw = window.localStorage.getItem(STORAGE_KEY);
    }
  } catch {
    return { ...EMPTY_FIELDS, migratedLegacy: false };
  }

  if (ownRaw !== null) {
    const parsed = parseStoredFields(ownRaw, ownerId, false);
    return { ...(parsed ?? EMPTY_FIELDS), migratedLegacy: false };
  }

  if (legacyRaw === null) {
    return { ...EMPTY_FIELDS, migratedLegacy: false };
  }

  const parsed = parseStoredFields(legacyRaw, ownerId, true);
  if (!parsed) return { ...EMPTY_FIELDS, migratedLegacy: false };
  return { ...parsed, migratedLegacy: true };
}

function writeStoredState(ownerId: string, fields: StoredCartFields): boolean {
  if (typeof window === "undefined") return false;
  const key = storedKey(ownerId);
  const hasData =
    fields.items.length > 0 ||
    fields.notes.length > 0 ||
    fields.tableLabel.length > 0 ||
    fields.deliveryType !== "MESA";

  try {
    if (!hasData) {
      window.localStorage.removeItem(key);
      return true;
    }
    const payload: StoredCartPayload = {
      version: STORAGE_VERSION,
      ownerId,
      ...fields,
    };
    window.localStorage.setItem(key, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

function removeStoredKey(key: string) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Almacenamiento no disponible: se ignora.
  }
}

function currentFields(): StoredCartFields {
  return {
    items: snapshot.items,
    notes: snapshot.notes,
    tableLabel: snapshot.tableLabel,
    deliveryType: snapshot.deliveryType,
  };
}

function persistSnapshot() {
  if (!activeOwnerId) return;
  writeStoredState(activeOwnerId, currentFields());
}

function emit() {
  for (const listener of listeners) listener();
}

function setSnapshot(next: InternalSnapshot, persist = true) {
  snapshot = next;
  if (persist) persistSnapshot();
  emit();
}

function bindOwner(ownerId: string) {
  if (!ownerId) return;
  if (activeOwnerId === ownerId && hydratedOwnerId === ownerId) return;

  activeOwnerId = ownerId;
  hydratedOwnerId = ownerId;
  activeCartId = loadCartId(ownerId);

  const loaded = readStoredState(ownerId);
  const { migratedLegacy, ...fields } = loaded;
  if (migratedLegacy) {
    if (writeStoredState(ownerId, fields)) removeStoredKey(STORAGE_KEY);
  }

  snapshot = {
    ownerId,
    ...fields,
    recovered: fields.items.length > 0,
  };
  emit();
}

function addPosItem(input: AddPosItemInput, quantity = 1) {
  if (!activeOwnerId) return;
  const qty = Math.max(1, Math.trunc(quantity));
  const toppingKey = input.toppings
    .map((t) => t.id)
    .sort()
    .join("+");
  const id = [
    input.category,
    input.size.name,
    input.flavor.name,
    input.bobaType.name,
    toppingKey,
  ].join("-");
  const items = snapshot.items.some((item) => item.id === id)
    ? snapshot.items.map((item) =>
        item.id === id ? { ...item, quantity: item.quantity + qty } : item,
      )
    : [
        ...snapshot.items,
        {
          kind: "DRINK",
          id,
          size: input.size,
          flavor: input.flavor,
          category: input.category,
          bobaType: input.bobaType,
          unitPrice: input.unitPrice,
          toppings: input.toppings,
          quantity: qty,
        } satisfies CartItem,
      ];
  setSnapshot({ ...snapshot, items });
}

function addPosMenuItem(input: AddPosMenuItemInput) {
  if (!activeOwnerId) return;
  const id = `menu-item-${input.menuItemId}-${input.optionName ?? ""}-${
    input.detail ?? ""
  }`;
  const items = snapshot.items.some((item) => item.id === id)
    ? snapshot.items.map((item) =>
        item.id === id ? { ...item, quantity: item.quantity + 1 } : item,
      )
    : [
        ...snapshot.items,
        {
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
        } satisfies CartItem,
      ];
  setSnapshot({ ...snapshot, items });
}

function updatePosQuantity(id: string, quantity: number) {
  if (!activeOwnerId) return;
  const items = snapshot.items.map((item) =>
    item.id === id
      ? { ...item, quantity: Math.max(1, Math.trunc(quantity)) }
      : item,
  );
  setSnapshot({ ...snapshot, items });
}

function removePosItem(id: string) {
  if (!activeOwnerId) return;
  const items = snapshot.items.filter((item) => item.id !== id);
  setSnapshot({ ...snapshot, items });
}

function setPosNotes(notes: string) {
  if (!activeOwnerId) return;
  setSnapshot({ ...snapshot, notes });
}

function setPosTableLabel(label: string) {
  if (!activeOwnerId) return;
  setSnapshot({ ...snapshot, tableLabel: label });
}

function setPosDeliveryType(type: PosDeliveryType) {
  if (!activeOwnerId) return;
  setSnapshot({ ...snapshot, deliveryType: type });
}

function dismissRecovered() {
  if (!snapshot.recovered) return;
  setSnapshot({ ...snapshot, recovered: false }, false);
}

function clearPosCart() {
  if (!activeOwnerId) return;
  snapshot = { ...snapshot, ...EMPTY_FIELDS, recovered: false };
  removeStoredKey(storedKey(activeOwnerId));
  emit();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getClientSnapshot() {
  return snapshot;
}

function getServerSnapshot() {
  return EMPTY_SNAPSHOT;
}

export function usePosCart(ownerId: string) {
  useEffect(() => {
    bindOwner(ownerId);
  }, [ownerId]);

  const store = useSyncExternalStore(
    subscribe,
    getClientSnapshot,
    getServerSnapshot,
  );
  const state = store.ownerId === ownerId ? store : EMPTY_SNAPSHOT;

  return {
    items: state.items,
    notes: state.notes,
    tableLabel: state.tableLabel,
    deliveryType: state.deliveryType,
    recovered: state.recovered,
    cartId: state.ownerId === ownerId ? activeCartId : "",
    dismissRecovered,
    addItem: addPosItem,
    addMenuItem: addPosMenuItem,
    updateQuantity: updatePosQuantity,
    removeItem: removePosItem,
    setNotes: setPosNotes,
    setTableLabel: setPosTableLabel,
    setDeliveryType: setPosDeliveryType,
    clear: clearPosCart,
  };
}
