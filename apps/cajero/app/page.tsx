import { prisma } from "@bbspos/db";
import { OrderStatus, OrderType, Role, type Order } from "@bbspos/types";
import { getRequiredSession } from "@/lib/session";
import { dayBounds, todayKey } from "@/lib/day";
import { getCashierDailyData } from "@/lib/report";
import {
  getCashCloseStats,
  getCashCloses,
  getCashMovements,
  getVoidedCashMovements,
} from "@/lib/cash-close";
import { ReportView } from "@/components/report-view";
import { ReportActions } from "@/components/report-actions";
import { CashCloseView } from "@/components/cash-close-view";
import { PosTerminal } from "@/components/pos/pos-terminal";
import { SignOutButton } from "@/components/sign-out-button";
import {
  SettingsMenu,
  type ReprintOrderOption,
} from "@/components/settings-menu";
import { getPosCatalog } from "@/actions/pos";
import type { PensionCustomerOption } from "@/components/pension-payment-dialog";

type Tab = "venta" | "reporte" | "cierre";

function toPlainOrder(order: {
  id: string;
  seq: number | null;
  orderDate: string | null;
  daySeq: number | null;
  status: string;
  customerName: string | null;
  tableLabel: string | null;
  deliveryType: string | null;
  notes: string | null;
  customerId: string | null;
  userId: string | null;
  user: { name: string; role: string; iconKey: string | null } | null;
  total: number;
  createdAt: Date;
  acceptedAt: Date | null;
  deliveredAt: Date | null;
  delayNotified: boolean;
  tiempoEstimado: number;
  paidAt: Date | null;
  paymentMethod: string | null;
  paymentMethod2: string | null;
  paymentAmount2: number | null;
  scheduledFor: Date | null;
  reservationConfirmed: boolean;
  reserveLeadMin: number;
  items: {
    id: string;
    sizeName: string | null;
    flavorName: string | null;
    flavorCategory: string | null;
    bobaTypeName: string | null;
    menuItemName: string | null;
    menuItemCategory: string | null;
    menuItemOptionName: string | null;
    menuItemDetail: string | null;
    unitPrice: number;
    quantity: number;
    tiempoProduccion: number;
    toppings: { toppingName: string; unitPrice: number; qty: number }[];
  }[];
}): Order {
  return {
    id: order.id,
    seq: order.seq,
    orderDate: order.orderDate,
    daySeq: order.daySeq,
    status: order.status as Order["status"],
    customerName: order.customerName,
    tableLabel: order.tableLabel,
    orderType:
      (order.deliveryType as Order["orderType"]) ?? OrderType.LLEVAR,
    notes: order.notes,
    customerId: order.customerId,
    userId: order.userId,
    userName: order.user?.name ?? null,
    userRole: (order.user?.role as Role | null) ?? null,
    userIconKey: order.user?.iconKey ?? null,
    total: order.total,
    createdAt: order.createdAt.toISOString(),
    acceptedAt: order.acceptedAt?.toISOString() ?? null,
    deliveredAt: order.deliveredAt?.toISOString() ?? null,
    delayNotified: order.delayNotified,
    tiempoEstimado: order.tiempoEstimado,
    paidAt: order.paidAt?.toISOString() ?? null,
    paymentMethod:
      (order.paymentMethod as Order["paymentMethod"]) ?? null,
    paymentMethod2:
      (order.paymentMethod2 as Order["paymentMethod2"]) ?? null,
    paymentAmount2: order.paymentAmount2,
    scheduledFor: order.scheduledFor?.toISOString() ?? null,
    reservationConfirmed: order.reservationConfirmed,
    reserveLeadMin: order.reserveLeadMin,
    items: order.items.map((item) => ({
      id: item.id,
      sizeName: item.sizeName,
      flavorName: item.flavorName,
      flavorCategory:
        item.flavorCategory as Order["items"][number]["flavorCategory"],
      bobaTypeName: item.bobaTypeName,
      menuItemName: item.menuItemName,
      menuItemCategory:
        item.menuItemCategory as Order["items"][number]["menuItemCategory"],
      menuItemOptionName: item.menuItemOptionName,
      menuItemDetail: item.menuItemDetail,
      unitPrice: item.unitPrice,
      quantity: item.quantity,
      tiempoProduccion: item.tiempoProduccion,
      toppings: item.toppings,
    })),
  };
}

/** Pedidos del día (cola) y clientes pensionados. La cola incluye también los
 *  anulados para la pestaña ENTREGADOS/ANULADO; las reservas sin confirmar se
 *  distinguen por scheduledFor. */
async function getQueueData() {
  const bounds = dayBounds(todayKey());
  const [rows, dbCustomers] = await Promise.all([
    prisma.order.findMany({
      where: {
        status: {
          in: [
            OrderStatus.RECIBIDO,
            OrderStatus.ACEPTADO,
            OrderStatus.ENTREGADO,
            OrderStatus.ANULADO,
          ],
        },
        createdAt: { gte: bounds.gte, lt: bounds.lt },
      },
      include: {
        items: { include: { toppings: true } },
        user: { select: { name: true, role: true, iconKey: true } },
      },
      // Los pedidos más recientes primero: el que acaba de entrar queda arriba.
      orderBy: [{ createdAt: "desc" }, { seq: "desc" }],
    }),
    prisma.customer.findMany({
      // Solo los pensionados: la lista de "Cuenta Pensionado" es para cobrar
      // contra una cuenta corriente, no para elegir entre todos los clientes de
      // la casa (los de mostrador se registran al vuelo en el ticket y no
      // tienen cuenta).
      where: { account: { isNot: null } },
      orderBy: [{ name: "asc" }],
      select: {
        id: true,
        name: true,
        ci: true,
        account: {
          select: { pensionType: true, balance: true, creditLimit: true },
        },
      },
    }),
  ]);

  const pensionCustomers: PensionCustomerOption[] = dbCustomers.map((c) => ({
    id: c.id,
    name: c.name,
    ci: c.ci,
    pensionType: c.account?.pensionType as PensionCustomerOption["pensionType"] ?? "PREPAGO",
    balance: c.account?.balance ?? 0,
    creditLimit: c.account?.creditLimit ?? 0,
  }));

  const orders = rows.map(toPlainOrder);

  return { orders, pensionCustomers };
}

