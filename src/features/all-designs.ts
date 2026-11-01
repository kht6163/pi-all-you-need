/**
 * Every design of every session in one answer (Stage 4.5b, D209; after pi-pocket (MIT) 4a8dbaa8 "All artifacts"), for
 * public/app.d/all-designs.js. Read-only; nothing here writes.
 *
 * GET /api/design/all -> {sessions: [{id, title, projectId, worktree?: {branch}, updatedAt, at, designs: [{id, source,
 *   name, title?, type?, version, at, versions, pruned?, open}], more}], more, on, now}. One entry per session that has
 *   designs, the session with the newest design version first; in each, its designs with the newest version first:
 *   `version` and `at` are that (current) version's number and time, `versions` how many it keeps, `pruned` how many
 *   older ones were removed, `open` its comments nobody resolved. `on`: the "design" switch (off: the designs can still
 *   be viewed, not changed). Display-masked (maskDeep) like GET /api/sessions/<id>/design.
 *
 * Which sessions: the ones with a design index (src/design/store.ts sessions(): $PIAYN_HOME/data/design/<id>/designs.json,
 * no new file), as the session list shows them: created through piayn, not deleted, not archived, not PiP's own
 * conversation (a subagent's session is listed too: its designs are nowhere else). Bounded: the ALL_DESIGNS_SCAN
 * session folders written last are looked at (one meta snapshot each), at most ALL_DESIGNS_SESSIONS sessions and
 * ALL_DESIGNS_PER_SESSION designs per session are answered; `more` (top level: sessions; per session: designs) counts
 * what was left out (the folders past the scan counted as sessions, whatever their sessions are now).
 *
 * Cheap: a session's designs.json is read (list and comments) only when its stamp changed since the last request (the
 * store rewrites designs.json by tmp + rename after every change of the designs or comments: a new inode, size and
 * times), else the entry kept in memory is used; entries of sessions no longer listed are dropped. One collection at a
 * time: a request while one runs gets its answer. The routes' Host, auth and Origin checks are fetch()'s, as for every
 * global route; the answer is no-store (json()).
 */
import { context, SessionMeta, worktreeField, type Agent } from "../agent.ts";
import { DESIGN_EXTENSION, type DesignSource } from "../design/limits.ts";
import type { Design, DesignComment, DesignStore } from "../design/store.ts";
import { maskAll, maskDeep } from "../mask.ts";
import type { ExtensionSettings } from "./extensions.ts";
import type { Json, RouteFn } from "./route.ts";

/** The most sessions in one answer (the rest counted in `more`). */
export const ALL_DESIGNS_SESSIONS = 200;
/** The most designs of one session in one answer (the rest counted in its `more`; the store keeps at most 50). */
export const ALL_DESIGNS_PER_SESSION = 50;
/** How many session folders (the ones written last) one answer looks at. */
export const ALL_DESIGNS_SCAN = 1000;

export type AllDesign = {
  id: string; source: DesignSource; name: string; title?: string; type?: string;
  /** The current (newest) version's number and time. */
  version: number; at: number;
  /** How many versions it keeps, and how many older ones were removed (the store's pruning). */
  versions: number; pruned?: number;
  /** Its comments nobody resolved (every version's). */
  open: number;
};
export type AllDesignsSession = {
  id: string; title: string; projectId: string; worktree?: { branch: string }; updatedAt: number;
  /** Its newest design version's time (the order of the sessions). */
  at: number;
  designs: AllDesign[];
  /** Designs left out (past ALL_DESIGNS_PER_SESSION). */
  more: number;
};
export type AllDesigns = { sessions: AllDesignsSession[]; more: number; on: boolean; now: number };
export type AllDesignsLimits = { sessions: number; perSession: number; scan: number };

/** A design's entry (its current version), or undefined for one without a version. */
export function designEntry(d: Design, open: number): AllDesign | undefined {
  const vs = Array.isArray(d?.versions) ? d.versions.filter((v) => Number.isSafeInteger(v?.n) && v.n > 0) : [];
  const cur = vs.reduce<(typeof vs)[number] | undefined>((a, v) => (!a || v.n > a.n ? v : a), undefined);
  if (!cur || typeof d.id !== "string" || (d.source !== "html" && d.source !== "archify")) return undefined;
  return {
    id: d.id, source: d.source, name: String(d.name ?? ""), ...(d.title ? { title: String(d.title) } : {}), ...(d.type ? { type: String(d.type) } : {}),
    version: cur.n, at: Number(cur.at) || 0, versions: vs.length, ...(d.pruned ? { pruned: Number(d.pruned) || 0 } : {}), open,
  };
}

