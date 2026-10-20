// HTTP and session helpers for server tests (Stage 3.0q: the copies in server-projects / server-providers, shared by
// the files they were split into). A JSON client that keeps every response body (for leak sweeps), and condition
// polling for a session's reply or its tool runs (20 ms steps, a time cap).
import { expect } from "bun:test";

export const J = { "content-type": "application/json" };

export type Client = ReturnType<typeof client>;

/**
 * A JSON client for `base`: get / post (POST sends Origin + JSON content-type unless `headers` are given) answer
 * `{ status, j }` (j = the parsed body, `{}` when it is not JSON); `bodies` holds every response text. `extra` headers
 * go on every get and default post.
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
  return { bodies, call, get, post };
}

type Getter = { get: (path: string) => Promise<{ j: any }> };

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
