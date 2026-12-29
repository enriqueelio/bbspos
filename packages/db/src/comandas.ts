import { KitchenStation } from "@bbspos/types";
import { prisma } from "./index";

export interface ComandaStationItem {
  menuItemName: string | null;
  menuItemCategory?: string | null;
}

export async function getComandaStationMap(): Promise<
  Map<string, KitchenStation>
> {
  const categories = await prisma.category.findMany({
    select: { key: true, station: true },
  });
  return new Map<string, KitchenStation>(
    categories.map((category) => [
      category.key,
      category.station === KitchenStation.CAFETERIA
        ? KitchenStation.CAFETERIA
        : KitchenStation.COCINA,
    ]),
  );
}

export function stationForComandaItem(
  item: ComandaStationItem,
  stationByCategory: Map<string, KitchenStation>,
): KitchenStation {
  if (!item.menuItemName) return KitchenStation.CAFETERIA;
  return (
    stationByCategory.get(item.menuItemCategory ?? "") ?? KitchenStation.COCINA
  );
}

export function groupComandaItemsByStation<T extends ComandaStationItem>(
  items: T[],
  stationByCategory: Map<string, KitchenStation>,
): Record<KitchenStation, T[]> {
  const grouped: Record<KitchenStation, T[]> = {
    COCINA: [],
    CAFETERIA: [],
  };
  for (const item of items) {
    grouped[stationForComandaItem(item, stationByCategory)].push(item);
  }
  return grouped;
}

export function hasSharedComandaStations<T>(
  grouped: Record<KitchenStation, T[]>,
): boolean {
  return (
    grouped[KitchenStation.COCINA].length > 0 &&
    grouped[KitchenStation.CAFETERIA].length > 0
  );
}
