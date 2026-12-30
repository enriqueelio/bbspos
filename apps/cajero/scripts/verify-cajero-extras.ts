// Verificacion integral de cantidades de extras en Cajero.
// Crea una base SQLite temporal propia (nunca toca la BD real), aplica todas
// las migraciones con `prisma migrate deploy` y ejercita los casos A-H del
// prompt de correccion de extras de Bubbas.
//
//   corepack pnpm --filter @bbspos/db verify:cajero-extras
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type {
  CartItem,
  CartTopping,
  DrinkCartItem,
  MenuItemCartItem,
  OrderItemTopping,
} from "@bbspos/types";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const dbPackageDir = path.resolve(scriptDir, "../../../packages/db");
const schemaPath = path.join(dbPackageDir, "prisma/schema.prisma");
const prismaCli = path.join(dbPackageDir, "node_modules/prisma/build/index.js");
const tempDbPath = path.join(
  os.tmpdir(),
  `bbspos-verify-cajero-extras-${process.pid}-${Date.now()}.db`,
);
const databaseUrl = `file:${tempDbPath.replace(/\\/g, "/")}`;

process.env.DATABASE_URL = databaseUrl;
process.env.TZ = process.env.TZ || "America/La_Paz";

let pass = 0;
let fail = 0;

function check(label: string, actual: unknown, expected: unknown) {
  const ok = actual === expected;
  if (ok) pass += 1;
  else fail += 1;
  console.log(
    `${ok ? "OK  " : "FAIL"} ${label}: ${JSON.stringify(actual)} (esperado ${JSON.stringify(expected)})`,
  );
}

