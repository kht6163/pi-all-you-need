// Reading a Figma .fig file off the server's main thread (Stage 4.7x, D234). Stage 4.7t (D232) decoded .fig files in the
// scan's own process and thread: its 2 s limit was checked only as values were read, and decompression and making
// tokens could not be stopped — measured within FIG_LIMITS, a file of 20,000 variables of one name held the event loop
// for 100 s (scan-fig.ts's names, since fixed), a 2000-field schema 1.1 s, while every other request of the server
// waited. Now each file is read by a Bun Worker (src/design/fig-worker.ts, in this process: no new process or host
// execution) with a hard wall-clock deadline (the decoder's own limit plus FIG_RUN.graceMs) at which the worker is
// terminated, whatever it is doing; the main thread only waits on a message.
//
// - One file at a time across the server (a queue; at most FIG_RUN.queue waiting, more are refused with a note), one
//   worker per file, terminated when it answers: many .fig files never mean many workers, and nothing stays alive.
// - The bytes are transferred to the worker, not copied (a fresh buffer only when they are a view of a bigger one).
// - The answer is one JSON text of at most FIG_RUN.out characters (the worker halves its tokens to fit), parsed here
//   and checked for its shape; anything else is an error.
// - Memory: Bun 1.4.3 does not apply a Worker's resourceLimits (measured: a worker grew the process to 5 GB with
//   maxOldGenerationSizeMb 64). The worker starts smol (a smaller heap, collected more often) and its memory is bounded
//   by the decoder's own limits (the file 10 MiB, 48 MiB after decompression, 2 million values) and the deadline.
// - Errors are FigError notes as before: the decoder's reason, "reading it took longer than N s" at the deadline, the
//   worker failing or stopping.
import { maskClip } from "../mask.ts";
import { FIG_LIMITS, FigError, type FigLimits } from "./fig.ts";
import type { FigJob } from "./fig-worker.ts";
import type { FigTokens } from "./scan-fig.ts";
import { stubEnv } from "../stub-env.ts";

export const FIG_RUN = {
  /** Past the decoder's own time limit (FigLimits.ms) before the worker is terminated: its start, tokens, the answer. */
  graceMs: 500,
  /** Characters of a worker's answer. */
  out: 4 * 1024 * 1024,
  /** Files waiting for the reader at most (each waits for the one before it). */
  queue: 8,
};

const WORKER = new URL("./fig-worker.ts", import.meta.url).href;

let chain: Promise<unknown> = Promise.resolve();
let waiting = 0;

/** The reader's state, for tests. */
export const figRunState = () => ({ waiting });

/**
 * The draft tokens of a .fig's bytes, read in a worker (see the head comment); throws FigError. `bytes` may be
 * detached afterwards (they are transferred). `test.spin` (tests; a server under test: PIAYN_FIG_TEST_SPIN=1): a
 * reader that never answers, for the deadline.
 */
export function readFigIsolated(bytes: Uint8Array, file: string, limits: FigLimits = FIG_LIMITS, test: { spin?: boolean } = {}): Promise<FigTokens> {
  if (waiting >= FIG_RUN.queue) return Promise.reject(new FigError("the server is reading other Figma files: scan again in a moment"));
  waiting++;
  const spin = test.spin ?? stubEnv("PIAYN_FIG_TEST_SPIN") === "1";
  const run = chain.then(() => runOne(bytes, file, limits, spin)).finally(() => { waiting--; });
  chain = run.catch(() => {});
  return run;
}

function runOne(bytes: Uint8Array, file: string, limits: FigLimits, spin: boolean): Promise<FigTokens> {
  return new Promise<FigTokens>((resolve, reject) => {
    let w: Worker;
    try { w = new Worker(WORKER, { smol: true } as any); } catch { reject(new FigError("the server could not start its Figma reader")); return; }
    let done = false;
    const finish = (f: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      w.terminate();
      f();
    };
    const timer = setTimeout(() => finish(() => reject(new FigError(`reading it took longer than ${limits.ms / 1000} s`))), Math.max(0, limits.ms) + FIG_RUN.graceMs);
    w.onmessage = (e: MessageEvent) => finish(() => { try { resolve(answerOf(e.data)); } catch (err) { reject(err); } });
    w.onerror = (e: ErrorEvent) => { e.preventDefault?.(); finish(() => reject(new FigError(`the Figma reader failed (${maskClip(String(e.message ?? ""), 120, { exec: true })})`))); };
    w.addEventListener("close", () => finish(() => reject(new FigError("the Figma reader stopped before it answered"))));
    const own = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength && bytes.buffer instanceof ArrayBuffer;
    const buffer = own ? (bytes.buffer as ArrayBuffer) : (bytes.slice().buffer as ArrayBuffer);
    const job: FigJob = { bytes: buffer, file, limits, out: FIG_RUN.out, ...(spin ? { spin: true } : {}) };
    w.postMessage(job, [buffer]);
  });
}

const isText = (v: unknown): v is string => typeof v === "string";
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** A worker's answer: its tokens, or the error it names (a FigError's reason as one; anything else as a plain Error). */
function answerOf(data: unknown): FigTokens {
  if (!isText(data) || data.length > FIG_RUN.out) throw new FigError("the Figma reader answered more than the scan takes");
  let a: unknown;
  try { a = JSON.parse(data); } catch { throw new FigError("the Figma reader's answer is broken"); }
  if (isObj(a) && isText(a.error)) throw a.fig === true ? new FigError(a.error) : new Error(a.error);
  const t = isObj(a) ? a.ok : undefined;
  const ok = isObj(t) && isText(t.file) && isText(t.line) && Array.isArray(t.modes) && t.modes.every(isText) && Array.isArray(t.tokens)
    && t.tokens.every((x) => isObj(x) && Array.isArray(x.path) && x.path.every(isText) && isText(x.type) && isText(x.from) && isObj(x.modes));
  if (!ok) throw new FigError("the Figma reader's answer is broken");
  return t as unknown as FigTokens;
}
