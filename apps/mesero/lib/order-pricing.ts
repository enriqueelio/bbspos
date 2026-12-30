import {
  prisma,
  todayKey,
  type DbClient,
  type Prisma,
} from "@bbspos/db";
import {
  FlavorCategory,
  isMenuItemActiveOnWeekday,
  zonedWeekday,
  type CartItem,
} from "@bbspos/types";
import productosTiempoData from "../../../data/productos-tiempo.json";

const productosTiempo = productosTiempoData as Record<string, number>;

const MAX_ORDER_LINES = 100;
const MAX_ITEM_QUANTITY = 100;
const MAX_TOTAL_UNITS = 500;
const MAX_TOPPINGS_PER_DRINK = 20;
const DEFAULT_REQUIRED_SAUCES = 2;

export class OrderPricingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OrderPricingError";
  }
}

export interface PricedOrder {
  orderItems: Prisma.OrderItemCreateWithoutOrderInput[];
  total: number;
  tiempoEstimado: number;
  lunchDemand: { menuItemId: string; name: string; quantity: number }[];
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : null;
}

function productionMinutes(name: string, optionName: string | null): number {
  return productosTiempo[name] ?? productosTiempo[optionName ?? ""] ?? 10;
}

function validQuantity(value: unknown): number {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 1 ||
    value > MAX_ITEM_QUANTITY
  ) {
    throw new OrderPricingError("La cantidad del producto no es válida.");
  }
  return value;
}

function requiredSauceCount(itemRequired: number | null, optionRequired: number | null): number {
  const value = optionRequired ?? itemRequired ?? DEFAULT_REQUIRED_SAUCES;
  return Number.isInteger(value) && value > 0
    ? value
    : DEFAULT_REQUIRED_SAUCES;
}

