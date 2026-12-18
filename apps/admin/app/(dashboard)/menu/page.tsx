import { prisma, resetStaleMenuDelDia } from "@bbspos/db";
import { Role } from "@bbspos/types";
import { getRequiredSession } from "@/lib/session";
import { MenuManager } from "./menu-manager";

export const metadata = {
  title: "Menú — BBSPOS Admin",
};

export default async function MenuPage() {
  // Al abrir el módulo del menú, limpia la selección de almuerzos de jornadas
  // anteriores para que el admin vuelva a elegir los platos del día.
  await resetStaleMenuDelDia();

  const session = await getRequiredSession();
  const currentUserRole = session.user.role as Role;

  const [
    sizes,
    flavors,
    bobaTypes,
    toppings,
    drinkPrices,
    menuItems,
    alitaSauces,
    categories,
  ] = await Promise.all([
    prisma.size.findMany({ orderBy: { oz: "asc" } }),
    prisma.flavor.findMany({
      include: { categories: true },
      orderBy: { name: "asc" },
    }),
    prisma.bobaType.findMany({ orderBy: { name: "asc" } }),
    prisma.topping.findMany({ orderBy: { name: "asc" } }),
    prisma.drinkPrice.findMany({ orderBy: { category: "asc" } }),
    prisma.menuItem.findMany({
      include: { options: { orderBy: [{ sortOrder: "asc" }, { name: "asc" }] } },
      orderBy: [{ category: "asc" }, { sortOrder: "asc" }, { name: "asc" }],
    }),
    prisma.alitaSauce.findMany({ orderBy: { name: "asc" } }),
    prisma.category.findMany({ orderBy: { order: "asc" } }),
  ]);

  // La cantidad de la jornada y el histórico son del cajero: el POS programa,
  // ajusta y aparta. Aquí el admin solo elige qué almuerzos se ofrecen hoy.
  return (
    <MenuManager
      currentUserRole={currentUserRole}
      sizes={sizes}
      flavors={flavors.map((f) => ({
        id: f.id,
        name: f.name,
        categories: f.categories.map((c) => c.category),
        available: f.available,
        imageUrl: f.imageUrl ?? null,
      }))}
      bobaTypes={bobaTypes}
      toppings={toppings}
      drinkPrices={drinkPrices}
      menuItems={menuItems.map((mi) => ({
        id: mi.id,
        name: mi.name,
        category: mi.category,
        price: mi.price,
        description: mi.description,
        imageUrl: mi.imageUrl ?? null,
        options: mi.options.map((o) => ({
          id: o.id,
          name: o.name,
          price: o.price,
        })),
        available: mi.available,
        activeDays: mi.activeDays,
      }))}
      alitaSauces={alitaSauces.map((s) => ({
        id: s.id,
        name: s.name,
        available: s.available,
      }))}
      categories={categories.map((c) => ({
        key: c.key,
        name: c.name,
        slug: c.slug,
        iconName: c.iconName,
        color: c.color,
        imageUrl: c.imageUrl ?? null,
        order: c.order,
        isActive: c.isActive,
        visibleInBar: c.visibleInBar,
        station: c.station === "CAFETERIA" ? "CAFETERIA" : "COCINA",
      }))}
    />
  );
}
