export const FlavorCategory = {
  MILK: "MILK",
  WATER: "WATER",
  SPECIAL: "SPECIAL",
} as const;

export type FlavorCategory =
  (typeof FlavorCategory)[keyof typeof FlavorCategory];

export const FlavorCategoryLabel: Record<FlavorCategory, string> = {
  MILK: "Con leche",
  WATER: "Con agua",
  SPECIAL: "Especiales",
};

export const FlavorCategoryList: FlavorCategory[] = [
  FlavorCategory.SPECIAL,
  FlavorCategory.WATER,
  FlavorCategory.MILK,
];

/** Clave de una categoría de platillos. Sus valores ya no viven en un enum:
 *  el catálogo registrado es la tabla `Category` (packages/db) y las terminales
 *  lo reciben vía `Catalog.categories`. Se mantiene como alias nominal para
 *  documentar qué cadenas son claves de categoría y no otro identificador. */
export type CategoryKey = string;

/** Estación de preparación a la que se envía la comanda de un producto. */
export const KitchenStation = {
  COCINA: "COCINA",
  CAFETERIA: "CAFETERIA",
} as const;

export type KitchenStation =
  (typeof KitchenStation)[keyof typeof KitchenStation];

export const KitchenStationLabel: Record<KitchenStation, string> = {
  COCINA: "Cocina",
  CAFETERIA: "Cafetería",
};

export const KitchenStationList: KitchenStation[] = [
  KitchenStation.COCINA,
  KitchenStation.CAFETERIA,
];

/** Vista de una categoría de la carta entregada a las terminales. El nombre y
 *  los atributos visuales los edita el admin (panel Categorías); la barra del
 *  POS deriva de aquí su orden, íconos y colores. */
export interface CategoryView {
  key: CategoryKey;
  name: string;
  iconName: string;
  color: string;
  imageUrl: string | null;
}

/** Claves de categoría históricas (previas a la tabla `Category`) que hoy se
 *  consolidan en otra. `OrderItem.menuItemCategory` guarda el valor de cuando
 *  se creó el pedido, así que los reportes deben seguir mostrando los pedidos
 *  viejos agrupados bajo su categoría vigente. */
export const LEGACY_CATEGORY_MAP: Record<string, string> = {
  SANDWICH: "SANDWICHES",
  PANINI: "SANDWICHES",
};

/** Normaliza una clave de categoría (incluidas las históricas) a la clave
 *  vigente con la que se agrupa y muestra. */
export function normalizeCategoryKey(key: string): string {
  return LEGACY_CATEGORY_MAP[key] ?? key;
}

/** Categoría reservada para promociones con vigencia por día de la semana. */
export const PROMOS_CATEGORY_KEY = "PROMOS";

/** Días ISO 8601 (1 = lunes ... 7 = domingo) en orden de lectura. */
export const WEEKDAYS: {
  value: number;
  short: string;
  abbr: string;
  label: string;
}[] = [
  { value: 1, short: "L", abbr: "Lun", label: "Lunes" },
  { value: 2, short: "M", abbr: "Mar", label: "Martes" },
  { value: 3, short: "X", abbr: "Mié", label: "Miércoles" },
  { value: 4, short: "J", abbr: "Jue", label: "Jueves" },
  { value: 5, short: "V", abbr: "Vie", label: "Viernes" },
  { value: 6, short: "S", abbr: "Sáb", label: "Sábado" },
  { value: 7, short: "D", abbr: "Dom", label: "Domingo" },
];

/** Interpreta `activeDays` ("4" o "1,4", como se guarda en BD). Vacío = todos
 *  los días. Devuelve valores ISO 1..7 ordenados y sin duplicados. */
export function parseActiveDays(raw: string | null | undefined): number[] {
  if (!raw) return [];
  const days = raw
    .split(",")
    .map((value) => Number(value.trim()))
    .filter((value) => Number.isInteger(value) && value >= 1 && value <= 7);
  return [...new Set(days)].sort((a, b) => a - b);
}

/** Serializa una lista de días ISO a `activeDays`. Días vacíos o completos
 *  (los 7) se guardan como null, que significa "todos los días". */
export function serializeActiveDays(
  days: number[] | null | undefined,
): string | null {
  const clean = parseActiveDays((days ?? []).join(","));
  if (clean.length === 0 || clean.length === 7) return null;
  return clean.join(",");
}

/** true si el platillo se ofrece el día ISO indicado (null = todos los días). */
export function isMenuItemActiveOnWeekday(
  activeDays: string | null | undefined,
  isoWeekday: number,
): boolean {
  const days = parseActiveDays(activeDays);
  return days.length === 0 || days.includes(isoWeekday);
}

/** Resumen legible de los días activos ("Jue", "Lun, Mié", etc.). */
export function formatActiveDays(raw: string | null | undefined): string {
  const days = parseActiveDays(raw);
  if (days.length === 0 || days.length === 7) return "Todos los días";
  return days
    .map((value) => WEEKDAYS.find((day) => day.value === value)?.abbr ?? "")
    .filter(Boolean)
    .join(", ");
}

/** Día ISO (1 = lunes ... 7 = domingo) de un instante en la zona del negocio. */
export function zonedWeekday(
  date: Date = new Date(),
  timeZone = "America/La_Paz",
): number {
  const key = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
  const [year, month, day] = key.split("-").map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return weekday === 0 ? 7 : weekday;
}

/** Variante con precio propio de un platillo de la carta (misma base del Menú). */
export interface MenuItemOptionView {
  id: string;
  name: string;
  price: number;
  /** Alitas Mixtas: salsas a elegir para este tamaño (null = usar el del plato). */
  requiredSauces: number | null;
}

/** Estado de cantidad de la jornada para un plato del Menú del Día. Se deriva
 *  de los pedidos (nunca de un contador), así que anular un pedido lo restituye
 *  solo. `planned`/`remaining` en null = nadie programó una cantidad todavía:
 *  el terminal bloquea el plato hasta que se le asigne una. */