export async function priceOrderItems(
  items: CartItem[],
  db: DbClient = prisma,
): Promise<PricedOrder> {
  if (!Array.isArray(items) || items.length === 0) {
    throw new OrderPricingError("El carrito está vacío.");
  }
  if (items.length > MAX_ORDER_LINES) {
    throw new OrderPricingError(
      `El pedido supera el máximo de ${MAX_ORDER_LINES} líneas.`,
    );
  }

  let totalUnits = 0;
  for (const item of items) {
    if (!item || typeof item !== "object") {
      throw new OrderPricingError("Uno de los productos del carrito no es válido.");
    }
    const quantity = validQuantity(item.quantity);
    totalUnits += quantity;
    if (totalUnits > MAX_TOTAL_UNITS) {
      throw new OrderPricingError(
        `El pedido supera el máximo de ${MAX_TOTAL_UNITS} unidades.`,
      );
    }
  }

  const drinkItems = items.filter((item) => item.kind === "DRINK");
  const menuItemsInput = items.filter((item) => item.kind === "MENU_ITEM");

  const toppingIds = [
    ...new Set(
      drinkItems.flatMap((item) =>
        Array.isArray(item.toppings)
          ? item.toppings
              .map((topping) => nonEmptyString(topping?.id))
              .filter((id): id is string => Boolean(id))
          : [],
      ),
    ),
  ];
  const sizeIds = [
    ...new Set(
      drinkItems
        .map((item) => nonEmptyString(item.size?.id))
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  const flavorIds = [
    ...new Set(
      drinkItems
        .map((item) => nonEmptyString(item.flavor?.id))
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  const bobaTypeIds = [
    ...new Set(
      drinkItems
        .map((item) => nonEmptyString(item.bobaType?.id))
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  const menuItemIds = [
    ...new Set(
      menuItemsInput
        .map((item) => nonEmptyString(item.menuItemId))
        .filter((id): id is string => Boolean(id)),
    ),
  ];

  const [
    dbSizes,
    dbFlavors,
    dbBobaTypes,
    dbToppings,
    drinkPrices,
    dbMenuItems,
    dbSauces,
    dbCategories,
  ] = await Promise.all([
    db.size.findMany({ where: { id: { in: sizeIds } } }),
    db.flavor.findMany({
      where: { id: { in: flavorIds } },
      include: { categories: true },
    }),
    db.bobaType.findMany({ where: { id: { in: bobaTypeIds } } }),
    db.topping.findMany({ where: { id: { in: toppingIds } } }),
    db.drinkPrice.findMany(),
    db.menuItem.findMany({
      where: { id: { in: menuItemIds } },
      include: { options: true },
    }),
    db.alitaSauce.findMany({
      where: { available: true },
      select: { name: true },
    }),
    db.category.findMany({ select: { key: true, isActive: true } }),
  ]);

  const sizeById = new Map(dbSizes.map((size) => [size.id, size]));
  const flavorById = new Map(dbFlavors.map((flavor) => [flavor.id, flavor]));
  const bobaById = new Map(dbBobaTypes.map((boba) => [boba.id, boba]));
  const toppingById = new Map(dbToppings.map((topping) => [topping.id, topping]));
  const menuItemById = new Map(dbMenuItems.map((item) => [item.id, item]));
  const categoryActiveByKey = new Map(
    dbCategories.map((category) => [category.key, category.isActive]),
  );
  const sauceByName = new Map(
    dbSauces.map((sauce) => [sauce.name.trim().toLowerCase(), sauce.name]),
  );
  const drinkPriceByCombo = new Map(
    drinkPrices.map((price) => [
      `${price.category}|${price.sizeId}|${price.bobaTypeId}`,
      price.price,
    ]),
  );

  const today = todayKey();
  const weekday = zonedWeekday();
  const drinkCategories = new Set<string>(Object.values(FlavorCategory));

  let total = 0;
  let tiempoEstimado = 0;
  const lunchDemandMap = new Map<
    string,
    { menuItemId: string; name: string; quantity: number }
  >();

  const orderItems: Prisma.OrderItemCreateWithoutOrderInput[] = items.map(
    (item) => {
      const quantity = validQuantity(item.quantity);

      if (item.kind === "DRINK") {
        const category =
          typeof item.category === "string" && drinkCategories.has(item.category)
            ? item.category
            : null;
        if (!category) {
          throw new OrderPricingError(
            "La combinación seleccionada no está disponible.",
          );
        }
        const sizeId = nonEmptyString(item.size?.id);
        const flavorId = nonEmptyString(item.flavor?.id);
        const bobaTypeId = nonEmptyString(item.bobaType?.id);
        const size = sizeId ? sizeById.get(sizeId) : undefined;
        const flavor = flavorId ? flavorById.get(flavorId) : undefined;
        const boba = bobaTypeId ? bobaById.get(bobaTypeId) : undefined;
        if (
          !size ||
          !flavor ||
          !boba ||
          !size.available ||
          !flavor.available ||
          !boba.available
        ) {
          throw new OrderPricingError(
            "La combinación seleccionada no está disponible.",
          );
        }
        if (!flavor.categories.some((link) => link.category === category)) {
          throw new OrderPricingError(
            "El sabor seleccionado no corresponde a la categoría.",
          );
        }
        const base = drinkPriceByCombo.get(
          `${category}|${size.id}|${boba.id}`,
        );
        if (base === undefined || !Number.isInteger(base) || base <= 0) {
          throw new OrderPricingError(
            "El precio de la bebida no está configurado.",
          );
        }

        if (!Array.isArray(item.toppings)) {
          throw new OrderPricingError("Los extras seleccionados no son válidos.");
        }
        if (item.toppings.length > MAX_TOPPINGS_PER_DRINK) {
          throw new OrderPricingError("Demasiados extras en la bebida.");
        }
        const seenToppings = new Set<string>();
        const toppings = item.toppings.map((topping) => {
          const toppingId = nonEmptyString(topping?.id);
          if (!toppingId || seenToppings.has(toppingId)) {
            throw new OrderPricingError(
              "Uno de los extras seleccionados no es válido.",
            );
          }
          seenToppings.add(toppingId);
          const dbTopping = toppingById.get(toppingId);
          if (!dbTopping || !dbTopping.available || dbTopping.price <= 0) {
            throw new OrderPricingError(
              "Uno de los extras seleccionados ya no está disponible.",
            );
          }
          return {
            toppingId: dbTopping.id,
            toppingName: dbTopping.name,
            unitPrice: dbTopping.price,
            qty: 1,
          };
        });

        const toppingTotal = toppings.reduce(
          (sum, topping) => sum + topping.unitPrice,
          0,
        );
        const production =
          productosTiempo["Bubble Tea"] ?? 5;
        total += (base + toppingTotal) * quantity;
        tiempoEstimado = Math.max(tiempoEstimado, production);

        return {
          sizeId: size.id,
          flavorId: flavor.id,
          bobaTypeId: boba.id,
          sizeName: size.name,
          flavorName: flavor.name,
          flavorCategory: category,
          bobaTypeName: boba.name,
          unitPrice: base,
          quantity,
          tiempoProduccion: production,
          toppings: { create: toppings },
        };
      }

      if (item.kind !== "MENU_ITEM") {
        throw new OrderPricingError("Uno de los productos no es válido.");
      }

      const menuItemId = nonEmptyString(item.menuItemId);
      if (!menuItemId) {
        throw new OrderPricingError("El producto seleccionado no es válido.");
      }
      const dbItem = menuItemById.get(menuItemId);
      if (!dbItem) {
        throw new OrderPricingError("El producto ya no existe.");
      }
      if (
        !dbItem.available ||
        !isMenuItemActiveOnWeekday(dbItem.activeDays, weekday)
      ) {
        throw new OrderPricingError("El producto no está disponible hoy.");
      }
      if (categoryActiveByKey.get(dbItem.category) !== true) {
        throw new OrderPricingError("El producto no está disponible hoy.");
      }
      if (
        dbItem.category === "ALMUERZO" &&
        (!dbItem.enMenuDelDia || dbItem.menuDelDiaDate !== today)
      ) {
        throw new OrderPricingError(
          "El almuerzo ya no está disponible en el Menú del Día de hoy.",
        );
      }

      const requestedOptionId = nonEmptyString(item.optionId);
      let option: (typeof dbItem.options)[number] | null = null;
      if (dbItem.options.length > 0) {
        if (!requestedOptionId) {
          throw new OrderPricingError(
            "Debes seleccionar una opción para este producto.",
          );
        }
        option =
          dbItem.options.find((candidate) => candidate.id === requestedOptionId) ??
          null;
        if (!option) {
          throw new OrderPricingError(
            "La opción seleccionada no corresponde al producto.",
          );
        }
      } else if (requestedOptionId) {
        throw new OrderPricingError(
          "La opción seleccionada no corresponde al producto.",
        );
      }

      let menuItemDetail: string | null = null;
      if (dbItem.isMixtas) {
        const rawDetail =
          typeof item.detail === "string" ? item.detail.trim() : "";
        const match = rawDetail.match(/^Salsas\s*:\s*(.+)$/i);
        if (!match) {
          throw new OrderPricingError(
            "Debes elegir las salsas requeridas para este producto.",
          );
        }
        const tokens = match[1].split(",").map((token) => token.trim());
        if (tokens.some((token) => token.length === 0)) {
          throw new OrderPricingError("La selección de salsas no es válida.");
        }
        const selectedNames: string[] = [];
        const seenSauces = new Set<string>();
        for (const token of tokens) {
          const canonical = sauceByName.get(token.toLowerCase());
          if (!canonical) {
            throw new OrderPricingError(
              "Una de las salsas seleccionadas ya no está disponible.",
            );
          }
          if (seenSauces.has(canonical)) {
            throw new OrderPricingError(
              "No se puede repetir la misma salsa.",
            );
          }
          seenSauces.add(canonical);
          selectedNames.push(canonical);
        }
        const required = requiredSauceCount(
          dbItem.requiredSauces,
          option?.requiredSauces ?? null,
        );
        if (selectedNames.length !== required) {
          throw new OrderPricingError(
            `Debes elegir exactamente ${required} salsa${required === 1 ? "" : "s"}.`,
          );
        }
        menuItemDetail = `Salsas: ${selectedNames.join(", ")}`;
      } else if (typeof item.detail === "string" && item.detail.trim()) {
        throw new OrderPricingError(
          "El producto no admite el detalle seleccionado.",
        );
      }

      const unitPrice = option ? option.price : dbItem.price;
      if (!Number.isInteger(unitPrice) || unitPrice <= 0) {
        throw new OrderPricingError(
          "El precio del producto no está configurado.",
        );
      }
      const optionName = option?.name ?? null;
      const production = productionMinutes(dbItem.name, optionName);
      total += unitPrice * quantity;
      tiempoEstimado = Math.max(tiempoEstimado, production);

      if (dbItem.category === "ALMUERZO") {
        const demand = lunchDemandMap.get(dbItem.id) ?? {
          menuItemId: dbItem.id,
          name: dbItem.name,
          quantity: 0,
        };
        demand.quantity += quantity;
        lunchDemandMap.set(dbItem.id, demand);
      }

      return {
        menuItemId: dbItem.id,
        menuItemOptionId: option?.id ?? null,
        menuItemName: dbItem.name,
        menuItemCategory: dbItem.category,
        menuItemOptionName: optionName,
        menuItemDetail,
        unitPrice,
        quantity,
        tiempoProduccion: production,
      };
    },
  );

  return {
    orderItems,
    total,
    tiempoEstimado,
    lunchDemand: [...lunchDemandMap.values()],
  };
}
