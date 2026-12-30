"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { OrderStatus, type Catalog, type Order } from "@bbspos/types";
import { getOpenOrders } from "@/actions/pos";
import { syncLunchHolds } from "@/actions/lunch-stock";
import { usePosCart } from "./pos-cart-store";
import { PosTerminal } from "./pos-terminal";
import { OpenOrdersView } from "./open-orders-view";
import { ConfirmDialog } from "./confirm-dialog";

type Tab = "nuevo" | "pedidos";

type ConfirmRequest = {
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: () => void;
};

export function MeseroTerminal({
  catalog,
  initialOrders,
  userId,
}: {
  catalog: Catalog;
  initialOrders: Order[];
  userId: string;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("nuevo");
  const [orders, setOrders] = useState(initialOrders);
  const [roundTarget, setRoundTarget] = useState<Order | null>(null);
  const [confirmRequest, setConfirmRequest] = useState<ConfirmRequest | null>(
    null,
  );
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
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      void loadOrders();
      router.refresh();
    };
    const timer = setInterval(refresh, 15_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [loadOrders, router]);

  async function discardCart() {
    try {
      await syncLunchHolds(cart.cartId, []);
    } catch {
      // El TTL libera lo que quede si falla la red.
    }
    cart.clear();
  }

  async function handleStartRound(order: Order) {
    if (roundTarget?.id === order.id) {
      setTab("nuevo");
      return;
    }
    if (cart.items.length > 0) {
      setConfirmRequest({
        title: "Cambiar a ronda",
        description:
          "Hay productos en el carrito actual. ¿Descartarlos para agregar una ronda a este pedido?",
        confirmLabel: "Descartar y agregar ronda",
        onConfirm: () => {
          void (async () => {
            await discardCart();
            setRoundTarget(order);
            setTab("nuevo");
          })();
        },
      });
      return;
    }
    await discardCart();
    setRoundTarget(order);
    setTab("nuevo");
  }

  async function handleCancelRound() {
    if (cart.items.length > 0) {
      setConfirmRequest({
        title: "Descartar ronda",
        description: "¿Descartar los productos agregados a la ronda?",
        confirmLabel: "Descartar ronda",
        onConfirm: () => {
          void (async () => {
            await discardCart();
            setRoundTarget(null);
          })();
        },
      });
      return;
    }
    await discardCart();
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

      <ConfirmDialog
        open={confirmRequest !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmRequest(null);
        }}
        title={confirmRequest?.title ?? ""}
        description={confirmRequest?.description}
        confirmLabel={confirmRequest?.confirmLabel ?? "Aceptar"}
        destructive
        onConfirm={() => {
          const action = confirmRequest?.onConfirm;
          setConfirmRequest(null);
          action?.();
        }}
      />
    </div>
  );
}
