// Find in session (Stage 2.5i): agent.ts searchText / searchItems over summarize's items (what is searched, newest
// first, n within an entry, snippets, masking, the cap), and GET /api/sessions/:id/search over HTTP (stub server, temp
// home): a match before a compaction (earlier history), a secret neither found nor shown, 400 bad_find_query / 404 / 405.
// Run: bun test tests/find.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import * as A from "../src/agent.ts";
import { registerSecret } from "../src/mask.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { maskingOn } from "./helpers/masking.ts";
import { startServer } from "./helpers/server.ts";
import { poll } from "./helpers/poll.ts";

cleanEnv();

const ROOT = join(import.meta.dir, "..");
const tmp = tmpHome("piayn-find-");
const SECRET = "find-known-secret-value-5c1f9e0a7b3d42";
registerSecret(SECRET, "find test secret");

const user = (id: number, text: string) => ({ id, kind: "pi.user", model: [{ role: "user", content: text, timestamp: 1_760_000_000_000 + id }] });
const turn = (id: number, think: string, text: string, cmd: string) => ({ id, kind: "pi.assistant", byTaskId: 1, model: [{ role: "assistant", stopReason: "toolUse", content: [{ type: "thinking", thinking: think }, { type: "text", text }, { type: "toolCall", id: `c${id}`, name: "bash", arguments: { command: cmd } }] }] });
const result = (id: number, cid: string, out: string) => ({ id, kind: "pi.tool-result", model: [{ role: "toolResult", toolCallId: cid, content: [{ type: "text", text: out }], isError: false }] });
const answer = (id: number, text: string) => ({ id, kind: "pi.assistant", byTaskId: 1, model: [{ role: "assistant", stopReason: "stop", content: [{ type: "text", text }] }] });
const items = (entries: any[]) => A.summarize({ entries, docs: {} }, { full: true }).items;

