// HTTP and session helpers for server tests (Stage 3.0q: the copies in server-projects / server-providers, shared by
// the files they were split into). A JSON client that keeps every response body (for leak sweeps), and condition
// polling for a session's reply or its tool runs (20 ms steps, a time cap). Stage 5.4i: a session's state (stateOf,
// pollState: tests/helpers/poll.ts), a new session and a message (newSession, send), which test files kept copies of.
import { expect } from "bun:test";
import { poll, type PollOptions } from "./poll.ts";
import { TEST_PROJECT } from "./server.ts";

export const J = { "content-type": "application/json" };

export type Client = ReturnType<typeof client>;

/**
 * A JSON client for `base`: get / post (POST sends Origin + JSON content-type unless `headers` are given) / del (a
 * DELETE with Origin, Stage 5.4k) answer `{ status, j }` (j = the parsed body, `{}` when it is not JSON); `bodies` holds
 * every response text. `extra` headers go on every get, default post and del.
 */
export function client(base: string, extra: Record<string, string> = {}) {
  const bodies: string[] = [];
  const call = async (path: string, init: RequestInit = {}) => {
    const r = await fetch(`${base}${path}`, init);
    const t = await r.text();
    bodies.push(t);
    let j: any = {};
    try { j = JSON.parse(t); } catch {}
    return { status: r.status, j };
  };
  const get = (path: string) => call(path, { headers: extra });
  const post = (path: string, body: unknown, headers: Record<string, string> = { origin: base, ...J, ...extra }) =>
    call(path, { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) });
  const del = (path: string) => call(path, { method: "DELETE", headers: { origin: base, ...J, ...extra } });
  return { bodies, call, get, post, del };
}

type Getter = { get: (path: string) => Promise<{ j: any }> };

/** Session `id`'s state: GET /api/sessions/<id>/state's body (Stage 5.4i: the files' own `state` copies). */
export const stateOf = async (c: Getter, id: string): Promise<any> => (await c.get(`/api/sessions/${id}/state`)).j;

/**
 * Polls session `id`'s state (tests/helpers/poll.ts poll; default cap 10 s, step 20 ms) until `pick(state)` is truthy,
 * and returns that value; a timeout says `o.what` (default "session <id>'s state") and the end of the last state.
 */
export async function pollState<T>(c: Getter, id: string, pick: (st: any) => T, o: PollOptions & { what?: string } = {}): Promise<NonNullable<T>> {
  let st: any;
  return poll(o.what ?? `session ${id}'s state`, async () => pick(st = await stateOf(c, id)), { last: () => st, ...o });
}

/** A new session: POST /api/sessions with `body` over the seeded TEST_PROJECT; checks 201, returns its id. */
export async function newSession(c: Client, body: Record<string, unknown> = {}): Promise<string> {
  const r = await c.post("/api/sessions", { projectId: TEST_PROJECT, ...body });
  expect(r.status).toBe(201);
  return String(r.j.id);
}

/** A message to session `id` (`extra`: whenBusy, requestId, ...): checks 202 with no error code, returns its submission id. */
export async function send(c: Client, id: string, text: string, extra: Record<string, unknown> = {}): Promise<string> {
  const r = await c.post(`/api/sessions/${id}/messages`, { text, ...extra });
  expect([r.status, r.j.code]).toEqual([202, undefined]);
  return String(r.j.id);
}

/** Waits until session `id` is idle and its last assistant / note item contains `want`; returns its text and the state. */
export async function waitReply(c: Getter, id: string, want: string, ms = 10_000) {
  let st: any = {};
  const until = Date.now() + ms;
  for (;;) {
    st = (await c.get(`/api/sessions/${id}/state`)).j;
    const last = [...(st.items ?? [])].reverse().find((x: any) => x.type === "assistant" || x.type === "note");
    if (!st.busy && last && String(last.text ?? JSON.stringify(last)).includes(want)) return { text: String(last.text), state: st };
    if (Date.now() > until) break;
    await Bun.sleep(20);
  }
  throw new Error(`no reply containing ${want}: ${JSON.stringify(st).slice(-500)}`);
}

