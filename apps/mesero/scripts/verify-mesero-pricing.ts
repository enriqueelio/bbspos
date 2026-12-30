// Verificación del priceo canónico del Mesero.
// Crea un catálogo de prueba propio y lo borra al terminar; nunca usa precios
// enviados por el cliente.
//
//   corepack pnpm --filter @bbspos/db verify:mesero-pricing
import { prisma, todayKey } from "@bbspos/db";
import {
  FlavorCategory,
  type DrinkCartItem,
  type MenuItemCartItem,
} from "@bbspos/types";
import { OrderPricingError, priceOrderItems } from "../lib/order-pricing";

let pass = 0;

function assert(label: string, actual: unknown, expected: unknown) {
  const ok = Object.is(actual, expected);
  if (ok) pass += 1;
  console.log(`${ok ? "OK  " : "FALLA"} ${label}: ${actual} (esperado ${expected})`);
  if (!ok) process.exitCode = 1;
}

async function rejects(label: string, fn: () => Promise<unknown>) {
  try {
    await fn();
    console.log(`FALLA ${label}: se aceptó y no debía`);
    process.exitCode = 1;
  } catch (error) {
    const ok = error instanceof OrderPricingError;
    if (ok) pass += 1;
    console.log(`${ok ? "OK  " : "FALLA"} ${label}: ${(error as Error).message}`);
    if (!ok) process.exitCode = 1;
  }
}

function menuLine(
  menuItemId: string,
  quantity: number,
  extra: Partial<MenuItemCartItem> = {},
): MenuItemCartItem {
  return {
    kind: "MENU_ITEM",
    id: `line-${Math.random()}`,
    menuItemId,
    name: "NOMBRE ENVIADO POR EL CLIENTE",
    category: "INVENTADA" as MenuItemCartItem["category"],
    categoryName: "Inventada",
    unitPrice: 1,
    optionId: null,
    optionName: null,
    detail: null,
    quantity,
    ...extra,
  };
}

function drinkLine(
  drink: {
    sizeId: string;
    flavorId: string;
    bobaTypeId: string;
    toppingId: string;
  },
  quantity: number,
  overrides: Partial<DrinkCartItem> = {},
): DrinkCartItem {
  return {
    kind: "DRINK",
    id: `drink-${Math.random()}`,
    size: { id: drink.sizeId } as DrinkCartItem["size"],
    flavor: { id: drink.flavorId } as DrinkCartItem["flavor"],
    category: FlavorCategory.MILK,
    bobaType: { id: drink.bobaTypeId } as DrinkCartItem["bobaType"],
    unitPrice: 1,
    toppings: [{ id: drink.toppingId, name: "Inventado", price: 1, qty: 1 }],
    quantity,
    ...overrides,
  };
}

