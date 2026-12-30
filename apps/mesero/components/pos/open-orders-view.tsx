"use client";

import { useMemo, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@bbspos/ui";
import {
  formatPrice,
  orderItemUnitTotal,
  OrderStatus,
  type Order,
} from "@bbspos/types";
import { deliverOrder, reprintOrder } from "@/actions/pos";

function ticketOf(order: { seq: number | null; daySeq?: number | null }) {
  return order.daySeq ?? order.seq ?? 0;
}

function formatTime(iso: string) {
  const date = new Date(iso);
  return `${String(date.getHours()).padStart(2, "0")}:${String(
    date.getMinutes(),
  ).padStart(2, "0")}`;
}

function itemLabel(item: Order["items"][number]) {
  if (item.menuItemName) {
    return `${item.menuItemName}${
      item.menuItemOptionName ? ` · ${item.menuItemOptionName}` : ""
    }`;
  }
  return `${item.flavorName ?? ""} · ${item.sizeName ?? ""} · ${
    item.bobaTypeName ?? ""
  }`;
}

function statusLabel(order: Order) {
  if (order.paidAt && (order.deliveredAt || order.status === OrderStatus.ENTREGADO)) {
    return "Cobrado y entregado";
  }
  if (order.paidAt) return "Cobrado · Por entregar";
  if (order.deliveredAt || order.status === OrderStatus.ENTREGADO) {
    return "Entregado · Pendiente de cobro";
  }
  if (order.status === OrderStatus.ACEPTADO) return "En preparación";
  if (order.status === OrderStatus.RECIBIDO) return "En caja";
  return order.status;
}

export function OpenOrdersView({
  orders,
  onRefresh,
  onStartRound,
}: {
  orders: Order[];
  onRefresh: () => void;
  onStartRound: (order: Order) => void;
}) {
  const [query, setQuery] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmDeliver, setConfirmDeliver] = useState<Order | null>(null);

  const ordered = useMemo(
    () =>
      [...orders].sort((a, b) => {
        const ta = a.tableLabel?.trim().toLowerCase() ?? "";
        const tb = b.tableLabel?.trim().toLowerCase() ?? "";
        if (ta && tb && ta !== tb) {
          return ta.localeCompare(tb, "es", { numeric: true });
        }
        if (ta && !tb) return -1;
        if (!ta && tb) return 1;
        return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      }),
    [orders],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return ordered;
    return ordered.filter((order) => {
      const ticket = String(ticketOf(order)).padStart(3, "0");
      const mode =
        order.orderType === "LLEVAR"
          ? "para llevar"
          : order.orderType === "DELIVERY"
            ? "delivery"
            : "mesa";
      return (
        ticket.includes(q) ||
        mode.includes(q) ||
        (order.tableLabel ?? "").toLowerCase().includes(q) ||
        (order.customerName ?? "").toLowerCase().includes(q)
      );
    });
  }, [ordered, query]);

  async function handleDeliver() {
    if (!confirmDeliver) return;
    const order = confirmDeliver;
    setConfirmDeliver(null);
    setBusyId(order.id);
    setError(null);
    setNotice(null);
    try {
      const result = await deliverOrder(order.id);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setNotice(result.message);
    } catch {
      setError(
        "No se pudo entregar el pedido. Revisa tu conexión e intenta de nuevo.",
      );
    } finally {
      setBusyId(null);
      onRefresh();
    }
  }

  async function handleReprint(order: Order) {
    setBusyId(order.id);
    setError(null);
    setNotice(null);
    try {
      const result = await reprintOrder(order.id);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setNotice(result.message);
    } catch {
      setError(
        "No se pudo reimprimir la comanda. Revisa tu conexión e intenta de nuevo.",
      );
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="flex h-full min-h-0 w-full flex-col bg-slate-950">
      <div className="mx-auto flex min-h-0 w-full max-w-[950px] flex-1 flex-col px-4 pb-4 pt-3 lg:px-6">
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 pb-3">
          <div>
            <h2 className="text-lg font-black text-white">Pedidos abiertos</h2>
            <p className="text-xs text-slate-400">
              {orders.length === 0
                ? "No hay pedidos pendientes hoy"
                : `${orders.length} pedido${orders.length === 1 ? "" : "s"} de hoy`}
            </p>
          </div>
          <div className="flex flex-1 items-center justify-end gap-2">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar mesa, cliente o #"
              className="h-9 min-w-0 flex-1 max-w-[240px] rounded-lg border border-slate-700 bg-slate-800 px-3 text-sm text-white placeholder:text-slate-500 focus:border-primary focus:outline-none"
            />
            <button
              type="button"
              onClick={onRefresh}
              className="h-9 shrink-0 rounded-lg border border-slate-700 bg-slate-800 px-3 text-sm font-bold text-slate-200 transition-colors hover:border-primary hover:text-white"
            >
              Actualizar
            </button>
          </div>
        </div>

        {error && (
          <p className="mb-2 shrink-0 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-300">
            {error}
          </p>
        )}
        {notice && (
          <p className="mb-2 shrink-0 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-300">
            {notice}
          </p>
        )}

        <div className="scroll-touch min-h-0 flex-1 overflow-y-auto pr-1">
          {filtered.length === 0 ? (
            <div className="mt-10 rounded-2xl border border-dashed border-slate-700 bg-slate-900/50 p-8 text-center text-slate-400">
              {orders.length === 0
                ? "Los pedidos nuevos aparecerán aquí automáticamente."
                : "Ningún pedido coincide con la búsqueda."}
            </div>
          ) : (
            <div className="grid gap-3 pb-4 md:grid-cols-2">
              {filtered.map((order) => {
                const busy = busyId === order.id;
                const canRound =
                  order.status === OrderStatus.ACEPTADO &&
                  !order.paidAt &&
                  !order.deliveredAt;
                const canDeliver =
                  order.status === OrderStatus.ACEPTADO && !order.deliveredAt;
                const table = order.tableLabel?.trim();
                return (
                  <div
                    key={order.id}
                    className="flex flex-col rounded-2xl border border-slate-700 bg-slate-900 p-3 shadow-lg"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-lg bg-slate-800 px-2 py-0.5 font-mono text-base font-black text-white">
                            #{String(ticketOf(order)).padStart(3, "0")}
                          </span>
                          {order.orderType === "LLEVAR" ? (
                            <span className="rounded-lg bg-sky-500/20 px-2 py-0.5 text-base font-black text-sky-300">
                              Para llevar
                            </span>
                          ) : order.orderType === "DELIVERY" ? (
                            <span className="rounded-lg bg-sky-500/20 px-2 py-0.5 text-base font-black text-sky-300">
                              Delivery
                            </span>
                          ) : (
                            <span className="rounded-lg bg-primary/20 px-2 py-0.5 text-base font-black text-primary">
                              {table || "Mesa"}
                            </span>
                          )}
                          {order.customerName ? (
                            <span className="truncate text-base font-bold text-white">
                              {order.customerName}
                            </span>
                          ) : null}
                        </div>
                        <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs font-semibold text-slate-400">
                          <span>{formatTime(order.createdAt)}</span>
                          <span>·</span>
                          <span
                            className={
                              order.paidAt ? "text-emerald-400" : "text-amber-300"
                            }
                          >
                            {statusLabel(order)}
                          </span>
                          {order.userName ? (
                            <>
                              <span>·</span>
                              <span>{order.userName}</span>
                            </>
                          ) : null}
                        </p>
                      </div>
                      <span className="shrink-0 font-mono text-lg font-black text-white">
                        {formatPrice(order.total)}
                      </span>
                    </div>

                    <div className="mt-2 flex-1 space-y-1 rounded-xl border border-slate-800 bg-slate-950/60 p-2">
                      {order.items.map((item) => (
                        <div key={item.id} className="text-sm leading-snug">
                          <div className="flex items-start justify-between gap-2">
                            <p className="min-w-0 font-semibold text-slate-100">
                              <span className="font-mono font-black text-primary">
                                {item.quantity}x
                              </span>{" "}
                              {itemLabel(item)}
                            </p>
                            <span className="shrink-0 font-mono text-xs font-bold text-slate-300">
                              {formatPrice(
                                orderItemUnitTotal(item) * item.quantity,
                              )}
                            </span>
                          </div>
                          {item.menuItemDetail ? (
                            <p className="text-xs text-emerald-300">
                              {item.menuItemDetail}
                            </p>
                          ) : null}
                          {item.toppings.length > 0 ? (
                            <p className="text-xs text-slate-400">
                              +{" "}
                              {item.toppings
                                .map((t) =>
                                  t.qty > 1
                                    ? `${t.toppingName} x${t.qty}`
                                    : t.toppingName,
                                )
                                .join(", ")}
                            </p>
                          ) : null}
                        </div>
                      ))}
                    </div>

                    {order.notes ? (
                      <p className="mt-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-xs text-amber-200">
                        Nota: {order.notes}
                      </p>
                    ) : null}

                    <div className="mt-3 flex flex-wrap gap-2">
                      {canRound && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => onStartRound(order)}
                          className="h-10 flex-1 rounded-lg bg-primary px-3 text-sm font-black text-white transition-colors hover:bg-primary/90 disabled:opacity-40"
                        >
                          Agregar ronda
                        </button>
                      )}
                      {canDeliver && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setConfirmDeliver(order)}
                          className="h-10 flex-1 rounded-lg bg-emerald-600 px-3 text-sm font-black text-white transition-colors hover:bg-emerald-700 disabled:opacity-40"
                        >
                          Entregar
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleReprint(order)}
                        className="h-10 rounded-lg border border-slate-600 bg-slate-800 px-3 text-sm font-bold text-slate-200 transition-colors hover:border-primary hover:text-white disabled:opacity-40"
                      >
                        Reimprimir
                      </button>
                    </div>
                    {order.status === OrderStatus.RECIBIDO && (
                      <p className="mt-2 text-xs font-semibold text-slate-400">
                        Esperando aceptación en caja.
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <Dialog
        open={confirmDeliver !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmDeliver(null);
        }}
      >
        <DialogContent className="border-slate-700 bg-slate-900 text-white sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-white">Entregar pedido</DialogTitle>
            <DialogDescription className="text-slate-400">
              {confirmDeliver
                ? `¿Marcar el pedido #${String(ticketOf(confirmDeliver)).padStart(
                    3,
                    "0",
                  )}${
                    confirmDeliver.orderType === "LLEVAR"
                      ? " (Para llevar)"
                      : confirmDeliver.orderType === "DELIVERY"
                        ? " (Delivery)"
                        : confirmDeliver.tableLabel
                          ? ` (${confirmDeliver.tableLabel})`
                          : ""
                  } como entregado?`
                : ""}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <button
              type="button"
              onClick={() => setConfirmDeliver(null)}
              className="h-10 rounded-lg border border-slate-600 bg-slate-800 px-4 text-sm font-bold text-slate-200 hover:text-white"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleDeliver}
              className="h-10 rounded-lg bg-emerald-600 px-4 text-sm font-black text-white hover:bg-emerald-700"
            >
              Entregar
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