describe("searchItems", () => {
  const entries = [
    user(1, "Please look at the Parser module"),
    turn(2, "the parser lives in src", "Reading the parser now.", "grep -n parser src/parse.ts"),
    result(3, "c2", "src/parse.ts:12: export function parser() {}"),
    answer(4, `Done: the PARSER is fine. The key was ${SECRET}.`),
    { id: 5, kind: "pi.compaction", head: 1, model: [{ role: "user", content: "The conversation history before this point was compacted into the following summary:\n\n<summary>\nworked on the parser\n</summary>" }] },
  ];

  test("newest first, one match per item, case-insensitive; n places it among its entry's items", () => {
    const r = A.searchItems(items(entries), "parser");
    expect(r.total).toBe(r.matches.length);
    expect(r.matches.map((m) => [m.entryId, m.type, m.n])).toEqual([
      [5, "note", 0], // the compaction's summary
      [4, "assistant", 0],
      [2, "tool", 2], // its command and its output (the result's entry is the call's card)
      [2, "assistant", 1],
      [2, "thinking", 0],
      [1, "user", 0],
    ]);
    const u = r.matches.at(-1)!;
    expect(u.snippet.slice(u.from, u.from + u.len)).toBe("Parser");
    expect(u.at).toBe(1_760_000_000_001);
    expect(r.matches[2].name).toBe("bash");
  });

  test("white space in the query matches any run of it; a blank query matches nothing", () => {
    expect(A.searchItems(items([user(1, "alpha\n\n  beta")]), "  alpha   beta ").total).toBe(1);
    expect(A.searchItems(items(entries), "   ")).toEqual({ matches: [], total: 0 });
  });

  test("a secret is masked before the search: never found, never in a snippet", () => {
    maskingOn();
    expect(A.searchItems(items(entries), SECRET).total).toBe(0);
    expect(A.searchItems(items(entries), SECRET.slice(0, 20)).total).toBe(0);
    const r = A.searchItems(items(entries), "the key was");
    expect(r.total).toBe(1);
    expect(JSON.stringify(r)).not.toContain(SECRET);
  });

  test("snippets: context around the first hit, ellipses where cut, the hit's place kept", () => {
    const long = `${"x".repeat(200)} needle ${"y".repeat(300)}`;
    const [m] = A.searchItems(items([user(1, long)]), "NEEDLE").matches;
    expect(m.snippet.startsWith("…")).toBe(true);
    expect(m.snippet.endsWith("…")).toBe(true);
    expect(m.snippet.length).toBeLessThan(160);
    expect(m.snippet.slice(m.from, m.from + m.len)).toBe("needle");
  });

  test("the hit's place is the text's own: a character that grows when lowercased (İ) before it does not shift it", () => {
    const [m] = A.searchItems(items([user(1, "İİİİ then the Needle. here")]), "needle").matches;
    expect(m.snippet.slice(m.from, m.from + m.len)).toBe("Needle");
    // regex specials are literal; the query's spaces match any run of white space, as in the browser (findRanges)
    const [n] = A.searchItems(items([user(1, "call f(x) [1]\n\n  then")]), "(x) [1] then").matches;
    expect(n.snippet.slice(n.from, n.from + n.len)).toBe("(x) [1] then");
  });

  test("at most max matches, total counts them all; queued items and notes' own lines are not searched", () => {
    const many = Array.from({ length: 30 }, (_, i) => user(i + 1, `word ${i}`));
    const r = A.searchItems(items(many), "word", 10);
    expect([r.matches.length, r.total, r.matches[0].entryId, r.matches[9].entryId]).toEqual([10, 30, 30, 21]);
    expect(A.searchItems([{ type: "user", text: "word", queued: true, entryId: 3 }, { type: "user", text: "word" }], "word").total).toBe(0);
    expect(A.searchItems(items([{ id: 1, kind: "pi.reset", model: [] }]), "fresh context").total).toBe(0);
  });

  test("(Stage 12.6d, D652) searchWords: every word in any order and place, newest first, masked items only; the find keeps its phrase", () => {
    maskingOn();
    expect(A.searchWords(items(entries), "FINE parser").matches.map((m) => [m.entryId, m.type])).toEqual([[4, "assistant"]]);
    expect(A.searchWords(items(entries), "src parser").matches.map((m) => [m.entryId, m.type, m.n])).toEqual([[2, "tool", 2], [2, "thinking", 0]]);
    expect(A.searchItems(items(entries), "src parser").total).toBe(0); // (a phrase: the words in that order)
    expect(A.searchWords(items(entries), "parser nowhere").total).toBe(0);
    expect(A.searchWords(items(entries), "  ")).toEqual({ matches: [], total: 0 });
    expect(A.searchWords(items(entries), `key ${SECRET.slice(0, 20)}`).total).toBe(0);
    const [m] = A.searchWords(items([user(1, `${"x".repeat(200)} needle (y) ${"z".repeat(300)}`)]), "(Y) NEEDLE").matches;
    expect(m.snippet.slice(m.from, m.from + m.len)).toBe("(y)"); // (the first word's hit; regex specials literal)
    const many = Array.from({ length: 30 }, (_, i) => user(i + 1, `word ${i} and more`));
    const r = A.searchWords(items(many), "more word", 10);
    expect([r.matches.length, r.total, r.matches[0].entryId]).toEqual([10, 30, 30]);
  });

  test("searchText: what each item says", () => {
    expect(A.searchText({ type: "user", text: "expanded", command: { typed: "/review x" } })).toBe("/review x\nexpanded");
    expect(A.searchText({ type: "tool", args: { path: "a.ts", oldText: "nope" }, output: "out" })).toBe("a.ts\nout");
    expect(A.searchText({ type: "note", code: "reset", text: "Started a fresh context.", handoff: "carry on" })).toBe("carry on");
    expect(A.searchText({ type: "working" })).toBe("");
  });

  test("(Stage 11.4o, AU1 #10) searchSession: the next query reuses the history's masking (the same matches); a new known secret masks it again", async () => {
    maskingOn();
    const M = await import("../src/mask.ts");
    const LATER = "find-later-secret-7a6b5c4d3e2f";
    const run = (i: number) => `${"x".repeat(50)}${i} the needle ${LATER} said ${"y".repeat(50)}`;
    const history = Array.from({ length: 40 }, (_, i) => user(i + 2, run(i)));
    history.unshift(turn(1, "looking for the needle", "Searching.", "grep -rn needle ."));
    const agent: any = { harness: { snapshot: async () => ({ createdAt: 1 }) } };
    const conv = { id: 1, watch: async () => ({ value: { docs: {} }, stop: async () => {} }), entries: async () => ({ items: history, next: undefined }) };
    let hashes = 0; // the login token's hash read: once per string masked (each has a 50-character run to scan)
    M.setTokenHashSource(() => { hashes++; return new Uint8Array(32); });
    try {
      const first = await A.searchSession(agent, conv, "needle");
      const firstHashes = hashes;
      hashes = 0;
      const again = await A.searchSession(agent, conv, "needle");
      expect(again).toEqual(first);
      expect(first.total).toBe(42);
      expect(first.matches.filter((m) => m.snippet.includes(LATER)).length).toBe(40);
      expect(firstHashes).toBeGreaterThanOrEqual(40);
      expect(hashes).toBeLessThanOrEqual(4); // (what masking depends on, read before and after)
      registerSecret(LATER, "find later secret");
      const masked = await A.searchSession(agent, conv, "needle");
      expect(masked.total).toBe(42);
      expect(masked.matches.filter((m) => m.snippet.includes(LATER)).length).toBe(0);
      expect((await A.searchSession(agent, conv, LATER)).total).toBe(0);
    } finally { M.setTokenHashSource(undefined); }
  });
});