async function main() {
  const suffix = `${Date.now()}_${Math.floor(Math.random() * 100000)}`;
  const today = todayKey();
  const categoryKey = `VERIFY_PRICING_${suffix}`;
  const inactiveCategoryKey = `VERIFY_PRICING_OFF_${suffix}`;
  const itemIds: string[] = [];
  const sauceIds: string[] = [];
  const cleanupCategories: string[] = [categoryKey, inactiveCategoryKey];
  let sizeId: string | null = null;
  let flavorId: string | null = null;
  let bobaId: string | null = null;
  let toppingId: string | null = null;
  let lunchCategoryCreated = false;
  let lunchCategoryWasInactive = false;

  // El priceo exige una fila Category activa; para almuerzos la clave es fija.
  const lunchCategory = await prisma.category.findUnique({ where: { key: "ALMUERZO" } });
  if (!lunchCategory) {
    await prisma.category.create({
      data: {
        key: "ALMUERZO",
        name: "Almuerzo",
        slug: `verify-almuerzo-${suffix}`,
        isActive: true,
        station: "COCINA",
      },
    });
    lunchCategoryCreated = true;
  } else if (!lunchCategory.isActive) {
    await prisma.category.update({ where: { key: "ALMUERZO" }, data: { isActive: true } });
    lunchCategoryWasInactive = true;
  }

  try {
    await prisma.category.create({
      data: { key: categoryKey, name: "Prueba Pricing", slug: `verify-pricing-${suffix}`, isActive: true, station: "COCINA" },
    });
    await prisma.category.create({
      data: { key: inactiveCategoryKey, name: "Prueba Pricing Inactiva", slug: `verify-pricing-off-${suffix}`, isActive: false, station: "COCINA" },
    });

    // --- Plato simple: nombre y precio salen de BD, no del carrito ---
    const simple = await prisma.menuItem.create({
      data: { name: `PRUEBA SIMPLE ${suffix}`, category: categoryKey, price: 12, available: true },
      select: { id: true, name: true },
    });
    itemIds.push(simple.id);
    const simplePriced = await priceOrderItems([menuLine(simple.id, 2)]);
    assert("plato simple total canónico", simplePriced.total, 24);
    assert("plato simple nombre canónico", simplePriced.orderItems[0]?.menuItemName, simple.name);
    assert("plato simple categoría canónica", simplePriced.orderItems[0]?.menuItemCategory, categoryKey);
    assert("plato simple sin demanda de almuerzo", simplePriced.lunchDemand.length, 0);
    assert("plato simple con tiempo de producción", (simplePriced.tiempoEstimado ?? 0) > 0, true);

    await rejects("cantidad 0 se rechaza", () => priceOrderItems([menuLine(simple.id, 0)]));
    await rejects("cantidad 101 se rechaza", () => priceOrderItems([menuLine(simple.id, 101)]));
    await rejects("carrito vacío se rechaza", () => priceOrderItems([]));

    const unavailable = await prisma.menuItem.create({
      data: { name: `PRUEBA NO DISPONIBLE ${suffix}`, category: categoryKey, price: 12, available: false },
      select: { id: true },
    });
    itemIds.push(unavailable.id);
    await rejects("plato no disponible se rechaza", () => priceOrderItems([menuLine(unavailable.id, 1)]));

    const inInactive = await prisma.menuItem.create({
      data: { name: `PRUEBA CATEGORIA OFF ${suffix}`, category: inactiveCategoryKey, price: 12, available: true },
      select: { id: true },
    });
    itemIds.push(inInactive.id);
    await rejects("categoría inactiva se rechaza", () => priceOrderItems([menuLine(inInactive.id, 1)]));

    // --- Opciones obligatorias y precio canónico ---
    const withOptions = await prisma.menuItem.create({
      data: {
        name: `PRUEBA OPCIONES ${suffix}`,
        category: categoryKey,
        price: 10,
        available: true,
        options: { create: [{ name: "Grande", price: 17 }, { name: "Chico", price: 14 }] },
      },
      include: { options: true },
    });
    itemIds.push(withOptions.id);
    const option = withOptions.options.find((entry) => entry.name === "Grande")!;
    await rejects("plato con opciones sin opción se rechaza", () => priceOrderItems([menuLine(withOptions.id, 1)]));
    await rejects(
      "opción de otro plato se rechaza",
      () => priceOrderItems([menuLine(withOptions.id, 1, { optionId: "no-existe" })]),
    );
    const optionPriced = await priceOrderItems([menuLine(withOptions.id, 2, { optionId: option.id })]);
    assert("precio de opción canónico", optionPriced.total, 34);
    assert("nombre de opción canónico", optionPriced.orderItems[0]?.menuItemOptionName, "Grande");
    const optionRecord = optionPriced.orderItems[0] as unknown as { menuItemOptionId?: string | null };
    assert("id de opción guardado", optionRecord.menuItemOptionId, option.id);

    // --- Alitas mixtas: salsas disponibles y canonicalización ---
    const testSauceName = `VERIFY SAUCE ${suffix}`;
    const needSauce = !(await prisma.alitaSauce.findFirst({ where: { available: true }, select: { id: true } }));
    if (needSauce) {
      await prisma.alitaSauce.create({ data: { name: testSauceName, available: true } });
    }
    const sauce = await prisma.alitaSauce.findFirstOrThrow({
      where: { available: true },
      select: { id: true, name: true },
    });
    if (needSauce) sauceIds.push(sauce.id);
    const mixtas = await prisma.menuItem.create({
      data: {
        name: `PRUEBA MIXTAS ${suffix}`,
        category: categoryKey,
        price: 20,
        available: true,
        isMixtas: true,
        requiredSauces: 1,
      },
      select: { id: true },
    });
    itemIds.push(mixtas.id);
    await rejects(
      "mixtas sin salsas se rechaza",
      () => priceOrderItems([menuLine(mixtas.id, 1)]),
    );
    await rejects(
      "mixtas con cantidad incorrecta de salsas se rechaza",
      () => priceOrderItems([menuLine(mixtas.id, 1, { detail: `Salsas: ${sauce.name}, Otra` })]),
    );
    const mixtasPriced = await priceOrderItems([
      menuLine(mixtas.id, 1, { detail: `Salsas: ${sauce.name.toUpperCase()}` }),
    ]);
    assert("detalle de salsas canonicalizado", mixtasPriced.orderItems[0]?.menuItemDetail, `Salsas: ${sauce.name}`);
    assert("precio de mixtas", mixtasPriced.total, 20);

    // --- Almuerzo: demanda agrupada por id de plato ---
    const lunch = await prisma.menuItem.create({
      data: {
        name: `PRUEBA ALMUERZO ${suffix}`,
        category: "ALMUERZO",
        price: 9,
        available: true,
        enMenuDelDia: true,
        menuDelDiaDate: today,
      },
      select: { id: true, name: true },
    });
    itemIds.push(lunch.id);
    const lunchPriced = await priceOrderItems([
      menuLine(lunch.id, 1),
      menuLine(lunch.id, 2),
    ]);
    assert("almuerzo total", lunchPriced.total, 27);
    assert("demanda agrupa líneas del mismo plato", lunchPriced.lunchDemand.length, 1);
    assert("demanda conserva menúItemId", lunchPriced.lunchDemand[0]?.menuItemId, lunch.id);
    assert("demanda suma cantidades", lunchPriced.lunchDemand[0]?.quantity, 3);
    assert("demanda usa nombre canónico", lunchPriced.lunchDemand[0]?.name, lunch.name);

    const staleLunch = await prisma.menuItem.create({
      data: {
        name: `PRUEBA ALMUERZO VIEJO ${suffix}`,
        category: "ALMUERZO",
        price: 9,
        available: true,
        enMenuDelDia: true,
        menuDelDiaDate: "1999-01-01",
      },
      select: { id: true },
    });
    itemIds.push(staleLunch.id);
    await rejects("almuerzo de otra fecha se rechaza", () => priceOrderItems([menuLine(staleLunch.id, 1)]));

    // --- Bebida: tamaño, sabor, boba, topping y precio desde BD ---
    const size = await prisma.size.create({
      data: { name: `VERIFY SIZE ${suffix}`, oz: 16, available: true },
      select: { id: true },
    });
    sizeId = size.id;
    const flavor = await prisma.flavor.create({
      data: {
        name: `VERIFY FLAVOR ${suffix}`,
        available: true,
        categories: { create: [{ category: FlavorCategory.MILK }] },
      },
      select: { id: true },
    });
    flavorId = flavor.id;
    const boba = await prisma.bobaType.create({
      data: { name: `VERIFY BOBA ${suffix}`, kind: "TAPIOCA", available: true },
      select: { id: true },
    });
    bobaId = boba.id;
    const topping = await prisma.topping.create({
      data: { name: `VERIFY TOPPING ${suffix}`, price: 3, available: true },
      select: { id: true },
    });
    toppingId = topping.id;
    await prisma.drinkPrice.create({
      data: {
        category: FlavorCategory.MILK,
        sizeId: size.id,
        bobaTypeId: boba.id,
        price: 18,
      },
    });
    const drinkRefs = { sizeId: size.id, flavorId: flavor.id, bobaTypeId: boba.id, toppingId: topping.id };
    const drinkPriced = await priceOrderItems([drinkLine(drinkRefs, 2)]);
    assert("bebida total canónico con topping", drinkPriced.total, 42);
    assert("bebida precio base canónico", drinkPriced.orderItems[0]?.unitPrice, 18);
    const toppingInput = drinkPriced.orderItems[0]?.toppings as
      | { create?: { toppingId: string; unitPrice: number }[] }
      | undefined;
    const toppingRecord = toppingInput?.create?.[0];
    assert("topping precio canónico", toppingRecord?.unitPrice, 3);
    assert("topping id guardado", toppingRecord?.toppingId, topping.id);

    await rejects(
      "bebida con sabor de otra categoría se rechaza",
      () => priceOrderItems([drinkLine(drinkRefs, 1, { category: FlavorCategory.WATER })]),
    );

    const unavailableTopping = await prisma.topping.create({
      data: { name: `VERIFY TOPPING OFF ${suffix}`, price: 3, available: false },
      select: { id: true },
    });
    toppingIdsToCleanup.push(unavailableTopping.id);
    await rejects(
      "bebida con topping no disponible se rechaza",
      () =>
        priceOrderItems([
          drinkLine({ ...drinkRefs, toppingId: unavailableTopping.id }, 1),
        ]),
    );
  } finally {
    await prisma.menuItem.deleteMany({ where: { id: { in: itemIds } } });
    await prisma.category.deleteMany({ where: { key: { in: cleanupCategories } } });
    if (sizeId) await prisma.size.deleteMany({ where: { id: sizeId } });
    if (flavorId) await prisma.flavor.deleteMany({ where: { id: flavorId } });
    if (bobaId) await prisma.bobaType.deleteMany({ where: { id: bobaId } });
    if (toppingId) await prisma.topping.deleteMany({ where: { id: toppingId } });
    if (toppingIdsToCleanup.length > 0) {
      await prisma.topping.deleteMany({ where: { id: { in: toppingIdsToCleanup } } });
    }
    if (sauceIds.length > 0) {
      await prisma.alitaSauce.deleteMany({ where: { id: { in: sauceIds } } });
    }
    if (lunchCategoryCreated) {
      await prisma.category.deleteMany({ where: { key: "ALMUERZO" } });
    } else if (lunchCategoryWasInactive) {
      await prisma.category.update({ where: { key: "ALMUERZO" }, data: { isActive: false } });
    }
    await prisma.$disconnect();
  }

  console.log(`\n${pass} verificaciones OK${process.exitCode ? " (con fallas)" : ""}.`);
}

const toppingIdsToCleanup: string[] = [];

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