/** Sends a message and waits until the session is idle with every tool finished; returns the new tool items. */
export async function runTools(c: Client, id: string, text: string, ms = 20_000): Promise<any[]> {
  const before = ((await c.get(`/api/sessions/${id}/state`)).j.items ?? []).filter((x: any) => x.type === "tool").length;
  const r = await c.post(`/api/sessions/${id}/messages`, { text });
  expect(r.status).toBe(202);
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const st = (await c.get(`/api/sessions/${id}/state`)).j;
    const tools = (st.items ?? []).filter((x: any) => x.type === "tool");
    if (!st.busy && tools.length > before && tools.every((t: any) => t.status !== "pending" && t.status !== "running")) return tools.slice(before);
    await Bun.sleep(20);
  }
  throw new Error(`tool did not finish: ${JSON.stringify((await c.get(`/api/sessions/${id}/state`)).j).slice(-800)}`);
}

/** One stub bash run (STUB_BASH:<cmd>) in session `id`: its tool item. */
export const sh = (c: Client, id: string, cmd: string) => runTools(c, id, `STUB_BASH:${cmd}`).then((t) => t[0]);
/** One stub tool call (STUB_TOOL:<name> <args>) in session `id`: its tool item. */
export const tool = (c: Client, id: string, name: string, args: unknown) => runTools(c, id, `STUB_TOOL:${name} ${JSON.stringify(args)}`).then((t) => t[0]);

/**
 * The stub model's STUB_TOOLS answer ("tools=<names, comma-separated> codemode=<yes|no>", src/models.ts) as the offered
 * tool names and the code mode flag (Stage 3.3c). A test checks the tools it knows as an ordered subsequence
 * (`missingFrom(names, [...])`, tests/helpers/source.ts) and the ones that must be absent, never the exact list: another
 * feature's new tool does not break it. Anything else (a reply that is not such an answer) throws.
 */
export function stubTools(text: string): { names: string[]; codemode: boolean } {
  const m = /^tools=(\S*) codemode=(yes|no)$/.exec(String(text).trim());
  if (!m) throw new Error(`not a STUB_TOOLS answer: ${String(text).slice(0, 300)}`);
  return { names: m[1] ? m[1].split(",") : [], codemode: m[2] === "yes" };
}

/**
 * An open /events stream of session `id` (Stage 3.5u): resolves once a pushed state (`data:` blocks; named events such
 * as `sessions` are skipped) matches `pred` (default: the first one), within `ms`. The stream stays open, so the server's
 * hub for the session stays attached: a test changes something after this resolves and waits with `until(pred, ms)` for
 * the push (a stream opened after the change would load every field fresh and prove nothing). `state` is the latest
 * state seen; `close()` ends the reader (call it in a finally). Waits poll every 10 ms up to their cap; `until` tests
 * every state that arrived since its last poll, not only the latest.
 * `quiet(ids)`: resolves once the stream's `sessions` events (src/activity.ts, pushed PUSH_DELAY_MS after a run starts
 * or ends; the first one, the attach snapshot, is not counted) told each of `ids` ended and the latest one has none of
 * them busy: what a feature does on that push (reload a field) is then started, so a change made after it is not picked
 * up by it by chance. Open the stream before those runs.
 */