export interface LunchStockState {
  /** Unidades que la cocina prepara hoy. */
  planned: number | null;
  /** Unidades ya vendidas en la jornada (pedidos no anulados). */
  sold: number;
  /** Unidades apartadas por alguna caja que ya las metió a su ticket. */
  held: number;
  /** De las anteriores, cuántas son de esta misma caja: lo que el cajero ya se
   *  llevó a su propio ticket y por eso no puede volver a agregar. */
  heldByMe: number;
  /** planned + Σ ajustes − sold − apartados ajenos; null cuando no hay
   *  cantidad programada. Es el disponible para la caja que lo consulta. */
  remaining: number | null;
  /** Aviso de stock bajo por debajo de este número de unidades. */
  lowThreshold: number;
}

/** Vista de un platillo entregado a las terminales: solo Menú del Día vigente
 *  (ALMUERZO) o items de la carta (cualquier otra categoría). */
export interface MenuItemView {
  id: string;
  name: string;
  category: CategoryKey;
  price: number;
  description: string | null;
  imageUrl: string | null;
  /** Alitas: true si el plato exige elegir salsas (Alitas Mixtas). */
  isMixtas: boolean;
  /** Alitas Mixtas: salsas por defecto cuando el tamaño no tiene el suyo. */
  requiredSauces: number | null;
  options: MenuItemOptionView[];
  /** Cantidad de la jornada; solo en los platos del Menú del Día. */
  lunchStock: LunchStockState | null;
}

export interface Size {
  id: string;
  name: string;
  oz: number;
  available: boolean;
  imageUrl: string | null;
}

export interface Flavor {
  id: string;
  name: string;
  categories: FlavorCategory[];
  available: boolean;
  imageUrl: string | null;
}

export const BobaKind = {
  TAPIOCA: "TAPIOCA",
  POPPING: "POPPING",
} as const;

export type BobaKind = (typeof BobaKind)[keyof typeof BobaKind];

export const BobaKindLabel: Record<BobaKind, string> = {
  TAPIOCA: "Tapioca",
  POPPING: "Explosivas",
};

export interface BobaType {
  id: string;
  name: string;
  kind: BobaKind;
  available: boolean;
  imageUrl: string | null;
}

export interface Topping {
  id: string;
  name: string;
  price: number;
  available: boolean;
  imageUrl: string | null;
}

export interface DrinkPrice {
  id: string;
  category: FlavorCategory;
  sizeId: string;
  bobaTypeId: string;
  price: number;
}

/** Catálogo activo entregado a las terminales. `categories` es el orden y la
 *  identidad visual de la barra (activas y visibles en barra, ordenadas por el
 *  admin); las pseudo-categorías "BUBAS" y "SANDWICHES" ya son filas reales de
 *  la tabla. */
export interface Catalog {
  sizes: Size[];
  flavors: Flavor[];
  bobaTypes: BobaType[];
  drinkPrices: DrinkPrice[];
  toppings: Topping[];
  menuItems: MenuItemView[];
  /** Platazos de la carta fija (categorías distintas de ALMUERZO). */
  cartaItems: MenuItemView[];
  /** Categorías de la barra del cajero, en su orden de lectura (activas y
   *  visibles en barra). Mesero y store la usan para sus pestañas de carta. */
  categories: CategoryView[];
  /** El Menú del Día sigue abierto para la jornada de hoy (antes de las 16:00
   *  en America/La_Paz). Lo calcula el servidor; las terminales no usan reloj local. */
  lunchMenuOpen: boolean;
}

/** Unidades que esta caja todavía puede agregar al ticket. `null` cuando el
 *  plato no tiene cantidad programada, en cuyo caso no hay nada que contar. */
export function addableUnits(
  state: LunchStockState | null | undefined,
): number | null {
  if (!state) return null;
  if (state.remaining == null) return null;
  return state.remaining - state.heldByMe;
}

export interface DrinkSelection {
  category: FlavorCategory | null;
  flavorId: string | null;
  sizeId: string | null;
  bobaTypeId: string | null;
  toppingIds: string[];
}

export interface CartTopping {
  id: string;
  name: string;
  price: number;
  qty: number;
}

/** Bebida del carrito con su configuración completa (sabor/tamaño/boba/extras). */
export interface DrinkCartItem {
  kind: "DRINK";
  id: string;
  size: Size;
  flavor: Flavor;
  category: FlavorCategory;
  bobaType: BobaType;
  unitPrice: number;
  toppings: CartTopping[];
  quantity: number;
}

/** Platillo agregado con precio fijo. Si tiene variante (Pollo/Res) se guarda
 *  el nombre de la opción elegida y su precio como unitPrice. `detail` guarda
 *  el detalle elegido por el cajero (p.ej. las salsas de las Alitas Mixtas)
 *  para imprimirlo con claridad en la comanda. `optionId` es el id de la
 *  variante (MenuItemOption) para que el server recalcule el precio. */
export interface MenuItemCartItem {
  kind: "MENU_ITEM";
  id: string;
  menuItemId: string;
  name: string;
  category: CategoryKey;
  /** Nombre de la categoría (Category.name) para mostrarlo en el ticket/UI sin
   *  depender del catálogo en el punto de render. */
  categoryName: string;
  unitPrice: number;
  optionId: string | null;
  optionName: string | null;
  detail?: string | null;
  quantity: number;
}

export type CartItem = DrinkCartItem | MenuItemCartItem;

/** ¿El ítem del carrito lleva control de cantidad por jornada? Solo los almuerzos
 *  del Menú del Día (categoría ALMUERZO) tienen `LunchQuota`; la carta se vende
 *  libre. Sin esta separación, apartar o validar el cupo de una milanesa o un
 *  postre la rechazaría con "no tiene cantidad asignada". */
