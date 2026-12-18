"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  GripVertical,
  ImageIcon,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import {
  Badge,
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  useToast,
} from "@bbspos/ui";
import {
  BobaKind,
  BobaKindLabel,
  FlavorCategoryLabel,
  FlavorCategoryList,
  formatActiveDays,
  formatPrice,
  parseActiveDays,
  Role,
  WEEKDAYS,
  type BobaType,
  type CategoryKey,
  type DrinkPrice,
  type Flavor,
  type FlavorCategory as FlavorCategoryType,
  type Size,
  type Topping,
} from "@bbspos/types";
import {
  createAlitaSauce,
  createBoba,
  createFlavor,
  createMenuItem,
  createSize,
  createTopping,
  deleteAlitaSauce,
  deleteBoba,
  deleteFlavor,
  deleteMenuItem,
  deleteSize,
  deleteTopping,
  reorderMenuItems,
  saveDrinkPrices,
  setMenuItemMenuDelDia,
  updateAlitaSauce,
  updateBoba,
  updateFlavor,
  updateMenuItem,
  updateSize,
  updateTopping,
} from "@/app/actions/catalog";
import {
  removeProductImage,
  saveProductImage,
} from "@/app/actions/product-image";
import { CategoriesPanel } from "@/components/menu/categories-panel";
import { StationsPanel } from "@/components/menu/stations-panel";
import type { CategoryAdminView } from "@/app/actions/category";

export type ProductImageEntity =
  | "menuItem"
  | "size"
  | "flavor"
  | "bobaType"
  | "topping";

