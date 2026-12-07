import { describe, it, expect } from "vitest";
import { orderClientTypes, orderSaleArgs } from "./OrderSaleFields";

describe("New Order sale fields", () => {
  it("needs a Tipo de cliente, a price and a method", () => {
    expect(orderSaleArgs({ clientType: "", price: "178", method: "cash" })).toEqual({ error: "Elige el Tipo de cliente" });
    expect(orderSaleArgs({ clientType: "Local Membership", price: "", method: "cash" })).toEqual({ error: "Price paid: escribe solo el número" });
    expect(orderSaleArgs({ clientType: "Local Membership", price: "abc", method: "cash" })).toEqual({ error: "Price paid: escribe solo el número" });
    expect(orderSaleArgs({ clientType: "Local Membership", price: "66", method: "" })).toEqual({ error: "Elige el Payment method" });
    expect(orderSaleArgs({ clientType: " Local Membership ", price: "$66", method: "sinpe" })).toEqual({
      args: { _price_paid: 66, _client_type: "Local Membership", _payment_method: "sinpe" },
    });
  });

  it("lists memberships and passes first, never the pay / no-show rows", () => {
    const lists = ["DROP IN TURIST", "Local Membership", "Pago de clase", "NO SHOW", "5 CLASS PASS TOURIST", "STAFF"]
      .map((label) => ({ kind: "client_type", label, default_pct: null }));
    expect(orderClientTypes(lists)).toEqual(["Local Membership", "5 CLASS PASS TOURIST", "DROP IN TURIST", "STAFF"]);
  });
});