// ---- over HTTP (a stub server on a random port, temp home) ----
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
const STUB_SECRET = "find-http-stub-secret-0123456789abcdef";
const SERVER_ENV = { HOME: testHome, PIAYN_STUB_SECRET: STUB_SECRET };

describe("GET /api/sessions/:id/search", () => {
  const P = join(tmp, "proj");
  mkdirSync(P, { recursive: true });
  let srv: Awaited<ReturnType<typeof startServer>>;
  let base = "", sid = "", other = "";
  const post = (path: string, body: unknown) => fetch(`${base}${path}`, { method: "POST", headers: { origin: base, "content-type": "application/json" }, body: JSON.stringify(body) });
  const get = async (path: string) => { const r = await fetch(`${base}${path}`); return { status: r.status, body: await r.json().catch(() => null) as any }; };
  const idle = (id = sid) => poll("the session to settle", async () => await (await fetch(`${base}/api/sessions/${id}/state`)).json() as any, { ok: (st: any) => !st.busy && !st.compacting && !(st.items ?? []).some((x: any) => x.queued), ms: 15_000 });
  const search = (q: string, id = sid) => get(`/api/sessions/${id}/search?q=${encodeURIComponent(q)}`);
  afterAll(async () => { await srv?.stop(); });

  test("finds messages before a compaction (not in the state any more), masked, newest first", async () => {
    maskingOn();
    srv = await startServer({ home: maskingOn(join(tmp, "home")), env: SERVER_ENV });
    base = srv.base;
    const p: any = await (await post("/api/projects", { path: P })).json();
    sid = (await (await post("/api/sessions", { projectId: p.id })).json() as any).id;
    other = (await (await post("/api/sessions", { projectId: p.id })).json() as any).id;
    for (const text of ["the zebra crossing", "STUB_SECRET", `STUB_BIG:${"lorem ipsum ".repeat(8000)}`, `STUB_BIG:${"dolor sit amet ".repeat(7000)}`]) {
      expect((await post(`/api/sessions/${sid}/messages`, { text })).status).toBe(202);
      await idle();
    }
    expect(["done", "started"]).toContain((await (await post(`/api/sessions/${sid}/compact`, {})).json() as any).outcome);
    await idle();
    expect((await post(`/api/sessions/${sid}/messages`, { text: "another Zebra here" })).status).toBe(202);
    const st = await idle();
    expect(st.items.some((i: any) => i.type === "user" && i.text === "the zebra crossing")).toBe(false);

    const r = await search("ZEBRA");
    expect(r.status).toBe(200);
    // (the stub echoes each message: "stub reply: <text>")
    expect(r.body.total).toBe(4);
    expect(r.body.matches.map((m: any) => [m.type, m.snippet])).toEqual([["assistant", "stub reply: another Zebra here"], ["user", "another Zebra here"], ["assistant", "stub reply: the zebra crossing"], ["user", "the zebra crossing"]]);
    const ids = r.body.matches.map((m: any) => m.entryId);
    expect(ids).toEqual([...ids].sort((a: number, b: number) => b - a));
    expect(r.body.matches[3].entryId).toBeLessThan(Math.min(...st.items.filter((i: any) => typeof i.entryId === "number").map((i: any) => i.entryId)));
    expect(r.body.matches[3]).toMatchObject({ n: 0, from: 4, len: 5 });

    // the stub's answer has the secret between "begin" and "middle": found by its words, never by the secret
    const s = await search("begin");
    expect(s.body.total).toBe(1);
    expect(s.body.matches[0].type).toBe("assistant");
    expect(JSON.stringify(s.body)).not.toContain(STUB_SECRET);
    expect((await search(STUB_SECRET)).body.total).toBe(0);
    // another session's messages are not this one's
    expect((await search("zebra", other)).body).toEqual({ matches: [], total: 0 });
    // the query is never logged
    expect(srv.log()).not.toContain("ZEBRA");
  }, 120000);

  test("a blank or too long query is 400 bad_find_query; unknown session 404; POST 405; a trailing id 404", async () => {
    for (const q of ["", "   ", "x".repeat(A.MAX_SEARCH_QUERY + 1)]) {
      const r = await search(q);
      expect([q.length, r.status, r.body.code, r.body.params]).toEqual([q.length, 400, "bad_find_query", { max: A.MAX_SEARCH_QUERY }]);
    }
    expect((await get(`/api/sessions/${sid}/search`)).status).toBe(400);
    expect((await search("x".repeat(A.MAX_SEARCH_QUERY))).status).toBe(200);
    expect((await search("zebra", "999999")).status).toBe(404);
    expect((await post(`/api/sessions/${sid}/search?q=zebra`, {})).status).toBe(405);
    expect((await get(`/api/sessions/${sid}/search/3?q=zebra`)).status).toBe(404);
  });
});