export function isLunchItem(
  item: CartItem,
): item is MenuItemCartItem {
  return item.kind === "MENU_ITEM" && item.category === "ALMUERZO";
}

/** Suma unitaria (sin multiplicar por cantidad) del ítem de carrito. */
export function cartItemUnitTotal(item: CartItem): number {
  return item.kind === "DRINK"
    ? item.unitPrice + sumToppings(item.toppings)
    : item.unitPrice;
}

/** Clave estable para distinguir combinaciones de extras con distinta cantidad. */
export function cartToppingsKey(
  toppings: { id: string; qty?: number }[],
): string {
  return toppings
    .map((t) => {
      const qty = t.qty ?? 1;
      return qty > 1 ? `${t.id}x${qty}` : t.id;
    })
    .sort()
    .join("+");
}

export const OrderStatus = {
  RECIBIDO: "RECIBIDO",
  ACEPTADO: "ACEPTADO",
  ENTREGADO: "ENTREGADO",
  ANULADO: "ANULADO",
} as const;

export type OrderStatus = (typeof OrderStatus)[keyof typeof OrderStatus];

export const OrderStatusSequence: OrderStatus[] = [
  OrderStatus.RECIBIDO,
  OrderStatus.ACEPTADO,
  OrderStatus.ENTREGADO,
];

export const OrderStatusLabel: Record<OrderStatus, string> = {
  RECIBIDO: "Recibido",
  ACEPTADO: "Aceptado",
  ENTREGADO: "Entregado",
  ANULADO: "Anulado",
};

export const OrderType = {
  MESA: "MESA",
  LLEVAR: "LLEVAR",
  DELIVERY: "DELIVERY",
} as const;

export type OrderType = (typeof OrderType)[keyof typeof OrderType];

export const OrderTypeList: OrderType[] = [
  OrderType.MESA,
  OrderType.LLEVAR,
  OrderType.DELIVERY,
];

export const Role = {
  SUPER_ADMIN: "SUPER_ADMIN",
  ADMIN: "ADMIN",
  CAJERO: "CAJERO",
  MESERO: "MESERO",
} as const;

export type Role = (typeof Role)[keyof typeof Role];

export const RoleLabel: Record<Role, string> = {
  SUPER_ADMIN: "Super Admin",
  ADMIN: "Administrador",
  CAJERO: "Cajero",
  MESERO: "Mesero",
};

/** Roles asignables por un ADMIN o SUPER_ADMIN en el selector general. */
export const RoleList: Role[] = [Role.ADMIN, Role.CAJERO, Role.MESERO];

/** Todos los roles del sistema, incluido el protegido SUPER_ADMIN. */
export const RoleListAll: Role[] = [
  Role.SUPER_ADMIN,
  Role.ADMIN,
  Role.CAJERO,
  Role.MESERO,
];

export const Shift = {
  MANANA: "MANANA",
  TARDE: "TARDE",
  SIN_TURNO: "SIN_TURNO",
} as const;

export type Shift = (typeof Shift)[keyof typeof Shift];

export const ShiftLabel: Record<Shift, string> = {
  MANANA: "Mañana",
  TARDE: "Tarde",
  SIN_TURNO: "Sin turno",
};

export const ShiftList: Shift[] = [Shift.MANANA, Shift.TARDE, Shift.SIN_TURNO];

export interface StaffUser {
  id: string;
  username: string;
  name: string;
  role: Role;
  shift: Shift;
  active: boolean;
  iconKey: string | null;
}

export function formatDurationMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest > 0 ? `${hours} h ${rest} min` : `${hours} h`;
}

export const PaymentMethod = {
  EFECTIVO: "EFECTIVO",
  QR: "QR",
  TARJETA: "TARJETA",
  PENSION: "PENSION",
} as const;

export type PaymentMethod = (typeof PaymentMethod)[keyof typeof PaymentMethod];

export const PaymentMethodLabel: Record<PaymentMethod, string> = {
  EFECTIVO: "Efectivo",
  QR: "QR",
  TARJETA: "Tarjeta",
  PENSION: "Pensionado",
};

export const PaymentMethodList: PaymentMethod[] = [
  PaymentMethod.EFECTIVO,
  PaymentMethod.QR,
  PaymentMethod.TARJETA,
  PaymentMethod.PENSION,
];

/** Métodos de pago que el cajero puede registrar al aceptar un pedido.
 *  PENSION se maneja aparte (Cuenta Pensionado) por su lógica de saldo. */
export const AcceptablePayment: PaymentMethod[] = [
  PaymentMethod.EFECTIVO,
  PaymentMethod.QR,
];

/** Modalidad de cuenta corriente de un cliente/pensionado. */
export const PensionType = {
  PREPAGO: "PREPAGO",
  POSTPAGO: "POSTPAGO",
} as const;

export type PensionType = (typeof PensionType)[keyof typeof PensionType];

export const PensionTypeLabel: Record<PensionType, string> = {
  PREPAGO: "Prepago",
  POSTPAGO: "Postpago",
};

export const PensionTypeList: PensionType[] = [
  PensionType.PREPAGO,
  PensionType.POSTPAGO,
];

/** Datos mínimos del cliente que decide su elegibilidad a la fidelización.
 *  Deliberadamente estructural (no un `Customer` de Prisma) para que el
 *  predicado sea client-safe y usable desde server actions y desde la UI.
 *
 *  Ahora usa `hasAccount` (existencia de CustomerAccount) en lugar de `isPension`.
 *  `account?.pensionType` reemplaza a `pensionType` directo. */
export type FidelizableCliente = {
  hasAccount: boolean;
  account?: { pensionType?: PensionType | null } | null;
};

