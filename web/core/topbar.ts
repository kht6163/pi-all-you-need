// The top bar's data (Stage 8.7j; design 8.5 §4.4 C3): what app.js's syncHeader, syncProjectChip, syncWorktreePill,
// syncTitleTip and setStatus wrote into the header's nodes, now the `topbar` store (web/core/stores.ts) that
// web/features/topbar draws. No React: lib.js carries it (early.ts), so app.js makes the page's one while it loads
// (PiaynLib.pageTopbar(env)) — setStatus runs then, and the SSE hub's `down` may run before the module bundle. What it
// reads of the page (the open session, its list row, the per-session caches, the projects) is app.js's, through env.
// The texts that follow the language (the title, the pill's and the chip's words) are made here and made again on a
// language switch (app.js renderSessions, relocalize 70, syncs the header); the status word and "New session" are
// dictionary keys the React part says (useT).
import type { StoreApi } from "zustand/vanilla";
import type { TopbarState } from "./stores";
import { branchPill } from "../lib/core-composer.ts";
import { headerTitle, isArchived, projectColor, projectLabel, projectReasonText } from "../lib/core-sessions.ts";

export type TopbarEnv = {
  /** The open session's id (null: none). */
  current: () => string | null;
  /** The open session's row in the lists this tab has (undefined: in none). */
  entry: (id: string) => any;
  /** The open session's last state (null before its first). */
  lastState: () => any;
  setLastState: (state: any) => void;
  /** Its own title outside the lists (LIST's titles), its cached worktree and whether its worktree is being made. */
  extraTitle: (id: string) => string | undefined;
  worktree: (id: string) => { branch?: string } | undefined;
  preparing: (id: string) => boolean;
  /** The project the chip names: the open session's, else where the next session goes; and that project's row. */
  projectId: () => string | null;
  project: (pid: string) => any;
  /** The model the footer names (the server's default): the title's tooltip names a session's last one only when it differs. */
  lastModel: () => string;
  t: (key: string, params?: Record<string, unknown>) => string;
  /** After the header's data changed: the New session target's mark, the tab's title. */
  after?: () => void;
};

/** (Stage 12.1l) Two values of the store's fields alike: the same, or flat objects (chip, pill, status) of the same
 *  primitive values (each is made new here, never changed in place). */
function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) || Array.isArray(b)) return false;
  const ka = Object.keys(a), o = a as Record<string, unknown>, p = b as Record<string, unknown>;
  return ka.length === Object.keys(b).length && ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && Object.is(o[k], p[k]));
}

export function createTopbar(store: StoreApi<TopbarState>, env: TopbarEnv) {
  /** The store takes `patch` unless it changes nothing (a stream's states mostly do not: then nothing draws again). */
  const set = (patch: Partial<TopbarState>): void => {
    const s = store.getState() as Record<string, unknown>;
    if (Object.entries(patch).some(([k, v]) => !same(s[k], v))) store.setState(patch);
  };

  /** The project chip: the open session's project (with none open: where the next one goes); null: hidden. */
  function chip(): TopbarState["chip"] {
    const pid = env.projectId(), p = pid ? env.project(pid) : null;
    if (!p) return null;
    const name: string = projectLabel(p), down = p.available === false;
    const label = env.t("project.chip", { name }) + (down ? ` · ${projectReasonText(p)}` : "");
    return { pid: p.id, name, color: projectColor(p), label, title: `${label} · ${p.display || p.path}`, warn: down };
  }

  /**
   * The branch pill (Stage 2.5b): the open session's git branch, or its detached commit, for every session in a
   * repository; until the head is known (no state yet, or state.branchPending), a worktree session's branch. (Stage
   * 6.8k, D365) while its worktree is made: "Preparing its folder".
   */
  function pill(entry: any, state: any): TopbarState["pill"] {
    const cur = env.current();
    if (!cur) return null;
    const wt = entry ? entry.worktree : env.worktree(cur);
    const preparing = !(wt && wt.branch) && (env.preparing(cur) || !!(entry && entry.worktreePending && !env.worktree(cur)));
    if (preparing) return { text: env.t("worktree.preparing"), title: env.t("worktree.preparingTitle"), detached: false, preparing: true, step: state && state.worktreeStep };
    // (Stage 11.9w, D605) its folder deleted outside piayn: its branch, dimmed and struck (no head to read there)
    const g = state && state.worktreeGone;
    if (g && typeof g.branch === "string" && g.branch) return { text: g.branch, title: env.t("worktree.gone.title"), detached: false, preparing: false, gone: true };
    const b = branchPill(state, wt);
    return b ? { text: b.text, title: b.title, detached: !!b.detached, preparing: false } : null;
  }

  /** Keeps the header in step with the open session (its title, project, archived mark, branch; list refreshes, states). */
  function sync(state?: any): void {
    const cur = env.current();
    const entry = cur ? env.entry(cur) : undefined;
    if (cur && state) env.setLastState(state);
    const last = cur ? env.lastState() : null;
    const patch: Partial<TopbarState> = {
      canRename: !!cur, chip: chip(), archived: !!isArchived(entry), pill: pill(entry, last),
    };
    if (!cur) Object.assign(patch, { title: null, tip: "" });
    else patch.title = headerTitle(entry, state || last, env.extraTitle(cur));
    set(patch);
    env.after?.();
  }

  /** The title's tooltip: the session's id and, when it differs, the model of its last answer. */
  function tip(state: any): void {
    const cur = env.current(), m = state && state.model;
    set({ tip: cur ? `#${cur}${m && m !== env.lastModel() ? ` · ${env.t("session.lastModel", { model: m })}` : ""}` : "" });
  }

  return {
    sync,
    tip,
    /** The status word (a dictionary key: a language switch says it again) and whether its dot pulses. */
    status(key: string, working: boolean): void { set({ status: { key, working: !!working } }); },
    /** A session opens (app.js openTitle): its title until its state says more (none: its id), its id in the tooltip. */
    opening(id: string, title: string): void { set({ title: title || `#${id}`, tip: `#${id}` }); },
    /** No session shows: "New session" (the React part's word) and no tooltip. */
    none(): void { set({ title: null, tip: "" }); },
    /** The header's title is being edited (app.js's title-input shows; the title button hides). */
    editing(on: boolean): void { set({ editing: on }); },
    /** The header's title as shown ("New session" with none open, in the page's language). */
    title(): string { const v = store.getState().title; return v === null ? env.t("session.new") : v; },
    /** Whether the open session's branch can be switched from here (a branch shows; not while its worktree is made). */
    branchPickable(): boolean { const p = store.getState().pill; return !!env.current() && !!p && !p.preparing && !p.gone; },
  };
}

export type Topbar = ReturnType<typeof createTopbar>;

const KEY = "__piaynPageTopbar";
/** The page's one top bar (app.js makes it with its env; the React part reads it with pageTopbarOf). */
export function pageTopbar(env: TopbarEnv, stores?: { topbar: StoreApi<TopbarState> }): Topbar {
  const g = globalThis as unknown as Record<string, Topbar | undefined>;
  if (g[KEY]) return g[KEY]!;
  const s = stores ?? (g.__piaynPageStores as unknown as { topbar: StoreApi<TopbarState> });
  return (g[KEY] = createTopbar(s.topbar, env));
}
/** The page's top bar once app.js made it (a test sets its own with setPageTopbar). */
export const pageTopbarOf = (): Topbar | undefined => (globalThis as unknown as Record<string, Topbar | undefined>)[KEY];
export function setPageTopbar(c: Topbar | undefined): void { (globalThis as unknown as Record<string, Topbar | undefined>)[KEY] = c; }
