import { expect, test } from "bun:test";
import { calcTotal } from "../src/pricing.ts";
import { cartSummary } from "../src/cart.ts";
import { invoiceTotal } from "../src/invoice.ts";

const items = [{ price: 2.5, qty: 2 }, { price: 1, qty: 3 }];

test("total", () => expect(calcTotal(items)).toBe(8));
test("cart", () => expect(cartSummary(items)).toBe("2 item(s), 8.00"));
test("invoice", () => expect(invoiceTotal(items, 0.1)).toBe(8.8));
