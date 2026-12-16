import { calcTotal, type Item } from "./pricing.ts";

export function cartSummary(items: Item[]): string {
  return `${items.length} item(s), ${calcTotal(items).toFixed(2)}`;
}
