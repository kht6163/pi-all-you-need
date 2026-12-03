// Pipelines (Stage 8.1d, D415; design 8.0 §3.5): a logic chain features join at an order (submit, sessionFilter,
// mentionItems, ...), typed and testable without React. first() keeps lib hookRegistry's App.first meaning: the
// handlers run by order until one returns a truthy value, which is the answer. run() calls them all.

export type Step<A extends unknown[], R> = (...args: A) => R | undefined;

export type Pipeline<A extends unknown[], R> = {
  readonly name: string;
  /** Adds a step at `order` (ascending; an equal order keeps registration order). Returns a remover. */
  use(fn: Step<A, R>, order: number): () => void;
  /** The first truthy answer of the steps by order (undefined: none). A step that throws stops the chain. */
  first(...args: A): R | undefined;
  /** Every step by order (their answers are dropped). */
  run(...args: A): void;
  /** The orders in use, ascending (tests read the runtime list). */
  orders(): number[];
};

const all = new Map<string, Pipeline<any, any>>();

/** The pipeline `name` (made on first use; the same object after). */
export function pipeline<A extends unknown[] = unknown[], R = unknown>(name: string): Pipeline<A, R> {
  const had = all.get(name);
  if (had) return had as Pipeline<A, R>;
  const steps: { fn: Step<A, R>; order: number }[] = [];
  const p: Pipeline<A, R> = {
    name,
    use(fn, order) {
      if (!Number.isFinite(order)) throw new Error(`pipeline ${name}: order must be a number`);
      if (steps.some((s) => s.order === order)) throw new Error(`pipeline ${name}: order ${order} is taken`);
      let i = steps.length;
      while (i > 0 && steps[i - 1]!.order > order) i--;
      const s = { fn, order };
      steps.splice(i, 0, s);
      return () => { const k = steps.indexOf(s); if (k >= 0) steps.splice(k, 1); };
    },
    first(...args) {
      for (const s of [...steps]) { const r = s.fn(...args); if (r) return r; }
      return undefined;
    },
    run(...args) { for (const s of [...steps]) s.fn(...args); },
    orders: () => steps.map((s) => s.order),
  };
  all.set(name, p);
  return p;
}

/** Every pipeline name made so far. */
export const pipelineNames = (): string[] => [...all.keys()].sort();

/** Test only: forget every pipeline. */
export function resetPipelines(): void { all.clear(); }
