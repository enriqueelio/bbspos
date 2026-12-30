import { prisma, type DbClient, type Prisma } from "@bbspos/db";
import {
  isMenuItemActiveOnWeekday,
  toppingSubtotal,
  zonedWeekday,
  type CartItem,
} from "@bbspos/types";
import productosTiempoData from "../../../data/productos-tiempo.json";

const productosTiempo = productosTiempoData as Record<string, number>;

/** Minutos de producción de un producto según data/productos-tiempo.json.
 *  Las bebidas de té usan la clave base "Bubble Tea"; los platillos se
 *  buscan por nombre (y opción) con 10 min como respaldo. */
function productionMinutesFor(item: CartItem): number {
  if (item.kind === "DRINK") return productosTiempo["Bubble Tea"] ?? 5;
  return (
    productosTiempo[item.name] ?? productosTiempo[item.optionName ?? ""] ?? 10
  );
}

export interface PricedPosOrder {
  orderItems: Prisma.OrderItemCreateWithoutOrderInput[];
  total: number;
  tiempoEstimado: number;
}

/** Precios autoritativos desde la BD para un set de ítems del carrito.
 *  Nunca se confía en item.unitPrice ni en el precio de los extras enviados
 *  por el cliente: se recalculan la bebida (matriz DrinkPrice + extras con su
 *  cantidad), los platillos y el total. Devuelve la forma persistible de los
 *  ítems (OrderItem create), el total y el tiempo estimado del pedido. */
export async function pricePosItems(
  items: CartItem[],
  db: DbClient = prisma,
): Promise<PricedPosOrder> {
  const toppingIds = [
    ...new Set(
      items.flatMap((i) =>
        i.kind === "DRINK" && Array.isArray(i.toppings)
          ? i.toppings.map((t) => t.id)
          : [],
      ),
    ),
  ];

  const [dbToppings, drinkPrices, dbOptions, dbMenuItems] = await Promise.all([
    db.topping.findMany({ where: { id: { in: toppingIds } } }),
    db.drinkPrice.findMany(),
    db.menuItemOption.findMany({
      where: {
        id: {
          in: items
            .filter((i) => i.kind === "MENU_ITEM")
            .map((i) => i.optionId)
            .filter((id): id is string => Boolean(id)),
        },
      },
    }),
    db.menuItem.findMany({
      where: {
        id: {
          in: items
            .filter((i) => i.kind === "MENU_ITEM")
            .map((i) => i.menuItemId),
        },
      },
    }),
  ]);

  const drinkPriceByCombo = new Map(
    drinkPrices.map((p) => [`${p.category}|${p.sizeId}|${p.bobaTypeId}`, p.price]),
  );
  const toppingById = new Map(dbToppings.map((t) => [t.id, t]));
  const optionById = new Map(dbOptions.map((o) => [o.id, o]));
  const menuItemById = new Map(dbMenuItems.map((m) => [m.id, m]));

  let total = 0;
  const orderItems = items.map((item) => {
    if (!Number.isSafeInteger(item.quantity) || item.quantity <= 0) {
      throw new Error("PRECIO_INVALIDO");
    }
    if (item.kind === "DRINK") {
      const base = drinkPriceByCombo.get(
        `${item.category}|${item.size.id}|${item.bobaType.id}`,
      );
      if (base === undefined) {
        throw new Error("COMBINACION_NO_DISPONIBLE");
      }
      if (!Array.isArray(item.toppings)) {
        throw new Error("CANTIDAD_EXTRA_INVALIDA");
      }
      const seenToppings = new Set<string>();
      const toppings = item.toppings.map((t) => {
        const qty = t.qty;
        if (!Number.isSafeInteger(qty) || qty <= 0) {
          throw new Error("CANTIDAD_EXTRA_INVALIDA");
        }
        if (seenToppings.has(t.id)) {
          throw new Error("EXTRA_DUPLICADO");
        }
        seenToppings.add(t.id);
        const dbTopping = toppingById.get(t.id);
        if (!dbTopping || dbTopping.price <= 0) {
          throw new Error("PRECIO_INVALIDO");
        }
        return {
          toppingId: dbTopping.id,
          toppingName: dbTopping.name,
          unitPrice: dbTopping.price,
          qty,
        };
      });
      if (base <= 0) {
        throw new Error("PRECIO_INVALIDO");
      }
      const extrasTotal = toppings.reduce(
        (sum, t) => sum + toppingSubtotal(t.unitPrice, t.qty),
        0,
      );
      total += (base + extrasTotal) * item.quantity;
      return {
        sizeId: item.size.id,
        flavorId: item.flavor.id,
        bobaTypeId: item.bobaType.id,
        sizeName: item.size.name,
        flavorName: item.flavor.name,
        flavorCategory: item.category,
        bobaTypeName: item.bobaType.name,
        unitPrice: base,
        quantity: item.quantity,
        tiempoProduccion: productionMinutesFor(item),
        toppings: {
          create: toppings,
        },
      };
    }
    const dbItem = menuItemById.get(item.menuItemId);
    if (
      !dbItem ||
      !dbItem.available ||
      !isMenuItemActiveOnWeekday(dbItem.activeDays, zonedWeekday())
    ) {
      throw new Error("El producto no está disponible hoy.");
    }
    let unitPrice: number | undefined;
    if (item.optionId) {
      const option = optionById.get(item.optionId);
      if (!option || option.menuItemId !== dbItem.id) {
        throw new Error("PRECIO_INVALIDO");
      }
      unitPrice = option.price;
    } else {
      unitPrice = dbItem.price;
    }
    if (unitPrice === undefined || unitPrice <= 0) {
      throw new Error("PRECIO_INVALIDO");
    }
    total += unitPrice * item.quantity;
    return {
      menuItemId: item.menuItemId,
      menuItemOptionId: item.optionId,
      menuItemName: item.name,
      menuItemCategory: item.category,
      menuItemOptionName: item.optionName,
      menuItemDetail: item.detail,
      unitPrice,
      quantity: item.quantity,
      tiempoProduccion: productionMinutesFor(item),
    };
  });

  const tiempoEstimado = items.reduce(
    (max, item) => Math.max(max, productionMinutesFor(item)),
    0,
  );

  return { orderItems, total, tiempoEstimado };
}
