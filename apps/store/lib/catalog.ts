import {
  prisma,
  todayMenuItems,
  cartaMenuItems,
  isLunchCutoffPassed,
} from "@bbspos/db";
import { PROMOS_CATEGORY_KEY, type Catalog } from "@bbspos/types";

export async function getCatalog(): Promise<Catalog> {
  const [sizes, flavors, bobaTypes, drinkPrices, toppings, menuItems, cartaItems, categories] =
    await Promise.all([
      prisma.size.findMany({
        where: { available: true },
        orderBy: { oz: "asc" },
      }),
      prisma.flavor.findMany({
        where: { available: true },
        include: { categories: true },
        orderBy: { name: "asc" },
      }),
      prisma.bobaType.findMany({
        where: { available: true },
        orderBy: { name: "asc" },
      }),
      prisma.drinkPrice.findMany({ orderBy: { category: "asc" } }),
      prisma.topping.findMany({
        where: { available: true },
        orderBy: { name: "asc" },
      }),
      todayMenuItems(),
      cartaMenuItems(),
      prisma.category.findMany({
        where: { isActive: true, visibleInBar: true },
        orderBy: { order: "asc" },
      }),
    ]);

  const toMenuItemView = (
    mi: {
      id: string;
      name: string;
      category: string;
      price: number;
      description: string | null;
      imageUrl?: string | null;
      isMixtas: boolean;
      requiredSauces: number | null;
      options?: { id: string; name: string; price: number; requiredSauces: number | null }[];
    },
  ) => ({
    id: mi.id,
    name: mi.name,
    category: mi.category as Catalog["menuItems"][number]["category"],
    price: mi.price,
    description: mi.description,
    imageUrl: mi.imageUrl ?? null,
    isMixtas: mi.isMixtas,
    requiredSauces: mi.requiredSauces,
    options: mi.options ?? [],
    // La tienda pública no expone cantidades de cocina: el contador es interno
    // del punto de venta.
    lunchStock: null,
  });

  return {
    sizes,
    flavors: flavors.map((f) => ({
      id: f.id,
      name: f.name,
      categories: f.categories.map((c) => c.category),
      available: f.available,
      imageUrl: f.imageUrl ?? null,
    })),
    bobaTypes,
    drinkPrices,
    toppings,
    menuItems: menuItems.map(toMenuItemView),
    cartaItems: cartaItems.map(toMenuItemView),
    categories: categories
      .filter(
        (c) =>
          c.key !== PROMOS_CATEGORY_KEY ||
          cartaItems.some((item) => item.category === PROMOS_CATEGORY_KEY),
      )
      .map((c) => ({
        key: c.key,
        name: c.name,
        iconName: c.iconName,
        color: c.color,
        imageUrl: c.imageUrl,
      })),
    lunchMenuOpen: !isLunchCutoffPassed(),
  };
}

export type { Catalog } from "@bbspos/types";
