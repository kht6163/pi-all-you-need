// The sessions' SSE hub (Stage 9.0g, D440; moved from src/server.ts serve(), where it was a closure over serve's
// locals): one live view per watched session, shared by all its SSE clients, and the `hub` state contributors' fields
// in its state. serve() makes it once (createSessionHub) where the hub was, and keeps the names it used.
// deps: what the hub closed over in serve(). billed: the spend ledger's cost of a conversation while its switch is on —
// a closure, since serve() declares the ledger later (it is read only when a state is made, as before).
import { branchField, headWithin, sameHead, type HeadCache, type Head } from "./branch.ts";
import { mcpCardFor, runStartedAt, stoppedTasks, summarize, windowState, type Agent, type McpCardLookup } from "./agent.ts";
import { context } from "./session-base.ts";
import type { deviceCacheInfo } from "./device-cache.ts";
import { owning, viewState } from "./durable-views.ts";
import { cursorBind, cursorMemo, cursorState, pushMessage, revState, revToken, sameJson, type CursorMemo, type PushBase, type StateHave } from "./state-cursor.ts";
import { createMaskMemo, maskingOn, type MaskMemo } from "./mask.ts";
import type { RefreshStateFn, stateTable } from "./features/state.ts";

export type SessionHubDeps = {
  agent: Agent;
  sessionState: ReturnType<typeof stateTable>;
  billed: (cid: string) => { costMicro: number; billedMicro: number } | undefined;
  deviceCache: ReturnType<typeof deviceCacheInfo>;
  heads: HeadCache;
  headFor: (conv: any) => Promise<Head | undefined>;
  headFresh: number;
};