/** Regla central de elegibilidad a la lealtad.
 *
 *  Lo que NO puntúa es el consumo a cuenta del pensionado POSTPAGO: su deuda
 *  diferida ya es su propio beneficio, así que sumarle puntos duplicaría la
 *  recompensa. Todo lo demás sí puntúa, incluido ese mismo POSTPAGO cuando
 *  compra y paga en efectivo o QR.
 *
 *  Los puntos se ganan al COMPRAR, nunca al mover la cuenta corriente: recargar
 *  saldo (PREPAGO) o pagar deuda (POSTPAGO) no generan nada, aunque haya plata
 *  real de por medio. */
export function isFidelizable(
  cliente: FidelizableCliente,
  metodo?: PaymentMethod | null,
): boolean {
  if (!cliente.hasAccount) return true;
  if (cliente.account?.pensionType !== PensionType.POSTPAGO) return true;
  // POSTPAGO: fideliza solo si esta vez pagó de verdad en el local.
  return metodo != null && metodo !== PaymentMethod.PENSION;
}

/** Clientes que pueden tener lealtad: todo el que no sea un pensionado
 *  POSTPAGO. OJO: un POSTPAGO sí puede tener puntos (comprando en efectivo/QR),
 *  así que esto NO lo excluye del ranking; para eso está `fidelizableOrderWhere`.
 *  Sirve para consultas sobre `Customer` donde no importa el método de pago.
 *  Ahora usa la relación `account` en lugar de campos directos. */
export function fidelizableCustomerWhere(): {
  NOT: { account: { is: { pensionType: PensionType } } };
} {
  return { NOT: { account: { is: { pensionType: PensionType.POSTPAGO } } } };
}

/** Filtro de Prisma para los pedidos que SÍ generaron lealtad: todo lo que no
 *  sea un consumo a cuenta de un pensionado POSTPAGO.
 *
 *  El POSTPAGO sigue entrando (tiene puntos y ranking), pero únicamente con
 *  los pedidos que pagó en efectivo/QR: los cargados a su cuenta no cuentan ni
 *  como visita, ni como gasto, ni como puntos.
 *
 *  Se deriva del mismo enum que `isFidelizable` para que ambas formas no puedan
 *  divergir. Ahora usa `account` relation. */
export function fidelizableOrderWhere(): {
  OR: [
    { customer: { is: { NOT: { account: { is: { pensionType: PensionType } } } } } },
    { paymentMethod: { not: PaymentMethod } },
  ];
} {
  return {
    OR: [
      { customer: { is: fidelizableCustomerWhere() } },
      { paymentMethod: { not: PaymentMethod.PENSION } },
    ],
  };
}

/** Tipos de movimiento de la cuenta corriente (CustomerLedger). */
export const CustomerLedgerType = {
  RECARGA: "RECARGA",
  PAGO_DEUDA: "PAGO_DEUDA",
  CONSUMO: "CONSUMO",
} as const;

export type CustomerLedgerType =
  (typeof CustomerLedgerType)[keyof typeof CustomerLedgerType];

export const CustomerLedgerTypeLabel: Record<CustomerLedgerType, string> = {
  RECARGA: "Recarga de saldo",
  PAGO_DEUDA: "Pago de deuda",
  CONSUMO: "Consumo",
};

/** Vista de la cuenta corriente de un pensionado (CustomerAccount). */
export interface CustomerAccountView {
  id: string;
  customerId: string;
  pensionType: PensionType;
  /** Positivo = saldo a favor (Prepago); negativo = deuda (Postpago). */
  balance: number;
  /** Límite de deuda permitido para Postpago (0 = sin límite). */
  creditLimit: number;
  createdAt: string;
}

/** Vista de un cliente para el módulo de fidelidad (sin datos financieros directos).
 *  La cuenta corriente vive en `account` (opcional, solo si es pensionado). */
export interface CustomerView {
  id: string;
  name: string;
  ci: string | null;
  phone: string;
  /** true si el cliente tiene cuenta corriente (es pensionado). */
  hasAccount: boolean;
  /** Datos de la cuenta corriente si existe. */
  account?: CustomerAccountView | null;
  /** Métricas de fidelidad (caché). */
  totalVisits: number;
  totalSpent: number;
  lastVisitAt: string | null;
  points: number;
  createdAt: string;
}

/** Movimiento de la cuenta corriente listado en la UI admin. */
export interface CustomerLedgerView {
  id: string;
  accountId: string;
  type: CustomerLedgerType;
  amount: number;
  paymentMethod: PaymentMethod | null;
  orderId: string | null;
  createdAt: string;
}

export interface OrderItemTopping {
  toppingName: string;
  unitPrice: number;
  qty: number;
}

export interface OrderItem {
  id: string;
  sizeName: string | null;
  flavorName: string | null;
  flavorCategory: FlavorCategory | null;
  bobaTypeName: string | null;
  menuItemName: string | null;
  menuItemCategory: CategoryKey | null;
  menuItemOptionName: string | null;
  menuItemDetail?: string | null;
  unitPrice: number;
  quantity: number;
  /** Minutos estimados de producción de este producto (más uno de los
   *  ingredientes, ej. la carne o la base saborizante). */
  tiempoProduccion?: number;
  toppings: OrderItemTopping[];
}

