// Verificación del formato de comandas del Mesero (sin abrir impresora).
//
//   corepack pnpm --filter @bbspos/db verify:mesero-printing
import { groupComandaItemsByStation } from "@bbspos/db";
import { KitchenStation } from "@bbspos/types";
import { formatComanda, toComandaItems } from "../lib/printing";

let pass = 0;

function assert(label: string, actual: unknown, expected: unknown) {
  const ok = Object.is(actual, expected);
  if (ok) pass += 1;
  console.log(`${ok ? "OK  " : "FALLA"} ${label}: ${actual} (esperado ${expected})`);
  if (!ok) process.exitCode = 1;
}

function has(text: string, fragment: string): boolean {
  return text.includes(fragment);
}

const foodItem = {
  sizeName: null,
  flavorName: null,
  bobaTypeName: null,
  menuItemName: "Milanesa",
  menuItemOptionName: null,
  menuItemDetail: "Sin cebolla",
  unitPrice: 70,
  quantity: 1,
  toppings: [],
};

const drinkItem = {
  sizeName: "Grande",
  flavorName: "Té helado",
  bobaTypeName: "Tapioca",
  menuItemName: null,
  menuItemOptionName: null,
  menuItemDetail: null,
  unitPrice: 30,
  quantity: 1,
  toppings: [],
};

const baseOrder = {
  seq: 7,
  daySeq: 7,
  tableLabel: "Mesa 4",
  customerName: "Cliente Prueba",
  notes: null,
  deliveryType: "MESA" as const,
  scheduledFor: new Date("2026-01-15T16:30:00.000Z"),
  reserveLeadMin: 30,
  createdAt: new Date("2026-01-15T02:30:00.000Z"),
  total: 100,
  items: [foodItem, drinkItem],
};

const cocinaOnly = formatComanda(
  { ...baseOrder, items: [foodItem] },
  KitchenStation.COCINA,
  true,
);
assert("título incluye estación", has(cocinaOnly, "COMANDA COCINA #007"), true);
assert(
  "título de ronda",
  has(
    formatComanda(
      { ...baseOrder, isRound: true, items: [foodItem] },
      KitchenStation.COCINA,
    ),
    "COMANDA RONDA COCINA #007",
  ),
  true,
);
assert(
  "reserva en hora de La Paz",
  has(cocinaOnly, "Reserva:") && has(cocinaOnly, "12:30"),
  true,
);
assert(
  "fecha en hora de La Paz",
  has(cocinaOnly, "14/1/26") && has(cocinaOnly, "10:30 p. m."),
  true,
);
assert(
  "solo ítems de la estación",
  has(cocinaOnly, "Milanesa") && !has(cocinaOnly, "Té helado"),
  true,
);
assert("subtotal por estación en compartida", has(cocinaOnly, "SUBTOTAL COCINA"), true);
assert("total general en compartida", has(cocinaOnly, "TOTAL GENERAL"), true);
assert(
  "sin compartida no hay subtotal",
  has(
    formatComanda({ ...baseOrder, items: [foodItem] }, KitchenStation.COCINA),
    "SUBTOTAL COCINA",
  ),
  false,
);
assert("sin estación conserva formato clásico", has(formatComanda(baseOrder), "COMANDA #007"), true);

const mapped = toComandaItems([
  { ...foodItem, menuItemName: "Milanesa", menuItemCategory: "MILANESA" },
  {
    ...drinkItem,
    menuItemName: null,
    menuItemCategory: "BEBIDAS",
  },
  { ...foodItem, menuItemName: "Café", menuItemCategory: "CAFETERIA" },
]);
const stationMap = new Map([
  ["MILANESA", KitchenStation.COCINA],
  ["BEBIDAS", KitchenStation.CAFETERIA],
  ["CAFETERIA", KitchenStation.CAFETERIA],
]);
const grouped = groupComandaItemsByStation(mapped, stationMap);
assert(
  "mapeo conserva categoría y reparte Cocina/Cafetería",
  grouped[KitchenStation.COCINA].map((item) => item.menuItemName).join(","),
  "Milanesa",
);
assert(
  "mapeo envía bebidas armadas y café a Cafetería",
  grouped[KitchenStation.CAFETERIA].map((item) => item.menuItemName ?? item.flavorName).join(","),
  "Té helado,Café",
);

console.log(`\n${pass} verificaciones OK${process.exitCode ? " (con fallas)" : ""}.`);
