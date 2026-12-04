// The page's SSE hub, typed (Stage 8.5c, D423). The hub itself is the lib module web/lib/sse-hub.ts (PiaynLib.sseHub):
// the vanilla page makes its one hub before its own code (app.js's head), so it must be in the classic lib bundle that
// loads first. What it owns: the open session's stream, the list's own feed, the aux streams, their watch (Stage 6.0f)
// and the session stream's rest while the tab is hidden (Stage 5.7f2); App.onSse and the bridge's sse() fill its
// handlers' table. Notes and env: web/lib/sse-hub.ts.
import { sseHub as libSseHub } from "../lib/sse-hub.ts";
import { headMade } from "./page-head.ts";
import { page } from "./page-ref.ts";

/**
 * (Stage 8.9e, D438; was web/core/bridge.ts sse) A React feature's handler on an SSE event (App.onSse; stream "both" |
 * "session" | "list"), at its order: the page's head when it is made, else a test's stand-in page's onSse.
 */
export function sse(event: string, fn: (ev: { data: unknown }) => unknown, order: number, stream = "both"): void {
  const on = headMade()?.App.onSse ?? (page.has("onSse") ? page.onSse : undefined);
  if (!on) throw new Error(`no vanilla hub for SSE ${event}`);
  on(event, fn, { stream, order });
}

/** Which stream a handler listens on ("both": either). */
export type SseStream = "session" | "list";
type Watch = { heard(): void; shown(): void; stop(): void };

/** What the page gives the hub (the browser and the page's own parts). */
export type SseHubEnv = {
  open(url: string): EventSource;
  now(): number;
  later(fn: () => void, ms: number): unknown;
  clear(timer: unknown): void;
  hidden(): boolean;
  appHidden(): boolean;
  current(): string | null;
  resume(id: string): { query?: string; take(msg: unknown): unknown } | null | undefined;
  state(s: unknown): void;
  down(): void;
  authCheck(): unknown;
  probe(id: string): Promise<string>;
  report?(what: string, err: unknown): void;
  parkMs?: number;
  watch?(source: EventSource, stale: () => void): Watch;
};

type AuxHandle = { kind: string; id: string; status: string; close(why?: string): void };

/** A hub (the page's is app.js's `hub`). */
export type SseHub = {
  on(event: string, fn: (this: EventSource, ev: MessageEvent) => unknown, opts?: { stream?: SseStream | "both"; order?: number }): void;
  handlers(stream: SseStream): { event: string; fn: Function; order: number }[];
  openSession(id: string): void;
  closeSession(): void;
  syncList(): void;
  closeList(): void;
  readonly session: EventSource | null;
  readonly list: EventSource | null;
  park(): void;
  readonly parked: string | null;
  sessionOpened(): void;
  sessionClosed(): void;
  visibility(): void;
  online(): void;
  aux: {
    auxStream(kind: string, spec: Record<string, unknown>): void;
    openAux(kind: string, id: string): AuxHandle;
    closeAux(why: string, which?: { kind?: string; id?: string }): void;
    auxVisibility(): void;
    auxWake(): void;
    auxList(): AuxHandle[];
  };
};

/** A new hub on `env` (tests; the page has one, made by app.js). */
export function sseHub(env: SseHubEnv): SseHub {
  return libSseHub(env) as SseHub;
}
