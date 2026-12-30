import { prisma } from "@bbspos/db";
import type { CartItem, FlavorCategory } from "@bbspos/types";

const MAX_ITEMS = 50;
const MAX_QUANTITY = 50;
const MAX_TOPPINGS = 10;
const DRINK_CATEGORIES: FlavorCategory[] = ["MILK", "WATER", "SPECIAL"];

type ParsedDrink = {
  sizeId: string;
  flavorId: string;
  bobaTypeId: string;
  category: FlavorCategory;
  quantity: number;
  toppingIds: string[];
};

export type PricedTopping = {
  toppingId: string;
  toppingName: string;
  unitPrice: number;
  qty: number;
};

export type PricedDrink = {
  sizeId: string;
  flavorId: string;
  bobaTypeId: string;
  sizeName: string;
  flavorName: string;
  flavorCategory: FlavorCategory;
  bobaTypeName: string;
  unitPrice: number;
  quantity: number;
  toppings: PricedTopping[];
};

function requiredId(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`Falta ${label} en un ítem del carrito`);
  }
  return value;
}

function parseDrink(raw: CartItem, index: number): ParsedDrink {
  const item = raw as unknown as {
    kind?: unknown;
    size?: { id?: unknown };
    flavor?: { id?: unknown };
    bobaType?: { id?: unknown };
    category?: unknown;
    quantity?: unknown;
    toppings?: Array<{ id?: unknown }>;
  };

  if (!item || typeof item !== "object" || item.kind !== "DRINK") {
    throw new Error("Este producto no está disponible en la tienda.");
  }

  const sizeId = requiredId(item.size?.id, "el tamaño");
  const flavorId = requiredId(item.flavor?.id, "el sabor");
  const bobaTypeId = requiredId(item.bobaType?.id, "el tipo de boba");

  const category = item.category;
  if (
    typeof category !== "string" ||
    !DRINK_CATEGORIES.includes(category as FlavorCategory)
  ) {
    throw new Error(`La categoría del ítem ${index + 1} no es válida.`);
  }

  const quantity = item.quantity;
  if (
    typeof quantity !== "number" ||
    !Number.isInteger(quantity) ||
    quantity < 1 ||
    quantity > MAX_QUANTITY
  ) {
    throw new Error(`La cantidad del ítem ${index + 1} no es válida.`);
  }

  const rawToppings = item.toppings;
  if (!Array.isArray(rawToppings)) {
    throw new Error(`Los toppings del ítem ${index + 1} no son válidos.`);
  }
  if (rawToppings.length > MAX_TOPPINGS) {
    throw new Error(`El ítem ${index + 1} tiene demasiados toppings.`);
  }

  const toppingIds = rawToppings.map((topping) =>
    requiredId(topping?.id, "un topping"),
  );
  if (new Set(toppingIds).size !== toppingIds.length) {
    throw new Error(`El ítem ${index + 1} tiene un topping repetido.`);
  }

  return {
    sizeId,
    flavorId,
    bobaTypeId,
    category: category as FlavorCategory,
    quantity,
    toppingIds,
  };
}

export async function priceDrinks(
  rawItems: CartItem[],
): Promise<{ items: PricedDrink[]; total: number }> {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new Error("El carrito está vacío");
  }
  if (rawItems.length > MAX_ITEMS) {
    throw new Error("El carrito tiene demasiados ítems");
  }

  const parsed = rawItems.map(parseDrink);
  const sizeIds = [...new Set(parsed.map((item) => item.sizeId))];
  const flavorIds = [...new Set(parsed.map((item) => item.flavorId))];
  const bobaTypeIds = [...new Set(parsed.map((item) => item.bobaTypeId))];
  const toppingIds = [...new Set(parsed.flatMap((item) => item.toppingIds))];

  const [sizes, flavors, bobaTypes, drinkPrices, toppings] = await Promise.all([
    prisma.size.findMany({ where: { id: { in: sizeIds } } }),
    prisma.flavor.findMany({
      where: { id: { in: flavorIds } },
      include: { categories: true },
    }),
    prisma.bobaType.findMany({ where: { id: { in: bobaTypeIds } } }),
    prisma.drinkPrice.findMany({
      where: { sizeId: { in: sizeIds }, bobaTypeId: { in: bobaTypeIds } },
    }),
    toppingIds.length
      ? prisma.topping.findMany({ where: { id: { in: toppingIds } } })
      : Promise.resolve([]),
  ]);

  const sizeById = new Map(sizes.map((size) => [size.id, size]));
  const flavorById = new Map(flavors.map((flavor) => [flavor.id, flavor]));
  const bobaById = new Map(bobaTypes.map((boba) => [boba.id, boba]));
  const toppingById = new Map(toppings.map((topping) => [topping.id, topping]));
  const priceByKey = new Map(
    drinkPrices.map((price) => [
      `${price.category}|${price.sizeId}|${price.bobaTypeId}`,
      price.price,
    ]),
  );

  let total = 0;
  const items: PricedDrink[] = [];

  for (const [index, parsedItem] of parsed.entries()) {
    const size = sizeById.get(parsedItem.sizeId);
    if (!size || !size.available) {
      throw new Error(`El tamaño del ítem ${index + 1} no está disponible.`);
    }

    const flavor = flavorById.get(parsedItem.flavorId);
    if (!flavor || !flavor.available) {
      throw new Error(`El sabor del ítem ${index + 1} no está disponible.`);
    }
    if (!flavor.categories.some((link) => link.category === parsedItem.category)) {
      throw new Error(
        `El sabor "${flavor.name}" no está disponible en la categoría elegida.`,
      );
    }

    const boba = bobaById.get(parsedItem.bobaTypeId);
    if (!boba || !boba.available) {
      throw new Error(`El tipo de boba del ítem ${index + 1} no está disponible.`);
    }

    const basePrice = priceByKey.get(
      `${parsedItem.category}|${parsedItem.sizeId}|${parsedItem.bobaTypeId}`,
    );
    if (basePrice === undefined) {
      throw new Error("No hay precio configurado para esa combinación.");
    }

    const itemToppings: PricedTopping[] = parsedItem.toppingIds.map((id) => {
      const topping = toppingById.get(id);
      if (!topping || !topping.available) {
        throw new Error("Uno de los toppings elegidos no está disponible.");
      }
      return {
        toppingId: topping.id,
        toppingName: topping.name,
        unitPrice: topping.price,
        qty: 1,
      };
    });

    const unitPrice =
      basePrice +
      itemToppings.reduce(
        (acc, topping) => acc + topping.unitPrice * topping.qty,
        0,
      );

    total += unitPrice * parsedItem.quantity;
    items.push({
      sizeId: size.id,
      flavorId: flavor.id,
      bobaTypeId: boba.id,
      sizeName: size.name,
      flavorName: flavor.name,
      flavorCategory: parsedItem.category,
      bobaTypeName: boba.name,
      unitPrice,
      quantity: parsedItem.quantity,
      toppings: itemToppings,
    });
  }

  return { items, total };
}
