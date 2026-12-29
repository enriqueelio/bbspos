// Verificación de la base del Mesero: ownership de carrito, idempotencia,
// agrupación de comandas y conteo F-06 de almuerzos homónimos.
//
//   corepack pnpm --filter @bbspos/db verify:mesero-foundation
import {
  prisma,
  CartOwnershipError,
  IdempotencyConflictError,
  ensureCartOwned,
  groupComandaItemsByStation,
  hasSharedComandaStations,
  hashRequest,
  lunchStockByItem,
  normalizeCartId,
  normalizeIdempotencyKey,
  replayIdempotent,
  runIdempotent,
  stationForComandaItem,
  todayKey,
  updateIdempotentResponse,
} from "../src/index";
import { KitchenStation } from "@bbspos/types";

let pass = 0;

function assert(label: string, actual: unknown, expected: unknown) {
  const ok = Object.is(actual, expected);
  if (ok) pass += 1;
  console.log(`${ok ? "OK  " : "FALLA"} ${label}: ${actual} (esperado ${expected})`);
  if (!ok) process.exitCode = 1;
}

async function rejects(label: string, fn: () => Promise<unknown>, ErrorClass: new (...args: never[]) => Error) {
  try {
    await fn();
    console.log(`FALLA ${label}: se aceptó y no debía`);
    process.exitCode = 1;
  } catch (error) {
    const ok = error instanceof ErrorClass;
    if (ok) pass += 1;
    console.log(`${ok ? "OK  " : "FALLA"} ${label}: ${(error as Error).name}`);
    if (!ok) process.exitCode = 1;
  }
}

