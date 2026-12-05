// The page's calls into the React features (Stage 8.9e, D438; design 8.9 S1 §2.6): the mirror of web/core/page-ref.ts
// (what the page lends the features). A feature fills its ports next to its own code (fill({ showSettings, ... })),
// once per name (a second fill of a name throws); the page (web/core/page/*) calls callPort(name, ...) — a name no feature
// filled: nothing happens (undefined), as bridgeCall did. Only web/core reads ports (a feature imports another feature).
// Bridge period (8.9e–8.9f): a name not filled is looked up in what the features still provide (web/core/bridge.ts
// provide = web/core/test-window.ts expose's registry, or a test's stand-in window.PiaynBridge.provided); S1b drops that.
import { exposed } from "./test-window.ts";

/**
 * The ports the moved features fill (one line each, by name). The page also calls names the features of the bridge
 * period still provide: callPort(name, ...) reads both.
 */
export type Ports = {
  askForProject(opts?: { files?: File[]; pasted?: boolean }): void;
  branchState(state: unknown, busy: boolean): void;
  closeProjectMenu(refocus?: boolean): void;
  designOpen(want: unknown, sid?: string): unknown;
  editGoal(sid: string): unknown;
  exportSession(s: unknown): void;
  extEventBody(ev: unknown): any;
  extSwitches(): Promise<any> | null;
  findClose(refocus?: boolean): void;
  flowActive(): boolean;
  loadProviders(): void;
  menuCloseRow(): string;
  menuKeepRow(id: string): void;
  menuOpen(kind: "session" | "head", arg: unknown, button?: Element | null, at?: { x: number; y: number } | null): void;
  modelsTaken(r: unknown): unknown;
  newBusy(pid: string): boolean;
  newOnce(pid: string, make: () => Promise<string | undefined>): Promise<string | undefined>;
  newSession(projectId?: string): Promise<unknown>;
  newTarget(): string | null;
  openExtension(id: string): void;
  planOn(sid: string): boolean;
  pnlNote(sid: string, k: "f" | "d", v: unknown): void;
  postGoal(sid: string, body: unknown): Promise<unknown>;
  postSession(pid: string): Promise<any>;
  pushFromExtList(body: unknown): void;
  setPlan(sid: string, on: boolean): Promise<unknown>;
  spendFromExtList(body: unknown): void;
  syncNewTarget(): void;
  targetReady(): Promise<unknown> | null;
  tookSession(r: unknown, pid: string): boolean;
};

const filled: Record<string, unknown> = {};

/** A feature's ports (each name once). */
export function fill(p: Partial<Ports> & Record<string, unknown>): void {
  for (const [k, v] of Object.entries(p)) {
    if (k in filled) throw new Error(`port ${k} filled twice`);
    filled[k] = v;
  }
}

const g = () => globalThis as unknown as { PiaynBridge?: { provided?: Record<string, unknown> } };
/** The value under port `name`: a feature's fill, else (bridge period) what one provided; none: undefined. */
export function port(name: string): unknown {
  if (name in filled) return filled[name];
  const shell = g().PiaynBridge?.provided;
  return shell && name in shell ? shell[name] : exposed()[name];
}

/** Calls port `name` with `args` (not a function, or none: undefined). */
export function callPort(name: string, ...args: unknown[]): any {
  const f = port(name);
  return typeof f === "function" ? f(...args) : undefined;
}

/** The names every feature filled (tests: each Ports member is filled once the features are in). */
export const portsFilled = (): string[] => Object.keys(filled).sort();

/** Test only: forget every port. */
export function resetPorts(): void { for (const k of Object.keys(filled)) delete filled[k]; }