export function createSessionHub(deps: SessionHubDeps) {
  const { agent, sessionState, billed, deviceCache, heads, headFor, headFresh } = deps;
  // One live view per watched session, shared by all its SSE clients. The hub is created once (promise-cached, so two
  // concurrent first clients cannot each open a view and leak one) and disposed with its last client.
  // stopped: the session's stopped generation tasks (meta.stoppedTasks, not in the view), loaded once and kept current by
  // the abort route before it aborts, so summarize sees the Stop on the tick the aborted entry lands.
  // runStart: when the current run started (runStartedAt, an async task-record read, so not in summarize): looked up
  // when pi.live run.taskId changes, again (at most once a second) while the task has no start yet; a found start
  // pushes the state again.
  // head: the session folder's git head (headFor), read before the first state and again on view changes (cached, so a
  // streaming run reads it at most every HEAD_FRESH_MS); a trailing read after the last change catches a checkout the
  // cache hid; a changed head pushes the state again. Sent as branchField next to the summary. The first state waits for
  // the head at most HEAD_WAIT_MS (a cold or busy helper pool must not hold up opening a session; until it comes the state
  // says branchPending); a later answer pushes. headSeq: only the newest read sets the head (reads can finish out of order).
  type RunStart = { taskId: unknown; at?: number; pending: boolean; tried: number };
  // state: the fields of each `hub` state contributor (src/features/state.ts: plan mode, the goal, the scheduled
  // messages; not in the view), by key, loaded in order when the hub opens and kept current by refreshState(id, key),
  // which its feature calls after a change (the plan / goal / schedules routes, the goal hook goalChanged, the schedule
  // tasks schedulesChanged) and which pushes (push: the hub's own, also used by the view subscription). conv: the
  // session the hub was opened for (refreshState loads with it).
  // mcpCard: the session project's MCP tool index (agent.ts mcpCardFor, Stage 3.7m), read once when the hub opens (a
  // session's project never changes); summarize puts an MCP call's badge on its card from the start with it.
  // maskMemo: the hub's display-masking memo (Stage 4.7k, D223, mask.ts createMaskMemo): a tick masks only the strings
  // that are new since the last one (most of a tick was masking the same tool outputs again).
  // clients: each stream's send; deltas: it asked for every later state as only what changed (Stage 4.6a, D212), base: the
  // state it got last (src/state-cursor.ts PushBase; after a push every such client shares the push's), revs: the hub's
  // token and count for its states' `rev`. grows: it also asked for a growing item as what it grew by (delta=2, Stage
  // 5.7t5, D311).
  // win: the stream's own window (?win=N, Stage 8.6b, D425): its states hold only the newest N items (windowState).
  type HubClient = { send: (s: string) => void; deltas: boolean; grows?: boolean; base?: PushBase; win?: number };
  // (Stage 5.3g) last: the state of the last push (latest is its JSON, when that push made it: Stage 12.1c): a state the
  // same as JSON (sameJson) is not made into JSON again; cursor: the cursor's memo (src/state-cursor.ts CursorMemo: the
  // same settled items are not hashed again); work: the states it made and the whole states' JSON texts it made of them
  // (GET /api/debug/streams?work=1, tests only). disposed: its last client left (Stage 12.1c): a read that ends later
  // (the head, the run's start) pushes nothing.
  type Hub = { view: any; conv: any; stopped: Set<number>; mcpCard?: McpCardLookup; maskMemo: MaskMemo; state: Record<string, Record<string, unknown>>; push?: () => void; retrackHead?: () => void; runStart?: RunStart; head?: Head; headKnown: boolean; headSeq: number; clients: Set<HubClient>; latest?: string; last?: Record<string, any>; cursor: CursorMemo; revs: { token: string; n: number }; timer?: ReturnType<typeof setTimeout>; headTimer?: ReturnType<typeof setTimeout>; unsubscribe?: () => void; disposed?: boolean; work: { states: number; json: number } };
  const nextRev = (h: Hub) => `${h.revs.token}.${++h.revs.n}`;
  const runTaskOf = (value: any) => value?.docs?.["pi.live"]?.run?.taskId;
  // billed (Stage 4.7m, D225): the conversation's booked cost and its billed part, for the meter's "billed" / "estimated"
  // (the spend ledger, while its switch is on)
  const summaryOpts = (stopped: ReadonlySet<number>, value?: any, runStart?: RunStart, mcpCard?: McpCardLookup, cid?: string) => ({
    contextWindow: agent.contextWindow, compaction: agent.compaction, stopped, mcpCard,
    ...(cid !== undefined ? { billed: () => billed(cid) } : {}),
    runStartedAt: runStart && runStart.taskId === runTaskOf(value) ? runStart.at : undefined,
  });
  const hubs = new Map<string, Promise<Hub>>();
  /** The `hub` state contributors, in order (src/features/state.ts). */
  const hubContributors = () => sessionState.list().filter((c) => c.hub);
  /**
   * A hub's state for its clients (`out`): the summary, the branch, then each `hub` contributor's fields in order, and its
   * cursor (Stage 4.5c, D210, src/state-cursor.ts). `have`: what a tab opening the stream kept (its first state, `first`):
   * then only the items after the kept ones and `delta`, when the kept ones are the session's own now; else `out`.
   */
  const hubState = (h: Hub, have?: StateHave, win?: number) => {
    h.work.states++;
    let all: any[] | undefined;
    const opts = { ...summaryOpts(h.stopped, h.view.value, h.runStart, h.mcpCard, String(h.conv.id)), maskMemo: h.maskMemo };
    let out: Record<string, any> = { ...summarize(h.view.value, have ? { ...opts, unwindowed: (items) => { all = items; } } : opts), ...branchField(h.head, h.headKnown) };
    for (const c of hubContributors()) Object.assign(out, h.state[c.key]);
    const { build, owner } = deviceCache();
    const bind = cursorBind(String(h.conv.id), build, owner, h.view.value);
    // (Stage 8.6b) a stream's own window: the newest `win` items, their own cursor (the hub's memo is the full window's)
    if (win) { const cut = windowState(out, win); if (cut !== out) return { out: cut, first: cursorState(cut, bind, have, all), bind }; out = cut; }
    const first = cursorState(out, bind, have, all, h.cursor);
    return { out, first, bind };
  };
  /**
   * Load state contributor `key` again for a session's open hub (hubs are keyed by the session's number: "07" and "7"
   * are one session and one hub, Stage 12.1c) and push it. Its feature calls it after changing what the contributor loads.
   */
  const refreshState: RefreshStateFn = async (id, key) => {
    // looked up before the hubs: a key that is not a hub contributor throws on every call, open stream or not
    const c = hubContributors().find((x) => x.key === key);
    if (!c) throw new Error(`state ${key}: not a hub contributor`);
    // (Stage 12.1i) the one hub by its key (attach keys it so), not a walk of every hub
    const h = await hubs.get(String(Number(id)))?.catch(() => undefined);
    if (!h) return;
    // (Stage 13.0i) the masking switch changed while it was loading: loaded again, never the other way's text kept
    let fields: Record<string, unknown>, was: boolean;
    do { was = maskingOn(); fields = await c.load(h.conv); } while (was !== maskingOn());
    // (Stage 5.3g) the same fields as before: nothing to push (linkedProgress every 3 s, the other hubs of refreshStateAll)
    if (sameJson(fields, h.state[key])) return;
    h.state[key] = fields;
    h.push?.();
  };
  /**
   * A project's checkouts changed (a branch switch, Stage 3.1e): its cached heads go and every open hub reads its head
   * again (a hub of another project gets its cached head back: no read), so every client's branch pill follows at once.
   */
  const headsChanged = (pid: string) => {
    heads.forget(`${pid}\0`);
    for (const p of hubs.values()) void p.then((h) => h.retrackHead?.(), () => {});
  };
  /**
   * refreshState for every open session's stream (Stage 3.1b): a change that concerns many sessions (a project's memory
   * notes). Each hub loads `key` again; one whose state did not change pushes nothing (push compares).
   */
  const refreshStateAll = async (key: string) => {
    for (const id of [...hubs.keys()]) await refreshState(id, key);
  };
  async function attach(id: string, conv: any, send: (s: string) => void, have?: StateHave, deltas = false, grows = false, win?: number) {
    id = String(Number(id)); // (Stage 12.1c) "07" is session 7: its hub (refreshState and the server's stopRun look it up so)
    let p = hubs.get(id);
    if (!p) {
      p = (async () => {
        const stopped = await stoppedTasks(agent, conv);
        const state: Hub["state"] = {};
        for (const c of hubContributors()) state[c.key] = await c.load(conv);
        const mcpCard = await mcpCardFor(agent, conv);
        const view = await viewState(conv, context);
        // (Stage 4.9c) a throw after the view's watch started (the head, the run's start, the first state) disposes it
        return owning(view, async () => {
          const firstHead = headFor(conv);
          const first = await headWithin(firstHead);
          const h: Hub = { view, conv, stopped, mcpCard, maskMemo: createMaskMemo(), state, clients: new Set(), cursor: cursorMemo(), revs: { token: revToken(), n: 0 }, head: first.head, headKnown: first.known, headSeq: 0, work: { states: 0, json: 0 } };
          // the state once for every client (sent only when it changed); a client that asked for deltas gets what changed
          // since its base (Stage 4.6a: one cut per base, and after a push they all share this one; Stage 5.7t5: one per
          // base for the clients that asked for a growing item's growth, delta=2, and one for those that did not)
          // (Stage 8.6b, D425) a stream with its own window (?win=N) gets that window of the state: one cut and JSON per
          // window, its own snap (the clients of one window share their base after a push, as before)
          // (Stage 12.1c) the whole state's JSON only when it is sent (a client that gets states whole, a delta client's
          // push whose items do not continue its base): with only delta clients a push cuts the state and makes no JSON
          // of all of it; with a whole client it is made and compared with the last one made, as before. A hub its last
          // client left pushes nothing.
          const push = () => {
            if (h.disposed) return;
            const { out, bind } = hubState(h);
            if (h.last !== undefined && sameJson(out, h.last)) return; // (Stage 5.3g) the same state: no JSON made
            h.last = out;
            let next: string | undefined;
            const whole = () => {
              if (next === undefined) { next = JSON.stringify(out); h.work.json++; }
              return next;
            };
            const latest = h.latest;
            h.latest = undefined;
            if ([...h.clients].some((c) => !c.deltas) && whole() === latest) { h.latest = next; return; }
            type Win = { out: Record<string, any>; json: () => string; snap?: PushBase; cuts: Map<PushBase | undefined, string>; growCuts: Map<PushBase | undefined, string> };
            const wins = new Map<number, Win>();
            const winOf = (n = 0): Win => {
              let w = wins.get(n);
              if (!w) {
                const o = n ? windowState(out, n) : out;
                if (o !== out) cursorState(o, bind);
                let cut: string | undefined;
                w = { out: o, json: o === out ? whole : () => (cut ??= JSON.stringify(o)), cuts: new Map(), growCuts: new Map() };
                wins.set(n, w);
              }
              return w;
            };
            for (const c of h.clients) {
              const w = winOf(c.win);
              if (!c.deltas) { c.send(w.json()); continue; }
              w.snap ??= { rev: nextRev(h), items: w.out.items };
              const by = c.grows ? w.growCuts : w.cuts;
              let m = by.get(c.base);
              if (m === undefined) by.set(c.base, (m = pushMessage(w.out, w.json, w.snap.rev, c.base, c.grows)));
              c.base = w.snap;
              c.send(m);
            }
            h.latest = next;
          };
          h.push = push;
          const trackRun = (): Promise<void> | undefined => {
            const task = runTaskOf(h.view.value);
            if (task === undefined) { h.runStart = undefined; return; }
            const rs = h.runStart;
            if (rs && rs.taskId === task && (rs.at !== undefined || rs.pending || Date.now() - rs.tried < 1000)) return;
            const next: RunStart = { taskId: task, pending: true, tried: Date.now() };
            h.runStart = next;
            return runStartedAt(agent, h.view.value).then((at) => {
              next.pending = false;
              next.at = at;
              if (h.runStart === next && at !== undefined && h.timer === undefined) push();
            });
          };
          const setHead = (head: Head | undefined) => {
            if (h.headKnown && sameHead(head, h.head)) return;
            h.head = head;
            h.headKnown = true;
            if (h.timer === undefined) push();
          };
          const trackHead = () => {
            const seq = ++h.headSeq;
            return headFor(conv).then((head) => { if (seq === h.headSeq) setHead(head); });
          };
          h.retrackHead = () => { void trackHead(); }; // headsChanged (a branch switch, Stage 3.1e)
          void firstHead.then((head) => { if (h.headSeq === 0) setHead(head); });
          await trackRun();
          h.last = hubState(h).out; // (Stage 12.1c: its JSON is made by the first push that sends it whole)
          const unsub = view.subscribe(() => {
            h.timer ??= setTimeout(() => {
              h.timer = undefined;
              void trackRun();
              void trackHead();
              push();
            }, 80);
            clearTimeout(h.headTimer);
            h.headTimer = setTimeout(() => { h.headTimer = undefined; void trackHead(); }, headFresh + 100);
          });
          h.unsubscribe = typeof unsub === "function" ? unsub : undefined;
          return h;
        });
      })();
      hubs.set(id, p);
      p.catch(() => hubs.delete(id));
    }
    const hub = await p;
    const client: HubClient = { send, deltas, grows, win };
    hub.clients.add(client);
    let done = false;
    const detach = () => {
      if (done) return;
      done = true;
      hub.clients.delete(client);
      if (hub.clients.size === 0 && hubs.get(id) === p) {
        hub.disposed = true;
        clearTimeout(hub.timer);
        clearTimeout(hub.headTimer);
        hub.unsubscribe?.();
        hub.view.dispose?.();
        hubs.delete(id);
      }
    };
    // a fresh summary, not hub.latest: that one carries live.now from the last view change, which can be seconds old
    // during a backoff or a long tool run (the client takes live.now as the server's current time); with `have` only what
    // is new when it matches (Stage 4.5c); with `deltas` it names itself (rev) and is the base of the next push (Stage 4.6a)
    try {
      const { out, first } = hubState(hub, have, win);
      if (!deltas) send(JSON.stringify(first));
      else {
        const rev = nextRev(hub);
        client.base = { rev, items: out.items };
        send(JSON.stringify(revState(first, rev)));
      }
    } catch (e) {
      // (Stage 4.9c) the client that could not get its first state leaves at once (the last one closes the hub's watch)
      detach();
      throw e;
    }
    return detach;
  }
  const hubStats = () => ({ hubs: hubs.size });
  const hubWork = async () => {
    const out: Record<string, { states: number; json: number }> = {};
    for (const [id, p] of hubs) { const h = await p.catch(() => undefined); if (h) out[id] = { ...h.work }; }
    return out;
  };
  /**
   * (Stage 13.0g) Every open session's state made and pushed again (the masking switch changed what it shows): the
   * transcript at once, then (Stage 13.0i) what each contributor loaded, a goal's or a running command's text, as it loads.
   */
  const pushAll = () => {
    for (const [id, p] of hubs) {
      void p.then((h) => h.push?.(), () => {});
      for (const c of hubContributors()) void refreshState(id, c.key).catch(() => {});
    }
  };
  return { attach, pushAll, refreshState, refreshStateAll, headsChanged, summaryOpts, hubStats, hubWork, hubs };
}
