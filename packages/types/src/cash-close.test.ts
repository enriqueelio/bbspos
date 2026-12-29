import { describe, expect, it } from "vitest";
import {
  calculateCashSalesByMethod,
  calculateExpectedCash,
  cashDifference,
  formatBs,
  formatCashDifference,
  fromCents,
  toCents,
} from "./index";

describe("C-01 precisión y formato monetario", () => {
  it("T01: contado igual a esperado es diferencia exacta cero", () => {
    const diff = cashDifference(400, 400);
    expect(diff.kind).toBe("SIN_DIFERENCIA");
    expect(diff.cents).toBe(0);
    expect(diff.amount).toBe(0);
    expect(formatCashDifference(diff.amount)).toBe("Sin diferencia");
    expect(formatBs(400)).toBe("Bs 400,00");
  });

  it("T02: sobrante de 0,20 nunca se reporta como faltante", () => {
    const diff = cashDifference(464.5, 464.3);
    expect(diff.kind).toBe("SOBRANTE");
    expect(diff.amount).toBe(0.2);
    expect(formatCashDifference(diff.amount)).toBe("Sobrante: Bs 0,20");
  });

  it("T03: faltante de 4,50 sin residuos binarios", () => {
    const raw = 460 - 464.50000000000006;
    const diff = cashDifference(460, 464.50000000000006);
    expect(diff.kind).toBe("FALTANTE");
    expect(diff.amount).toBe(-4.5);
    expect(formatCashDifference(raw)).toBe("Faltante: Bs 4,50");
  });

  it("T04: suma 7,30 + 8,40 y esperado con decimales es exacta", () => {
    expect(fromCents(toCents(7.3) + toCents(8.4))).toBe(15.7);
    const expected = calculateExpectedCash({
      systemCash: 464.5,
      rechargeCash: 0,
      cashIncome: 7.3,
      cashExpense: 8.4,
    });
    expect(expected).toBe(463.4);
    expect(cashDifference(463.4, expected).kind).toBe("SIN_DIFERENCIA");
    expect(formatBs(7.3 + 8.4)).toBe("Bs 15,70");
  });

  it("redondea diferencias subcentavo a cero", () => {
    const diff = cashDifference(464.5, 464.50000000000006);
    expect(diff.kind).toBe("SIN_DIFERENCIA");
    expect(diff.cents).toBe(0);
    expect(formatCashDifference(464.5 - 464.50000000000006)).toBe(
      "Sin diferencia",
    );
  });

  it("formatea miles y valores negativos de forma uniforme", () => {
    expect(formatBs(1234.5)).toBe("Bs 1.234,50");
    expect(formatBs(-4.5)).toBe("-Bs 4,50");
    expect(formatBs(0)).toBe("Bs 0,00");
  });

  it("T08: pago dividido prorratea cada medio correctamente", () => {
    const result = calculateCashSalesByMethod([
      {
        total: 100,
        paymentMethod: "EFECTIVO",
        paymentMethod2: "QR",
        paymentAmount2: 40,
      },
      {
        total: 75,
        paymentMethod: "QR",
        paymentMethod2: "EFECTIVO",
        paymentAmount2: 25,
      },
      {
        total: 200,
        paymentMethod: "TARJETA",
        paymentMethod2: null,
        paymentAmount2: null,
      },
    ]);
    expect(result).toEqual({
      paidOrders: 3,
      splitOrders: 2,
      systemCash: 85,
      systemQr: 90,
      systemCard: 200,
    });
  });

  it("ignora pedidos sin método y conserva centavos en totales", () => {
    const result = calculateCashSalesByMethod([
      {
        total: 65,
        paymentMethod: "PENSION",
        paymentMethod2: null,
        paymentAmount2: null,
      },
      {
        total: 50,
        paymentMethod: null,
        paymentMethod2: null,
        paymentAmount2: null,
      },
      {
        total: 7.3,
        paymentMethod: "EFECTIVO",
        paymentMethod2: null,
        paymentAmount2: null,
      },
    ]);
    expect(result.paidOrders).toBe(2);
    expect(result.systemCash).toBe(7.3);
    expect(result.systemQr).toBe(0);
  });
});
