export type Item = { price: number; qty: number };

/** The total of a list of items. */
export function calcTotal(items: Item[]): number {
  return items.reduce((sum, i) => sum + i.price * i.qty, 0);
}