export async function sseState(base: string, id: string, pred: (st: any) => unknown = () => true, ms = 10_000) {
  const seen: any[] = [];
  const sessions: any[] = [];
  const ac = new AbortController();
  let ended = false;
  void (async () => {
    try {
      const r = await fetch(`${base}/api/sessions/${id}/events`, { signal: ac.signal });
      const reader = (r.body as ReadableStream<Uint8Array>).getReader();
      ac.signal.addEventListener("abort", () => { void reader.cancel().catch(() => {}); }, { once: true });
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        buf += dec.decode(value, { stream: true });
        const parts = buf.split("\n\n");
        buf = parts.pop() ?? "";
        for (const p of parts) {
          const m = /^data: (.*)$/m.exec(p);
          if (!m) continue;
          const ev = /^event: (.*)$/m.exec(p)?.[1];
          if (ev === undefined) seen.push(JSON.parse(m[1]));
          else if (ev === "sessions") sessions.push(JSON.parse(m[1]));
        }
      }
    } catch {} finally { ended = true; }
  })();
  const close = () => ac.abort();
  /**
   * Resolves with the first state, from the latest one at the call on, that matches `want`: every state that arrived
   * since the last poll is tested, so a match followed by another push within one 10 ms poll is not missed.
   */
  const until = async (want: (st: any) => unknown, cap = 10_000) => {
    const end = Date.now() + cap;
    let i = Math.max(0, seen.length - 1);
    for (;;) {
      for (; i < seen.length; i++) if (want(seen[i])) return seen[i];
      if (ended || Date.now() > end) throw new Error(`no matching state on /api/sessions/${id}/events${ended ? " (stream ended)" : ""}: ${JSON.stringify(seen[seen.length - 1] ?? null).slice(-800)}`);
      await Bun.sleep(10);
    }
  };
  const quiet = async (ids: string[], cap = 10_000) => {
    const end = Date.now() + cap;
    for (;;) {
      const later = sessions.slice(1);
      const last = later[later.length - 1];
      if (last && ids.every((i) => later.some((e) => i in (e.ended ?? {}))) && !ids.some((i) => (last.busy ?? []).includes(i))) return;
      if (ended || Date.now() > end) throw new Error(`/api/sessions/${id}/events: no sessions event told ${ids.join(", ")} ended: ${JSON.stringify(sessions).slice(-800)}`);
      await Bun.sleep(10);
    }
  };
  try {
    await until(pred, ms);
  } catch (e) { close(); throw e; }
  return { get state() { return seen[seen.length - 1]; }, get states() { return seen; }, until, quiet, close };
}

export type SseEvent = { event?: string; data: string };

/**
 * An open SSE stream at `url` (Stage 5.4k: the test files' own readers of a session's /events, the list's
 * /api/sessions/events and others), once its headers came: `status`; `events`, every block so far in order ({ event:
 * its name, none for a session's state; data: its data text }); `text`, the raw text so far; `until(what, ok, ms)`
 * polls (tests/helpers/poll.ts) until `ok(events, text)` holds and returns that value, and throws once the stream ended
 * without it; `close()` ends the stream (call it in a finally; so does `o.signal`'s abort); `ended`, whether it did.
 * `o.each` is called with each block as it comes.
 */
export async function sseEvents(url: string, o: { headers?: Record<string, string>; signal?: AbortSignal; each?: (e: SseEvent) => void } = {}) {
  const ac = new AbortController();
  o.signal?.addEventListener("abort", () => ac.abort(), { once: true });
  const r = await fetch(url, { signal: ac.signal, headers: o.headers ?? {} });
  const events: SseEvent[] = [];
  let text = "", ended = false;
  void (async () => {
    try {
      const reader = (r.body as ReadableStream<Uint8Array>).getReader();
      ac.signal.addEventListener("abort", () => { void reader.cancel().catch(() => {}); }, { once: true });
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        const s = dec.decode(value, { stream: true });
        text += s;
        buf += s;
        const parts = buf.split("\n\n");
        buf = parts.pop() ?? "";
        for (const p of parts) {
          const data = [...p.matchAll(/^data: ?(.*)$/gm)].map((m) => m[1]).join("\n");
          const event = /^event: (.*)$/m.exec(p)?.[1];
          if (!data && !event) continue;
          const e: SseEvent = event === undefined ? { data } : { event, data };
          events.push(e);
          o.each?.(e);
        }
      }
    } catch {} finally { ended = true; }
  })();
  const until = async <T>(what: string, ok: (events: SseEvent[], text: string) => T, ms = 10_000): Promise<NonNullable<T>> =>
    poll(what, () => { const v = ok(events, text); if (!v && ended) throw new Error(`${what}: the stream ended: ${text.slice(-600)}`); return v; }, { ms, every: 10, last: () => text.slice(-600) });
  return { status: r.status, events, get text() { return text; }, get ended() { return ended; }, until, close: () => ac.abort() };
}