/** Pedidos reimprimibles del día (Recibido o Aceptado), los más recientes
 *  primero, para el submenú de Reimpresión de la rueda dentada. Las reservas
 *  sin confirmar se excluyen: su comanda se imprime al confirmarlas. */
async function getPrintableOrders(): Promise<ReprintOrderOption[]> {
  const bounds = dayBounds(todayKey());
  const rows = await prisma.order.findMany({
    where: {
      status: {
        in: [OrderStatus.RECIBIDO, OrderStatus.ACEPTADO],
      },
      OR: [{ scheduledFor: null }, { reservationConfirmed: true }],
      createdAt: { gte: bounds.gte, lt: bounds.lt },
    },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      seq: true,
      daySeq: true,
      customerName: true,
      tableLabel: true,
      createdAt: true,
    },
    take: 30,
  });
  return rows.map((r) => ({
    id: r.id,
    seq: r.seq,
    daySeq: r.daySeq,
    customerName: r.customerName,
    tableLabel: r.tableLabel,
    createdAt: r.createdAt.toISOString(),
  }));
}

export default async function CashierPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const session = await getRequiredSession();
  const { tab: tabParam } = await searchParams;
  // Nueva Venta es la pantalla por defecto (mesero y cajero); el reporte y el
  // cierre de caja solo se abren si se piden explícitamente con su tab.
  const tab: Tab =
    tabParam === "reporte"
      ? "reporte"
      : tabParam === "cierre"
        ? "cierre"
        : "venta";

  if (tab === "venta") {
    const catalog = await getPosCatalog();
    const { orders: queueOrders, pensionCustomers } = await getQueueData();
    const printableOrders = await getPrintableOrders();

    return (
      <main className="flex h-dvh w-full flex-col overflow-hidden">
        <div className="w-full shrink-0 px-4 pt-2">
          <Header
            name={session.user.name ?? ""}
            role={session.user.role}
            printableOrders={printableOrders}
          />
        </div>
        <div className="min-h-0 flex-1">
          <PosTerminal
            catalog={catalog}
            role={session.user.role}
            queueOrders={queueOrders}
            customers={pensionCustomers}
          />
        </div>
      </main>
    );
  }

  if (tab === "reporte") {
    const data = await getCashierDailyData(session.user.id);
    const printableOrders = await getPrintableOrders();

    return (
      <main className="h-full overflow-y-auto overscroll-contain">
        <div className="mx-auto w-full max-w-[70vw] space-y-6 px-4 py-5">
          <Header
            name={session.user.name ?? ""}
            role={session.user.role}
            printableOrders={printableOrders}
          />
          <div className="flex items-center justify-between gap-3 print:hidden">
            <h1 className="text-xl font-bold">Reporte del día</h1>
            <ReportActions />
          </div>
          <div className="print-report-area">
            <ReportView data={data} myName={session.user.name ?? ""} />
          </div>
        </div>
      </main>
    );
  }

  if (tab === "cierre") {
    const key = todayKey();
    const [
      stats,
      closes,
      movements,
      voidedMovements,
      printableOrders,
    ] = await Promise.all([
      getCashCloseStats(key, session.user.id),
      getCashCloses(key, session.user.id),
      getCashMovements(key, session.user.id),
      getVoidedCashMovements(key, session.user.id),
      getPrintableOrders(),
    ]);

    return (
      <main className="h-full overflow-y-auto overscroll-contain">
        <div className="mx-auto w-full max-w-[70vw] space-y-6 px-4 py-5">
          <Header
            name={session.user.name ?? ""}
            role={session.user.role}
            printableOrders={printableOrders}
          />
          <h1 className="text-xl font-bold">Cierre de caja</h1>
          <CashCloseView
            stats={stats}
            closes={closes}
            movements={movements}
            voidedMovements={voidedMovements}
            canClose={session.user.role !== Role.MESERO}
          />
        </div>
      </main>
    );
  }

  return null;
}

function Header({
  name,
  role,
  printableOrders,
}: {
  name: string;
  role: string;
  printableOrders: ReprintOrderOption[];
}) {
  return (
    <div className="flex items-center justify-between gap-3 border-b pb-3">
      <div className="flex shrink-0 items-center gap-2 font-bold">
        <span className="inline-block h-6 w-6 rounded-full bg-gradient-to-br from-emerald-400 to-emerald-700" />
        <span>
          BBSPOS {role === "MESERO" ? "Mesero" : "Cajero"}
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-3">
        <SettingsMenu printableOrders={printableOrders} />
        <span className="text-sm font-bold text-foreground">{name}</span>
        <SignOutButton />
      </div>
    </div>
  );
}