async function rejects(
  label: string,
  fn: () => Promise<unknown>,
  expectedCode: string,
) {
  try {
    await fn();
    fail += 1;
    console.log(`FAIL ${label}: se acepto y no debia (${expectedCode})`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    check(label, msg.includes(expectedCode), true);
  }
}

async function main() {
  fs.rmSync(tempDbPath, { force: true });
  console.log(`BD temporal: ${tempDbPath}`);

  execFileSync(
    process.execPath,
    [prismaCli, "migrate", "deploy", "--schema", schemaPath],
    {
      cwd: dbPackageDir,
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: "pipe",
    },
  );

  const db = await import("@bbspos/db");
  const pricing = await import("../lib/order-pricing");
  const printing = await import("../lib/printing");
  const types = await import("@bbspos/types");
  const { prisma, collectReportStats, zonedDateKey } = db;
  const { pricePosItems } = pricing;
  const { formatComanda, toComandaItem } = printing;
  const {
    BobaKind,
    cartItemUnitTotal,
    cartToppingsKey,
    orderItemUnitTotal,
  } = types;

  type ToppingCreate = {
    toppingName: string;
    unitPrice: number;
    qty: number;
  };
  const toppingCreates = (create: unknown): ToppingCreate[] => {
    if (!create) return [];
    return (Array.isArray(create) ? create : [create]) as ToppingCreate[];
  };

  try {
    const size = await prisma.size.create({
      data: { name: "Extragrande", oz: 21, isDefault: false },
    });
    const flavor = await prisma.flavor.create({
      data: {
        name: "Taro",
        categories: { create: { category: "SPECIAL" } },
      },
      include: { categories: true },
    });
    const boba = await prisma.bobaType.create({
      data: { name: "Tapioca", kind: BobaKind.TAPIOCA, isDefault: true },
    });
    await prisma.drinkPrice.create({
      data: {
        category: "SPECIAL",
        sizeId: size.id,
        bobaTypeId: boba.id,
        price: 35,
      },
    });
    const explosiva = await prisma.topping.create({
      data: { name: "Explosiva extra", price: 5 },
    });
    const tapioca = await prisma.topping.create({
      data: { name: "Tapioca extra", price: 4 },
    });
    const perlas = await prisma.topping.create({
      data: { name: "Perlas extra", price: 3 },
    });
    const menuItem = await prisma.menuItem.create({
      data: {
        name: "Milanesa de pollo",
        category: "MILANESA",
        price: 70,
        available: true,
      },
    });

    const baseDrink = (
      toppings: CartTopping[],
      overrides: Partial<DrinkCartItem> = {},
    ): DrinkCartItem => ({
      kind: "DRINK",
      id: `${size.id}:${flavor.id}:${boba.id}:${cartToppingsKey(toppings)}`,
      size: {
        id: size.id,
        name: size.name,
        oz: size.oz,
        available: size.available,
        imageUrl: size.imageUrl,
      },
      flavor: {
        id: flavor.id,
        name: flavor.name,
        categories: flavor.categories.map((c) => c.category),
        available: flavor.available,
        imageUrl: flavor.imageUrl,
      },
      category: "SPECIAL",
      bobaType: {
        id: boba.id,
        name: boba.name,
        kind: boba.kind,
        available: boba.available,
        imageUrl: boba.imageUrl,
      },
      unitPrice: 35,
      toppings,
      quantity: 1,
      ...overrides,
    });
    const topping = (
      row: { id: string; name: string; price: number },
      qty = 1,
    ): CartTopping => ({ id: row.id, name: row.name, price: row.price, qty });

    const taroExplosiva = baseDrink([topping(explosiva)]);
    const taroTapioca1 = baseDrink([topping(tapioca, 1)]);
    const taroTapioca2 = baseDrink([topping(tapioca, 2)]);
    const taroMultiple = baseDrink([
      topping(explosiva, 1),
      topping(tapioca, 2),
    ]);

    console.log("\n--- Caso A: un extra ---");
    {
      const priced = await pricePosItems([taroExplosiva]);
      const creates = toppingCreates(priced.orderItems[0].toppings?.create);
      check("A total 35 + Explosiva x1", priced.total, 40);
      check("A qty persistida", creates[0]?.qty, 1);
      check("A precio unitario", creates[0]?.unitPrice, 5);
    }

    console.log("\n--- Caso B: extra repetido ---");
    {
      const priced = await pricePosItems([taroTapioca2]);
      const creates = toppingCreates(priced.orderItems[0].toppings?.create);
      check("B total 35 + Tapioca x2", priced.total, 43);
      check("B qty persistida", creates[0]?.qty, 2);
      check("B precio unitario", creates[0]?.unitPrice, 4);
      check("B subtotal", cartItemUnitTotal(taroTapioca2), 43);
    }

    console.log("\n--- Caso C: varios extras ---");
    const pricedC = await pricePosItems([taroMultiple]);
    const createsC = toppingCreates(pricedC.orderItems[0].toppings?.create);
    check("C total 35 + Explosiva x1 + Tapioca x2", pricedC.total, 48);
    check("C qty Tapioca", createsC[1]?.qty, 2);
    check("C subtotal carrito", cartItemUnitTotal(taroMultiple), 48);
    check("C cantidad de toppings", createsC.length, 2);

    console.log("\n--- Caso D: modificacion de cantidad ---");
    check("D total con Tapioca x1", (await pricePosItems([taroTapioca1])).total, 39);
    check("D total con Tapioca x2", (await pricePosItems([taroTapioca2])).total, 43);
    check(
      "D clave de carrito distinta por cantidad",
      cartToppingsKey(taroTapioca1.toppings) !== cartToppingsKey(taroTapioca2.toppings),
      true,
    );

    console.log("\n--- Caso E: persistencia ---");
    const orderC = await prisma.order.create({
      data: {
        customerName: "PRUEBA EXTRAS (verificacion)",
        deliveryType: "LLEVAR",
        status: "ACEPTADO",
        notes: "verificacion",
        total: pricedC.total,
        items: { create: pricedC.orderItems },
      },
      include: { items: { include: { toppings: true } } },
    });
    const readC = await prisma.order.findUniqueOrThrow({
      where: { id: orderC.id },
      include: { items: { include: { toppings: true } } },
    });
    const readItem = readC.items[0];
    const readToppings: OrderItemTopping[] = readItem.toppings.map((t) => ({
      toppingName: t.toppingName,
      unitPrice: t.unitPrice,
      qty: t.qty,
    }));
    check("E total pedido", readC.total, 48);
    check("E precio base item", readItem.unitPrice, 35);
    check("E cantidad item", readItem.quantity, 1);
    check("E toppings guardados", readItem.toppings.length, 2);
    check(
      "E Explosiva qty",
      readToppings.find((t) => t.toppingName === "Explosiva extra")?.qty,
      1,
    );
    check(
      "E Tapioca qty",
      readToppings.find((t) => t.toppingName === "Tapioca extra")?.qty,
      2,
    );
    check("E suma extras (5 + 4*2)", types.sumOrderItemToppings(readToppings), 13);
    check("E total unitario recalculado", orderItemUnitTotal({ unitPrice: 35, toppings: readToppings }), 48);

    const pricedD1 = await pricePosItems([taroTapioca1]);
    await prisma.order.update({
      where: { id: orderC.id },
      data: {
        total: pricedD1.total,
        items: { deleteMany: {}, create: pricedD1.orderItems },
      },
    });
    const readD1 = await prisma.order.findUniqueOrThrow({
      where: { id: orderC.id },
      include: { items: { include: { toppings: true } } },
    });
    check("E/D actualizacion a Tapioca x1 total", readD1.total, 39);
    check("E/D actualizacion qty", readD1.items[0].toppings[0].qty, 1);

    const pricedD2 = await pricePosItems([taroTapioca2]);
    await prisma.order.update({
      where: { id: orderC.id },
      data: {
        total: pricedD2.total,
        items: { deleteMany: {}, create: pricedD2.orderItems },
      },
    });
    const readD2 = await prisma.order.findUniqueOrThrow({
      where: { id: orderC.id },
      include: { items: { include: { toppings: true } } },
    });
    check("E/D actualizacion a Tapioca x2 total", readD2.total, 43);
    check("E/D actualizacion qty final", readD2.items[0].toppings[0].qty, 2);

    const legacyInsert = await prisma.$executeRawUnsafe(
      'INSERT INTO "OrderItemTopping" ("id", "orderItemId", "toppingName", "unitPrice") VALUES (?, ?, ?, ?)',
      "legacy-topping-verification",
      readD2.items[0].id,
      "Legacy extra",
      2,
    );
    check("E insercion historica sin qty", Number(legacyInsert), 1);
    const legacy = await prisma.orderItemTopping.findUniqueOrThrow({
      where: { id: "legacy-topping-verification" },
    });
    check("E default SQLite qty=1", legacy.qty, 1);

    console.log("\n--- Caso F: comanda ---");
    {
      const full = await prisma.order.findUniqueOrThrow({
        where: { id: orderC.id },
        include: { items: { include: { toppings: true } } },
      });
      // Restaura el escenario C para la comanda (x1 + x2 = 48).
      const cAgain = await pricePosItems([taroMultiple]);
      const updated = await prisma.order.update({
        where: { id: orderC.id },
        data: {
          total: cAgain.total,
          items: { deleteMany: {}, create: cAgain.orderItems },
        },
        include: { items: { include: { toppings: true } } },
      });
      void full;
      const comanda = formatComanda({
        seq: 1,
        daySeq: 77,
        customerName: updated.customerName,
        notes: updated.notes,
        deliveryType: updated.deliveryType,
        createdAt: updated.createdAt,
        total: updated.total,
        items: updated.items.map(toComandaItem),
      });
      console.log(comanda);
      const tapiocaLine = comanda
        .split("\n")
        .find((l) => l.includes("Tapioca extra"));
      const explosivaLine = comanda
        .split("\n")
        .find((l) => l.includes("Explosiva extra"));
      const totalLine = comanda.split("\n").find((l) => l.includes("TOTAL"));
      check("F linea Tapioca muestra 2x", tapiocaLine?.includes("2x + Tapioca extra"), true);
      check("F linea Tapioca subtotal 8 Bs", tapiocaLine?.trim().endsWith("Bs 8,00"), true);
      check(
        "F linea Explosiva muestra cantidad 1 sin x1",
        explosivaLine?.includes("+ Explosiva extra") &&
          !explosivaLine.includes("1x + Explosiva extra"),
        true,
      );
      check("F linea Explosiva subtotal 5 Bs", explosivaLine?.trim().endsWith("Bs 5,00"), true);
      check("F total general 48 Bs", totalLine?.trim().endsWith("Bs 48,00"), true);
      check("F no duplica linea de Tapioca", comanda.split("Tapioca extra").length - 1, 1);
    }

    console.log("\n--- Caso G: seguridad ---");
    await rejects(
      "G rechaza qty 0",
      () => pricePosItems([baseDrink([topping(tapioca, 0)])]),
      "CANTIDAD_EXTRA_INVALIDA",
    );
    await rejects(
      "G rechaza qty negativa",
      () => pricePosItems([baseDrink([topping(tapioca, -2)])]),
      "CANTIDAD_EXTRA_INVALIDA",
    );
    await rejects(
      "G rechaza qty decimal",
      () => pricePosItems([baseDrink([topping(tapioca, 1.5)])]),
      "CANTIDAD_EXTRA_INVALIDA",
    );
    await rejects(
      "G rechaza qty string manipulada",
      () =>
        pricePosItems([
          baseDrink([
            { id: tapioca.id, name: tapioca.name, price: tapioca.price, qty: "2" as unknown as number },
          ]),
        ]),
      "CANTIDAD_EXTRA_INVALIDA",
    );
    await rejects(
      "G rechaza extra duplicado",
      () =>
        pricePosItems([
          baseDrink([topping(tapioca, 1), topping(tapioca, 2)]),
        ]),
      "EXTRA_DUPLICADO",
    );
    await rejects(
      "G rechaza extra inexistente",
      () =>
        pricePosItems([
          baseDrink([{ id: "no-existe", name: "Falso", price: 4, qty: 1 }]),
        ]),
      "PRECIO_INVALIDO",
    );
    await rejects(
      "G rechaza toppings ausente",
      () =>
        pricePosItems([
          { ...taroTapioca1, toppings: undefined } as unknown as CartItem,
        ]),
      "CANTIDAD_EXTRA_INVALIDA",
    );
    {
      const tampered: DrinkCartItem = {
        ...taroMultiple,
        unitPrice: 1,
        toppings: [
          { id: explosiva.id, name: "Hackeado", price: 999, qty: 1 },
          { id: tapioca.id, name: "Hackeado", price: 999, qty: 2 },
        ],
        quantity: 1,
      };
      const priced = await pricePosItems([tampered]);
      check("G total ignora precios manipulados", priced.total, 48);
      check("G base desde BD", priced.orderItems[0].unitPrice, 35);
      const createdToppings = toppingCreates(priced.orderItems[0].toppings?.create);
      check(
        "G nombre y precio desde BD (Explosiva)",
        `${createdToppings[0].toppingName}|${createdToppings[0].unitPrice}|${createdToppings[0].qty}`,
        "Explosiva extra|5|1",
      );
      check(
        "G nombre y precio desde BD (Tapioca)",
        `${createdToppings[1].toppingName}|${createdToppings[1].unitPrice}|${createdToppings[1].qty}`,
        "Tapioca extra|4|2",
      );
    }

    console.log("\n--- Caso H: regresion ---");
    {
      const noExtras = await pricePosItems([baseDrink([])]);
      check("H bebida sin extras 35", noExtras.total, 35);

      const singleTapioca = await pricePosItems([taroTapioca1]);
      check("H extra individual 39", singleTapioca.total, 39);

      const otherTopping = await pricePosItems([
        baseDrink([topping(perlas, 1)]),
      ]);
      check("H otro topping 38", otherTopping.total, 38);

      const menuItemCart: MenuItemCartItem = {
        kind: "MENU_ITEM",
        id: `menu:${menuItem.id}`,
        menuItemId: menuItem.id,
        name: menuItem.name,
        category: "MILANESA",
        categoryName: "Milanesas",
        unitPrice: 999,
        quantity: 2,
        optionId: null,
        optionName: null,
        detail: null,
      };
      const menuPriced = await pricePosItems([menuItemCart]);
      check("H platillo sin extras x2 usa precio BD", menuPriced.total, 140);
      check("H platillo precio unitario BD", menuPriced.orderItems[0].unitPrice, 70);
    }

    console.log("\n--- Regresion de reporte diario y cobro ---");
    {
      const now = new Date();
      const delivered = await prisma.order.create({
        data: {
          customerName: "PRUEBA EXTRAS REPORTE (verificacion)",
          deliveryType: "LLEVAR",
          status: "ENTREGADO",
          total: 48,
          createdAt: now,
          acceptedAt: now,
          deliveredAt: now,
          paidAt: now,
          paymentMethod: "EFECTIVO",
          paymentMethod2: "QR",
          paymentAmount2: 20,
          items: { create: pricedC.orderItems },
        },
      });
      void delivered;
      const stats = await collectReportStats(zonedDateKey(now));
      check("Reporte diario ingreso por extras incluye qty", stats.toppingsRevenue, 13);
      check("Reporte diario total cobrado", stats.revenueTotal, 48);
      check(
        "Cobro dividido: Efectivo 28",
        stats.payment.find((p) => p.method === "EFECTIVO")?.revenue,
        28,
      );
      check(
        "Cobro dividido: QR 20",
        stats.payment.find((p) => p.method === "QR")?.revenue,
        20,
      );

      // Descuento existente: el total del pedido es la fuente de verdad y el
      // reporte suma el descuento sin tocar cantidades de extras.
      const discounted = await prisma.order.update({
        where: { id: orderC.id },
        data: {
          status: "ENTREGADO",
          createdAt: now,
          acceptedAt: now,
          deliveredAt: now,
          paidAt: now,
          paymentMethod: "EFECTIVO",
          total: 40,
          discountAmount: 8,
          discountedAt: now,
          discountReason: "verificacion",
        },
      });
      void discounted;
      const stats2 = await collectReportStats(zonedDateKey(now));
      check("Descuento reportado", stats2.discountsTotal, 8);
      check("Ingreso con descuento (48 + 40)", stats2.revenueTotal, 88);
    }
  } finally {
    await db.prisma.$disconnect();
    fs.rmSync(tempDbPath, { force: true });
  }
}

main()
  .catch((e) => {
    fail += 1;
    console.error("ERROR", e);
  })
  .finally(() => {
    console.log(`\nResultado: ${pass} OK, ${fail} FAIL`);
    if (fail > 0) process.exitCode = 1;
  });
