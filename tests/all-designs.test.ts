// Every design in every session, the server side (Stage 4.5b, D209; src/features/all-designs.ts, src/design/store.ts
// sessions()): one entry per session with designs (the newest design first), each design's current version, how many
// it keeps and its open comments; deleted, archived and PiP sessions left out, a subagent's kept; the bounds (sessions,
// designs per session, the folders looked at) with what was left out counted; display-masked; a session's designs.json
// read again only when it changed (the stamp), the cache dropping sessions no longer listed; the store's sessions()
// (only real folders with a real index). Over HTTP: auth (token mode), Host and Origin checks, 405, the switch.
// In-process agent and store for the logic; one token-mode server. Run: bun test tests/all-designs.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ALL_DESIGNS_PER_SESSION, ALL_DESIGNS_SESSIONS, allDesignsReader, designEntry, registerAllDesignsRoutes, sessionEntries } from "../src/features/all-designs.ts";
import { designStore } from "../src/design/store.ts";
import { cleanEnv, ROOT, tmpHome } from "./helpers/env.ts";
import { maskingOn } from "./helpers/masking.ts";
import { startServer, TEST_PROJECT, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-all-designs-");
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const SECRET = "ghp_" + "Z9y8X7w6V5u4T3s2R1q0P9o8N7m6L5k4J3i2";
const page = (s: string) => `<!doctype html><html><body><h1 data-pid="hero">${s}</h1></body></html>`;
const v = (n: number, at: number) => ({ n, at, origin: "pi", sha256: "x", size: 1 });

describe("designEntry and sessionEntries", () => {
  test("a design's current (newest) version, how many it keeps, pruned, its open comments; none without a version; the newest first", () => {
    const d = (id: string, versions: any[], extra: object = {}) => ({ id, source: id.startsWith("a-") ? "archify" : "html", name: id.slice(2), createdAt: 1, versions, ...extra }) as any;
    expect(designEntry(d("h-one", [v(3, 30), v(1, 10), v(2, 20)], { title: "One", pruned: 2 }), 4)).toEqual({ id: "h-one", source: "html", name: "one", title: "One", version: 3, at: 30, versions: 3, pruned: 2, open: 4 });
    expect(designEntry(d("a-flow", [v(1, 5)], { type: "workflow" }), 0)).toEqual({ id: "a-flow", source: "archify", name: "flow", type: "workflow", version: 1, at: 5, versions: 1, open: 0 });
    expect([designEntry(d("h-none", []), 0), designEntry(d("h-bad", [{ n: 0, at: 1 }, { n: "2" }]), 0), designEntry({ id: "x", source: "svg", versions: [v(1, 1)] } as any, 0)]).toEqual([undefined, undefined, undefined]);
    const comments = [{ design: "h-old", resolved: false }, { design: "h-old", resolved: true }, { design: "h-old", resolved: false }, { design: "h-new", resolved: true }] as any[];
    const got = sessionEntries([d("h-old", [v(1, 100)]), d("h-empty", []), d("h-new", [v(1, 50), v(2, 200)]), d("h-tie", [v(1, 100)])], comments);
    expect(got.map((e) => [e.id, e.version, e.open])).toEqual([["h-new", 2, 0], ["h-old", 1, 2], ["h-tie", 1, 0]]);
  });
});

describe("the collector over a store (in-process agent)", () => {
  let A: typeof import("../src/agent.ts"), agent: any;
  const dir = join(tmp, "ws"), dataDir = join(tmp, "data");
  const store = designStore({ dataDir });
  const ids: Record<string, string> = {};
  const meta = (cid: string) => agent.harness.snapshot(A.SessionMeta, Number(cid), A.context);
  const deps = (on = true) => ({ meta, projectOf: (m: any) => agent.projectOf(m), on, now: () => 42 });
  const add = (key: string, name: string, html: string, more: object = {}) => store.addVersion(ids[key]!, { source: "html", name, origin: "pi", html, ...more });
  const setMeta = async (key: string, f: (m: any) => void) => {
    const c = await agent.harness.conversation(Number(ids[key]), A.context);
    await c.commit(async (tx: any) => f(await tx.doc(A.SessionMeta, c.id)), A.context);
  };
  beforeAll(async () => {
    mkdirSync(dir, { recursive: true });
    A = await import("../src/agent.ts");
    agent = await A.openAgent({ stub: true, dbPath: join(tmp, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log() {} });
    for (const [k, title] of [["older", "Older work"], ["newer", `Key ${SECRET} page`], ["archived", "Archived"], ["deleted", "Deleted"], ["pip", "PiP"], ["child", "A subagent"], ["none", "No designs"], ["emptied", "Emptied"]]) {
      const s: any = await A.createSession(agent, dir);
      await A.renameSession(s, title);
      ids[k] = String(s.id);
    }
    await add("older", "landing", page("1"), { title: "Landing" });
    await add("older", "landing", page("2"));
    await store.addVersion(ids.older!, { source: "archify", name: "flow", origin: "import", html: page("f"), type: "workflow" });
    const c1 = await store.addComment(ids.older!, { design: "h-landing", version: 2, target: { kind: "pid", id: "hero", tag: "h1", text: "x", at: { x: 1, y: 1 } }, text: "bigger" });
    await store.addComment(ids.older!, { design: "h-landing", version: 1, target: { kind: "pid", id: "hero", tag: "h1", text: "x", at: { x: 1, y: 1 } }, text: "done" });
    await store.patchComment(ids.older!, "2", { resolved: true });
    expect(c1.id).toBe("1");
    for (const k of ["archived", "deleted", "pip", "child", "emptied"]) await add(k, "p", page(k));
    await new Promise((r) => setTimeout(r, 5));
    await add("newer", "pricing", page("p"), { title: "Pricing" });
    await store.remove(ids.emptied!, "h-p"); // (a designs.json with no design left)
    await A.archiveSession(await agent.harness.conversation(Number(ids.archived), A.context), true);
    await setMeta("deleted", (m) => { m.deletedAt = Date.now(); });
    await setMeta("pip", (m) => { m.pip = { at: 1 }; });
    await setMeta("child", (m) => { m.parent = { sessionId: ids.older, kind: "subagent", name: "kid" }; });
    // not sessions' folders: a name that is no session id, a link to a real one, a folder whose index is a link
    const top = join(dataDir, "design");
    mkdirSync(join(top, "notes"), { recursive: true });
    writeFileSync(join(top, "notes", "designs.json"), "{}");
    symlinkSync(join(top, ids.older!), join(top, "999999"));
    mkdirSync(join(top, "888888"));
    symlinkSync(join(top, ids.older!, "designs.json"), join(top, "888888", "designs.json"));
  });
  afterAll(async () => { await agent?.harness.close(A.context).catch(() => {}); });

  test("store.sessions(): the real folders with a real index, the newest write first, stamps that change with a write", async () => {
    const s = store.sessions();
    expect(s.map((x) => x.cid).sort()).toEqual(["older", "newer", "archived", "deleted", "pip", "child", "emptied"].map((k) => ids[k]!).sort());
    expect(s[0]!.cid).toBe(ids.emptied); // (written last: the remove)
    const before = s.find((x) => x.cid === ids.older)!.stamp;
    await store.patchComment(ids.older!, "2", { resolved: true }); // (a comment change rewrites designs.json too)
    expect(store.sessions().find((x) => x.cid === ids.older)!.stamp).not.toBe(before);
    expect(designStore({ dataDir: join(tmp, "nothing") }).sessions()).toEqual([]);
  });

  test("the listed sessions (deleted, archived, PiP and design-less ones left out; a subagent's kept), the newest design first; masked", async () => {
    maskingOn();
    const r = allDesignsReader(store);
    const all = await r.collect(deps());
    expect([all.on, all.now, all.more]).toEqual([true, 42, 0]);
    expect(all.sessions.map((s) => s.id)).toEqual([ids.newer, ids.child, ids.older]);
    const older = all.sessions.find((s) => s.id === ids.older)!;
    expect([older.title, older.more, typeof older.projectId, older.at === Math.max(...older.designs.map((d) => d.at))]).toEqual(["Older work", 0, "string", true]);
    expect(older.designs.map((d) => [d.id, d.source, d.title, d.type, d.version, d.versions, d.open])).toEqual([
      ["a-flow", "archify", undefined, "workflow", 1, 1, 0],
      ["h-landing", "html", "Landing", undefined, 2, 2, 1],
    ]);
    expect(all.sessions[0]!.title).toBe("Key [REDACTED] page");
    expect(JSON.stringify(all)).not.toContain("ghp_");
    expect((await r.collect(deps(false))).on).toBe(false);
  });

  test("bounds: sessions, designs per session and the folders looked at; what was left out is counted", async () => {
    expect([ALL_DESIGNS_SESSIONS, ALL_DESIGNS_PER_SESSION]).toEqual([200, 50]);
    const two = await allDesignsReader(store, { sessions: 2, perSession: 1 }).collect(deps());
    expect([two.sessions.map((s) => s.id), two.more]).toEqual([[ids.newer, ids.child], 1]);
    const one = await allDesignsReader(store, { perSession: 1 }).collect(deps());
    expect(one.sessions.find((s) => s.id === ids.older)).toMatchObject({ more: 1, designs: [{ id: "a-flow" }] });
    // the scan: the two folders written last, the others counted as left out
    const firstTwo = store.sessions().slice(0, 2).map((x) => x.cid);
    const listed = (await allDesignsReader(store).collect(deps())).sessions.map((s) => s.id);
    const scan = await allDesignsReader(store, { scan: 2 }).collect(deps());
    expect([scan.sessions.map((s) => s.id), scan.more]).toEqual([listed.filter((id) => firstTwo.includes(id)), store.sessions().length - 2]);
  });

  test("cheap: a session is read again only when its designs.json changed; sessions no longer listed leave the cache", async () => {
    maskingOn();
    const r = allDesignsReader(store);
    await r.collect(deps());
    const first = r.reads;
    expect([first, r.cached]).toEqual([4, 4]); // newer, child, older, emptied (read: it has no design left)
    await r.collect(deps());
    expect(r.reads).toBe(first);
    await add("child", "p", page("child 2"));
    const after = await r.collect(deps());
    expect([r.reads, after.sessions.find((s) => s.id === ids.child)!.designs[0]!.version, after.sessions[0]!.id]).toEqual([first + 1, 2, ids.child]);
    // a design title holding a secret registered after it was saved: masked when served
    const idx = join(dataDir, "design", ids.child!, "designs.json");
    const j = JSON.parse(await Bun.file(idx).text());
    j.designs[0].title = `Leak ${SECRET}`;
    writeFileSync(idx, JSON.stringify(j));
    const masked = await r.collect(deps());
    expect([r.reads, masked.sessions[0]!.designs[0]!.title]).toEqual([first + 2, "Leak [REDACTED]"]);
    await setMeta("child", (m) => { m.archivedAt = Date.now(); });
    try {
      const gone = await r.collect(deps());
      expect([gone.sessions.map((s) => s.id).includes(ids.child!), r.cached]).toEqual([false, 3]);
    } finally { await setMeta("child", (m) => { delete m.archivedAt; }); }
    // one collection at a time: two calls at once share it
    const [a, b] = [r.collect(deps()), r.collect(deps())];
    expect(a).toBe(b);
    await a;
  });

  test("the route: GET answers, any other method 405", async () => {
    const routes = new Map<string, (c: any) => Promise<Response>>();
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
    registerAllDesignsRoutes({ route: (p: any, _o: any, h: any) => { routes.set(String(p), h); }, json, agent, store, extensions: { isEnabled: (id: string) => id === "design" } } as any);
    const h = routes.get("/api/design/all")!;
    const got: any = await (await h({ req: new Request("http://x/api/design/all") })).json();
    expect([got.on, got.sessions.map((s: any) => s.id)]).toEqual([true, [ids.child, ids.newer, ids.older]]);
    expect((await h({ req: new Request("http://x/api/design/all", { method: "POST" }) })).status).toBe(405);
  });
});

describe("over HTTP (token mode)", () => {
  let s: Srv, token = "", sid = "";
  const home = join(tmp, "home");
  const call = async (path: string, o: { auth?: boolean; method?: string; headers?: Record<string, string> } = {}) => {
    const headers: Record<string, string> = { ...(o.auth ? { authorization: `Bearer ${token}` } : {}), ...o.headers };
    const r = await fetch(s.base + path, { method: o.method ?? "GET", headers });
    let j: any;
    try { j = await r.json(); } catch {}
    return { status: r.status, j };
  };
  beforeAll(async () => {
    const r = Bun.spawnSync([process.execPath, join(ROOT, "bin/piayn.ts"), "token", "--home", home], { env: { ...process.env, PIAYN_STUB: "1" } as Record<string, string> });
    token = r.stdout.toString().trim();
    s = await startServer({ home, seedProject: true, args: ["--auth", "token"] });
    const made = await fetch(`${s.base}/api/sessions`, { method: "POST", headers: { origin: s.base, "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ projectId: TEST_PROJECT }) });
    sid = String(((await made.json()) as any).id);
    // the designs: written into the server's store from here (the files are the store's truth; a restart reads them the same)
    await designStore({ dataDir: join(home, "data") }).addVersion(sid, { source: "html", name: "home", origin: "pi", html: page("home"), title: "Home" });
  }, 40_000);
  afterAll(async () => { await s?.stop(); });

  test("auth, Host and Origin as for every route; the answer with the session's design; the switch; 405", async () => {
    expect((await call("/api/design/all")).status).toBe(401);
    expect((await call("/api/design/all", { auth: true, headers: { host: "evil.example" } })).status).toBe(421);
    expect((await call("/api/design/all", { auth: true, headers: { origin: "http://evil.example" } })).status).toBe(403);
    const ok = await call("/api/design/all", { auth: true, headers: { origin: s.base } });
    expect([ok.status, ok.j.on, ok.j.more, ok.j.sessions.length, ok.j.sessions[0].id, ok.j.sessions[0].projectId, ok.j.sessions[0].designs]).toEqual([200, false, 0, 1, sid, TEST_PROJECT, [{ id: "h-home", source: "html", name: "home", title: "Home", version: 1, at: expect.any(Number), versions: 1, open: 0 }]]);
    const on = await fetch(`${s.base}/api/extensions`, { method: "POST", headers: { origin: s.base, "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ id: "design", on: true }) });
    expect(on.status).toBe(200);
    expect((await call("/api/design/all", { auth: true })).j.on).toBe(true);
    expect((await call("/api/design/all", { auth: true, method: "POST", headers: { origin: s.base, "content-type": "application/json" } })).status).toBe(405);
  });
});