export interface Order {
  id: string;
  seq: number | null;
  orderDate?: string | null;
  daySeq?: number | null;
  status: OrderStatus;
  customerName: string | null;
  /** Mesa o identificador del lugar (p.ej. "Mesa 4"), separado del cliente. */
  tableLabel?: string | null;
  notes?: string | null;
  customerId?: string | null;
  orderType?: OrderType;
  /** Hora pactada de entrega de una reserva (null = pedido inmediato). */
  scheduledFor?: string | null;
  /** true = la reserva fue confirmada y ya preparada/pagada. */
  reservationConfirmed?: boolean;
  /** Minutos antes de scheduledFor en que se empieza a avisar/confirmar. */
  reserveLeadMin?: number;
  total: number;
  createdAt: string;
  acceptedAt?: string | null;
  paidAt?: string | null;
  deliveredAt?: string | null;
  items: OrderItem[];
  userId?: string | null;
  userName?: string | null;
  userShift?: Shift | null;
  /** Rol e icono del usuario creador (iconos.txt §9: fuente de verdad User.iconKey). */
  userRole?: Role | null;
  userIconKey?: string | null;
  paymentMethod?: PaymentMethod | null;
  paymentMethod2?: PaymentMethod | null;
  paymentAmount2?: number | null;
  discountAmount?: number;
  discountReason?: string | null;
  discountedBy?: { name: string; role: Role } | null;
  cancelledAt?: string | null;
  cancelReason?: string | null;
  canceledBy?: { name: string; role: Role } | null;
  delayNotified?: boolean;
  /** Minutos estimados de producción del pedido = max(tiempoProduccion de sus
   *  items). Frente al reloj unificado (acceptedAt ?? createdAt), la demora
   *  es: transcurrido - tiempoEstimado. */
  tiempoEstimado?: number;
}

export interface CashierDailyData {
  date: string;
  revenueTotal: number;
  deliveredOrders: number;
  avgTicket: number;
  avgDeliveryMinutes: number | null;
  myDeliveredOrders: number;
  myAvgDeliveryMinutes: number | null;
  paymentBreakdown: {
    method: PaymentMethod;
    orders: number;
    revenue: number;
  }[];
}

export function formatOrderCode(seq: number | null | undefined): string {
  // Ticket visible: 2 dígitos con cero (#01…#99); desde #100 se muestra el
  // número real.
  return String(seq ?? 0).padStart(2, "0");
}

export function findDrinkPrice(
  drinkPrices: DrinkPrice[],
  category: FlavorCategory,
  sizeId: string,
  bobaTypeId: string,
): DrinkPrice | undefined {
  return drinkPrices.find(
    (p) =>
      p.category === category &&
      p.sizeId === sizeId &&
      p.bobaTypeId === bobaTypeId,
  );
}

export function computeBasePrice(
  drinkPrices: DrinkPrice[],
  category: FlavorCategory,
  sizeId: string,
  bobaTypeId: string,
): number | null {
  const entry = findDrinkPrice(drinkPrices, category, sizeId, bobaTypeId);
  return entry ? entry.price : null;
}

export function toppingSubtotal(unitPrice: number, qty = 1): number {
  return unitPrice * qty;
}

export function sumToppings(
  toppings: { price: number; qty?: number }[],
): number {
  return toppings.reduce(
    (acc, t) => acc + toppingSubtotal(t.price, t.qty ?? 1),
    0,
  );
}

export function computeItemPrice(
  basePrice: number,
  toppings: { price: number; qty?: number }[],
): number {
  return basePrice + sumToppings(toppings);
}

export function sumOrderItemToppings(
  toppings: OrderItemTopping[],
): number {
  return toppings.reduce(
    (acc, t) => acc + toppingSubtotal(t.unitPrice, t.qty),
    0,
  );
}

export function orderItemUnitTotal(
  item: Pick<OrderItem, "unitPrice" | "toppings">,
): number {
  return item.unitPrice + sumOrderItemToppings(item.toppings);
}

export function formatPrice(bs: number): string {
  return `${bs} Bs`;
}

/** Convierte bolivianos a centavos enteros (redondeo a 2 decimales). */
export function toCents(bs: number): number {
  if (!Number.isFinite(bs)) return 0;
  return Math.round((bs + Math.sign(bs) * Number.EPSILON) * 100);
}

/** Convierte centavos enteros a bolivianos. */
export function fromCents(cents: number): number {
  return cents / 100;
}

/** Formato monetario único del cierre de caja: "Bs 1.234,50". */
export function formatBs(bs: number): string {
  const cents = toCents(bs);
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  const whole = String(Math.floor(abs / 100)).replace(
    /\B(?=(\d{3})+(?!\d))/g,
    ".",
  );
  const decimals = String(abs % 100).padStart(2, "0");
  return `${sign}Bs ${whole},${decimals}`;
}

export type CashDiffKind = "FALTANTE" | "SOBRANTE" | "SIN_DIFERENCIA";

export interface CashDifference {
  kind: CashDiffKind;
  cents: number;
  amount: number;
}

/** Diferencia redondeada a centavos: contado - esperado. */
export function cashDifference(
  countedCash: number,
  expectedCash: number,
): CashDifference {
  const cents = toCents(countedCash) - toCents(expectedCash);
  return {
    kind: cents < 0 ? "FALTANTE" : cents > 0 ? "SOBRANTE" : "SIN_DIFERENCIA",
    cents,
    amount: fromCents(cents),
  };
}

export function formatCashDifference(diffBs: number): string {
  const diff = cashDifference(diffBs, 0);
  if (diff.kind === "FALTANTE") {
    return `Faltante: ${formatBs(Math.abs(diff.amount))}`;
  }
  if (diff.kind === "SOBRANTE") {
    return `Sobrante: ${formatBs(diff.amount)}`;
  }
  return "Sin diferencia";
}

export type Granularity = "day" | "week" | "month";
export type ReportFormat = "json" | "csv";
export type TopProductsGroupBy =
  | "product"
  | "drink"
  | "flavor"
  | "size"
  | "bobaType"
  | "topping";

export interface ReportMeta {
  report: string;
  from: string;
  to: string;
  generatedAt: string;
  currency: "BOB";
}

export interface ReportEnvelope<T> {
  data: T;
  meta: ReportMeta;
}

export interface ReportError {
  error: {
    code:
      | "INVALID_PARAMETER"
      | "MISSING_PARAMETER"
      | "INVALID_DATE_RANGE"
      | "UNAUTHENTICATED"
      | "NOT_FOUND"
      | "DATE_RANGE_TOO_LARGE"
      | "NOT_IMPLEMENTED_SCHEMA"
      | "INTERNAL_ERROR";
    message: string;
  };
}

