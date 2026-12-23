"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { OrderStatus, type Catalog, type Order } from "@bbspos/types";
import { getOpenOrders } from "@/actions/pos";
import { usePosCart } from "./pos-cart-store";
import { PosTerminal } from "./pos-terminal";
import { OpenOrdersView } from "./open-orders-view";

type Tab = "nuevo" | "pedidos";

export function MeseroTerminal({
  catalog,
  initialOrders,
  userId,
}: {
  catalog: Catalog;
  initialOrders: Order[];
  userId: string;
}) {
  const [tab, setTab] = useState<Tab>("nuevo");
  const [orders, setOrders] = useState(initialOrders);
  const [roundTarget, setRoundTarget] = useState<Order | null>(null);
  const cart = usePosCart(userId);
  const loadingRef = useRef(false);

  const loadOrders = useCallback(async () => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    try {
      const next = await getOpenOrders();
      setOrders(next);
      setRoundTarget((prev) => {
        if (!prev) return prev;
        const match = next.find(
          (order) =>
            order.id === prev.id &&
            order.status === OrderStatus.ACEPTADO &&
            !order.paidAt &&
            !order.deliveredAt,
        );
        return match ?? null;
      });
    } catch {
      // Se reintenta en el siguiente ciclo o al abrir la pestaña.
    } finally {
      loadingRef.current = false;
    }
  }, []);

  useEffect(() => {
    void loadOrders();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void loadOrders();
    }, 15_000);
    const onVisibility = () => {
      if (document.visibilityState === "visible") void loadOrders();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [loadOrders]);

  function handleStartRound(order: Order) {
    if (roundTarget?.id === order.id) {
      setTab("nuevo");
      return;
    }
    if (
      cart.items.length > 0 &&
      !window.confirm(
        "Hay productos en el carrito actual. ¿Descartarlos para agregar una ronda a este pedido?",
      )
    ) {
      return;
    }
    cart.clear();
    setRoundTarget(order);
    setTab("nuevo");
  }

  function handleCancelRound() {
    if (
      cart.items.length > 0 &&
      !window.confirm("¿Descartar los productos agregados a la ronda?")
    ) {
      return;
    }
    cart.clear();
    setRoundTarget(null);
  }

  const orderCount = orders.length;

  return (
    <div className="flex h-full min-h-0 w-full flex-col">
      <div className="shrink-0 border-b border-slate-800 bg-slate-950">
        <div className="mx-auto flex w-full max-w-[950px] items-center gap-1 px-3 pt-1.5 lg:px-6">
          <button
            type="button"
            onClick={() => setTab("nuevo")}
            className={`relative min-h-11 px-3 pb-2 pt-1 text-sm font-black transition-colors ${
              tab === "nuevo"
                ? "text-white"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            Nuevo pedido
            {tab === "nuevo" && (
              <span className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-primary" />
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              setTab("pedidos");
              void loadOrders();
            }}
            className={`relative flex min-h-11 items-center gap-2 px-3 pb-2 pt-1 text-sm font-black transition-colors ${
              tab === "pedidos"
                ? "text-white"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            Pedidos
            <span
              className={`rounded-full px-1.5 py-0.5 text-[11px] font-black ${
                orderCount > 0
                  ? "bg-primary text-white"
                  : "bg-slate-800 text-slate-400"
              }`}
            >
              {orderCount}
            </span>
            {tab === "pedidos" && (
              <span className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-primary" />
            )}
          </button>
        </div>
      </div>

      <div
        className={`min-h-0 flex-1 ${
          tab === "nuevo" ? "flex flex-col" : "hidden"
        }`}
      >
        <PosTerminal
          catalog={catalog}
          userId={userId}
          roundTarget={roundTarget}
          onCancelRound={handleCancelRound}
          onOrderCommitted={() => {
            void loadOrders();
          }}
          onRoundCompleted={() => {
            setRoundTarget(null);
            void loadOrders();
          }}
        />
      </div>

      <div
        className={`min-h-0 flex-1 ${
          tab === "pedidos" ? "flex flex-col" : "hidden"
        }`}
      >
        <OpenOrdersView
          orders={orders}
          onRefresh={() => {
            void loadOrders();
          }}
          onStartRound={handleStartRound}
        />
      </div>
    </div>
  );
}
