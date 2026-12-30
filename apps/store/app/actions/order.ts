"use server";

import { after } from "next/server";
import { prisma, todayKey } from "@bbspos/db";
import type { CartItem } from "@bbspos/types";
import { priceDrinks } from "@/lib/order-pricing";
import { formatComanda, getPrinterConfig, printText } from "@/lib/printing";
import productosTiempoData from "../../../../data/productos-tiempo.json";

const productosTiempo = productosTiempoData as Record<string, number>;

const MAX_NAME_LENGTH = 80;

export async function createOrder(
  items: CartItem[],
  customerName?: string,
  deliveryType?: "MESA" | "LLEVAR" | null,
): Promise<{ orderId: string; seq: number; daySeq: number; total: number }> {
  const name = typeof customerName === "string" ? customerName.trim() : "";
  if (!name) {
    throw new Error("Falta el nombre del cliente");
  }
  if (name.length > MAX_NAME_LENGTH) {
    throw new Error("El nombre del cliente es demasiado largo");
  }
  if (
    deliveryType != null &&
    deliveryType !== "MESA" &&
    deliveryType !== "LLEVAR"
  ) {
    throw new Error("El tipo de entrega no es válido");
  }

  const { items: pricedItems, total } = await priceDrinks(items);

  // La tienda solo vende bebidas de té: el estimado es el "Bubble Tea".
  const tiempoEstimado = productosTiempo["Bubble Tea"] ?? 5;

  const order = await prisma.$transaction(async (tx) => {
    // El seq es global y único; el ticket visible es el daySeq diario (#001...).
    const first = await tx.order.findFirst({
      orderBy: { seq: "desc" },
      select: { seq: true },
    });
    const seq = (first?.seq ?? 0) + 1;

    const orderDate = todayKey();
    const last = await tx.order.findFirst({
      where: { orderDate },
      orderBy: { daySeq: "desc" },
      select: { daySeq: true },
    });
    const daySeq = (last?.daySeq ?? 0) + 1;

    return tx.order.create({
      data: {
        customerName: name,
        deliveryType: deliveryType ?? undefined,
        seq,
        orderDate,
        daySeq,
        total,
        tiempoEstimado,
        items: {
          create: pricedItems.map((item) => ({
            ...item,
            toppings: { create: item.toppings },
          })),
        },
      },
    });
  });

  // Impresión automática de la comanda, best-effort y fuera del request:
  // un fallo de impresora nunca debe impedir crear el pedido.
  after(async () => {
    try {
      const settings = await getPrinterConfig();
      if (!settings) return;

      const full = await prisma.order.findUniqueOrThrow({
        where: { id: order.id },
        include: { items: { include: { toppings: true } } },
      });

      await printText(
        settings,
        formatComanda({
          seq: full.seq,
          daySeq: full.daySeq,
          customerName: full.customerName,
          notes: full.notes,
          deliveryType: full.deliveryType,
          scheduledFor: full.scheduledFor,
          reserveLeadMin: full.reserveLeadMin,
          createdAt: full.createdAt,
          total: full.total,
          items: full.items.map((item) => ({
            sizeName: item.sizeName,
            flavorName: item.flavorName,
            bobaTypeName: item.bobaTypeName,
            menuItemName: item.menuItemName,
            menuItemOptionName: item.menuItemOptionName,
            unitPrice: item.unitPrice,
            quantity: item.quantity,
            toppings: item.toppings.map((t) => ({
              toppingName: t.toppingName,
              unitPrice: t.unitPrice,
              qty: t.qty,
            })),
          })),
        }),
        {
          title: "ticket",
          number: full.daySeq ?? full.seq,
          date: full.createdAt,
        },
      );
    } catch {
      // Sin impresora o con fallo de impresión: el pedido sigue válido.
    }
  });

  return { orderId: order.id, seq: order.seq ?? 0, daySeq: order.daySeq ?? 0, total };
}