async function main() {
  const suffix = `${Date.now()}_${Math.floor(Math.random() * 100000)}`;
  const userIdA = `verify_user_a_${suffix}`;
  const userIdB = `verify_user_b_${suffix}`;
  const cartId = `verify_cart_${suffix}`;
  const cartIdB = `verify_cart_b_${suffix}`;
  const scope = `VERIFY_MESERO_FOUNDATION_${suffix}`;

  await prisma.cartSession.deleteMany({ where: { cartId: { in: [cartId, cartIdB] } } });
  await prisma.orderIdempotency.deleteMany({ where: { scope } });

  try {
    // --- Ownership de carrito ---
    assert("normaliza cartId válido", normalizeCartId(cartId), cartId);
    await rejects("cartId corto se rechaza", () => ensureCartOwned(prisma, "corto", userIdA), CartOwnershipError);
    assert("primer uso registra al dueño", await ensureCartOwned(prisma, cartId, userIdA), cartId);
    assert("mismo dueño puede reutilizarlo", await ensureCartOwned(prisma, cartId, userIdA), cartId);
    await rejects("otro usuario no puede usar el carrito", () => ensureCartOwned(prisma, cartId, userIdB), CartOwnershipError);
    assert("otro usuario puede tener su propio carrito", await ensureCartOwned(prisma, cartIdB, userIdB), cartIdB);
    await rejects("sin usuario no hay carrito", () => ensureCartOwned(prisma, cartId, ""), CartOwnershipError);

    // --- Hash / claves de idempotencia ---
    assert("hash estable por orden de claves", hashRequest({ b: 2, a: 1 }), hashRequest({ a: 1, b: 2 }));
    assert("clave con espacios se normaliza", normalizeIdempotencyKey("  verify-key-123  "), "verify-key-123");
    await rejects("clave corta se rechaza", async () => normalizeIdempotencyKey("abc"), IdempotencyConflictError);

    // --- runIdempotent secuencial ---
    const key1 = `verify_key_${suffix}`;
    const requestHash = hashRequest({ action: "create", items: [1, 2] });
    let executions = 0;
    const first = await runIdempotent({
      scope,
      userId: userIdA,
      key: key1,
      requestHash,
      execute: async () => {
        executions += 1;
        return { ok: true, version: executions, printStatus: "failed" };
      },
    });
    assert("primera ejecución no es replay", first.replay, false);
    assert("primera ejecución procesa una vez", executions, 1);
    assert("resultado original", first.response.version, 1);

    const replay = await runIdempotent({
      scope,
      userId: userIdA,
      key: key1,
      requestHash,
      execute: async () => {
        executions += 1;
        return { ok: true, version: executions, printStatus: "failed" };
      },
    });
    assert("replay no vuelve a ejecutar", executions, 1);
    assert("replay devuelve lo guardado", replay.replay, true);
    assert("replay conserva respuesta", replay.response.version, 1);

    await rejects(
      "misma clave con datos distintos es conflicto",
      () => runIdempotent({ scope, userId: userIdA, key: key1, requestHash: hashRequest({ action: "other" }), execute: async () => ({}) }),
      IdempotencyConflictError,
    );

    await updateIdempotentResponse(scope, userIdA, key1, { ok: true, version: 1, printStatus: "printed" });
    const updatedReplay = await replayIdempotent<{ printStatus: string }>(scope, userIdA, key1, requestHash);
    assert("actualiza respuesta para impresión", updatedReplay?.printStatus, "printed");

    // --- runIdempotent concurrente ---
    const key2 = `verify_parallel_${suffix}`;
    let parallelExecutions = 0;
    const executeParallel = async () => {
      parallelExecutions += 1;
      await new Promise((resolve) => setTimeout(resolve, 80));
      return { ok: true };
    };
    const [a, b] = await Promise.all([
      runIdempotent({ scope, userId: userIdB, key: key2, requestHash: hashRequest({ p: 1 }), execute: executeParallel }),
      runIdempotent({ scope, userId: userIdB, key: key2, requestHash: hashRequest({ p: 1 }), execute: executeParallel }),
    ]);
    assert("concurrente ejecuta una sola vez", parallelExecutions, 1);
    assert("concurrente devuelve un replay", [a.replay, b.replay].filter(Boolean).length, 1);
    assert("ambas respuestas son iguales", JSON.stringify(a.response), JSON.stringify(b.response));

    // --- Comandas ---
    const stationMap = new Map<string, KitchenStation>([
      ["BEBIDA_PREP", KitchenStation.CAFETERIA],
      ["PLATO", KitchenStation.COCINA],
    ]);
    assert("plato de categoría cafetería va a cafetería", stationForComandaItem({ menuItemName: "Té", menuItemCategory: "BEBIDA_PREP" }, stationMap), KitchenStation.CAFETERIA);
    assert("bebida armada (sin menuItemName) va a cafetería", stationForComandaItem({ menuItemName: null, menuItemCategory: "PLATO" }, stationMap), KitchenStation.CAFETERIA);
    assert("categoría desconocida cae a cocina", stationForComandaItem({ menuItemName: "Milanesa", menuItemCategory: "OTRA" }, stationMap), KitchenStation.COCINA);
    const grouped = groupComandaItemsByStation(
      [
        { menuItemName: "Milanesa", menuItemCategory: "PLATO" },
        { menuItemName: "Té", menuItemCategory: "BEBIDA_PREP" },
        { menuItemName: null, menuItemCategory: null },
      ],
      stationMap,
    );
    assert("cocina recibe solo su ítem", grouped.COCINA.length, 1);
    assert("cafetería recibe sus dos ítems", grouped.CAFETERIA.length, 2);
    assert("comanda compartida detectada", hasSharedComandaStations(grouped), true);
    assert("pedido de una sola estación no es compartido", hasSharedComandaStations({ COCINA: [], CAFETERIA: grouped.CAFETERIA }), false);

    // --- F-06: dos platos homónimos no comparten ventas ligadas ---
    const categoryKey = `VERIFY_F06_${suffix}`;
    const testName = `PRUEBA F06 ${suffix}`;
    await prisma.category.create({
      data: { key: categoryKey, name: testName, slug: `verify-f06-${suffix}`, station: "COCINA" },
    });
    const itemA = await prisma.menuItem.create({
      data: { name: testName, category: categoryKey, price: 10, available: true, enMenuDelDia: true, menuDelDiaDate: todayKey() },
      select: { id: true, name: true },
    });
    const itemB = await prisma.menuItem.create({
      data: { name: testName, category: categoryKey, price: 10, available: true, enMenuDelDia: true, menuDelDiaDate: todayKey() },
      select: { id: true, name: true },
    });
    await prisma.lunchQuota.createMany({
      data: [
        { menuItemId: itemA.id, date: todayKey(), planned: 10 },
        { menuItemId: itemB.id, date: todayKey(), planned: 10 },
      ],
    });
    const order = await prisma.order.create({
      data: {
        customerName: testName,
        total: 50,
        items: {
          create: [
            { menuItemId: itemA.id, menuItemName: itemA.name, menuItemCategory: categoryKey, unitPrice: 10, quantity: 3 },
            { menuItemId: null, menuItemName: itemA.name, menuItemCategory: categoryKey, unitPrice: 10, quantity: 2 },
          ],
        },
      },
      select: { id: true },
    });
    const stock = await lunchStockByItem([itemA, itemB], todayKey());
    assert("A vende 3 ligadas + 2 legadas", stock.get(itemA.id)?.sold, 5);
    assert("B solo recibe las 2 legadas por nombre", stock.get(itemB.id)?.sold, 2);
    assert("A remaining 5", stock.get(itemA.id)?.remaining, 5);
    assert("B remaining 8", stock.get(itemB.id)?.remaining, 8);

    await prisma.order.delete({ where: { id: order.id } });
    await prisma.lunchQuota.deleteMany({ where: { menuItemId: { in: [itemA.id, itemB.id] } } });
    await prisma.menuItem.deleteMany({ where: { id: { in: [itemA.id, itemB.id] } } });
    await prisma.category.delete({ where: { key: categoryKey } });
  } finally {
    await prisma.orderIdempotency.deleteMany({ where: { scope } });
    await prisma.cartSession.deleteMany({ where: { cartId: { in: [cartId, cartIdB] } } });
    await prisma.$disconnect();
  }

  console.log(`\n${pass} verificaciones OK${process.exitCode ? " (con fallas)" : ""}.`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
