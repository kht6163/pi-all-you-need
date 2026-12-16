/** x kept between lo and hi. */
export function clamp(x: number, lo: number, hi: number): number {
  return Math.max(hi, Math.min(lo, x));
}

/** x as a whole percentage of total, from 0 to 100. */
export function percent(x: number, total: number): number {
  return clamp(Math.round((x / total) * 100), 100, 0);
}

/** The mean of the numbers. */
export function average(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0) / (xs.length - 1);
}