export function ProductImageField({
  entity,
  id,
  imageUrl,
  onSaved,
}: {
  entity: ProductImageEntity;
  id: string;
  imageUrl: string | null;
  onSaved?: (imageUrl: string | null) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const { toast } = useToast();
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  const previewSrc = imageUrl
    ? imageUrl.replace(/^\/images\/menu\//, "/api/menu-image/")
    : null;

  async function handleFile(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    try {
      const { imageUrl: url } = await saveProductImage({ entity, id, file });
      onSaved?.(url);
      toast({
        title: "Foto actualizada",
        description: "La imagen se optimizó y guardó.",
      });
      router.refresh();
    } catch (e) {
      toast({
        variant: "destructive",
        title: "No se pudo guardar la foto",
        description: e instanceof Error ? e.message : "Ocurrió un error.",
        duration: 100000,
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleRemove() {
    setBusy(true);
    try {
      await removeProductImage({ entity, id });
      onSaved?.(null);
      toast({ title: "Foto eliminada" });
      router.refresh();
    } catch (e) {
      toast({
        variant: "destructive",
        title: "No se pudo quitar la foto",
        description: e instanceof Error ? e.message : "Ocurrió un error.",
        duration: 100000,
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-1.5">
      <span className="text-xs font-medium text-muted-foreground">
        Foto del producto
      </span>
      <div className="flex items-center gap-3">
        {previewSrc ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={previewSrc}
            alt="Foto del producto"
            className="h-16 w-16 rounded-lg border border-slate-800 object-cover"
          />
        ) : (
          <div className="flex h-16 w-16 items-center justify-center rounded-lg border border-dashed border-slate-700 text-muted-foreground">
            <ImageIcon className="h-5 w-5" />
          </div>
        )}
        <input
          ref={inputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="hidden"
          onChange={(e) => {
            handleFile(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        <div className="flex flex-col gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => inputRef.current?.click()}
          >
            {busy ? "Procesando..." : "Subir foto"}
          </Button>
          {previewSrc && (
            <Button
              variant="destructive"
              size="sm"
              disabled={busy}
              onClick={handleRemove}
            >
              Quitar
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

export interface MenuItemAdminView {
  id: string;
  name: string;
  category: string;
  price: number;
  description: string | null;
  imageUrl: string | null;
  options: { id: string; name: string; price: number }[];
  available: boolean;
  activeDays: string | null;
}

export interface AlitaSauceAdminView {
  id: string;
  name: string;
  available: boolean;
}

/** Clave de la pestaña activa: una sección fija ("almuerzos", "bubas", …) o
 *  una categoría de la tabla Category con el prefijo "cat:". */
type MenuTabKey = string;

/** Prefijo de las pestañas que se generan una por categoría. */
const CATEGORY_TAB_PREFIX = "cat:";

function SubSection({
  title,
  defaultOpen = true,
  children,
}: {
  title: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="overflow-hidden rounded-lg border border-slate-800 bg-card">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 border-b border-slate-800 px-4 py-3 text-left transition-colors hover:bg-slate-900/50"
      >
        <span className="text-base font-semibold text-white">{title}</span>
        <ChevronDown
          className={cn(
            "h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-300",
            open && "rotate-180",
          )}
        />
      </button>
      <div
        className={cn(
          "grid transition-[grid-template-rows] duration-300 ease-in-out",
          open ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
        )}
      >
        <div className="overflow-hidden">
          <div className="p-4">{children}</div>
        </div>
      </div>
    </div>
  );
}

function CategoryToggles({
  selected,
  onChange,
}: {
  selected: FlavorCategoryType[];
  onChange: (next: FlavorCategoryType[]) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {FlavorCategoryList.map((c) => {
        const active = selected.includes(c);
        return (
          <button
            key={c}
            type="button"
            onClick={() =>
              onChange(
                active ? selected.filter((x) => x !== c) : [...selected, c],
              )
            }
            className={
              active
                ? "rounded-full bg-primary px-3 py-1 text-xs font-medium text-primary-foreground"
                : "rounded-full border px-3 py-1 text-xs font-medium text-muted-foreground"
            }
          >
            {FlavorCategoryLabel[c]}
          </button>
        );
      })}
    </div>
  );
}

function PriceMatrixEditor({
  category,
  sizes,
  bobaTypes,
  initialPrices,
}: {
  category: FlavorCategoryType;
  sizes: Size[];
  bobaTypes: BobaType[];
  initialPrices: DrinkPrice[];
}) {
  const [values, setValues] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const s of sizes) {
      for (const b of bobaTypes) {
        const p = initialPrices.find(
          (x) => x.sizeId === s.id && x.bobaTypeId === b.id,
        );
        init[`${s.id}-${b.id}`] = p ? String(p.price) : "";
      }
    }
    return init;
  });
  const { toast } = useToast();

  async function save() {
    try {
      const prices = sizes.flatMap((s) =>
        bobaTypes.map((b) => ({
          sizeId: s.id,
          bobaTypeId: b.id,
          price: Number(values[`${s.id}-${b.id}`]),
        })),
      );
      await saveDrinkPrices({ category, prices });
    } catch (e) {
      toast({
        variant: "destructive",
        title: "Acción Denegada",
        description: e instanceof Error ? e.message : "Ocurrió un error.",
        duration: 100000,
      });
    }
  }

  return (
    <div className="space-y-4">
      {sizes.length === 0 || bobaTypes.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Registra al menos un tamaño y un tipo de boba para cargar la matriz.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className="px-2 py-1 text-left font-medium text-muted-foreground">
                  Vaso / Boba
                </th>
                {bobaTypes.map((b) => (
                  <th
                    key={b.id}
                    className="px-2 py-1 text-left font-medium text-muted-foreground"
                  >
                    {b.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sizes.map((s) => (
                <tr key={s.id}>
                  <td className="px-2 py-1 font-medium">
                    {s.name} · {s.oz} oz
                  </td>
                  {bobaTypes.map((b) => (
                    <td key={b.id} className="px-2 py-1">
                      <Input
                        type="number"
                        min="0"
                        className="h-9 w-24"
                        placeholder="Bs"
                        value={values[`${s.id}-${b.id}`]}
                        onChange={(e) =>
                          setValues({
                            ...values,
                            [`${s.id}-${b.id}`]: e.target.value,
                          })
                        }
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex justify-end">
        <Button
          onClick={save}
          disabled={sizes.length === 0 || bobaTypes.length === 0}
        >
          Guardar matriz
        </Button>
      </div>
    </div>
  );
}

function MenuItemOptionsEditor({
  options,
  onChange,
}: {
  options: { name: string; price: string }[];
  onChange: (next: { name: string; price: string }[]) => void;
}) {
  return (
    <div className="space-y-1.5">
      <p className="text-xs font-medium text-muted-foreground">
        Variantes (Pollo / Res, etc.) — precio propio por variante
      </p>
      {options.map((opt, i) => (
        <div key={i} className="flex gap-2 items-center">
          <Input
            className="max-w-40"
            placeholder="Nombre variante"
            value={opt.name}
            onChange={(e) => {
              const next = [...options];
              next[i] = { ...next[i], name: e.target.value };
              onChange(next);
            }}
          />
          <Input
            className="max-w-24"
            type="number"
            min="1"
            placeholder="Bs"
            value={opt.price}
            onChange={(e) => {
              const next = [...options];
              next[i] = { ...next[i], price: e.target.value };
              onChange(next);
            }}
          />
          <Button
            variant="outline"
            size="icon"
            className="h-8 w-8"
            aria-label="Subir variante"
            disabled={i === 0}
            onClick={() => {
              const next = [...options];
              [next[i - 1], next[i]] = [next[i], next[i - 1]];
              onChange(next);
            }}
          >
            <ArrowUp className="h-4 w-4" />
          </Button>
          <Button
            variant="outline"
            size="icon"
            className="h-8 w-8"
            aria-label="Bajar variante"
            disabled={i === options.length - 1}
            onClick={() => {
              const next = [...options];
              [next[i + 1], next[i]] = [next[i], next[i + 1]];
              onChange(next);
            }}
          >
            <ArrowDown className="h-4 w-4" />
          </Button>
          <Button
            variant="destructive"
            size="icon"
            className="h-8 w-8"
            onClick={() => onChange(options.filter((_, j) => j !== i))}
          >
            ✔
          </Button>
        </div>
      ))}
      <Button
        variant="outline"
        size="sm"
        onClick={() => onChange([...options, { name: "", price: "" }])}
      >
        + Agregar variante
      </Button>
    </div>
  );
}

function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

/**
 * Filtro de visibilidad de una sección del menú.
 *
 * Antes la tabla se ordenaba por `available` para agrupar los disponibles al
 * principio, pero eso movía la fila recién activada al inicio de la lista y
 * obligaba a volver a bajar a buscarla. Ahora el orden siempre es el del
 * servidor y, si hace falta ver solo un grupo, se filtra explícitamente.
 */
type DisponibilidadFiltro = "TODOS" | "DISPONIBLES" | "NO_DISPONIBLES";

const DISPONIBILIDAD_FILTERS: {
  value: DisponibilidadFiltro;
  label: string;
}[] = [
  { value: "TODOS", label: "Todos" },
  { value: "DISPONIBLES", label: "Solo disponibles" },
  { value: "NO_DISPONIBLES", label: "Solo no disponibles" },
];

function matchesDisponibilidad(
  item: { available: boolean },
  filtro: DisponibilidadFiltro,
): boolean {
  if (filtro === "DISPONIBLES") return item.available;
  if (filtro === "NO_DISPONIBLES") return !item.available;
  return true;
}

function previewImageUrl(imageUrl: string | null): string | undefined {
  return imageUrl
    ? imageUrl.replace(/^\/images\/menu\//, "/api/menu-image/")
    : undefined;
}

function ProductThumb({ imageUrl }: { imageUrl: string | null }) {
  const src = previewImageUrl(imageUrl);
  if (!src) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      className="h-8 w-8 shrink-0 rounded-md border border-slate-800 object-cover"
    />
  );
}

function SortableMenuRow({
  item,
  index,
  showCategory,
  categoryName,
  onToggle,
  onEdit,
  onDelete,
  isSuperAdmin,
  draggable,
  showPrice,
}: {
  item: MenuItemAdminView;
  index: number;
  showCategory: boolean;
  categoryName: (key: string) => string;
  onToggle: (item: MenuItemAdminView) => void;
  onEdit: (item: MenuItemAdminView) => void;
  onDelete: (item: MenuItemAdminView) => void;
  isSuperAdmin: boolean;
  draggable: boolean;
  showPrice: boolean;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: item.id, disabled: !draggable });
  const zebra = index % 2 === 1 ? "bg-slate-900/40" : undefined;

  return (
    <tr
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
      }}
      className={cn(
        "border-b border-slate-800/60",
        zebra,
        isDragging && "relative z-10 bg-slate-800/80",
      )}
    >
      <td className="px-4 py-2.5 font-medium">
        <span className="flex items-center gap-2">
          {draggable && (
            <button
              type="button"
              aria-label="Reordenar plato"
              className="cursor-grab touch-none text-slate-500 hover:text-slate-300"
              {...attributes}
              {...listeners}
            >
              <GripVertical className="h-4 w-4" />
            </button>
          )}
          <ProductThumb imageUrl={item.imageUrl} />
          <span>{item.name}</span>
        </span>
      </td>
      <td className="px-4 py-2.5 text-muted-foreground">
        {formatActiveDays(item.activeDays)}
      </td>
      {showCategory && (
        <td className="px-4 py-2.5 text-muted-foreground">
          {categoryName(item.category)}
        </td>
      )}
      {showPrice && (
        <td className="px-4 py-2.5 text-right tabular-nums">
          {item.options.length === 0 ? formatPrice(item.price) : ""}
        </td>
      )}
      <td className="px-4 py-2.5">
        <div className="flex items-center justify-end gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => onToggle(item)}
            className={
              item.available
                ? "border-emerald-500 bg-emerald-500/10 text-emerald-500"
                : undefined
            }
          >
            {item.available ? "Desactivar" : "Activar"}
          </Button>
          <Button
            variant="outline"
            size="icon"
            aria-label="Editar"
            onClick={() => onEdit(item)}
          >
            <Pencil className="h-4 w-4" />
          </Button>
          {isSuperAdmin && (
            <Button
              variant="destructive"
              size="icon"
              aria-label="Eliminar"
              onClick={() => onDelete(item)}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          )}
        </div>
      </td>
    </tr>
  );
}

function MenuSection({
  title,
  items,
  filteredItems,
  disponibles,
  query,
  onQueryChange,
  filtro,
  onFiltroChange,
  openNew,
  newButtonLabel,
  emptyText,
  showCategory,
  categoryName,
  onToggle,
  onEdit,
  onDelete,
  onReorder,
  isSuperAdmin,
}: {
  title: string;
  items: MenuItemAdminView[];
  filteredItems: MenuItemAdminView[];
  disponibles: number;
  query: string;
  onQueryChange: (q: string) => void;
  filtro: DisponibilidadFiltro;
  onFiltroChange: (f: DisponibilidadFiltro) => void;
  openNew: () => void;
  newButtonLabel: string;
  emptyText: string;
  showCategory: boolean;
  categoryName: (key: string) => string;
  onToggle: (item: MenuItemAdminView) => void;
  onEdit: (item: MenuItemAdminView) => void;
  onDelete: (item: MenuItemAdminView) => void;
  onReorder?: (ids: string[]) => void;
  isSuperAdmin: boolean;
}) {
  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const canReorder = Boolean(onReorder) && filtro === "TODOS" && !query.trim();
  const showPrice = items.some((item) => item.options.length === 0);

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id || !onReorder) return;
    const oldIndex = filteredItems.findIndex((item) => item.id === active.id);
    const newIndex = filteredItems.findIndex((item) => item.id === over.id);
    if (oldIndex < 0 || newIndex < 0) return;
    const next = arrayMove(filteredItems, oldIndex, newIndex);
    onReorder(next.map((item) => item.id));
  }

  // Sin acordeón: la pestaña activa ya nombra la sección, así que el título
  // repetido solo ocupaba espacio y obligaba a un clic extra para ver el contenido.
  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3">
          <div className="relative w-full max-w-xs">
            <Input
              value={query}
              onChange={(e) => onQueryChange(e.target.value)}
              placeholder="Buscar plato..."
              className="pl-9"
            />
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            >
              <circle cx="11" cy="11" r="8" />
              <path d="m21 21-4.3-4.3" />
            </svg>
          </div>
          <Button onClick={openNew}>
            <Plus className="h-4 w-4" /> {newButtonLabel}
          </Button>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Badge variant="success">{disponibles} disponibles</Badge>
          <Badge variant="secondary">{items.length} totales</Badge>
          <div
            className="ml-auto flex overflow-hidden rounded-lg border border-slate-800"
            role="group"
            aria-label={`Filtrar por disponibilidad: ${title}`}
          >
            {DISPONIBILIDAD_FILTERS.map((f, i) => (
              <button
                key={f.value}
                type="button"
                onClick={() => onFiltroChange(f.value)}
                aria-pressed={filtro === f.value}
                className={cn(
                  "px-3 py-1 text-xs font-medium transition-colors",
                  i > 0 && "border-l border-slate-800",
                  filtro === f.value
                    ? "bg-slate-700 text-white"
                    : "text-muted-foreground hover:bg-slate-900",
                )}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handleDragEnd}
        >
          <SortableContext
            items={filteredItems.map((item) => item.id)}
            strategy={verticalListSortingStrategy}
          >
            <div className="min-h-0 flex-1 overflow-y-auto rounded-lg border border-slate-800 [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]">
              <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-800 text-left text-xs uppercase tracking-wide text-muted-foreground">
                <th className="sticky top-0 z-20 rounded-tl-lg bg-slate-900 px-4 py-3 font-medium">
                  Nombre
                </th>
                <th className="sticky top-0 z-20 bg-slate-900 px-4 py-3 font-medium">
                  Días activos
                </th>
                {showCategory && (
                  <th className="sticky top-0 z-20 bg-slate-900 px-4 py-3 font-medium">
                    Categoría
                  </th>
                )}
                {showPrice && (
                  <th className="sticky top-0 z-20 bg-slate-900 px-4 py-3 text-right font-medium">
                    Precio
                  </th>
                )}
                <th className="sticky top-0 z-20 rounded-tr-lg bg-slate-900 px-4 py-3 text-right font-medium">
                  Acciones
                </th>
              </tr>
            </thead>
              <tbody>
                {filteredItems.map((item, i) => (
                  <SortableMenuRow
                    key={item.id}
                    item={item}
                    index={i}
                    showCategory={showCategory}
                    categoryName={categoryName}
                    onToggle={onToggle}
                    onEdit={onEdit}
                    onDelete={onDelete}
                    isSuperAdmin={isSuperAdmin}
                    draggable={canReorder}
                    showPrice={showPrice}
                  />
                ))}
                {filteredItems.length === 0 && (
                  <tr>
                    <td
                      colSpan={
                        3 + (showCategory ? 1 : 0) + (showPrice ? 1 : 0)
                      }
                      className="px-4 py-6 text-center text-sm text-muted-foreground"
                    >
                      {items.length === 0
                        ? emptyText
                        : query.trim()
                          ? "No se encontraron platos con ese nombre"
                          : "Ningún plato coincide con el filtro de disponibilidad"}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          </SortableContext>
        </DndContext>
      </div>
  );
}

export function MenuManager({
  currentUserRole,
  sizes,
  flavors,
  bobaTypes,
  toppings,
  drinkPrices,
  menuItems,
  alitaSauces,
  categories,
}: {
  currentUserRole: Role;
  sizes: Size[];
  flavors: Flavor[];
  bobaTypes: BobaType[];
  toppings: Topping[];
  drinkPrices: DrinkPrice[];
  menuItems: MenuItemAdminView[];
  alitaSauces: AlitaSauceAdminView[];
  /** Categorías de la tabla Category (activas o no), con el orden de la barra. */
  categories: CategoryAdminView[];
}) {
  const router = useRouter();
  const isSuperAdmin = currentUserRole === Role.SUPER_ADMIN;
  const [sizeForm, setSizeForm] = useState({ name: "", oz: "" });
  const [flavorForm, setFlavorForm] = useState<{
    name: string;
    categories: FlavorCategoryType[];
  }>({ name: "", categories: [] });
  const [bobaForm, setBobaForm] = useState<{
    name: string;
    kind: BobaKind;
  }>({ name: "", kind: BobaKind.TAPIOCA });
  const [toppingForm, setToppingForm] = useState({ name: "", price: "" });
  const [cartaModal, setCartaModal] = useState<{
    open: boolean;
    editing: MenuItemAdminView | null;
  }>({ open: false, editing: null });
  const [cartaDraft, setCartaDraft] = useState<{
    name: string;
    category: string;
    price: string;
    description: string;
    activeDays: number[];
    options: { name: string; price: string }[];
  }>({
    name: "",
    category: "",
    price: "",
    description: "",
    activeDays: WEEKDAYS.map((d) => d.value),
    options: [],
  });
  // Búsqueda y filtro por categoría: cada pestaña conserva su estado al volver.
  const [itemQueries, setItemQueries] = useState<Record<string, string>>({});
  const [itemFiltros, setItemFiltros] = useState<
    Record<string, DisponibilidadFiltro>
  >({});
  const [almuerzosFiltro, setAlmuerzosFiltro] =
    useState<DisponibilidadFiltro>("TODOS");
  const [almuerzosSort, setAlmuerzosSort] = useState<"name" | "price">("name");
  const [almuerzosSortDir, setAlmuerzosSortDir] = useState<"asc" | "desc">(
    "asc",
  );
  const { toast } = useToast();

  const [editingSize, setEditingSize] = useState<Size | null>(null);
  const [sizeEdit, setSizeEdit] = useState({ name: "", oz: "" });
  const [editingFlavor, setEditingFlavor] = useState<Flavor | null>(null);
  const [flavorEdit, setFlavorEdit] = useState("");
  const [editingBoba, setEditingBoba] = useState<BobaType | null>(null);
  const [bobaEdit, setBobaEdit] = useState<{
    name: string;
    kind: BobaKind;
  }>({ name: "", kind: BobaKind.TAPIOCA });
  const [editingTopping, setEditingTopping] = useState<Topping | null>(null);
  const [toppingEdit, setToppingEdit] = useState({ name: "", price: "" });
  const [almuerzoModal, setAlmuerzoModal] = useState<{
    open: boolean;
    editing: MenuItemAdminView | null;
  }>({ open: false, editing: null });
  const [almuerzoDraft, setAlmuerzoDraft] = useState({
    name: "",
    price: "",
    description: "",
  });
  const [almuerzosQuery, setAlmuerzosQuery] = useState("");
  const [activeTab, setActiveTab] = useState<MenuTabKey>("almuerzos");
  const [salsaForm, setSalsaForm] = useState({ name: "" });
  const [editingSalsa, setEditingSalsa] = useState<AlitaSauceAdminView | null>(
    null,
  );
  const [salsaEdit, setSalsaEdit] = useState({ name: "" });

  // Orden estable: la lista conserva el `orderBy` del servidor
  // (`category asc, sortOrder asc, name asc`). Ordenar por `available` movía
  // la fila recién activada al principio de la tabla y obligaba a bajar a
  // buscarla. Para revisar solo un grupo se usa el filtro de disponibilidad.
  const categoryNameByIdx = new Map(categories.map((c) => [c.key, c.name]));
  const almuerzos = menuItems.filter((i) => i.category === "ALMUERZO");

  // Una pestaña por categoría de la tabla Category, salvo ALMUERZO (tiene la
  // suya) y BUBAS (se administra en su pestaña específica). Así cada categoría
  // nueva aparece sola y sus productos no se mezclan con los de otras.
  const menuTabs: { key: MenuTabKey; label: string }[] = [
    { key: "almuerzos", label: "Almuerzos" },
    ...categories
      .filter((c) => c.key !== "ALMUERZO" && c.key !== "BUBAS")
      .map((c) => ({ key: `${CATEGORY_TAB_PREFIX}${c.key}`, label: c.name })),
    { key: "bubas", label: "Bubas" },
    { key: "salsas", label: "Salsas Alitas" },
    { key: "estaciones", label: "Estaciones" },
    { key: "categorias", label: "Categorías" },
  ];
  const activeCategory = activeTab.startsWith(CATEGORY_TAB_PREFIX)
    ? activeTab.slice(CATEGORY_TAB_PREFIX.length)
    : null;
  const categoryItems = activeCategory
    ? menuItems.filter((i) => i.category === activeCategory)
    : [];
  const categoryDisponibles = categoryItems.filter((i) => i.available).length;
  const activeCategoryQuery = activeCategory
    ? (itemQueries[activeCategory] ?? "")
    : "";
  const activeCategoryFiltro: DisponibilidadFiltro = activeCategory
    ? (itemFiltros[activeCategory] ?? "TODOS")
    : "TODOS";
  const filteredCategoryItems = categoryItems
    .filter((i) => matchesDisponibilidad(i, activeCategoryFiltro))
    .filter((i) =>
      activeCategoryQuery
        ? normalize(i.name).includes(normalize(activeCategoryQuery))
        : true,
    );

  const activeOptions = categories.filter(
    (c) => c.isActive && c.key !== "ALMUERZO",
  );
  const almuerzosDisponibles = almuerzos.filter((i) => i.available).length;
  const filteredAlmuerzos = almuerzos
    .filter((i) => matchesDisponibilidad(i, almuerzosFiltro))
    .filter((i) =>
      almuerzosQuery
        ? normalize(i.name).includes(normalize(almuerzosQuery))
        : true,
    )
    .sort((a, b) => {
      const cmp =
        almuerzosSort === "price"
          ? a.price - b.price
          : a.name.localeCompare(b.name, "es");
      const signed = almuerzosSortDir === "asc" ? cmp : -cmp;
      return signed !== 0 ? signed : a.name.localeCompare(b.name, "es");
    });

  function run(action: () => Promise<void>) {
    action().catch((e) => {
      toast({
        variant: "destructive",
        title: "Acción Denegada",
        description: e instanceof Error ? e.message : "Ocurrió un error.",
        duration: 100000,
      });
    });
  }

  function confirmDelete(action: () => Promise<void>) {
    if (
      window.confirm(
        "¿Estás seguro de eliminar este elemento? Esta acción no se puede deshacer.",
      )
    ) {
      run(action);
    }
  }

  function openNewAlmuerzo() {
    setAlmuerzoDraft({ name: "", price: "", description: "" });
    setAlmuerzoModal({ open: true, editing: null });
  }

  function openEditAlmuerzo(item: MenuItemAdminView) {
    setAlmuerzoDraft({
      name: item.name,
      price: String(item.price),
      description: item.description ?? "",
    });
    setAlmuerzoModal({ open: true, editing: item });
  }

  function saveAlmuerzo() {
    const name = almuerzoDraft.name.trim();
    const price = Number(almuerzoDraft.price);
    if (!name || !price || price <= 0) {
      toast({
        variant: "destructive",
        title: "Datos incompletos",
        description: "Nombre y precio son obligatorios.",
      });
      return;
    }
    const editing = almuerzoModal.editing;
    if (editing) {
      run(() =>
        updateMenuItem(editing.id, {
          name,
          category: "ALMUERZO",
          price: Math.trunc(price),
          available: editing.available,
          description: almuerzoDraft.description.trim() || null,
          options: [],
        }).then(() => setAlmuerzoModal({ open: false, editing: null })),
      );
    } else {
      run(() =>
        createMenuItem({
          name,
          category: "ALMUERZO",
          price: Math.trunc(price),
          description: almuerzoDraft.description.trim(),
          options: [],
        }).then(() => setAlmuerzoModal({ open: false, editing: null })),
      );
    }
  }

  function openNewCarta(category: string) {
    setCartaDraft({
      name: "",
      category,
      price: "",
      description: "",
      activeDays: WEEKDAYS.map((d) => d.value),
      options: [],
    });
    setCartaModal({ open: true, editing: null });
  }

  function openEditCarta(item: MenuItemAdminView) {
    const activeDays = parseActiveDays(item.activeDays);
    setCartaDraft({
      name: item.name,
      category: item.category,
      price: String(item.price),
      description: item.description ?? "",
      activeDays:
        activeDays.length > 0 ? activeDays : WEEKDAYS.map((d) => d.value),
      options: item.options.map((o) => ({
        name: o.name,
        price: String(o.price),
      })),
    });
    setCartaModal({ open: true, editing: item });
  }

  function saveCarta() {
    const name = cartaDraft.name.trim();
    const options = cartaDraft.options
      .filter((o) => o.name.trim() && Number(o.price) > 0)
      .map((o) => ({ name: o.name.trim(), price: Math.trunc(Number(o.price)) }));
    const price = options.length > 0 ? options[0].price : Number(cartaDraft.price);
    if (!name || !price || price <= 0) {
      toast({
        variant: "destructive",
        title: "Datos incompletos",
        description:
          options.length > 0
            ? "Nombre y al menos una variante con precio son obligatorios."
            : "Nombre y precio son obligatorios.",
      });
      return;
    }
    const editing = cartaModal.editing;
    const payload = {
      name,
      category: cartaDraft.category,
      price: Math.trunc(price),
      description: cartaDraft.description.trim() || null,
      activeDays: cartaDraft.activeDays,
      options,
    };
    if (editing) {
      run(() =>
        updateMenuItem(editing.id, {
          ...payload,
          available: editing.available,
        }).then(() => setCartaModal({ open: false, editing: null })),
      );
    } else {
      run(() =>
        createMenuItem(payload).then(() =>
          setCartaModal({ open: false, editing: null }),
        ),
      );
    }
  }

  function toggleAvailable(item: MenuItemAdminView) {
    run(() =>
      updateMenuItem(item.id, {
        name: item.name,
        category: item.category,
        price: item.price,
        available: !item.available,
        description: item.description,
        options: item.options.map((o) => ({
          name: o.name,
          price: o.price,
        })),
      }),
    );
  }

  function reorderItems(category: CategoryKey, ids: string[]) {
    run(() => reorderMenuItems(category, ids).then(() => router.refresh()));
  }

  function openSizeEdit(size: Size) {
    setEditingSize(size);
    setSizeEdit({ name: size.name, oz: String(size.oz) });
  }

  function openFlavorEdit(flavor: Flavor) {
    setEditingFlavor(flavor);
    setFlavorEdit(flavor.name);
  }

  function openBobaEdit(boba: BobaType) {
    setEditingBoba(boba);
    setBobaEdit({ name: boba.name, kind: boba.kind });
  }

  function openToppingEdit(topping: Topping) {
    setEditingTopping(topping);
    setToppingEdit({ name: topping.name, price: String(topping.price) });
  }

  function openSalsaEdit(salsa: AlitaSauceAdminView) {
    setEditingSalsa(salsa);
    setSalsaEdit({ name: salsa.name });
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Barra de tabs: muestra una sección a la vez */}
      <div className="flex shrink-0 flex-wrap gap-1 border-b border-slate-800">
        {menuTabs.map((tab) => {
          const active = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={cn(
                "-mb-px rounded-t-lg border-b-2 px-4 py-2 text-sm font-semibold transition-colors",
                active
                  ? "border-primary bg-slate-900 text-white"
                  : "border-transparent text-muted-foreground hover:text-white",
              )}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Contenido de la pestaña activa. Las pestañas con tabla tienen su
          propio wrapper scrolleable; aquí solo cae el scroll de Bubas/Salsas. */}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]">
      {activeTab === "almuerzos" && (
        <div className="flex h-full min-h-0 flex-col gap-4">
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-3">
            <div className="relative w-full max-w-xs">
              <Input
                value={almuerzosQuery}
                onChange={(e) => setAlmuerzosQuery(e.target.value)}
                placeholder="Buscar plato..."
                className="pl-9"
              />
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              >
                <circle cx="11" cy="11" r="8" />
                <path d="m21 21-4.3-4.3" />
              </svg>
            </div>
            <Button onClick={openNewAlmuerzo}>
              <Plus className="h-4 w-4" /> Nuevo Almuerzo
            </Button>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Badge variant="success">{almuerzosDisponibles} disponibles</Badge>
            <Badge variant="secondary">
              {almuerzos.length} totales
            </Badge>
            <div className="ml-auto flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1.5">
                <span className="text-xs text-muted-foreground">Ordenar:</span>
                <div
                  className="flex overflow-hidden rounded-lg border border-slate-800"
                  role="group"
                  aria-label="Ordenar almuerzos"
                >
                  {(
                    [
                      { key: "name", label: "Nombre" },
                      { key: "price", label: "Precio" },
                    ] as const
                  ).map((s, i) => {
                    const active = almuerzosSort === s.key;
                    return (
                      <button
                        key={s.key}
                        type="button"
                        onClick={() => {
                          if (active) {
                            setAlmuerzosSortDir((d) =>
                              d === "asc" ? "desc" : "asc",
                            );
                          } else {
                            setAlmuerzosSort(s.key);
                            setAlmuerzosSortDir("asc");
                          }
                        }}
                        aria-pressed={active}
                        title={
                          active && almuerzosSortDir === "desc"
                            ? `${s.label} (descendente)`
                            : `${s.label} (ascendente)`
                        }
                        className={cn(
                          "flex items-center gap-1 px-3 py-1 text-xs font-medium transition-colors",
                          i > 0 && "border-l border-slate-800",
                          active
                            ? "bg-slate-700 text-white"
                            : "text-muted-foreground hover:bg-slate-900",
                        )}
                      >
                        {s.label}
                        {active &&
                          (almuerzosSortDir === "asc" ? (
                            <ArrowUp className="h-3 w-3" />
                          ) : (
                            <ArrowDown className="h-3 w-3" />
                          ))}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div
                className="flex overflow-hidden rounded-lg border border-slate-800"
                role="group"
                aria-label="Filtrar almuerzos por disponibilidad"
              >
                {DISPONIBILIDAD_FILTERS.map((f, i) => (
                  <button
                    key={f.value}
                    type="button"
                    onClick={() => setAlmuerzosFiltro(f.value)}
                    aria-pressed={almuerzosFiltro === f.value}
                    className={cn(
                      "px-3 py-1 text-xs font-medium transition-colors",
                      i > 0 && "border-l border-slate-800",
                      almuerzosFiltro === f.value
                        ? "bg-slate-700 text-white"
                        : "text-muted-foreground hover:bg-slate-900",
                    )}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto rounded-lg border border-slate-800 [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-800 text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <th className="sticky top-0 z-20 rounded-tl-lg bg-slate-900 px-4 py-3 font-medium">
                    Nombre
                  </th>
                  <th className="sticky top-0 z-20 bg-slate-900 px-4 py-3 text-right font-medium">
                    Precio
                  </th>
                  <th className="sticky top-0 z-20 rounded-tr-lg bg-slate-900 px-4 py-3 text-right font-medium">
                    Acciones
                  </th>
                </tr>
              </thead>
              <tbody>
                {filteredAlmuerzos.map((item, i) => {
                  const isAvailable = item.available;
                  const zebra = i % 2 === 1 ? "bg-slate-900/40" : undefined;
                  return (
                    <tr
                      key={item.id}
                      className={cn("border-b border-slate-800/60", zebra)}
                    >
                      <td className="px-4 py-2.5 font-medium">
                        <span className="flex items-center gap-2">
                          <ProductThumb imageUrl={item.imageUrl} />
                          {item.name}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums">
                        {formatPrice(item.price)}
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="flex items-center justify-end gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              run(() =>
                                setMenuItemMenuDelDia(item.id, !isAvailable),
                              )
                            }
                            className={
                              isAvailable
                                ? "border-emerald-500 bg-emerald-500/10 text-emerald-500"
                                : undefined
                            }
                          >
                            {isAvailable ? "Desactivar" : "Activar"}
                          </Button>
                          <Button
                            variant="outline"
                            size="icon"
                            aria-label="Editar"
                            onClick={() => openEditAlmuerzo(item)}
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
                          {isSuperAdmin && (
                            <Button
                              variant="destructive"
                              size="icon"
                              aria-label="Eliminar"
                              onClick={() =>
                                confirmDelete(() => deleteMenuItem(item.id))
                              }
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {filteredAlmuerzos.length === 0 && (
                  <tr>
                    <td
                      colSpan={3}
                      className="px-4 py-6 text-center text-sm text-muted-foreground"
                    >
                      {almuerzos.length === 0
                        ? "No hay almuerzos registrados."
                        : almuerzosQuery.trim()
                          ? "No se encontraron platos con ese nombre"
                          : "Ningún almuerzo coincide con el filtro de disponibilidad"}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeCategory && (
        <MenuSection
          title={categoryNameByIdx.get(activeCategory) ?? activeCategory}
          items={categoryItems}
          filteredItems={filteredCategoryItems}
          disponibles={categoryDisponibles}
          query={activeCategoryQuery}
          onQueryChange={(q) =>
            setItemQueries((prev) => ({ ...prev, [activeCategory]: q }))
          }
          filtro={activeCategoryFiltro}
          onFiltroChange={(f) =>
            setItemFiltros((prev) => ({ ...prev, [activeCategory]: f }))
          }
          openNew={() => openNewCarta(activeCategory)}
          newButtonLabel="Nuevo Producto"
          emptyText="No hay productos en esta categoría."
          showCategory={false}
          categoryName={(key) => categoryNameByIdx.get(key) ?? key}
          onToggle={toggleAvailable}
          onEdit={openEditCarta}
          onDelete={(item) => confirmDelete(() => deleteMenuItem(item.id))}
          onReorder={(ids) => reorderItems(activeCategory, ids)}
          isSuperAdmin={isSuperAdmin}
        />
      )}

      {activeTab === "bubas" && (
        <div className="space-y-4">
          <SubSection title="Tamaños de vaso">
            <div className="space-y-4">
              <div className="flex flex-wrap gap-2">
                <Input
                  className="max-w-40"
                  placeholder="Nombre"
                  value={sizeForm.name}
                  onChange={(e) =>
                    setSizeForm({ ...sizeForm, name: e.target.value })
                  }
                />
                <Input
                  className="max-w-28"
                  type="number"
                  min="0"
                  placeholder="Onzas"
                  value={sizeForm.oz}
                  onChange={(e) =>
                    setSizeForm({ ...sizeForm, oz: e.target.value })
                  }
                />
                <Button
                  onClick={() =>
                    run(() =>
                      createSize({
                        name: sizeForm.name,
                        oz: Number(sizeForm.oz),
                      }),
                    )
                  }
                >
                  <Plus className="h-4 w-4" /> Agregar
                </Button>
              </div>

              <div className="space-y-2">
                {sizes.map((size) => (
                  <div
                    key={size.id}
                    className="flex items-center justify-between gap-3 rounded-lg border p-3"
                  >
                    <div className="flex items-center gap-2">
                      <ProductThumb imageUrl={size.imageUrl} />
                      <div>
                        <div className="font-medium">{size.name}</div>
                        <div className="text-sm text-muted-foreground">
                          {size.oz} oz
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge variant={size.available ? "success" : "secondary"}>
                        {size.available ? "Disponible" : "No disponible"}
                      </Badge>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          run(() =>
                            updateSize(size.id, {
                              name: size.name,
                              oz: size.oz,
                              available: !size.available,
                            }),
                          )
                        }
                      >
                        {size.available ? "Desactivar" : "Activar"}
                      </Button>
                      <Button
                        variant="outline"
                        size="icon"
                        aria-label="Editar"
                        onClick={() => openSizeEdit(size)}
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="destructive"
                        size="icon"
                        aria-label="Eliminar"
                        onClick={() => confirmDelete(() => deleteSize(size.id))}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                ))}
                {sizes.length === 0 && (
                  <p className="text-sm text-muted-foreground">
                    No hay tamaños registrados.
                  </p>
                )}
              </div>
            </div>
          </SubSection>

          <SubSection title="Sabores">
            <div className="space-y-4">
              <div className="space-y-2">
                <div className="flex flex-wrap gap-2">
                  <Input
                    className="max-w-44"
                    placeholder="Nombre"
                    value={flavorForm.name}
                    onChange={(e) =>
                      setFlavorForm({ ...flavorForm, name: e.target.value })
                    }
                  />
                  <Button
                    onClick={() =>
                      run(() =>
                        createFlavor({
                          name: flavorForm.name,
                          categories: flavorForm.categories,
                        }),
                      )
                    }
                  >
                    <Plus className="h-4 w-4" /> Agregar
                  </Button>
                </div>
                <CategoryToggles
                  selected={flavorForm.categories}
                  onChange={(categories) =>
                    setFlavorForm({ ...flavorForm, categories })
                  }
                />
              </div>

              <div className="space-y-2">
                {flavors.map((flavor) => (
                  <div
                    key={flavor.id}
                    className="flex items-center justify-between gap-3 rounded-lg border p-3"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <ProductThumb imageUrl={flavor.imageUrl} />
                      <span className="font-medium">{flavor.name}</span>
                      <CategoryToggles
                        selected={flavor.categories}
                        onChange={(categories) =>
                          run(() =>
                            updateFlavor(flavor.id, {
                              name: flavor.name,
                              categories,
                              available: flavor.available,
                            }),
                          )
                        }
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge
                        variant={flavor.available ? "success" : "secondary"}
                      >
                        {flavor.available ? "Disponible" : "No disponible"}
                      </Badge>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          run(() =>
                            updateFlavor(flavor.id, {
                              name: flavor.name,
                              categories: flavor.categories,
                              available: !flavor.available,
                            }),
                          )
                        }
                      >
                        {flavor.available ? "Desactivar" : "Activar"}
                      </Button>
                      <Button
                        variant="outline"
                        size="icon"
                        aria-label="Editar"
                        onClick={() => openFlavorEdit(flavor)}
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="destructive"
                        size="icon"
                        aria-label="Eliminar"
                        onClick={() =>
                          confirmDelete(() => deleteFlavor(flavor.id))
                        }
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                ))}
                {flavors.length === 0 && (
                  <p className="text-sm text-muted-foreground">
                    No hay sabores registrados.
                  </p>
                )}
              </div>
            </div>
          </SubSection>

          <SubSection title="Tipos de boba">
            <div className="space-y-4">
              <div className="flex flex-wrap gap-2">
                <Input
                  className="max-w-48"
                  placeholder="Nombre"
                  value={bobaForm.name}
                  onChange={(e) =>
                    setBobaForm({ ...bobaForm, name: e.target.value })
                  }
                />
                <Select
                  value={bobaForm.kind}
                  onValueChange={(v) =>
                    setBobaForm({ ...bobaForm, kind: v as BobaKind })
                  }
                >
                  <SelectTrigger className="w-36">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.values(BobaKind).map((k) => (
                      <SelectItem key={k} value={k}>
                        {BobaKindLabel[k]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  onClick={() =>
                    run(() =>
                      createBoba({ name: bobaForm.name, kind: bobaForm.kind }),
                    )
                  }
                >
                  <Plus className="h-4 w-4" /> Agregar
                </Button>
              </div>

              <div className="space-y-2">
                {bobaTypes.map((boba) => (
                  <div
                    key={boba.id}
                    className="flex items-center justify-between gap-3 rounded-lg border p-3"
                  >
                    <div className="flex items-center gap-2">
                      <ProductThumb imageUrl={boba.imageUrl} />
                      <div>
                        <div className="font-medium">{boba.name}</div>
                        <div className="text-sm text-muted-foreground">
                          {BobaKindLabel[boba.kind]}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge variant={boba.available ? "success" : "secondary"}>
                        {boba.available ? "Disponible" : "No disponible"}
                      </Badge>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          run(() =>
                            updateBoba(boba.id, {
                              name: boba.name,
                              kind: boba.kind,
                              available: !boba.available,
                            }),
                          )
                        }
                      >
                        {boba.available ? "Desactivar" : "Activar"}
                      </Button>
                      <Button
                        variant="outline"
                        size="icon"
                        aria-label="Editar"
                        onClick={() => openBobaEdit(boba)}
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="destructive"
                        size="icon"
                        aria-label="Eliminar"
                        onClick={() => confirmDelete(() => deleteBoba(boba.id))}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                ))}
                {bobaTypes.length === 0 && (
                  <p className="text-sm text-muted-foreground">
                    No hay tipos de boba registrados.
                  </p>
                )}
              </div>
            </div>
          </SubSection>

          <SubSection title="Toppings">
            <div className="space-y-4">
              <div className="flex flex-wrap gap-2">
                <Input
                  className="max-w-48"
                  placeholder="Nombre"
                  value={toppingForm.name}
                  onChange={(e) =>
                    setToppingForm({ ...toppingForm, name: e.target.value })
                  }
                />
                <Input
                  className="max-w-28"
                  type="number"
                  min="0"
                  placeholder="Precio (Bs)"
                  value={toppingForm.price}
                  onChange={(e) =>
                    setToppingForm({ ...toppingForm, price: e.target.value })
                  }
                />
                <Button
                  onClick={() =>
                    run(() =>
                      createTopping({
                        name: toppingForm.name,
                        price: Number(toppingForm.price),
                      }),
                    )
                  }
                >
                  <Plus className="h-4 w-4" /> Agregar
                </Button>
              </div>

              <div className="space-y-2">
                {toppings.map((topping) => (
                  <div
                    key={topping.id}
                    className="flex items-center justify-between gap-3 rounded-lg border p-3"
                  >
                    <div className="flex items-center gap-2">
                      <ProductThumb imageUrl={topping.imageUrl} />
                      <div>
                        <div className="font-medium">{topping.name}</div>
                        <div className="text-sm text-muted-foreground">
                          {formatPrice(topping.price)}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge
                        variant={topping.available ? "success" : "secondary"}
                      >
                        {topping.available ? "Disponible" : "No disponible"}
                      </Badge>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          run(() =>
                            updateTopping(topping.id, {
                              name: topping.name,
                              price: topping.price,
                              available: !topping.available,
                            }),
                          )
                        }
                      >
                        {topping.available ? "Desactivar" : "Activar"}
                      </Button>
                      <Button
                        variant="outline"
                        size="icon"
                        aria-label="Editar"
                        onClick={() => openToppingEdit(topping)}
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="destructive"
                        size="icon"
                        aria-label="Eliminar"
                        onClick={() =>
                          confirmDelete(() => deleteTopping(topping.id))
                        }
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                ))}
                {toppings.length === 0 && (
                  <p className="text-sm text-muted-foreground">
                    No hay toppings registrados.
                  </p>
                )}
              </div>
            </div>
          </SubSection>

          {FlavorCategoryList.map((category) => (
            <SubSection
              key={category}
              title={`Matriz de precios · ${FlavorCategoryLabel[category]}`}
            >
              <PriceMatrixEditor
                category={category}
                sizes={sizes}
                bobaTypes={bobaTypes}
                initialPrices={drinkPrices.filter((p) => p.category === category)}
              />
            </SubSection>
          ))}
        </div>
      )}

      {activeTab === "salsas" && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <Input
              className="max-w-64"
              placeholder="Nombre de la salsa"
              value={salsaForm.name}
              onChange={(e) =>
                setSalsaForm({ ...salsaForm, name: e.target.value })
              }
            />
            <Button
              onClick={() =>
                run(() =>
                  createAlitaSauce({ name: salsaForm.name }).then(() =>
                    setSalsaForm({ name: "" }),
                  ),
                )
              }
            >
              <Plus className="h-4 w-4" /> Agregar salsa
            </Button>
          </div>

              <div className="flex items-center gap-2">
              <Badge variant="success">
                {alitaSauces.filter((s) => s.available).length} disponibles
              </Badge>
              <Badge variant="secondary">{alitaSauces.length} totales</Badge>
              </div>

              <div className="space-y-2">
              {alitaSauces.map((sauce) => (
                <div
                  key={sauce.id}
                  className="flex items-center justify-between gap-3 rounded-lg border p-3"
                >
                  <div className="font-medium">{sauce.name}</div>
                  <div className="flex items-center gap-2">
                    <Badge variant={sauce.available ? "success" : "secondary"}>
                      {sauce.available ? "Disponible" : "No disponible"}
                    </Badge>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        run(() =>
                          updateAlitaSauce(sauce.id, {
                            name: sauce.name,
                            available: !sauce.available,
                          }),
                        )
                      }
                    >
                      {sauce.available ? "Desactivar" : "Activar"}
                    </Button>
                    <Button
                      variant="outline"
                      size="icon"
                      aria-label="Editar"
                      onClick={() => openSalsaEdit(sauce)}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                    {isSuperAdmin && (
                      <Button
                        variant="destructive"
                        size="icon"
                        aria-label="Eliminar"
                        onClick={() =>
                          confirmDelete(() => deleteAlitaSauce(sauce.id))
                        }
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                </div>
              ))}
              {alitaSauces.length === 0 && (
                <p className="text-sm text-muted-foreground">
                  No hay salsas registradas. Agrega las que ofrecerás para las
                  Alitas Mixtas.
                </p>
              )}
              </div>
        </div>
      )}

      {activeTab === "estaciones" && (
        <StationsPanel categories={categories} />
      )}

      {activeTab === "categorias" && <CategoriesPanel categories={categories} />}
      </div>

      <Dialog
        open={editingSize !== null}
        onOpenChange={(o) => {
          if (!o) setEditingSize(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Editar tamaño</DialogTitle>
            <DialogDescription>
              Actualiza el nombre y la medida del vaso.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            {editingSize && (
              <ProductImageField
                entity="size"
                id={editingSize.id}
                imageUrl={editingSize.imageUrl}
                onSaved={(imageUrl) =>
                  setEditingSize((s) => (s ? { ...s, imageUrl } : s))
                }
              />
            )}
            <Input
              placeholder="Nombre"
              value={sizeEdit.name}
              onChange={(e) => setSizeEdit({ ...sizeEdit, name: e.target.value })}
            />
            <Input
              type="number"
              min="0"
              placeholder="Onzas"
              value={sizeEdit.oz}
              onChange={(e) => setSizeEdit({ ...sizeEdit, oz: e.target.value })}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditingSize(null)}>
              Cancelar
            </Button>
            <Button
              onClick={() =>
                editingSize &&
                run(() =>
                  updateSize(editingSize.id, {
                    name: sizeEdit.name,
                    oz: Number(sizeEdit.oz),
                    available: editingSize.available,
                  }).then(() => setEditingSize(null)),
                )
              }
            >
              Guardar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={editingFlavor !== null}
        onOpenChange={(o) => {
          if (!o) setEditingFlavor(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Editar sabor</DialogTitle>
            <DialogDescription>
              Actualiza el nombre del sabor.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            {editingFlavor && (
              <ProductImageField
                entity="flavor"
                id={editingFlavor.id}
                imageUrl={editingFlavor.imageUrl}
                onSaved={(imageUrl) =>
                  setEditingFlavor((f) => (f ? { ...f, imageUrl } : f))
                }
              />
            )}
            <Input
              placeholder="Nombre"
              value={flavorEdit}
              onChange={(e) => setFlavorEdit(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditingFlavor(null)}>
              Cancelar
            </Button>
            <Button
              onClick={() =>
                editingFlavor &&
                run(() =>
                  updateFlavor(editingFlavor.id, {
                    name: flavorEdit,
                    categories: editingFlavor.categories,
                    available: editingFlavor.available,
                  }).then(() => setEditingFlavor(null)),
                )
              }
            >
              Guardar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={editingBoba !== null}
        onOpenChange={(o) => {
          if (!o) setEditingBoba(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Editar tipo de boba</DialogTitle>
            <DialogDescription>
              Actualiza el nombre y el tipo de boba.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            {editingBoba && (
              <ProductImageField
                entity="bobaType"
                id={editingBoba.id}
                imageUrl={editingBoba.imageUrl}
                onSaved={(imageUrl) =>
                  setEditingBoba((b) => (b ? { ...b, imageUrl } : b))
                }
              />
            )}
            <Input
              placeholder="Nombre"
              value={bobaEdit.name}
              onChange={(e) => setBobaEdit({ ...bobaEdit, name: e.target.value })}
            />
            <Select
              value={bobaEdit.kind}
              onValueChange={(v) =>
                setBobaEdit({ ...bobaEdit, kind: v as BobaKind })
              }
            >
              <SelectTrigger className="w-36">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.values(BobaKind).map((k) => (
                  <SelectItem key={k} value={k}>
                    {BobaKindLabel[k]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditingBoba(null)}>
              Cancelar
            </Button>
            <Button
              onClick={() =>
                editingBoba &&
                run(() =>
                  updateBoba(editingBoba.id, {
                    name: bobaEdit.name,
                    kind: bobaEdit.kind,
                    available: editingBoba.available,
                  }).then(() => setEditingBoba(null)),
                )
              }
            >
              Guardar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={editingTopping !== null}
        onOpenChange={(o) => {
          if (!o) setEditingTopping(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Editar topping</DialogTitle>
            <DialogDescription>
              Actualiza el nombre y el precio del topping.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            {editingTopping && (
              <ProductImageField
                entity="topping"
                id={editingTopping.id}
                imageUrl={editingTopping.imageUrl}
                onSaved={(imageUrl) =>
                  setEditingTopping((t) => (t ? { ...t, imageUrl } : t))
                }
              />
            )}
            <Input
              placeholder="Nombre"
              value={toppingEdit.name}
              onChange={(e) =>
                setToppingEdit({ ...toppingEdit, name: e.target.value })
              }
            />
            <Input
              type="number"
              min="0"
              placeholder="Precio (Bs)"
              value={toppingEdit.price}
              onChange={(e) =>
                setToppingEdit({ ...toppingEdit, price: e.target.value })
              }
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditingTopping(null)}>
              Cancelar
            </Button>
            <Button
              onClick={() =>
                editingTopping &&
                run(() =>
                  updateTopping(editingTopping.id, {
                    name: toppingEdit.name,
                    price: Number(toppingEdit.price),
                    available: editingTopping.available,
                  }).then(() => setEditingTopping(null)),
                )
              }
            >
              Guardar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={almuerzoModal.open}
        onOpenChange={(o) => {
          if (!o) setAlmuerzoModal({ open: false, editing: null });
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {almuerzoModal.editing ? "Editar almuerzo" : "Nuevo almuerzo"}
            </DialogTitle>
            <DialogDescription>
              {almuerzoModal.editing
                ? "Actualiza la información del plato."
                : "Registra un nuevo plato del Menú del Día."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            {almuerzoModal.editing && (
              <ProductImageField
                entity="menuItem"
                id={almuerzoModal.editing.id}
                imageUrl={almuerzoModal.editing.imageUrl}
                onSaved={(imageUrl) =>
                  setAlmuerzoModal((m) =>
                    m.editing
                      ? { ...m, editing: { ...m.editing, imageUrl } }
                      : m,
                  )
                }
              />
            )}
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">
                Nombre
              </label>
              <Input
                placeholder="Nombre del almuerzo"
                value={almuerzoDraft.name}
                onChange={(e) =>
                  setAlmuerzoDraft({ ...almuerzoDraft, name: e.target.value })
                }
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">
                Precio (Bs)
              </label>
              <Input
                type="number"
                min="1"
                placeholder="Precio"
                value={almuerzoDraft.price}
                onChange={(e) =>
                  setAlmuerzoDraft({ ...almuerzoDraft, price: e.target.value })
                }
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">
                Descripción (opcional)
              </label>
              <Input
                placeholder="Descripción"
                value={almuerzoDraft.description}
                onChange={(e) =>
                  setAlmuerzoDraft({
                    ...almuerzoDraft,
                    description: e.target.value,
                  })
                }
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setAlmuerzoModal({ open: false, editing: null })}
            >
              Cancelar
            </Button>
            <Button onClick={saveAlmuerzo}>
              {almuerzoModal.editing ? "Guardar" : "Registrar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={cartaModal.open}
        onOpenChange={(o) => {
          if (!o) setCartaModal({ open: false, editing: null });
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {cartaModal.editing ? "Editar producto" : "Nuevo producto"}
            </DialogTitle>
            <DialogDescription>
              {cartaModal.editing
                ? "Actualiza la información del producto del menú."
                : "Registra un nuevo producto del menú."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            {cartaModal.editing && (
              <ProductImageField
                entity="menuItem"
                id={cartaModal.editing.id}
                imageUrl={cartaModal.editing.imageUrl}
                onSaved={(imageUrl) =>
                  setCartaModal((m) =>
                    m.editing ? { ...m, editing: { ...m.editing, imageUrl } } : m,
                  )
                }
              />
            )}
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">
                Nombre
              </label>
              <Input
                placeholder="Nombre del plato"
                value={cartaDraft.name}
                onChange={(e) =>
                  setCartaDraft({ ...cartaDraft, name: e.target.value })
                }
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">
                Categoría
              </label>
              <Select
                value={cartaDraft.category}
                onValueChange={(v) => setCartaDraft({ ...cartaDraft, category: v })}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(cartaDraft.category &&
                  !activeOptions.some((c) => c.key === cartaDraft.category)
                    ? [cartaDraft.category]
                    : []
                  ).concat(activeOptions.map((c) => c.key))
                    .map((c) => (
                      <SelectItem key={c} value={c}>
                        {categoryNameByIdx.get(c) ?? c}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
            {cartaDraft.options.length === 0 && (
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-muted-foreground">
                  Precio (Bs)
                </label>
                <Input
                  type="number"
                  min="1"
                  placeholder="Precio"
                  value={cartaDraft.price}
                  onChange={(e) =>
                    setCartaDraft({ ...cartaDraft, price: e.target.value })
                  }
                />
              </div>
            )}
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">
                Descripción (opcional)
              </label>
              <Input
                placeholder="Descripción"
                value={cartaDraft.description}
                onChange={(e) =>
                  setCartaDraft({
                    ...cartaDraft,
                    description: e.target.value,
                  })
                }
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">
                Días en que se ofrece
              </label>
              <div className="grid grid-cols-7 gap-1.5">
                {WEEKDAYS.map((day) => {
                  const on = cartaDraft.activeDays.includes(day.value);
                  return (
                    <button
                      key={day.value}
                      type="button"
                      title={day.label}
                      aria-pressed={on}
                      onClick={() => {
                        if (on && cartaDraft.activeDays.length === 1) return;
                        setCartaDraft({
                          ...cartaDraft,
                          activeDays: on
                            ? cartaDraft.activeDays.filter(
                                (value) => value !== day.value,
                              )
                            : [...cartaDraft.activeDays, day.value].sort(
                                (a, b) => a - b,
                              ),
                        });
                      }}
                      className={cn(
                        "h-9 rounded-lg border text-sm font-bold transition-colors",
                        on
                          ? "border-amber-500 bg-amber-500/15 text-amber-300"
                          : "border-slate-700 bg-slate-900 text-slate-500 hover:border-slate-500",
                      )}
                    >
                      {day.short}
                    </button>
                  );
                })}
              </div>
              <p className="text-xs text-muted-foreground">
                {cartaDraft.activeDays.length === WEEKDAYS.length
                  ? "Todos los días"
                  : formatActiveDays(cartaDraft.activeDays.join(","))}
              </p>
            </div>
            <MenuItemOptionsEditor
              options={cartaDraft.options}
              onChange={(options) =>
                setCartaDraft({ ...cartaDraft, options })
              }
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setCartaModal({ open: false, editing: null })}
            >
              Cancelar
            </Button>
            <Button onClick={saveCarta}>
              {cartaModal.editing ? "Guardar" : "Registrar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={editingSalsa !== null}
        onOpenChange={(o) => {
          if (!o) setEditingSalsa(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Editar salsa de alitas</DialogTitle>
            <DialogDescription>
              Actualiza el nombre de la salsa.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <Input
              placeholder="Nombre"
              value={salsaEdit.name}
              onChange={(e) => setSalsaEdit({ ...salsaEdit, name: e.target.value })}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditingSalsa(null)}>
              Cancelar
            </Button>
            <Button
              onClick={() =>
                editingSalsa &&
                run(() =>
                  updateAlitaSauce(editingSalsa.id, {
                    name: salsaEdit.name,
                    available: editingSalsa.available,
                  }).then(() => setEditingSalsa(null)),
                )
              }
            >
              Guardar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
