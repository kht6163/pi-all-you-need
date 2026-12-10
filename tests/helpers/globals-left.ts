// (Stage 11.1t) A web test file (tests/helpers/web.ts webEnv) puts the page's globals back when it ends: happy-dom's
// unregister restores every global its register replaced (fetch, IntersectionObserver, CSS, ...) and webEnv's console.error.
// bun runs a file's afterAll hooks in the order they were made, so a file's own afterAll runs after webEnv's: one that
// "puts back" a value it read while happy-dom was there (`const realFetch = g.fetch`) brings happy-dom's back for the
// rest of the process — a serial `bun test` then ran tests/files.test.ts's server asks on happy-dom's closed window's
// fetch. A file restores what it changed with W.atEnd (before the unregister). This checks it: webEnv says what the
// globals were before it registered, at the end of its teardown; tests/helpers/preload.ts's afterAll (after the file's own
// hooks; after the last file of a serial run) fails when one of them is not what it was.
// Kept apart from web.ts so that the preload (every file) does not load happy-dom.

type Snap = Map<PropertyKey, PropertyDescriptor | undefined>;
const pending: { file: string; before: Snap; error: unknown }[] = [];

/** The descriptors of globalThis's own string names (before happy-dom's register). Not its symbols: happy-dom's
 *  unregister leaves the symbol-keyed ones it added (it walks Object.keys) — its own, not a file's. */
export function globalsNow(): Snap {
  const m: Snap = new Map();
  for (const k of Object.getOwnPropertyNames(globalThis)) m.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
  return m;
}

/** The names whose descriptor `after` changed from `before` (what a register replaced or added). */
export function changedNames(before: Snap, after: Snap): PropertyKey[] {
  const out: PropertyKey[] = [];
  for (const [k, d] of after) if (!same(before.get(k), d)) out.push(k);
  return out;
}

function same(a: PropertyDescriptor | undefined, b: PropertyDescriptor | undefined): boolean {
  if (!a || !b) return a === b;
  return Object.is(a.value, b.value) && a.get === b.get && a.set === b.set;
}

/** webEnv's teardown: `names` (and console.error) must be as in `before` once the file's own hooks have run. */
export function expectGlobalsBack(file: string, before: Snap, names: PropertyKey[], error: unknown): void {
  const kept: Snap = new Map();
  for (const k of names) kept.set(k, before.get(k));
  pending.push({ file, before: kept, error });
}

/** What is not back (for the preload's afterAll); the checks are used up. */
export function globalsNotBack(): string[] {
  const out: string[] = [];
  for (const { file, before, error } of pending.splice(0)) {
    const bad: string[] = [];
    for (const [k, d] of before) if (!same(d, Object.getOwnPropertyDescriptor(globalThis, k))) bad.push(String(k));
    if (console.error !== error) bad.push("console.error");
    if (bad.length) out.push(`${file}: ${bad.join(", ")}`);
  }
  return out;
}
