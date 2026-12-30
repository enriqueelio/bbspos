"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import {
  CATEGORY_ICONS,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  LunchStockBadgeView,
} from "@bbspos/ui";
import {
  addableUnits,
  FlavorCategory,
  FlavorCategoryList,
  FlavorCategoryLabel,
  cartItemUnitTotal,
  formatPrice,
  isLunchItem,
  type CartItem,
  type Catalog,
  type Flavor,
  type FlavorCategory as FlavorCategoryType,
  type LunchStockState,
  type MenuItemView,
  type Order,
  type Size,
  type Topping,
} from "@bbspos/types";
import { addOrderRound, createPosOrder, reprintOrder } from "@/actions/pos";
import {
  holdLunchUnits,
  syncLunchHolds,
  unholdLunchUnits,
} from "@/actions/lunch-stock";
import { getPosState, usePosCart } from "./pos-cart-store";

const CATEGORIES = FlavorCategoryList;
function newClientRequestId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `mesero-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
const BUBAS_PANE = "BUBAS";
const NO_STOCK: LunchStockState = {
  planned: null,
  sold: 0,
  held: 0,
  heldByMe: 0,
  remaining: null,
  lowThreshold: 5,
};

// ===== Alitas: sabores simples y salsas de las alitas mixtas =====
// Las alitas simples vienen bañadas en su salsa; las Alitas Mixtas obligan a
// elegir salsas. Todo sale de la BD: isMixtas/requiredSauces del plato y el
// catálogo de salsas de /api/alita-sauces (nada hardcodeado).

/** Salsas exigidas si ni el plato ni el tamaño definen cuántas elegir. */
const FALLBACK_REQUIRED_SAUCES = 2;

function isMixtasItem(item: MenuItemView): boolean {
  return item.isMixtas === true;
}

/** Salsas a elegir: manda la del tamaño; si no, la del plato; si no, fallback. */
function getRequiredSauces(
  item: MenuItemView,
  option: MenuItemView["options"][number],
): number {
  return (
    option.requiredSauces ?? item.requiredSauces ?? FALLBACK_REQUIRED_SAUCES
  );
}

function optionRank(name: string): number {
  const match = name.toLowerCase().match(/^(\d+(?:[.,]\d+)?)\s*(l|litro|litros|ml)?/);
  if (!match) return 0;
  const value = Number(match[1].replace(",", "."));
  const unit = match[2];
  return unit === "l" || unit === "litro" || unit === "litros"
    ? value * 1000
    : value;
}

function sortVariantOptions(options: MenuItemView["options"]) {
  return [...options].sort((a, b) => optionRank(a.name) - optionRank(b.name));
}

function cardLabel(item: MenuItemView): string {
  return item.category === "ALITA"
    ? item.name.replace(/^alitas\s+/i, "")
    : item.name;
}

function firstActiveCategory(catalog: Catalog): FlavorCategoryType {
  return (
    CATEGORIES.find((c) =>
      catalog.flavors.some((f) => f.categories.includes(c) && f.available),
    ) ?? FlavorCategory.MILK
  );
}

function revealHorizontalButton(
  scroller: HTMLDivElement | null,
  button: HTMLButtonElement | null | undefined,
) {
  if (!scroller || !button) return;
  const scrollerRect = scroller.getBoundingClientRect();
  const buttonRect = button.getBoundingClientRect();
  const fullyVisible =
    buttonRect.left >= scrollerRect.left &&
    buttonRect.right <= scrollerRect.right;
  if (fullyVisible) return;

  const available = scrollerRect.width - buttonRect.width;
  const inset = available > 24 ? 12 : Math.max(0, available / 2);
  const visibleLeft = scrollerRect.left + inset;
  const visibleRight = scrollerRect.right - inset;

  const delta =
    buttonRect.left < visibleLeft
      ? buttonRect.left - visibleLeft
      : buttonRect.right - visibleRight;
  const maxScroll = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
  const nextScroll = Math.min(
    maxScroll,
    Math.max(0, scroller.scrollLeft + delta),
  );
  if (Math.abs(nextScroll - scroller.scrollLeft) < 1) return;
  scroller.scrollTo({ left: nextScroll, behavior: "smooth" });
}

export function PosTerminal({
  catalog,
  userId,
  roundTarget = null,
  onCancelRound,
  onOrderCommitted,
  onRoundCompleted,
}: {
  catalog: Catalog;
  userId: string;
  roundTarget?: Order | null;
  onCancelRound?: () => void;
  onOrderCommitted?: () => void;
  onRoundCompleted?: () => void;
}) {
  const router = useRouter();
  const cart = usePosCart(userId);
  const [activePane, setActivePane] = useState<string | null>(null);
  const [bubaCategory, setBubaCategory] = useState<FlavorCategoryType>(
    firstActiveCategory(catalog),
  );
  const [sizeId, setSizeId] = useState<string>("");
  const [bobaTypeId, setBobaTypeId] = useState<string>("");
  const [selectedFlavorId, setSelectedFlavorId] = useState<string | null>(null);
  const [toppingIds, setToppingIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [toastVisible, setToastVisible] = useState(false);
  const [toastLeaving, setToastLeaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ticketOpen, setTicketOpen] = useState(false);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [variantItem, setVariantItem] = useState<MenuItemView | null>(null);
  const [variantSize, setVariantSize] = useState<
    MenuItemView["options"][number] | null
  >(null);
  const [variantSauces, setVariantSauces] = useState<string[]>([]);
  const [alitaSauces, setAlitaSauces] = useState<string[]>([]);
  const [productQty, setProductQty] = useState(1);
  const [printNotice, setPrintNotice] = useState<{
    orderId: string;
    message: string;
    error: string | null;
  } | null>(null);
  const [reprinting, setReprinting] = useState(false);
  const [stockOverrides, setStockOverrides] = useState<
    Record<string, LunchStockState>
  >({});
  const didMount = useRef(false);
  const holdQueueRef = useRef<Promise<void>>(Promise.resolve());
  const pendingMenuItemIdsRef = useRef<Set<string>>(new Set());
  const pendingHoldOpsRef = useRef(0);
  const submittingRef = useRef(false);
  const submitRequestRef = useRef<{
    fingerprint: string;
    key: string;
  } | null>(null);
  const [pendingMenuItemIds, setPendingMenuItemIds] = useState<Set<string>>(
    new Set(),
  );
  const [holdOpsPending, setHoldOpsPending] = useState(false);

  // Al entrar (montar) se dejan los selectores en blanco para arrancar
  // un pedido nuevo sin arrastrar selecciones. En refrescos posteriores del
  // catálogo se conserva el producto en construcción y la categoría abierta.
  useEffect(() => {
    if (didMount.current) return;
    didMount.current = true;
    setSizeId("");
    setBobaTypeId("");
    setSelectedFlavorId(null);
    setToppingIds([]);
    setProductQty(1);
    setVariantItem(null);
    setVariantSize(null);
    setVariantSauces([]);
    setBubaCategory(firstActiveCategory(catalog));
    setActivePane(null);
  }, [catalog]);

  // El catálogo es la fuente de las cantidades al refrescarse; las
  // sobreescrituras propias solo cubren hasta el siguiente refresco.
  useEffect(() => {
    setStockOverrides({});
  }, [catalog]);

  function queueHoldOp<T>(
    menuItemId: string | null,
    task: () => Promise<T>,
  ): Promise<T> {
    if (menuItemId) {
      pendingMenuItemIdsRef.current.add(menuItemId);
      setPendingMenuItemIds(new Set(pendingMenuItemIdsRef.current));
    }
    pendingHoldOpsRef.current += 1;
    setHoldOpsPending(true);
    const run = holdQueueRef.current.then(task, task);
    holdQueueRef.current = run.then(
      () => undefined,
      () => undefined,
    );
    return run.finally(() => {
      pendingHoldOpsRef.current = Math.max(0, pendingHoldOpsRef.current - 1);
      setHoldOpsPending(pendingHoldOpsRef.current > 0);
      if (menuItemId) {
        pendingMenuItemIdsRef.current.delete(menuItemId);
        setPendingMenuItemIds(new Set(pendingMenuItemIdsRef.current));
      }
    });
  }

  /** Deja los apartados de esta caja iguales a las líneas de almuerzo del ticket
   *  y avisa si otra caja se llevó alguna mientras tanto. */
  function syncTicketHolds() {
    if (!cart.cartId) return;
    const currentCartId = cart.cartId;
    void queueHoldOp(null, () => {
      const live = getPosState();
      return syncLunchHolds(
        currentCartId,
        live.items
          .filter(isLunchItem)
          .map((item) => ({
            menuItemId: item.menuItemId,
            quantity: item.quantity,
          })),
      );
    })
      .then(({ lost }) => {
        if (lost.length === 0) return;
        setError(
          `Otra caja tomó ${lost.join(", ")}. Quita esa línea o ajusta el pedido.`,
        );
        router.refresh();
      })
      .catch(() => {
        // Sin red o sesión caída: el TTL libera lo que quede.
      });
  }

  const didSyncHolds = useRef(false);
  useEffect(() => {
    if (didSyncHolds.current) return;
    didSyncHolds.current = true;
    syncTicketHolds();
    // Solo al abrir la terminal: después cada movimiento de línea aparta o libera.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cart.cartId]);

  // Catálogo de salsas para las Alitas Mixtas, servido desde la BD.
  useEffect(() => {
    fetch("/api/alita-sauces")
      .then((r) => (r.ok ? r.json() : []))
      .then((data: { name: string }[]) =>
        setAlitaSauces(data.map((s) => s.name)),
      )
      .catch(() => setAlitaSauces([]));
  }, []);

  // Toast de éxito: aparece suavemente, permanece ~3s y se desvanece solo.
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Contenedor con scroll del catálogo: se desplaza al inicio al confirmar un producto.
  const catalogScrollRef = useRef<HTMLDivElement | null>(null);
  const categoryBarRef = useRef<HTMLDivElement | null>(null);
  const categoryButtonRefs = useRef<Record<string, HTMLButtonElement | null>>(
    {},
  );
  const bubaCategoryBarRef = useRef<HTMLDivElement | null>(null);
  const bubaCategoryButtonRefs = useRef<
    Record<string, HTMLButtonElement | null>
  >({});
  const variantPanelRef = useRef<HTMLDivElement | null>(null);
  const preticketRef = useRef<HTMLElement | null>(null);

  function showToast(message: string) {
    if (toastTimer.current) {
      clearTimeout(toastTimer.current);
      toastTimer.current = null;
    }
    setToast(message);
    setToastLeaving(false);
    setToastVisible(true);
    toastTimer.current = setTimeout(() => setToastLeaving(true), 3000);
  }

  useEffect(() => {
    if (!toastLeaving) return;
    const t = setTimeout(() => {
      setToastVisible(false);
      setToastLeaving(false);
      setToast(null);
    }, 400);
    return () => clearTimeout(t);
  }, [toastLeaving]);

  const sizes = catalog.sizes.filter((s) => s.available);
  const bobaTypes = catalog.bobaTypes.filter((b) => b.available);
  const toppings = catalog.toppings.filter((t) => t.available);
  const size = sizes.find((s) => s.id === sizeId);
  const bobaType = bobaTypes.find((b) => b.id === bobaTypeId);

  // Autoselección por defecto: Tamaño Grande y Tipo de boba Tapioca.
  const grandSize = sizes.find((s) => s.name === "Grande") ?? sizes[0];
  const tapiocaBoba =
    bobaTypes.find((b) => b.name === "Tapioca") ?? bobaTypes[0];

  // Orden de tipos de boba: Tapioca primero (izquierda) y Explosivas a la derecha.
  const sortedBobaTypes = [...bobaTypes].sort((a, b) => {
    const rank = (t: typeof bobaTypes[number]) =>
      t.name === "Tapioca" ? 0 : t.name === "Explosivas" ? 1 : 2;
    return rank(a) - rank(b);
  });

  const isBubas = activePane === BUBAS_PANE;
  const categoryPanes = useMemo(
    () => catalog.categories.filter((c) => c.key !== "ALMUERZO"),
    [catalog.categories],
  );

  useEffect(() => {
    if (!activePane) return;
    revealHorizontalButton(
      categoryBarRef.current,
      categoryButtonRefs.current[activePane],
    );
  }, [activePane]);

  useEffect(() => {
    if (!isBubas) return;
    revealHorizontalButton(
      bubaCategoryBarRef.current,
      bubaCategoryButtonRefs.current[bubaCategory],
    );
  }, [bubaCategory, isBubas]);

  useEffect(() => {
    if (!variantItem) return;
    const frame = window.requestAnimationFrame(() => {
      variantPanelRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [variantItem]);

  const flavors = useMemo(
    () =>
      catalog.flavors.filter(
        (f) => f.categories.includes(bubaCategory) && f.available,
      ),
    [catalog.flavors, bubaCategory],
  );

  function priceOf(): number | null {
    if (!size || !bobaType) return null;
    const entry = catalog.drinkPrices.find(
      (p) =>
        p.category === bubaCategory &&
        p.sizeId === size.id &&
        p.bobaTypeId === bobaType.id,
    );
    return entry ? entry.price : null;
  }

  const selectedToppings = toppingIds
    .map((id) => toppings.find((t) => t.id === id))
    .filter((t): t is Topping => Boolean(t));

  // Subtotal del producto en proceso: bebida base + el costo de los extras
  // seleccionados. null = el combo de tamaño+boba no tiene precio (no disponible).
  function preticketSubtotal(): number | null {
    const base = priceOf();
    if (base === null) return null;
    const extras = selectedToppings.reduce((sum, t) => sum + t.price, 0);
    return base + extras;
  }

  const selectedFlavor =
    flavors.find((f) => f.id === selectedFlavorId) ?? null;

  // Razón explícita por la que "Confirmar producto" queda deshabilitado, para
  // que el mesero sepa qué falta sin silencio de UX.
  const productBlockReason =
    !size || !bobaType
      ? "Falta elegir tamaño/boba"
      : preticketSubtotal() === null
        ? "Combinación no disponible"
        : null;

  function switchCategory(category: FlavorCategoryType) {
    setBubaCategory(category);
    setSizeId("");
    setBobaTypeId("");
    setSelectedFlavorId(null);
    setToppingIds([]);
    setProductQty(1);
  }

  function togglePane(pane: string) {
    const next = activePane === pane ? null : pane;
    setActivePane(next);
    setVariantItem(null);
    setVariantSize(null);
    setVariantSauces([]);
    if (next === BUBAS_PANE) {
      setSizeId("");
      setBobaTypeId("");
      setSelectedFlavorId(null);
      setToppingIds([]);
      setProductQty(1);
    }
  }

  function toggleTopping(id: string) {
    setToppingIds((current) =>
      current.includes(id)
        ? current.filter((t) => t !== id)
        : [...current, id],
    );
  }

  // Tocar un sabor marca el producto en construcción. Los toppings se conservan
  // al cambiar de sabor (un mismo vaso puede llevar la misma combinación); solo
  // se reinician al cambiar de categoría o al confirmar el producto.
  function selectFlavor(flavor: Flavor) {
    setSelectedFlavorId((current) => {
      if (current !== flavor.id) {
        setProductQty(1);
      }
      return flavor.id;
    });
    // Autoselección inteligente: Tamaño Grande y Tipo de boba Tapioca por defecto.
    if (grandSize) setSizeId(grandSize.id);
    if (tapiocaBoba) setBobaTypeId(tapiocaBoba.id);
  }

  function confirmProduct() {
    const unitPrice = priceOf();
    if (unitPrice === null || !selectedSize || !bobaType || !selectedFlavor) return;
    cart.addItem(
      {
        size: selectedSize,
        flavor: selectedFlavor,
        category: bubaCategory,
        bobaType,
        unitPrice,
        toppings: selectedToppings.map((t) => ({
          id: t.id,
          name: t.name,
          price: t.price,
          qty: 1,
        })),
      },
      productQty,
    );
    setSelectedFlavorId(null);
    setSizeId("");
    setBobaTypeId("");
    setToppingIds([]);
    setProductQty(1);
    catalogScrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  }

  function resetProductBuilder() {
    setToppingIds([]);
    setSizeId("");
    setBobaTypeId("");
    setSelectedFlavorId(null);
    setVariantItem(null);
    setVariantSize(null);
    setVariantSauces([]);
    setBubaCategory(firstActiveCategory(catalog));
    setProductQty(1);
  }

  function lunchStockOf(item: MenuItemView): LunchStockState | null {
    return stockOverrides[item.id] ?? item.lunchStock;
  }

  function applyStockOverride(menuItemId: string, next: LunchStockState) {
    setStockOverrides((current) => ({ ...current, [menuItemId]: next }));
  }

  /** En Mesero un almuerzo sin cuota programada no se vende: se muestra no
   *  disponible en vez de dejar que el servidor rechace el envío al final. */
  function lunchBlock(
    item: MenuItemView,
  ): "sin-cantidad" | "agotado" | "todo-apartado" | null {
    const stock = lunchStockOf(item);
    if (!stock || stock.planned == null || stock.remaining == null) {
      return "sin-cantidad";
    }
    if (stock.remaining <= 0) return "agotado";
    const addable = addableUnits(stock);
    return addable != null && addable <= 0 ? "todo-apartado" : null;
  }

  // Tocar un almuerzo aparta primero la unidad para esta caja y recién después
  // agrega la línea; si otra caja se llevó lo último, el servidor lo rechaza.
  function tapMenuDayItem(menuItem: MenuItemView) {
    if (
      lunchBlock(menuItem) ||
      pendingMenuItemIdsRef.current.has(menuItem.id) ||
      busy
    ) {
      return;
    }
    setError(null);
    void queueHoldOp(menuItem.id, async () => {
      const next = await holdLunchUnits(cart.cartId, menuItem.id, 1);
      applyStockOverride(menuItem.id, next);
      cart.addMenuItem({
        menuItemId: menuItem.id,
        name: menuItem.name,
        category: menuItem.category,
        categoryName: categoryNameOf(menuItem.category),
        unitPrice: menuItem.price,
        optionId: null,
        optionName: null,
      });
    })
      .then(() => {
        router.refresh();
      })
      .catch((e) => {
        setError(
          e instanceof Error
            ? e.message
            : "Otra caja ya tomó ese almuerzo. Actualizando…",
        );
        router.refresh();
      });
  }

  function changeItemQuantity(item: CartItem, target: number) {
    const nextQuantity = Math.max(1, target);
    const delta = nextQuantity - item.quantity;
    if (delta === 0 || busy) return;
    if (!isLunchItem(item)) {
      cart.updateQuantity(item.id, nextQuantity);
      return;
    }
    if (pendingMenuItemIdsRef.current.has(item.menuItemId)) return;
    setError(null);
    void queueHoldOp(item.menuItemId, async () => {
      if (delta > 0) {
        const next = await holdLunchUnits(
          cart.cartId,
          item.menuItemId,
          delta,
        );
        applyStockOverride(item.menuItemId, next);
        cart.updateQuantity(item.id, nextQuantity);
        return;
      }
      try {
        const next = await unholdLunchUnits(
          cart.cartId,
          item.menuItemId,
          -delta,
        );
        if (next) applyStockOverride(item.menuItemId, next);
      } catch {
        // Quitar la línea nunca se bloquea: el TTL libera lo que quede.
      }
      cart.updateQuantity(item.id, nextQuantity);
    }).catch((e) => {
      setError(
        e instanceof Error
          ? e.message
          : "Ya no hay unidades disponibles de ese almuerzo.",
      );
    });
  }

  function removeCartItem(item: CartItem) {
    if (busy) return;
    if (!isLunchItem(item)) {
      cart.removeItem(item.id);
      return;
    }
    if (pendingMenuItemIdsRef.current.has(item.menuItemId)) return;
    void queueHoldOp(item.menuItemId, async () => {
      try {
        const next = await unholdLunchUnits(
          cart.cartId,
          item.menuItemId,
          item.quantity,
        );
        if (next) applyStockOverride(item.menuItemId, next);
      } catch {
        // Quitar la línea nunca se bloquea: el TTL libera lo que quede.
      }
      cart.removeItem(item.id);
    });
  }

  function printWarningMessage(
    isRound: boolean,
    ticket: string,
    status: "not_configured" | "failed",
  ): string {
    const subject = isRound
      ? `La ronda se agregó al pedido #${ticket}`
      : `El pedido #${ticket} fue registrado`;
    const reason =
      status === "not_configured"
        ? "pero no hay impresora configurada."
        : "pero no se pudo confirmar la impresión.";
    return `${subject}, ${reason} No lo envíes de nuevo; puedes reimprimir la comanda.`;
  }

  async function submit() {
    if (submittingRef.current || busy) return;
    if (cart.items.length === 0) return;
    if (
      holdOpsPending ||
      pendingMenuItemIdsRef.current.size > 0 ||
      pendingHoldOpsRef.current > 0
    ) {
      setError(
        "Espera a que termine el apartado de almuerzos antes de enviar el pedido.",
      );
      setTicketOpen(true);
      return;
    }
    if (
      !roundTarget &&
      cart.deliveryType === "MESA" &&
      cart.tableLabel.trim() === ""
    ) {
      setError("Indica la mesa antes de enviar el pedido.");
      setTicketOpen(true);
      return;
    }
    const trimmedNotes = cart.notes.trim();
    const tableLabel =
      cart.deliveryType === "LLEVAR" ? null : cart.tableLabel.trim();
    const fingerprint = JSON.stringify({
      isRound: Boolean(roundTarget),
      orderId: roundTarget?.id ?? null,
      items: cart.items,
      notes: trimmedNotes,
      deliveryType: cart.deliveryType,
      tableLabel,
      cartId: cart.cartId,
    });
    if (
      !submitRequestRef.current ||
      submitRequestRef.current.fingerprint !== fingerprint
    ) {
      submitRequestRef.current = {
        fingerprint,
        key: newClientRequestId(),
      };
    }
    const clientRequestId = submitRequestRef.current.key;

    submittingRef.current = true;
    setBusy(true);
    setError(null);
    setToastLeaving(false);
    try {
      if (roundTarget) {
        const result = await addOrderRound(
          roundTarget.id,
          cart.items,
          cart.cartId,
          clientRequestId,
        );
        if (!result.ok) {
          setError(result.error);
          setTicketOpen(true);
          return;
        }
        submitRequestRef.current = null;
        const ticket = String(
          roundTarget.daySeq ?? roundTarget.seq ?? 0,
        ).padStart(3, "0");
        cart.clear();
        resetProductBuilder();
        setTicketOpen(false);
        if (result.printStatus === "printed") {
          setPrintNotice(null);
          showToast(
            `Ronda agregada al pedido #${ticket} · Total ${formatPrice(result.total)}`,
          );
        } else {
          setPrintNotice({
            orderId: result.orderId,
            message: printWarningMessage(true, ticket, result.printStatus),
            error: null,
          });
        }
        onRoundCompleted?.();
      } else {
        const result = await createPosOrder(
          cart.items,
          trimmedNotes === "" ? undefined : trimmedNotes,
          cart.deliveryType,
          tableLabel,
          cart.cartId,
          clientRequestId,
        );
        if (!result.ok) {
          setError(result.error);
          setTicketOpen(true);
          return;
        }
        submitRequestRef.current = null;
        const ticket = String(result.daySeq ?? result.seq ?? 0).padStart(
          3,
          "0",
        );
        cart.clear();
        resetProductBuilder();
        setTicketOpen(false);
        if (result.printStatus === "printed") {
          setPrintNotice(null);
          showToast(
            `¡Pedido enviado a caja con éxito! · Total ${formatPrice(result.total)}`,
          );
        } else {
          setPrintNotice({
            orderId: result.orderId,
            message: printWarningMessage(false, ticket, result.printStatus),
            error: null,
          });
        }
        onOrderCommitted?.();
      }
    } catch {
      setError(
        roundTarget
          ? "No se pudo confirmar la ronda. El pedido podría haberse actualizado: revisa Pedidos antes de reintentar."
          : "No se pudo confirmar el envío. El pedido podría haberse creado: revisa Pedidos antes de reintentar.",
      );
      setTicketOpen(true);
    } finally {
      submittingRef.current = false;
      setBusy(false);
    }
  }

  function requestClear() {
    if (
      busy ||
      submittingRef.current ||
      holdOpsPending ||
      pendingMenuItemIdsRef.current.size > 0 ||
      pendingHoldOpsRef.current > 0
    ) {
      return;
    }
    setClearConfirmOpen(true);
  }

  async function handleClear() {
    setError(null);
    try {
      await queueHoldOp(null, async () => {
        try {
          await syncLunchHolds(cart.cartId, []);
        } catch {
          // Al vaciar el carrito los apartados también vencen solos por TTL.
        }
        submitRequestRef.current = null;
        cart.clear();
        resetProductBuilder();
        setTicketOpen(false);
      });
    } catch {
      submitRequestRef.current = null;
      cart.clear();
      resetProductBuilder();
      setTicketOpen(false);
    }
    setClearConfirmOpen(false);
    router.refresh();
  }

  async function handleReprint() {
    if (!printNotice || reprinting) return;
    const notice = printNotice;
    setReprinting(true);
    setPrintNotice({ ...notice, error: null });
    try {
      const result = await reprintOrder(notice.orderId);
      if (!result.ok) {
        setPrintNotice({ ...notice, error: result.error });
        return;
      }
      setPrintNotice(null);
      showToast(result.message);
    } catch {
      setPrintNotice({
        ...notice,
        error:
          "No se pudo reimprimir la comanda. Revisa la conexión e intenta de nuevo.",
      });
    } finally {
      setReprinting(false);
    }
  }

  const cartaCategory =
    activePane !== null && activePane !== BUBAS_PANE ? activePane : null;
  const cartaItems =
    cartaCategory === null
      ? []
      : catalog.cartaItems.filter((i) => i.category === cartaCategory);

  function categoryNameOf(key: string): string {
    return catalog.categories.find((c) => c.key === key)?.name ?? key;
  }

  function tapCartaItem(item: MenuItemView) {
    if (item.options.length > 0) {
      setVariantItem(item);
      setVariantSize(null);
      setVariantSauces([]);
      return;
    }
    cart.addMenuItem({
      menuItemId: item.id,
      name: item.name,
      category: item.category,
      categoryName: categoryNameOf(item.category),
      unitPrice: item.price,
      optionId: null,
      optionName: null,
    });
  }

  // Variantes de alitas: tocar un tamaño en las simples agrega directo; en las
  // Mixtas deja el tamaño marcado y continúa para elegir las salsas.
  function tapVariantSize(option: MenuItemView["options"][number]) {
    if (!variantItem) return;
    if (isMixtasItem(variantItem)) {
      setVariantSize(option);
      setVariantSauces([]);
      return;
    }
    cart.addMenuItem({
      menuItemId: variantItem.id,
      name: variantItem.name,
      category: variantItem.category,
      categoryName: categoryNameOf(variantItem.category),
      unitPrice: option.price,
      optionId: option.id,
      optionName: option.name,
    });
    setVariantItem(null);
  }

  // Confirmar las Alitas Mixtas: exige exactamente las salsas requeridas (2 en
  // 6/8 unidades, 3 en 12) antes de agregar la línea a la orden.
  function confirmMixtas() {
    if (!variantItem || !variantSize) return;
    if (variantSauces.length !== getRequiredSauces(variantItem, variantSize))
      return;
    cart.addMenuItem({
      menuItemId: variantItem.id,
      name: variantItem.name,
      category: variantItem.category,
      categoryName: categoryNameOf(variantItem.category),
      unitPrice: variantSize.price,
      optionId: variantSize.id,
      optionName: variantSize.name,
      detail: `Salsas: ${variantSauces.join(", ")}`,
    });
    setVariantItem(null);
    setVariantSize(null);
    setVariantSauces([]);
  }

  function toggleVariantSauce(sauce: string) {
    if (!variantItem || !variantSize) return;
    const limit = getRequiredSauces(variantItem, variantSize);
    setVariantSauces((current) => {
      if (current.includes(sauce)) {
        return current.filter((s) => s !== sauce);
      }
      if (current.length >= limit) return current;
      return [...current, sauce];
    });
  }

  const selectedSize: Size | undefined = size;
  const needsTable =
    !roundTarget &&
    cart.deliveryType === "MESA" &&
    cart.items.length > 0 &&
    cart.tableLabel.trim() === "";
  const menuDayItems = [...catalog.menuItems].sort(
    (a, b) => b.price - a.price,
  );
  const deliveryLabel =
    cart.deliveryType === "LLEVAR" ? "Para llevar" : "Mesa";
  const orderModeLabel = (type: string | null | undefined) =>
    type === "LLEVAR"
      ? "Para llevar"
      : type === "DELIVERY"
        ? "Delivery"
        : "Mesa";
  const itemCount = cart.items.reduce((sum, item) => sum + item.quantity, 0);
  const cartTotal = cart.items.reduce(
    (sum, item) => sum + cartItemUnitTotal(item) * item.quantity,
    0,
  );
  const roundTicket = roundTarget
    ? String(roundTarget.daySeq ?? roundTarget.seq ?? 0).padStart(3, "0")
    : null;
  const variantRequiredSauces =
    variantItem && variantSize
      ? getRequiredSauces(variantItem, variantSize)
      : 0;
  const variantMissingSauces = Math.max(
    0,
    variantRequiredSauces - variantSauces.length,
  );
  const activeCategory = categoryPanes.find((c) => c.key === activePane);
  const ActiveCategoryIcon = activeCategory
    ? CATEGORY_ICONS[activeCategory.iconName]
    : undefined;

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-slate-950">
      {roundTarget && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-amber-500/40 bg-amber-500/10 px-3 py-2">
          <div className="min-w-0">
            <p className="text-[10px] font-black uppercase tracking-wide text-amber-300">
              Agregando ronda
            </p>
            <p className="truncate text-sm font-bold text-white">
              #{String(roundTarget.daySeq ?? roundTarget.seq ?? 0).padStart(3, "0")}
              {roundTarget.tableLabel ? ` · ${roundTarget.tableLabel}` : ""}
              {` · ${orderModeLabel(roundTarget.orderType)}`}
              {roundTarget.customerName ? ` · ${roundTarget.customerName}` : ""}
            </p>
          </div>
          {onCancelRound && (
            <button
              type="button"
              disabled={busy}
              onClick={onCancelRound}
              className="h-11 shrink-0 rounded-lg border border-amber-500/50 bg-slate-900 px-3 text-xs font-bold text-amber-200 hover:bg-amber-500/20 disabled:opacity-40"
            >
              Cancelar ronda
            </button>
          )}
        </div>
      )}

      {/* ===== Modalidad del pedido (siempre visible) ===== */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/95 px-3 py-2 lg:px-4">
        <span className="text-xs font-black uppercase tracking-widest text-slate-400">
          Modalidad
        </span>
        {roundTarget ? (
          <span className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-sm font-bold text-slate-200">
            {orderModeLabel(roundTarget.orderType)} · se conserva del pedido
          </span>
        ) : (
          <div
            role="group"
            aria-label="Modalidad del pedido"
            className="flex gap-1 rounded-xl border border-slate-700 bg-slate-950 p-1"
          >
            {(["MESA", "LLEVAR"] as const).map((type) => {
              const selected = cart.deliveryType === type;
              return (
                <button
                  key={type}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => cart.setDeliveryType(type)}
                  className={`h-11 rounded-lg px-3 text-sm font-black transition-colors ${
                    selected
                      ? "bg-primary text-white"
                      : "text-slate-300 hover:bg-slate-800 hover:text-white"
                  }`}
                >
                  {type === "MESA" ? "Mesa" : "Para llevar"}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Toast flotante de confirmación (se desvanece solo) */}
      {toastVisible && (
        <div
          role="status"
          aria-live="polite"
          className={`pointer-events-none fixed left-1/2 top-6 z-50 w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 transition-all duration-500 ease-out ${
            toastLeaving
              ? "translate-y-[-10px] opacity-0"
              : "translate-y-0 opacity-100"
          }`}
        >
          <div className="flex items-start gap-3 rounded-xl border border-emerald-500/40 bg-slate-900 px-5 py-4 shadow-2xl">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="mt-0.5 h-6 w-6 shrink-0 text-emerald-400"
              aria-hidden="true"
            >
              <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
              <polyline points="22 4 12 14.01 9 11.01" />
            </svg>
            <p className="text-base font-bold leading-snug text-white">
              {toast}
            </p>
          </div>
        </div>
      )}

      {/* ===== Avisos de impresión / recuperación ===== */}
      {printNotice && (
        <div
          role="alert"
          className="mx-3 mt-2 shrink-0 rounded-lg border border-amber-500/50 bg-amber-500/15 px-3 py-2 text-xs text-amber-100 lg:mx-4"
        >
          <p className="font-semibold leading-snug">{printNotice.message}</p>
          {printNotice.error && (
            <p className="mt-1 text-red-300">{printNotice.error}</p>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={reprinting}
              onClick={handleReprint}
              className="h-11 rounded-lg border border-amber-400/60 bg-amber-500/20 px-3 text-xs font-bold text-amber-100 disabled:opacity-40"
            >
              {reprinting ? "Reimprimiendo…" : "Reimprimir comanda"}
            </button>
            <button
              type="button"
              onClick={() => setPrintNotice(null)}
              className="h-11 rounded-lg px-2 text-xs font-semibold text-amber-200/80"
            >
              Cerrar
            </button>
          </div>
        </div>
      )}
      {cart.recovered && (
        <div
          role="status"
          className="mx-3 mt-2 flex shrink-0 items-center justify-between gap-2 rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-2 text-xs text-sky-100 lg:mx-4"
        >
          <span className="font-semibold">
            Pedido en curso recuperado en este dispositivo.
          </span>
          <button
            type="button"
            onClick={cart.dismissRecovered}
            className="h-11 shrink-0 rounded-lg px-2 text-xs font-bold text-sky-200"
          >
            Entendido
          </button>
        </div>
      )}

      {/* ===== Barra fija de categorías ===== */}
      {catalog.lunchMenuOpen && menuDayItems.length > 0 && (
        <div
          role="group"
          aria-label="Menú del Día"
          className="scroll-x flex min-w-0 shrink-0 flex-nowrap gap-2 border-b border-slate-800 bg-slate-900/95 px-3 py-2"
        >
          {menuDayItems.map((menuItem) => {
            const stock = lunchStockOf(menuItem);
            const block = lunchBlock(menuItem);
            const blocked = block !== null;
            const pending = pendingMenuItemIds.has(menuItem.id);
            return (
              <button
                key={menuItem.id}
                type="button"
                disabled={blocked || pending || busy || holdOpsPending}
                title={
                  pending
                    ? `${menuItem.name} — apartando unidad…`
                    : block === "sin-cantidad"
                      ? `${menuItem.name} — no disponible: sin cantidad programada para hoy.`
                      : block === "agotado"
                        ? `${menuItem.name} — agotado.`
                        : block === "todo-apartado"
                          ? `${menuItem.name} — lo que queda ya está en tu ticket.`
                          : `Agregar ${menuItem.name}`
                }
                onClick={() => void tapMenuDayItem(menuItem)}
                className={`flex h-11 shrink-0 items-center gap-2 rounded-xl border px-3 text-sm font-bold transition-colors ${
                  blocked || pending
                    ? "cursor-not-allowed border-slate-700 bg-slate-800/40 text-slate-400 opacity-60"
                    : "border-amber-500/50 bg-amber-500/10 text-amber-100 active:scale-95 hover:border-amber-400 hover:bg-amber-500/20"
                }`}
              >
                <span className="whitespace-nowrap">{menuItem.name}</span>
                {pending ? (
                  <span className="text-[10px] font-black uppercase tracking-wide text-amber-300">
                    Apartando…
                  </span>
                ) : blocked ? (
                  <span className="text-[10px] font-black uppercase tracking-wide text-slate-400">
                    {block === "sin-cantidad"
                      ? "No disponible"
                      : block === "todo-apartado"
                        ? "En tu ticket"
                        : "Agotado"}
                  </span>
                ) : (
                  <span className="whitespace-nowrap font-mono text-sm font-bold text-amber-300">
                    {formatPrice(menuItem.price)}
                  </span>
                )}
                <LunchStockBadgeView state={stock ?? NO_STOCK} />
              </button>
            );
          })}
        </div>
      )}

      {categoryPanes.length > 0 && (
        <div
          ref={categoryBarRef}
          className="scroll-x flex min-w-0 shrink-0 flex-nowrap gap-2 border-b border-slate-800 bg-slate-900/95 px-3 py-2"
        >
          {categoryPanes.map((category) => {
            const selected = category.key === activePane;
            const Icon = CATEGORY_ICONS[category.iconName];
            return (
              <button
                key={category.key}
                ref={(node) => {
                  categoryButtonRefs.current[category.key] = node;
                }}
                type="button"
                aria-pressed={selected}
                onClick={() => togglePane(category.key)}
                className={`flex h-11 shrink-0 items-center gap-2 rounded-xl border px-3 text-sm font-bold transition-colors ${
                  selected
                    ? "border-primary bg-primary text-white"
                    : "border-slate-700 bg-slate-800 text-slate-100"
                }`}
              >
                {Icon && (
                  <Icon
                    className="h-4 w-4 shrink-0"
                    style={{ color: selected ? "#ffffff" : category.color }}
                  />
                )}
                {category.name}
              </button>
            );
          })}
        </div>
      )}

      {/* ===== Catálogo ===== */}
      <div
        ref={catalogScrollRef}
        className="scroll-touch min-h-0 flex-1 overflow-y-auto p-3 lg:p-6"
      >
        <div className="mx-auto flex max-w-4xl flex-col gap-4">
          {activePane === null && (
            <section className="rounded-2xl border border-dashed border-slate-700 bg-slate-900/70 px-4 py-5 text-center">
              <h2 className="text-lg font-black text-white">Toma el pedido</h2>
              <p className="mt-1 text-sm text-slate-400">
                Elige un almuerzo o una categoría arriba para agregar productos.
              </p>
              {categoryPanes.length === 0 && (
                <p className="mt-2 text-sm text-amber-300">
                  No hay categorías disponibles en este momento.
                </p>
              )}
            </section>
          )}

          {cartaCategory !== null && cartaItems.length === 0 && (
            <p className="rounded-xl border border-slate-800 bg-slate-900/60 px-4 py-3 text-sm text-slate-400">
              No hay productos disponibles en esta categoría.
            </p>
          )}

          {cartaCategory !== null && cartaItems.length > 0 && (
            <section className="space-y-2">
              <div className="flex items-center gap-2">
                {ActiveCategoryIcon && (
                  <ActiveCategoryIcon
                    className="h-5 w-5 shrink-0"
                    style={{ color: activeCategory?.color }}
                  />
                )}
                <h2 className="text-lg font-black text-white">
                  {categoryNameOf(cartaCategory)}
                </h2>
              </div>
              <div className="grid grid-cols-2 gap-2.5 md:grid-cols-3 lg:grid-cols-4">
                {cartaItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    title={item.description ?? `Agregar ${cardLabel(item)}`}
                    onClick={() => tapCartaItem(item)}
                    className="flex min-h-[80px] w-full flex-col justify-between rounded-xl border-2 border-slate-700 bg-slate-800 p-2.5 text-left transition-transform active:scale-95 hover:border-primary hover:bg-slate-700"
                  >
                    <span className="line-clamp-2 text-xs font-semibold leading-tight text-white">
                      {cardLabel(item)}
                    </span>
                    {item.options.length > 0 ? (
                      <span className="mt-2 flex flex-col items-end gap-0.5 text-[10px] leading-tight">
                        {sortVariantOptions(item.options).map((option) => (
                          <span
                            key={option.id}
                            className="flex items-baseline gap-1"
                          >
                            <span className="capitalize text-slate-300">
                              {option.name}
                            </span>
                            <span className="font-mono font-bold text-emerald-400">
                              {formatPrice(option.price)}
                            </span>
                          </span>
                        ))}
                      </span>
                    ) : (
                      <span className="self-end font-mono text-sm font-bold text-emerald-400">
                        {formatPrice(item.price)}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </section>
          )}

          {variantItem && (
            <div
              ref={variantPanelRef}
              className="scroll-mt-2 space-y-3 rounded-2xl border border-primary/50 bg-slate-800 p-3 shadow-xl"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[10px] font-black uppercase tracking-widest text-primary">
                    Configurando
                  </p>
                  <p className="text-lg font-black leading-tight text-white">
                    {variantItem.name}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-400">
                    {isMixtasItem(variantItem)
                      ? "Elige el tamaño y luego las salsas."
                      : "Toca una variante para agregarla."}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Cerrar variante"
                  onClick={() => {
                    setVariantItem(null);
                    setVariantSize(null);
                    setVariantSauces([]);
                  }}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-slate-600 bg-slate-900 text-slate-300"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                {sortVariantOptions(variantItem.options).map((option) => {
                    const active = variantSize?.id === option.id;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        onClick={() => tapVariantSize(option)}
                        className={`min-h-[52px] rounded-xl border-2 px-2 py-2 text-sm font-bold text-white transition-transform active:scale-95 ${
                          active
                            ? "border-primary bg-primary"
                            : "border-slate-600 bg-slate-700 hover:border-primary"
                        }`}
                      >
                        {option.name}
                        <span className="mt-0.5 block text-xs font-semibold text-slate-200">
                          {formatPrice(option.price)}
                        </span>
                      </button>
                    );
                  })}
              </div>

              {isMixtasItem(variantItem) && !variantSize && (
                <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-200">
                  Elige el tamaño para continuar con las salsas.
                </p>
              )}

              {isMixtasItem(variantItem) && variantSize && (
                <div className="space-y-2 rounded-xl bg-slate-900/70 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-bold uppercase tracking-widest text-white">
                      Salsas a elección
                    </p>
                    <span
                      aria-live="polite"
                      className={`text-xs font-bold ${
                        variantMissingSauces > 0
                          ? "text-amber-300"
                          : "text-emerald-400"
                      }`}
                    >
                      {variantSauces.length}/{variantRequiredSauces}
                    </span>
                  </div>
                  <p className="text-xs text-slate-300">
                    Marca {variantRequiredSauces}{" "}
                    {variantRequiredSauces === 1 ? "salsa" : "salsas"}.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {alitaSauces.map((sauce) => {
                      const on = variantSauces.includes(sauce);
                      const locked = !on && variantMissingSauces === 0;
                      return (
                        <button
                          key={sauce}
                          type="button"
                          disabled={locked}
                          aria-pressed={on}
                          onClick={() => toggleVariantSauce(sauce)}
                          className={`min-h-11 rounded-xl border px-3 text-sm font-semibold transition-transform active:scale-95 disabled:opacity-40 ${
                            on
                              ? "border-amber-400 bg-amber-400/20 text-amber-100"
                              : "border-slate-600 bg-slate-800 text-slate-200"
                          }`}
                        >
                          {sauce}
                        </button>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    disabled={variantMissingSauces > 0}
                    onClick={confirmMixtas}
                    className="min-h-12 w-full rounded-xl bg-emerald-600 px-3 text-sm font-black text-white transition-colors hover:bg-emerald-500 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400"
                  >
                    {variantMissingSauces > 0
                      ? `Faltan ${variantMissingSauces} ${
                          variantMissingSauces === 1 ? "salsa" : "salsas"
                        }`
                      : `Confirmar · ${formatPrice(variantSize.price)}`}
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  setVariantItem(null);
                  setVariantSize(null);
                  setVariantSauces([]);
                }}
                className="h-11 w-full rounded-lg text-sm font-semibold text-slate-400 hover:text-white"
              >
                Cancelar
              </button>
            </div>
          )}
          {isBubas && (
            <>
              <div
                ref={bubaCategoryBarRef}
                className="scroll-x -mx-1 flex min-w-0 flex-nowrap gap-2 px-1"
              >
                {CATEGORIES.map((category) => {
                  const enabled = catalog.flavors.some(
                    (f) => f.categories.includes(category) && f.available,
                  );
                  const selected = category === bubaCategory;
                  return (
                    <button
                      key={category}
                      ref={(node) => {
                        bubaCategoryButtonRefs.current[category] = node;
                      }}
                      type="button"
                      disabled={!enabled}
                      aria-pressed={selected}
                      onClick={() => switchCategory(category)}
                      className={`h-11 shrink-0 rounded-xl border px-4 text-sm font-bold transition-colors disabled:opacity-30 ${
                        selected
                          ? "border-primary bg-primary text-white"
                          : "border-slate-700 bg-slate-800 text-white"
                      }`}
                    >
                      {FlavorCategoryLabel[category]}
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-2 gap-2.5 md:grid-cols-3 lg:grid-cols-4">
                {flavors.map((flavor) => {
                  const selected = selectedFlavorId === flavor.id;
                  return (
                    <button
                      key={flavor.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => selectFlavor(flavor)}
                      className={`min-h-[72px] w-full rounded-xl border p-3 text-left text-sm font-bold leading-tight whitespace-normal break-words text-white transition-transform active:scale-95 ${
                        selected
                          ? "border-primary bg-primary/20"
                          : "border-slate-700 bg-slate-800 hover:border-primary hover:bg-slate-700"
                      }`}
                    >
                      {flavor.name}
                    </button>
                  );
                })}
              </div>

              {selectedFlavor && (
                <section className="rounded-xl border border-emerald-500/40 bg-slate-900 p-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[10px] font-black uppercase tracking-widest text-emerald-400">
                        Producto en curso
                      </p>
                      <p className="truncate text-sm font-bold text-white">
                        {selectedFlavor.name} · Cant. {productQty}
                      </p>
                      <p className="truncate text-xs text-slate-400">
                        {size?.name
                          ? `${size.name} · ${
                              bobaType?.name ?? "Elige tipo de boba"
                            }`
                          : "Elige un tamaño"}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        preticketRef.current?.scrollIntoView({
                          behavior: "smooth",
                          block: "start",
                        })
                      }
                      className="h-11 shrink-0 rounded-lg border border-emerald-500/50 bg-emerald-500/15 px-3 text-xs font-bold text-emerald-200"
                    >
                      Ver resumen
                    </button>
                  </div>
                </section>
              )}

              <section className="space-y-2">
                <h3 className="text-xs font-black uppercase tracking-widest text-slate-300">
                  Tamaño
                </h3>
                <div className="grid grid-cols-2 gap-2">
                  {sizes.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      aria-pressed={s.id === sizeId}
                      onClick={() => setSizeId(s.id)}
                      className={`min-h-12 w-full rounded-xl border px-2 py-2 text-sm font-bold leading-tight whitespace-normal break-words transition-transform active:scale-95 ${
                        s.id === sizeId
                          ? "border-primary bg-primary text-white"
                          : "border-slate-700 bg-slate-800 text-white"
                      }`}
                    >
                      {s.name} · {s.oz} oz
                    </button>
                  ))}
                </div>
              </section>

              <section className="space-y-2">
                <h3 className="text-xs font-black uppercase tracking-widest text-slate-300">
                  Tipo de boba
                </h3>
                <div className="grid grid-cols-2 gap-2">
                  {sortedBobaTypes.map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      aria-pressed={b.id === bobaTypeId}
                      onClick={() => setBobaTypeId(b.id)}
                      className={`min-h-12 w-full rounded-xl border px-2 py-2 text-sm font-bold leading-tight whitespace-normal break-words transition-transform active:scale-95 ${
                        b.id === bobaTypeId
                          ? "border-primary bg-primary text-white"
                          : "border-slate-700 bg-slate-800 text-white"
                      }`}
                    >
                      {b.name}
                    </button>
                  ))}
                </div>
              </section>

              {toppings.length > 0 && (
                <section className="space-y-2">
                  <h3 className="text-xs font-black uppercase tracking-widest text-slate-300">
                    Extras
                  </h3>
                  <div className="flex flex-wrap gap-2">
                    {toppings.map((t) => {
                      const selected = toppingIds.includes(t.id);
                      return (
                        <button
                          key={t.id}
                          type="button"
                          aria-pressed={selected}
                          onClick={() => toggleTopping(t.id)}
                          className={`min-h-11 rounded-xl border px-3 text-sm font-bold transition-colors ${
                            selected
                              ? "border-primary bg-primary text-white"
                              : "border-slate-700 bg-slate-800 text-white"
                          }`}
                        >
                          + {t.name} · {formatPrice(t.price)}
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}

              {selectedFlavor && (
                <section
                  ref={preticketRef}
                  className="scroll-mt-2 rounded-2xl border border-slate-700 bg-slate-800 p-4"
                >
                  <h3 className="text-sm font-black uppercase tracking-widest text-white">
                    Resumen del producto
                  </h3>
                  <div className="mt-2 space-y-1 text-sm text-white">
                    <p className="text-base font-bold">
                      {selectedFlavor.name}
                    </p>
                    <p className="text-slate-300">
                      {size?.name
                        ? `${size.name} · ${bobaType?.name ?? ""}`
                        : "Elige un tamaño"}
                    </p>
                    {selectedToppings.length > 0 && (
                      <p className="text-slate-300">
                        + {selectedToppings.map((t) => t.name).join(", ")}
                      </p>
                    )}
                    {productBlockReason && (
                      <p className="text-xs font-semibold text-amber-300">
                        ⚠ {productBlockReason}
                      </p>
                    )}
                  </div>
                  <div className="mt-3 flex items-center justify-between">
                    <span className="text-sm font-semibold uppercase tracking-wide text-white">
                      Cantidad
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        aria-label="Restar cantidad"
                        disabled={productQty <= 1}
                        onClick={() =>
                          setProductQty((q) => Math.max(1, q - 1))
                        }
                        className="flex h-11 w-11 items-center justify-center rounded-lg bg-slate-700 text-xl font-bold text-white transition-transform active:scale-95 disabled:cursor-not-allowed disabled:opacity-30"
                      >
                        −
                      </button>
                      <span className="w-8 text-center text-2xl font-black text-white">
                        {productQty}
                      </span>
                      <button
                        type="button"
                        aria-label="Sumar cantidad"
                        onClick={() => setProductQty((q) => q + 1)}
                        className="flex h-11 w-11 items-center justify-center rounded-lg bg-slate-700 text-xl font-bold text-white transition-transform active:scale-95"
                      >
                        +
                      </button>
                    </div>
                  </div>
                  <div className="mt-3 flex items-center justify-between">
                    <span className="text-sm font-semibold uppercase tracking-wide text-white">
                      Subtotal
                    </span>
                    <span className="font-mono text-xl font-black text-white">
                      {preticketSubtotal() !== null
                        ? formatPrice(preticketSubtotal()! * productQty)
                        : "—"}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={
                      !selectedSize ||
                      !selectedFlavor ||
                      !bobaType ||
                      preticketSubtotal() === null
                    }
                    onClick={confirmProduct}
                    className="mt-3 min-h-14 w-full rounded-xl bg-emerald-600 px-3 text-base font-black text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    Confirmar producto{productQty > 1 ? ` × ${productQty}` : ""}
                  </button>
                </section>
              )}
            </>
          )}
        </div>
      </div>

      {cart.items.length > 0 && (
        <div className="pb-safe shrink-0 border-t border-slate-700 bg-slate-900 px-3 pt-2 shadow-[0_-8px_24px_rgba(0,0,0,0.4)]">
          <div className="mx-auto flex max-w-4xl items-center gap-2">
            <button
              type="button"
              onClick={() => setTicketOpen(true)}
              className="flex min-h-14 min-w-0 flex-1 items-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-3 text-left"
            >
              <span className="flex h-8 min-w-8 shrink-0 items-center justify-center rounded-full bg-primary px-2 text-xs font-black text-white">
                {itemCount}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-semibold text-slate-300">
                  {roundTarget
                    ? `Ronda #${roundTicket} · ${orderModeLabel(roundTarget.orderType)}`
                      : `${deliveryLabel} · ${
                        cart.deliveryType === "LLEVAR"
                          ? cart.notes.trim() || "Pedido en curso"
                          : cart.tableLabel.trim() || "Mesa por indicar"
                      }`}
                </span>
                <span className="block font-mono text-base font-black text-white">
                  {formatPrice(cartTotal)}
                </span>
              </span>
              <span className="shrink-0 text-xs font-bold uppercase text-primary">
                Detalle
              </span>
            </button>
            <button
              type="button"
              disabled={busy || holdOpsPending}
              onClick={submit}
              className={`min-h-14 shrink-0 rounded-xl px-4 text-sm font-black text-white shadow transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                roundTarget
                  ? "bg-primary hover:bg-primary/90"
                  : "bg-emerald-600 hover:bg-emerald-700"
              }`}
            >
              {busy
                ? "Enviando…"
                : holdOpsPending
                  ? "Guardando…"
                  : roundTarget
                    ? "Agregar ronda"
                    : "Enviar"}
            </button>
          </div>
        </div>
      )}

      <Dialog
        open={ticketOpen && cart.items.length > 0}
        onOpenChange={(open) => {
          if (!busy) {
            setTicketOpen(open);
            if (!open) setClearConfirmOpen(false);
          }
        }}
      >
        <DialogContent className="bottom-0 left-1/2 top-auto flex max-h-[90dvh] w-full max-w-lg -translate-x-1/2 translate-y-0 flex-col gap-0 overflow-hidden rounded-b-none rounded-t-2xl border-slate-700 bg-slate-900 p-0 text-white shadow-2xl [&>button.absolute]:hidden sm:max-w-lg sm:rounded-t-2xl sm:p-0">
          <div className="flex shrink-0 items-start justify-between gap-2 border-b border-slate-800 px-4 pb-3 pt-4">
            <div className="min-w-0">
              <DialogTitle className="text-lg font-black text-white">
                {roundTarget
                  ? `Ronda del pedido #${roundTicket}`
                  : "Detalle del pedido"}
              </DialogTitle>
              <DialogDescription className="mt-0.5 text-xs text-slate-400">
                {roundTarget
                  ? "Los productos se agregarán a este pedido."
                  : needsTable
                    ? "Falta indicar la mesa para enviar."
                    : `${itemCount} ${
                        itemCount === 1 ? "producto" : "productos"
                      } en el pedido actual`}
              </DialogDescription>
            </div>
            <DialogClose asChild>
              <button
                type="button"
                aria-label="Cerrar detalle"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-slate-700 bg-slate-800 text-slate-200"
              >
                <X className="h-5 w-5" />
              </button>
            </DialogClose>
          </div>

          <div className="scroll-touch min-h-0 flex-1 space-y-1.5 overflow-y-auto px-4 py-2">
            {cart.items.map((item) => {
              const unitWithExtras = cartItemUnitTotal(item);
              const itemTitle =
                item.kind === "DRINK" ? item.flavor.name : item.name;
              const itemHoldPending =
                isLunchItem(item) &&
                pendingMenuItemIds.has(item.menuItemId);
              return (
                <div
                  key={item.id}
                  className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-2 py-1.5"
                >
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-[13px] font-bold leading-tight text-white">
                      {itemTitle}
                    </p>
                    {item.kind === "DRINK" ? (
                      <>
                        <p className="mt-0.5 text-[11px] leading-tight text-slate-400">
                          {item.size.name} · {item.bobaType.name}
                        </p>
                        {item.toppings.length > 0 && (
                          <p className="mt-0.5 break-words text-[11px] leading-tight text-slate-400">
                            + {item.toppings.map((t) => t.name).join(", ")}
                          </p>
                        )}
                      </>
                    ) : (
                      <>
                        {item.optionName && (
                          <p className="mt-0.5 text-[11px] leading-tight text-slate-400">
                            {item.optionName}
                          </p>
                        )}
                        {item.detail && (
                          <p className="mt-0.5 break-words text-[11px] leading-tight text-emerald-300">
                            Detalle: {item.detail}
                          </p>
                        )}
                      </>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      disabled={busy || itemHoldPending}
                      aria-label={`Quitar una unidad de ${itemTitle}`}
                      onClick={() => changeItemQuantity(item, item.quantity - 1)}
                      className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-700 text-base font-bold text-white disabled:opacity-40"
                    >
                      −
                    </button>
                    <span className="w-5 text-center text-xs font-black text-white">
                      {item.quantity}
                    </span>
                    <button
                      type="button"
                      disabled={busy || itemHoldPending}
                      aria-label={`Agregar una unidad de ${itemTitle}`}
                      onClick={() => changeItemQuantity(item, item.quantity + 1)}
                      className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-700 text-base font-bold text-white disabled:opacity-40"
                    >
                      +
                    </button>
                    <span className="w-12 text-right font-mono text-xs font-black text-white">
                      {formatPrice(unitWithExtras * item.quantity)}
                    </span>
                    <button
                      type="button"
                      disabled={busy || itemHoldPending}
                      aria-label={`Quitar ${itemTitle}`}
                      onClick={() => removeCartItem(item)}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-red-500/30 bg-red-500/10 text-red-300 disabled:opacity-40"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="pb-safe shrink-0 space-y-2 border-t border-slate-800 bg-slate-950 px-4 pt-2">
            {roundTarget ? (
              <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-200">
                Se agregarán como ronda al pedido #{roundTicket} ·{" "}
                {orderModeLabel(roundTarget.orderType)}.
              </p>
            ) : (
              <>
                <p className="text-xs font-semibold text-slate-400">
                  Modalidad:{" "}
                  <span className="font-black text-white">
                    {deliveryLabel}
                  </span>
                </p>
                <div className="space-y-2">
                  {cart.deliveryType === "MESA" && (
                    <input
                      type="text"
                      value={cart.tableLabel}
                      onChange={(e) => cart.setTableLabel(e.target.value)}
                      placeholder="Mesa *"
                      aria-label="Mesa"
                      autoComplete="off"
                      className={`h-10 w-full rounded-lg border bg-slate-800 px-3 text-sm text-white placeholder:text-slate-500 focus:outline-none ${
                        needsTable
                          ? "border-amber-400/70 animate-name-glow"
                          : "border-slate-700 focus:border-primary"
                      }`}
                    />
                  )}
                  <input
                    type="text"
                    value={cart.notes}
                    onChange={(e) => cart.setNotes(e.target.value)}
                    placeholder="Indicaciones"
                    aria-label="Indicaciones"
                    autoComplete="off"
                    className="h-10 w-full rounded-lg border border-slate-700 bg-slate-800 px-3 text-sm text-white placeholder:text-slate-500 focus:border-primary focus:outline-none"
                  />
                </div>
              </>
            )}

            {error && (
              <p
                role="alert"
                className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs font-semibold text-red-300"
              >
                ⚠ {error}
              </p>
            )}

            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold uppercase tracking-wide text-slate-300">
                Total
              </span>
              <span className="font-mono text-xl font-black text-white">
                {formatPrice(cartTotal)}
              </span>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy || holdOpsPending}
                onClick={requestClear}
                className="h-12 shrink-0 rounded-xl border border-red-500/40 bg-red-500/10 px-3 text-sm font-bold text-red-300 disabled:opacity-40"
              >
                Limpiar
              </button>
              <button
                type="button"
                disabled={busy || holdOpsPending}
                onClick={submit}
                className={`h-12 flex-1 rounded-xl px-4 text-sm font-black text-white shadow transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                  roundTarget
                    ? "bg-primary hover:bg-primary/90"
                    : "bg-emerald-600 hover:bg-emerald-700"
                }`}
              >
                {busy
                  ? "Enviando…"
                  : holdOpsPending
                    ? "Guardando apartados…"
                    : roundTarget
                      ? "Agregar ronda"
                      : "Enviar a Caja"}
              </button>
            </div>
          </div>

          {clearConfirmOpen && (
            <div
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="clear-order-title"
              aria-describedby="clear-order-description"
              className="absolute inset-0 z-20 flex flex-col bg-slate-900"
            >
              <div className="flex shrink-0 items-start justify-between gap-2 border-b border-slate-800 px-4 pb-3 pt-4">
                <div className="min-w-0">
                  <h2
                    id="clear-order-title"
                    className="text-lg font-black text-white"
                  >
                    Limpiar pedido
                  </h2>
                  <p
                    id="clear-order-description"
                    className="mt-0.5 text-xs text-slate-400"
                  >
                    ¿Limpiar todo el pedido en curso?
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Cancelar limpieza"
                  onClick={() => setClearConfirmOpen(false)}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-slate-700 bg-slate-800 text-slate-200"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div className="min-h-0 flex-1 space-y-2 px-4 py-3 text-sm text-slate-300">
                <p className="font-semibold text-white">
                  Se quitarán {itemCount}{" "}
                  {itemCount === 1 ? "producto" : "productos"} del pedido actual.
                </p>
                <p className="text-xs text-slate-400">
                  El carrito, la mesa y las indicaciones quedarán vacíos.
                </p>
              </div>
              <div className="pb-safe flex shrink-0 gap-2 border-t border-slate-800 bg-slate-950 px-4 pt-2">
                <button
                  type="button"
                  onClick={() => setClearConfirmOpen(false)}
                  className="h-12 flex-1 rounded-xl border border-slate-600 bg-slate-800 px-4 text-sm font-bold text-slate-200 hover:text-white"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={busy || holdOpsPending}
                  onClick={() => void handleClear()}
                  className="h-12 flex-1 rounded-xl bg-red-600 px-4 text-sm font-black text-white shadow transition-colors hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Sí, limpiar todo
                </button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