/** A session's entries: one per design with a version, the newest current version first (then the store's order). */
export function sessionEntries(designs: Design[], comments: DesignComment[]): AllDesign[] {
  const open = new Map<string, number>();
  for (const c of comments) if (c && !c.resolved && typeof c.design === "string") open.set(c.design, (open.get(c.design) ?? 0) + 1);
  const out: AllDesign[] = [];
  designs.forEach((d) => { const e = designEntry(d, open.get(d?.id) ?? 0); if (e) out.push(e); });
  return out.map((e, i) => ({ e, i })).sort((a, b) => b.e.at - a.e.at || a.i - b.i).map((x) => x.e);
}

type Read = { stamp: string; at: number; designs: AllDesign[] };
export type CollectDeps = {
  /** A session's meta (SessionMeta), or undefined. */
  meta: (cid: string) => Promise<any>;
  /** The project a session's meta names (agent.projectOf). */
  projectOf: (meta: any) => string;
  /** The "design" switch. */
  on: boolean;
  now?: () => number;
};

/**
 * The collector over a store, with its cache of each session's entries by stamp. `reads` counts the designs.json
 * reads (tests: a second answer with nothing changed reads none).
 */
export function allDesignsReader(store: Pick<DesignStore, "sessions" | "list" | "comments">, limits: Partial<AllDesignsLimits> = {}) {
  const L: AllDesignsLimits = { sessions: ALL_DESIGNS_SESSIONS, perSession: ALL_DESIGNS_PER_SESSION, scan: ALL_DESIGNS_SCAN, ...limits };
  const cache = new Map<string, Read>();
  let reads = 0;
  let running: Promise<AllDesigns> | undefined;
  const read = async (cid: string, stamp: string): Promise<Read> => {
    reads++;
    const designs = sessionEntries(await store.list(cid), await store.comments(cid));
    return { stamp, at: designs.reduce((m, d) => Math.max(m, d.at), 0), designs };
  };
  const collect = async (deps: CollectDeps): Promise<AllDesigns> => {
    const folders = store.sessions();
    const looked = folders.slice(0, L.scan);
    const seen = new Set<string>();
    const found: AllDesignsSession[] = [];
    for (const f of looked) {
      const m = await (async () => deps.meta(f.cid))().catch(() => undefined);
      // as the session list: made through piayn, not deleted, not archived, not PiP's own conversation
      if (!m?.createdAt || m.deletedAt || m.archivedAt || m.pip) continue;
      seen.add(f.cid);
      let r = cache.get(f.cid);
      if (!r || r.stamp !== f.stamp) {
        r = await read(f.cid, f.stamp);
        cache.set(f.cid, r);
      }
      if (!r.designs.length) continue;
      found.push({
        id: f.cid, title: maskAll(String(m.title || "")) || "(untitled)", projectId: deps.projectOf(m), ...worktreeField(m),
        updatedAt: Number(m.updatedAt) || 0, at: r.at, designs: r.designs.slice(0, L.perSession), more: Math.max(0, r.designs.length - L.perSession),
      });
    }
    for (const k of [...cache.keys()]) if (!seen.has(k)) cache.delete(k);
    found.sort((a, b) => b.at - a.at || Number(b.id) - Number(a.id));
    const more = Math.max(0, found.length - L.sessions) + (folders.length - looked.length);
    return maskDeep({ sessions: found.slice(0, L.sessions), more, on: deps.on, now: (deps.now ?? Date.now)() });
  };
  return {
    /** The answer (one collection at a time: a call while one runs gets that one's answer). */
    collect(deps: CollectDeps): Promise<AllDesigns> {
      running ??= collect(deps).finally(() => { running = undefined; });
      return running;
    },
    get reads() { return reads; },
    get cached() { return cache.size; },
  };
}

export type AllDesignsDeps = {
  route: RouteFn; json: Json;
  agent: Pick<Agent, "harness" | "projectOf">;
  store: Pick<DesignStore, "sessions" | "list" | "comments">;
  extensions: Pick<ExtensionSettings, "isEnabled">;
};

export function registerAllDesignsRoutes({ route, json, agent, store, extensions }: AllDesignsDeps): void {
  const reader = allDesignsReader(store);
  route("/api/design/all", {}, async ({ req }) => {
    if (req.method !== "GET") return json(405, { error: "method not allowed" });
    return json(200, await reader.collect({
      meta: (cid) => agent.harness.snapshot(SessionMeta, Number(cid) as any, context),
      projectOf: (m) => agent.projectOf(m),
      on: extensions.isEnabled(DESIGN_EXTENSION),
    }));
  });
}