export interface CategoryBreakdownRow {
  category: string;
  /** Nombre visible de la categoría (tabla Category o etiqueta de bebida). */
  label: string;
  orders: number;
  units: number;
  revenue: number;
}

export interface PaymentBreakdownRow {
  method: PaymentMethod;
  orders: number;
  revenue: number;
}

/** Reporte independiente de métodos de pago (EFECTIVO / QR / TARJETA). */
export interface PaymentsData {
  summary: {
    revenueTotal: number;
    ordersTotal: number;
    methodsCount: number;
  };
  breakdown: PaymentBreakdownRow[];
}

export interface DailyReportData {
  date: string;
  revenueTotal: number;
  ordersTotal: number;
  avgTicket: number;
  itemsSold: number;
  toppingsRevenue: number;
  byCategory: CategoryBreakdownRow[];
  paymentBreakdown: PaymentBreakdownRow[] | null;
  discountsTotal: number | null;
  cancellationsCount: number | null;
}

/**
 * Lista de todas las ventas del rango con detalle por orden + resumen.
 * Incluye TODAS las órdenes (incluidas anuladas).
 */
export interface DayTotalOrderRow {
  seq: number | null;
  daySeq: number | null;
  createdAt: string;
  customerName: string | null;
  total: number;
  discountAmount: number;
  discountReason: string | null;
}

export interface DayTotalData {
  orders: DayTotalOrderRow[];
  summary: {
    ordersTotal: number;
    revenueTotal: number;
    discountsTotal: number;
    netTotal: number;
  };
}

export interface SalesRangePoint {
  bucket: string;
  orders: number;
  revenue: number;
  avgTicket: number;
}

export interface SalesRangeData {
  summary: {
    revenueTotal: number;
    ordersTotal: number;
    avgTicket: number;
    bestDay: { date: string; revenue: number } | null;
    comparisonPrevPeriod: { revenueDeltaPct: number } | null;
  };
  series: SalesRangePoint[];
}

export interface PeakHoursData {
  hourly: { hour: number; orders: number; revenue: number }[];
  peakHour: { hour: number; orders: number } | null;
  quietHour: { hour: number; orders: number } | null;
}

export interface StaffPerformanceRow {
  user: { id: string; name: string };
  ordersProcessed: number;
  revenueTotal: number;
  avgTicket: number;
  shareOfRevenuePct: number;
}

export interface AdjustmentItem {
  type: "discount" | "cancellation";
  orderId: string;
  orderSeq: number | null;
  amount: number;
  reason: string;
  byUser: { id: string; name: string } | null;
  at: string;
}

export interface AdjustmentsData {
  summary: {
    discountsCount: number;
    discountsTotal: number;
    cancellationsCount: number;
    cancellationsLostRevenue: number;
  };
  items: AdjustmentItem[];
  pagination: {
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
  };
}

export interface TopProductRow {
  rank: number;
  key: string;
  unitsSold: number;
  revenue: number;
  /** Precio unitario real cuando se agrupa por producto concreto. */
  unitPrice?: number;
  unitPriceAvg: number;
}

export interface SlowMoverRow {
  key: string;
  unitsSold: number;
  revenue: number;
  available: boolean;
}

export interface CategorySalesData {
  categories: {
    category: string;
    label: string;
    unitsSold: number;
    revenue: number;
    sharePct: number;
    avgTicketItem: number;
  }[];
  bestCategory: string | null;
}

export interface DashboardEmployeeRow {
  userId: string;
  userName: string;
  ordersProcessed: number;
  revenueTotal: number;
}

export interface DashboardSummaryData {
  today: { revenue: number; orders: number; avgTicket: number };
  yesterday: { revenue: number; orders: number; avgTicket: number };
  deltaPct: { revenue: number | null; orders: number | null };
  last7Days: { revenue: number; orders: number; avgTicket: number };

  /** 1. Ventas netas totales del periodo (Bs). */
  netSales: number;
  /** 2. Crecimiento vs periodo anterior (%). */
  growthPct: number | null;
  /** 3. Ticket promedio por orden (Bs). */
  avgTicket: number;
  /** 4. Volumen de ordenes procesadas. */
  ordersVolume: number;
  /** 5. Tasa de ordenes anuladas (%). */
  cancelledPct: number;
  /** 6. Monto total en descuentos (Bs). */
  discountsTotal: number;
  /** 7. Hora de mayor facturacion (0-23, null si sin datos). */
  peakHour: number | null;
  /** 8. Categoria estrella (MILK/WATER/SPECIAL, null si sin datos). */
  bestCategory: FlavorCategory | null;
  /** 9. Metodo de pago preferido (desglose porcentual). */
  paymentsToday: PaymentBreakdownRow[];
  /** 10. Tiempo promedio de entrega (minutos). */
  avgDeliveryMinutes: number;
  /** 11. Pedidos pendientes / en cola (KDS live). */
  pendingOrders: number;
  /** 12. Rendimiento por empleado. */
  staffPerformance: DashboardEmployeeRow[];
  /** 13. Costo de anulaciones (Bs). */
  cancellationsCost: number;
  /** 14. Rotacion del menu (% sin movimiento). */
  menuRotationPct: number;
  /** 15. Margen de toppings / extras (% sobre venta total). */
  toppingsMarginPct: number;
}

/** Zona horaria del negocio (acorde a lib/day.ts y al worker de cierre). */
export const BUSINESS_TIME_ZONE = "America/La_Paz";

/** Hora local (HH:MM) desde la que se habilita el envío manual del cierre de caja. */
export const MANUAL_REPORT_CUTOFF = "23:10";
export const MANUAL_REPORT_CUTOFF_MINUTES = 23 * 60 + 10;

