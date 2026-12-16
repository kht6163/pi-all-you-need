// Stage 12.6a (D649): the numbers of a run (design §3.7, §9 F2). Pure functions.

/** C(n, k); 0 when k > n. */
export function comb(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return r;
}

/** pass@k = 1 − C(n−c, k) / C(n, k): at least one of k trials passes (unbiased for n ≥ k; null when n < k). */
export function passAtK(n: number, c: number, k: number): number | null {
  if (n < k || k < 1) return null;
  return 1 - comb(n - c, k) / comb(n, k);
}

/** pass^k = C(c, k) / C(n, k): all k trials pass (τ-bench; null when n < k). */
export function passHatK(n: number, c: number, k: number): number | null {
  if (n < k || k < 1) return null;
  return comb(c, k) / comb(n, k);
}

export const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);

/** The sample standard deviation (n − 1); 0 for fewer than two. */
export function sd(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1));
}

/** The median (the mean of the middle two for an even count); null for none. */
export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** Pearson's correlation; 0 when either side does not vary. */
export function corr(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  if (n < 2) return 0;
  const ma = mean(a.slice(0, n)), mb = mean(b.slice(0, n));
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i++) { sab += (a[i]! - ma) * (b[i]! - mb); saa += (a[i]! - ma) ** 2; sbb += (b[i]! - mb) ** 2; }
  return saa && sbb ? sab / Math.sqrt(saa * sbb) : 0;
}

/**
 * The mean of task pass rates and its standard error with tasks as clusters (the rate of each task, then the spread
 * of those rates over the tasks: trials of one task are not independent).
 */
export function clustered(rates: number[]): { mean: number; se: number } {
  return { mean: mean(rates), se: rates.length ? sd(rates) / Math.sqrt(rates.length) : NaN };
}

/**
 * The paired comparison of two arms over the same tasks (cand − base pass rate per task): the mean difference, its
 * standard error, a 95% interval (normal), the correlation of the two arms' task rates, and the smallest difference this
 * run could see (MDE, 80% power, α 0.05 two-sided: 2.8 · √(2·0.25/N) · √(1 − ρ), N trials per arm, ρ ≥ 0 — design §9.3).
 */
export function paired(base: number[], cand: number[], trialsPerArm: number) {
  const d = base.map((b, i) => cand[i]! - b);
  const m = mean(d), se = d.length ? sd(d) / Math.sqrt(d.length) : NaN;
  const rho = corr(base, cand);
  return { diff: m, se, lo: m - 1.96 * se, hi: m + 1.96 * se, rho, mde: mde(trialsPerArm, rho) };
}

export function mde(trialsPerArm: number, rho: number): number {
  return trialsPerArm > 0 ? 2.8 * Math.sqrt((2 * 0.25) / trialsPerArm) * Math.sqrt(1 - Math.max(0, Math.min(1, rho))) : NaN;
}
