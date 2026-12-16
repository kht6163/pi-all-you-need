import { calcTotal, type Item } from "./pricing.ts";

export function invoiceTotal(items: Item[], taxRate: number): number {
  const net = calcTotal(items);
  return Math.round(net * (1 + taxRate) * 100) / 100;
}