/** Hora local HH:mm en la zona del negocio, sin alterar el timestamp UTC. */
export function formatLocalTime(date: string | Date): string {
  const value = typeof date === "string" ? new Date(date) : date;
  return value.toLocaleTimeString("es-BO", {
    timeZone: BUSINESS_TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
}

/** Minutos transcurridos del día en la zona horaria indicada (seguro para cliente). */
export function zonedClockMinutes(
  date: Date,
  timeZone: string = BUSINESS_TIME_ZONE,
): number {
  const [h, m] = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  })
    .format(date)
    .split(":")
    .map(Number);
  return h * 60 + m;
}

// ===== Cierre de caja (arqueo de efectivo y contraste) =====

/** Denominaciones de la gaveta (Bs): billetes de 200..10, monedas de 5, 2, 1
 *  y la fraccionaria de 0,50 Bs. Los totales pueden quedar en .50. */
export const CashDenominations = [200, 100, 50, 20, 10, 5, 2, 1, 0.5] as const;

/** Cantidad contada de una denominación (valor en Bs + unidades). */
export interface CashDenominationCount {
  value: number;
  count: number;
}

/** Pedido con pago confirmado usado para atribuir ventas del cierre. */
export interface CashOrderPaymentInput {
  total: number;
  paymentMethod: string | null;
  paymentMethod2: string | null;
  paymentAmount2: number | null;
}

export interface CashSalesByMethod {
  paidOrders: number;
  splitOrders: number;
  systemCash: number;
  systemQr: number;
  systemCard: number;
}

/** Atribuye los pedidos cobrados a cada medio usando centavos enteros. */
export function calculateCashSalesByMethod(
  orders: CashOrderPaymentInput[],
): CashSalesByMethod {
  const acc = { EFECTIVO: 0, QR: 0, TARJETA: 0 };
  let paidOrders = 0;
  let splitOrders = 0;
  const add = (method: string, cents: number) => {
    if (method in acc) {
      acc[method as keyof typeof acc] += cents;
    }
  };

  for (const order of orders) {
    if (!order.paymentMethod) continue;
    paidOrders += 1;
    const totalCents = toCents(order.total);
    if (order.paymentMethod2 && order.paymentAmount2 != null) {
      splitOrders += 1;
      const secondCents = toCents(order.paymentAmount2);
      add(order.paymentMethod, totalCents - secondCents);
      add(order.paymentMethod2, secondCents);
    } else {
      add(order.paymentMethod, totalCents);
    }
  }

  return {
    paidOrders,
    splitOrders,
    systemCash: fromCents(acc.EFECTIVO),
    systemQr: fromCents(acc.QR),
    systemCard: fromCents(acc.TARJETA),
  };
}

export function calculateExpectedCash(parts: {
  systemCash: number;
  rechargeCash: number;
  cashIncome: number;
  cashExpense: number;
}): number {
  return fromCents(
    toCents(parts.systemCash) +
      toCents(parts.rechargeCash) +
      toCents(parts.cashIncome) -
      toCents(parts.cashExpense),
  );
}

/** Movimiento manual o automático de efectivo de la gaveta. */
export const CashMovementType = {
  INGRESO: "INGRESO",
  EGRESO: "EGRESO",
} as const;

export type CashMovementType =
  (typeof CashMovementType)[keyof typeof CashMovementType];

export const CashMovementSource = {
  MANUAL: "MANUAL",
  AUTO_CLOSE: "AUTO_CLOSE",
  AUTO_CLOSE_REVERSAL: "AUTO_CLOSE_REVERSAL",
} as const;

export type CashMovementSource =
  (typeof CashMovementSource)[keyof typeof CashMovementSource];

export interface CashMovementRecord {
  id: string;
  date: string;
  createdAt: string;
  type: CashMovementType;
  source: CashMovementSource;
  concept: string;
  amount: number;
  userName: string;
  cashCloseId: string | null;
  voidedAt: string | null;
  voidedByName: string | null;
  /** Movimiento original cuando este registro es una reversión automática. */
  reversalOfId: string | null;
}

/** Contraste del día según el sistema (para la vista de Cierre de Caja).
 *  Los pagos divididos ya quedaron prorrateados entre sus métodos. */
export interface CashCloseStats {
  date: string;
  /** Pedidos cobrados por este usuario en la fecha de cobro (no anulados). */
  paidOrders: number;
  /** Ventas del día cobradas en efectivo (incluye la parte efectivo de divididos). */
  systemCash: number;
  /** Ventas del día cobradas por QR (incluye la parte QR de divididos). */
  systemQr: number;
  systemCard: number;
  /** Consumos cobrados a cuenta de pensionados (NO entran a la caja). */
  pensionSales: number;
  /** Recargas / pagos de deuda de pensionados en efectivo (ingreso real de caja). */
  rechargeCash: number;
  /** Recargas / pagos de deuda de pensionados por QR (ingreso real de caja). */
  rechargeQr: number;
  /** Ingresos de caja (fondo, ventas fuera del POS, excedentes automáticos). */
  cashIncome: number;
  /** Egresos de caja (compras, retiros, reversiones automáticas). */
  cashExpense: number;
  /** Efectivo esperado en gaveta = systemCash + rechargeCash + cashIncome - cashExpense. */
  expectedCash: number;
  /** Pedidos del día con pago dividido (efectivo + QR prorrateado). */
  splitOrders: number;
}

/** Registro histórico de un cierre de caja guardado en CashClose. */
export interface CashCloseRecord {
  id: string;
  date: string;
  closedAt: string;
  userName: string;
  denominations: CashDenominationCount[];
  countedCash: number;
  systemCash: number;
  systemQr: number;
  systemCard: number;
  pensionSales: number;
  rechargeCash: number;
  rechargeQr: number;
  cashIncome: number;
  cashExpense: number;
  /** Excedente detectado y registrado automáticamente al confirmar. */
  autoSurplus: number;
  /** Excedente automático ya revertido por una reapertura. */
  reversedAutoSurplus: number;
  /** Efectivo esperado ya ajustado por autoSurplus. */
  expectedCash: number;
  diffCash: number;
  notes: string | null;
  /** Reapertura del día, si el cierre fue reabierto para volver a cerrar. */
  reopenedAt: string | null;
  reopenedByName: string | null;
  reopenReason: string | null;
  movements: CashMovementRecord[];
}

