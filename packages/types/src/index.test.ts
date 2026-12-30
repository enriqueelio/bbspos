import { describe, expect, it } from "vitest";
import {
  cartItemUnitTotal,
  cartToppingsKey,
  computeItemPrice,
  fidelizableCustomerWhere,
  fidelizableOrderWhere,
  isFidelizable,
  orderItemUnitTotal,
  PaymentMethod,
  PensionType,
  sumOrderItemToppings,
  sumToppings,
  toppingSubtotal,
  type DrinkCartItem,
} from "./index";

const MOSTRADOR = { hasAccount: false };
const PREPAGO = { hasAccount: true, account: { pensionType: PensionType.PREPAGO } };
const POSTPAGO = { hasAccount: true, account: { pensionType: PensionType.POSTPAGO } };
const PENSION_SIN_MODALIDAD = { hasAccount: true, account: { pensionType: null } };

describe("isFidelizable", () => {
  it("fideliza a un cliente de mostrador con cualquier metodo", () => {
    for (const metodo of [
      PaymentMethod.EFECTIVO,
      PaymentMethod.QR,
      PaymentMethod.TARJETA,
      PaymentMethod.PENSION,
    ]) {
      expect(isFidelizable(MOSTRADOR, metodo)).toBe(true);
    }
  });

  it("fideliza a un pensionado PREPAGO que consume su saldo", () => {
    expect(isFidelizable(PREPAGO, PaymentMethod.PENSION)).toBe(true);
    expect(isFidelizable(PREPAGO, PaymentMethod.EFECTIVO)).toBe(true);
  });

  it("NO fideliza el consumo a cuenta de un pensionado POSTPAGO", () => {
    expect(isFidelizable(POSTPAGO, PaymentMethod.PENSION)).toBe(false);
  });

  it("fideliza al POSTPAGO que compra pagando en efectivo o QR", () => {
    expect(isFidelizable(POSTPAGO, PaymentMethod.EFECTIVO)).toBe(true);
    expect(isFidelizable(POSTPAGO, PaymentMethod.QR)).toBe(true);
    expect(isFidelizable(POSTPAGO, PaymentMethod.TARJETA)).toBe(true);
  });

  it("no fideliza al POSTPAGO si el metodo es desconocido o no vino", () => {
    // Sin metodo no se puede afirmar que pago de verdad, asi que no puntua.
    expect(isFidelizable(POSTPAGO)).toBe(false);
    expect(isFidelizable(POSTPAGO, null)).toBe(false);
  });

  it("fideliza a un pensionado sin modalidad definida (trata como PREPAGO)", () => {
    expect(isFidelizable(PENSION_SIN_MODALIDAD, PaymentMethod.PENSION)).toBe(true);
  });
});

describe("fidelizableCustomerWhere", () => {
  it("marca al pensionado POSTPAGO como el unico excluido (usa account relation)", () => {
    expect(fidelizableCustomerWhere()).toEqual({
      NOT: { account: { is: { pensionType: PensionType.POSTPAGO } } },
    });
  });
});

describe("fidelizableOrderWhere", () => {
  it("deja pasar a todo el que no es POSTPAGO, o si pago fuera de la cuenta", () => {
    expect(fidelizableOrderWhere()).toEqual({
      OR: [
        {
          customer: {
            is: { NOT: { account: { is: { pensionType: PensionType.POSTPAGO } } } },
          },
        },
        { paymentMethod: { not: PaymentMethod.PENSION } },
      ],
    });
  });

  it("comparte el criterio de pensionType con el filtro de cliente", () => {
    const orden = fidelizableOrderWhere();
    const cliente = fidelizableCustomerWhere();
    expect(orden.OR[0].customer.is).toEqual(cliente);
  });
});

describe("cantidades de extras", () => {
  const base = 35;
  const explosiva = { id: "explosiva", name: "Explosivas", price: 5, qty: 1 };
  const tapioca = { id: "tapioca", name: "Tapioca", price: 4, qty: 2 };

  it("calcula el subtotal de un extra multiplicando por su cantidad", () => {
    expect(toppingSubtotal(4, 2)).toBe(8);
    expect(toppingSubtotal(4)).toBe(4);
  });

  it("caso A: un extra suma una unidad", () => {
    expect(sumToppings([explosiva])).toBe(5);
    expect(computeItemPrice(base, [explosiva])).toBe(40);
  });

  it("caso B: extra repetido multiplica por su cantidad", () => {
    const soloTapioca = { ...tapioca, qty: 2 };
    expect(sumToppings([soloTapioca])).toBe(8);
    expect(computeItemPrice(base, [soloTapioca])).toBe(43);
  });

  it("caso C: varios extras con cantidades distintas suman 48", () => {
    const drink: DrinkCartItem = {
      kind: "DRINK",
      id: "taro",
      size: { id: "xg", name: "Extragrande", oz: 32, available: true, imageUrl: null },
      flavor: { id: "taro", name: "Taro", categories: ["SPECIAL"], available: true, imageUrl: null },
      category: "SPECIAL",
      bobaType: { id: "tap", name: "Tapioca", kind: "TAPIOCA", available: true, imageUrl: null },
      unitPrice: base,
      toppings: [explosiva, tapioca],
      quantity: 1,
    };
    expect(sumToppings(drink.toppings)).toBe(13);
    expect(computeItemPrice(base, drink.toppings)).toBe(48);
    expect(cartItemUnitTotal(drink)).toBe(48);
  });

  it("tolera toppings historicos sin qty como una unidad", () => {
    expect(sumToppings([{ price: 4 }])).toBe(4);
    expect(computeItemPrice(base, [{ price: 5 }, { price: 4 }])).toBe(44);
  });

  it("calcula subtotales de un OrderItemTopping con qty", () => {
    const toppings = [
      { toppingName: "Explosivas", unitPrice: 5, qty: 1 },
      { toppingName: "Tapioca", unitPrice: 4, qty: 2 },
    ];
    expect(sumOrderItemToppings(toppings)).toBe(13);
    expect(orderItemUnitTotal({ unitPrice: base, toppings })).toBe(48);
  });

  it("distingue combinaciones de extras con distinta cantidad", () => {
    const uno = cartToppingsKey([{ id: "tapioca", qty: 1 }, { id: "explosiva", qty: 1 }]);
    const dos = cartToppingsKey([{ id: "tapioca", qty: 2 }, { id: "explosiva", qty: 1 }]);
    expect(uno).not.toBe(dos);
    expect(cartToppingsKey([{ id: "tapioca" }])).toBe("tapioca");
    expect(
      cartToppingsKey([{ id: "tapioca", qty: 2 }, { id: "explosiva", qty: 1 }]),
    ).toBe("explosiva+tapiocax2");
  });
});