/** Códigos de error de negocio del módulo de cierre de caja. */
export type CashCloseErrorCode =
  | "UNAUTHORIZED"
  | "VALIDATION"
  | "NOT_FOUND"
  | "ALREADY_CLOSED"
  | "ALREADY_REOPENED"
  | "ALREADY_VOIDED"
  | "WRONG_OWNER"
  | "WRONG_DAY"
  | "NOT_LATEST"
  | "PRINTER_NOT_CONFIGURED"
  | "PRINT_FAILED"
  | "INTERNAL";

export type CashCloseActionResult<T = null> =
  | { ok: true; message: string; data: T }
  | { ok: false; code: CashCloseErrorCode; error: string };

/** Reconstruye el desglose de denominaciones guardado como JSON ["200",2,...]. */
export function parseDenominations(json: string): CashDenominationCount[] {
  try {
    const parsed = JSON.parse(json) as unknown;
    if (!Array.isArray(parsed)) return [];
    const result: CashDenominationCount[] = [];
    for (const pair of parsed) {
      if (
        !Array.isArray(pair) ||
        pair.length !== 2 ||
        typeof pair[0] !== "number" ||
        typeof pair[1] !== "number"
      ) {
        continue;
      }
      result.push({ value: pair[0], count: pair[1] });
    }
    return result;
  } catch {
    return [];
  }
}

/** Métrica que dispara un nivel de lealtad (gasto del mes, visitas del mes o
 *  puntos acumulados). */
export const BenefitMetric = {
  SPEND_MONTH: "SPEND_MONTH",
  VISITS_MONTH: "VISITS_MONTH",
  POINTS: "POINTS",
} as const;

export type BenefitMetric = (typeof BenefitMetric)[keyof typeof BenefitMetric];

export const BenefitMetricLabel: Record<BenefitMetric, string> = {
  SPEND_MONTH: "Gasto del mes (Bs)",
  VISITS_MONTH: "Visitas del mes",
  POINTS: "Puntos acumulados",
};

export const BenefitMetricList: BenefitMetric[] = [
  BenefitMetric.SPEND_MONTH,
  BenefitMetric.VISITS_MONTH,
  BenefitMetric.POINTS,
];

/** Tipo de registro de la bitácora de lealtad (CustomerReward). */
export const CustomerRewardType = {
  OTORGADO: "OTORGADO",
  CANJE: "CANJE",
} as const;

export type CustomerRewardType =
  (typeof CustomerRewardType)[keyof typeof CustomerRewardType];

export const CustomerRewardTypeLabel: Record<CustomerRewardType, string> = {
  OTORGADO: "Otorgado",
  CANJE: "Canje",
};

/** Regla de lealtad vista en Admin (nivel por umbral). */
export interface CustomerBenefitRuleView {
  id: string;
  name: string;
  description: string;
  metric: BenefitMetric;
  threshold: number;
  active: boolean;
}

/** Coincidencia de cliente para el autocompletado del terminal. */
export interface CustomerSuggestion {
  id: string;
  name: string;
  phone: string | null;
  lastVisitAt: string | null;
}

/** Perfil de lealtad del cliente vinculado en el terminal (alerta de nivel). */
export interface CustomerLoyaltyView {
  id: string;
  name: string;
  phone: string | null;
  totalVisits: number;
  totalSpent: number;
  lastVisitAt: string | null;
  points: number;
  /** Nombre del nivel vigente según las reglas activas, si lo alcanza. */
  levelName: string | null;
}

/** Nombre corto del cliente para ticket/cola/comanda: primer nombre y apellido
 *  paterno (p. ej. "MARIA FERNANDEZ" para "Maria Fernandez Lopez"). Si el
 *  nombre tiene una sola palabra, se usa esa. */
export function shortCustomerName(customer: { name: string }): string {
  return customer.name.trim().split(/\s+/).slice(0, 2).join(" ");
}

/** Periodo del ranking de clientes frecuentes. */
export const LoyaltyPeriod = {
  MONTH: "month",
  DAYS_30: "30d",
  ALL: "all",
} as const;

export type LoyaltyPeriod = (typeof LoyaltyPeriod)[keyof typeof LoyaltyPeriod];

export const LoyaltyPeriodLabel: Record<LoyaltyPeriod, string> = {
  month: "Mes actual",
  "30d": "Últimos 30 días",
  all: "Histórico",
};

/** Fila del ranking de clientes (agregado sobre Order.paidAt + caché del cliente). */
export interface CustomerRankingRow {
  customerId: string;
  customerName: string;
  phone: string | null;
  /** Visitas y gasto del periodo consultado. */
  periodVisits: number;
  periodSpent: number;
  /** Acumulados históricos del cliente (caché en Customer). */
  totalVisits: number;
  totalSpent: number;
  points: number;
  lastVisitAt: string | null;
}

/** Serializa el desglose de denominaciones para la columna denominations. */
export function stringifyDenominations(
  counts: CashDenominationCount[],
): string {
  return JSON.stringify(
    counts.map((c) => [c.value, c.count]),
  );
}

/** Input para crear un pensionado (cliente + cuenta corriente). */
export interface CreatePensionadoInput {
  name: string;
  ci?: string | null;
  phone?: string | null;
  pensionType: PensionType;
  creditLimit?: number;
}

/** Input para actualizar solo la cuenta corriente de un pensionado. */
export interface UpdatePensionadoAccountInput {
  pensionType?: PensionType;
  creditLimit?: number;
}

/** Catálogo centralizado de íconos de usuario: ver ./user-icons.ts (§19). */
export * from "./user-icons";
