// Sessions: the Stage 2.1 queue (steer / followUp / withdraw), rename / archive / delete, and the Stage 2.2a wording
// for cut-off answers (Stop vs restart).
// Run: bun test tests/unit-sessions.test.ts (split out of unit.test.ts in Stage 3.0b; every unit-*.test.ts file
// builds its own temp root, ports and project runner).
import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { chmodSync, mkdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { registerSecret } from "../src/mask.ts";
import { I18N_LOCALES } from "../src/static.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { gate } from "./helpers/gate.ts";
import { sseEvents } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
import { startServer, TEST_PROJECT, waitLog } from "./helpers/server.ts";
import { loadLib } from "./helpers/source.ts";
import { callsIn, fileNode, fnNode } from "./helpers/fn-ast.ts";
import ts from "typescript";
import { fakeDoc } from "./helpers/fakedom.ts";
import { maskingOn } from "./helpers/masking.ts";
import { viewState } from "../src/durable-views.ts";

// Environment independence (tests/helpers/env.ts cleanEnv): only PIAYN_TEST_PORT is taken from the caller; ambient provider credentials are removed.
cleanEnv();

// Port for the `cli(["serve", ...])` checks that are refused before they serve: PIAYN_TEST_PORT if set, else 0, which
// probes no port (a picked one could be taken by a parallel test worker, and the refusal would turn into exit 4).
const TEST_PORT = Number(process.env.PIAYN_TEST_PORT) || 0;
// Port for startServer: PIAYN_TEST_PORT pins it (scripts/qa.sh); otherwise none, so startServer picks a free port and
// picks again when another process takes it first (exit 4). A running server's port is s.port.
const SRV_PORT = process.env.PIAYN_TEST_PORT ? TEST_PORT : undefined;
const tmp = tmpHome("piayn-qa-");
const mode = (p: string) => (statSync(p).mode & 0o777).toString(8);
// the i18n runtime and its dictionaries first (as index.html loads them): lib.js looks texts up through PiaynI18n
for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("./helpers/i18n.ts");
const UI = loadLib();
const I18N = (globalThis as any).PiaynI18n;
// Every server test home gets TEST_PROJECT (startServer seedProject) and sessions are created in it (PJ).
const PJ = JSON.stringify({ projectId: TEST_PROJECT });
const J = { "content-type": "application/json" };

// Stage 2.1: while the agent works a message either steers (placed after the current tool round) or queues (followUp:
// runs after the answer); queued ones can be withdrawn. No new parser is added here (the queued bubble is plain text),
// so there is no pathological-input test for this stage.
describe("Stage 2.1 queue (steer / followUp / withdraw)", () => {
  test("summarize: queued items carry id + mode, image parts never reach state, long queued text is masked then cut", async () => {
    maskingOn();
    const { summarize } = await import("../src/agent.ts");
    const s = summarize({ entries: [], docs: { "pi.inbox": { items: [
      { id: 7, mode: "followUp", content: "hi" },
      { id: 8, mode: "steer", content: [{ type: "text", text: "a" }, { type: "image", data: "QUJDREVGR0hJSktMTU5PUA==", mimeType: "image/png" }] },
      { id: 9, mode: "write", entry: { kind: "x.y", model: [{ role: "user", content: "sum" }] } },
    ] } } });
    expect(s.items).toEqual([
      { type: "user", text: "hi", queued: true, id: "7", mode: "followUp" },
      { type: "user", text: "a", queued: true, id: "8", mode: "steer" },
      { type: "user", text: "sum", queued: true, id: "9", mode: "write" },
    ]);
    expect(JSON.stringify(s)).not.toContain("QUJD");
    const sec = "queue-known-secret-11223344";
    registerSecret(sec);
    const long = "x".repeat(3990) + sec + "y".repeat(6000);
    const t = summarize({ entries: [], docs: { "pi.inbox": { items: [{ id: 1, mode: "followUp", content: long }] } } }).items[0].text;
    expect([t.length, t.endsWith("…"), t.includes(sec.slice(0, 10))]).toEqual([4001, true, false]); // masked before the cut
  });

  test("itemKeys: queued inputs keyed by submission id; withdrawing a middle one keeps the others' nodes", () => {
    const items = [{ type: "user", text: "u" }, { type: "user", text: "a", queued: true, id: "5" }, { type: "user", text: "b", queued: true, id: "6" }, { type: "user", text: "c", queued: true, id: "7" }];
    expect(UI.itemKeys(items).slice(1)).toEqual(["q:5", "q:6", "q:7"]);
    const after = [items[0], items[1], items[3]];
    expect(UI.itemKeys(after).slice(1)).toEqual(["q:5", "q:7"]);
    const parent = fakeDoc.createElement("section");
    const make = (it: any) => { const n = fakeDoc.createElement("div"); n.textContent = it.text; return n; };
    const update = (n: any, it: any) => { n.textContent = it.text; };
    const run = (xs: any[]) => UI.reconcile(parent, UI.itemKeys(xs), xs, xs.map((i) => JSON.stringify(i)), make, update);
    run(items);
    expect(run(after)).toMatchObject({ removed: 1, kept: 3, created: 0, updated: 0 });
    expect(UI.itemKeys([{ type: "user", text: "z", queued: true }])).toEqual(["q:0"]); // no id: fallback counter
  });

  test("harness: steer / followUp modes, withdraw one / all (never a queued write), cap of 10, withdrawn texts never run", async () => {
    const { openAgent, createSession, sendMessage, withdrawQueued, QueueFull, MAX_QUEUED, summarize, context } = await import("../src/agent.ts");
    const { summarizedState } = await import("./helpers/agent-state.ts");
    const { InboxDoc } = await import("@earendil-works/pi-durable");
    const dir = join(tmp, "q21");
    mkdirSync(dir, { recursive: true });
    const agent = await openAgent({ stub: true, dbPath: join(dir, "q.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log() {} });
    const h: any = agent.harness;
    const inbox = async (c: any) => ((await h.snapshot(InboxDoc, c.id, context))?.items ?? []) as any[];
    // (Stage 5.4l) a run held by a gate never opened (tests/helpers/gate.ts; its abort ends it), not a long answer at a slow pace
    const busySession = async () => { const c: any = await createSession(agent, dir); await sendMessage(c, gate(dir, "busy").hold); return c; };
    try {
      // (c) modes: default steer, explicit followUp
      const a = await busySession();
      const s1 = await sendMessage(a, "steer-1");
      const f1 = await sendMessage(a, "follow-1", { whenBusy: "followUp" });
      const f2 = await sendMessage(a, "follow-2", { whenBusy: "followUp" });
      expect((await inbox(a)).map((i) => [String(i.id), i.mode, i.content])).toEqual([[s1.id, "steer", "steer-1"], [f1.id, "followUp", "follow-1"], [f2.id, "followUp", "follow-2"]]);
      // (d) withdraw one: 1, then 0; settled unanswered/aborted; another session's id is not found (0)
      const b = await busySession();
      expect(await withdrawQueued(b, Number(f1.id))).toBe(0);
      expect(await withdrawQueued(a, Number(f1.id))).toBe(1);
      expect(await withdrawQueued(a, Number(f1.id))).toBe(0);
      expect(await (await h.submission(Number(f1.id), context)).status(context)).toMatchObject({ status: "unanswered", reason: "aborted" });
      expect((await inbox(a)).map((i) => i.content)).toEqual(["steer-1", "follow-2"]);
      // (e) a queued write survives a withdraw by its id and a withdraw-all
      const w = await a.submit({ type: "write", entry: { kind: "piayn.test", model: [{ role: "user", content: "w", timestamp: 0 }] } }, context);
      expect((await inbox(a)).find((i) => i.id === w.id)?.mode).toBe("write");
      expect(await withdrawQueued(a, w.id)).toBe(0);
      expect(await withdrawQueued(a)).toBe(2);
      expect((await inbox(a)).map((i) => i.mode)).toEqual(["write"]);
      expect((await summarizedState(a)).items.filter((i: any) => i.queued).map((i: any) => i.mode)).toEqual(["write"]);
      // (f) cap: 10 queued inputs (the write does not count), the 11th is refused without touching the meta; a retry of
      // an admitted requestId is not refused and returns the same submission
      const ids: string[] = [];
      for (let i = 0; i < MAX_QUEUED; i++) ids.push((await sendMessage(b, `q${i}`, { requestId: `req-${i}`, whenBusy: i % 2 ? "steer" : "followUp" })).id);
      await expect(sendMessage(b, "eleventh", { requestId: "req-11", whenBusy: "followUp" })).rejects.toBeInstanceOf(QueueFull);
      expect(await sendMessage(b, "q3", { requestId: "req-3", whenBusy: "steer" })).toEqual({ id: ids[3] });
      expect((await inbox(b)).length).toBe(MAX_QUEUED);
      expect(await withdrawQueued(b)).toBe(MAX_QUEUED);
      // (f2, Stage 4.7m) the admission is in the meta's commit (Conversation.admit(tx, draft); pi-durable 1.5.2's
      // submit(tx, draft)): one that fails writes neither (no title, no updatedAt for a message that never went in)
      const { SessionMeta } = await import("../src/agent.ts");
      const t = await createSession(agent, dir);
      const meta0: any = await h.snapshot(SessionMeta, t.id, context);
      const adm = t.admit.bind(t);
      (t as any).admit = async (x: any, d: any) => { await adm(x, d); throw new Error("failed after the admission"); };
      await expect(sendMessage(t, "never titled", { requestId: "req-atomic" })).rejects.toThrow("failed after the admission");
      const meta1: any = await h.snapshot(SessionMeta, t.id, context);
      expect([meta1.title ?? "", meta1.updatedAt]).toEqual([meta0.title ?? "", meta0.updatedAt]);
      expect(await t.commit(async (tx: any) => tx.submissionByRequest(t.id, "req-atomic"), context)).toBeUndefined();
      (t as any).admit = adm;
      await sendMessage(t, "titled now", { requestId: "req-atomic" });
      expect((await h.snapshot(SessionMeta, t.id, context)).title).toBe("titled now");
      await t.abort(context);
      await b.abort(context);
      await a.abort(context);
      // (g) withdrawn follow-ups never run; the others do, one per turn in order
      const g = await createSession(agent, dir), gg = gate(dir, "g");
      await sendMessage(g, gg.hold);
      await sendMessage(g, "follow-a", { whenBusy: "followUp" });
      const gb = await sendMessage(g, "follow-b", { whenBusy: "followUp" });
      await sendMessage(g, "follow-c", { whenBusy: "followUp" });
      expect(await withdrawQueued(g, Number(gb.id))).toBe(1);
      gg.open();
      await g.waitForIdle(context);
      const v = await viewState(g, context);
      expect(summarize(v.value).items.filter((i: any) => i.type === "user").map((i: any) => i.text)).toEqual([gg.hold, "follow-a", "follow-c"]);
      v.dispose?.();
    } finally { await h.close(context).catch(() => {}); }
  }, 60000);

  test("UI wiring: whenBusy is sent, Esc-Esc ignores IME/repeat/consumed Escs, Stop warns about the queue", () => {
    // (Stage 8.7a: the send and Esc twice are web/core/composer.ts's - their behavior in tests/web-composer.test.tsx;
    // Stage 11.7g, D585: whenBusy, the send mode or the other one, run there: "while an IME composes …", "… ["one",
    // "followUp"], ["two", "steer"] …", interrupt)
    // the Escs Esc twice ignores (auto-repeat, isComposing, keyCode 229, one another part took): web-composer's "Esc twice
    // > while the agent works: …"
    // (the drawer's Esc, consumed: tests/web-frame.test.tsx "a phone: the menu button opens it ...; the scrim, Esc and Back close it")
    // (Stop's title with a queue: tests/web-composer.test.tsx "Send and Stop: an empty box cannot send; ...")
    expect(I18N.t("stop.withQueue")).toBe("정지 (대기 중인 메시지는 보류돼 직접 보낼 수 있어요)"); // (Stage 5.0d: held, not canceled)
    // (the close icon: a symbol of the sprite, once — tests/icons.test.ts "a standalone SVG of <symbol>s, each id once …",
    // "every icon name the page's markup, web/ and public/ scripts use is a symbol of the sprite"; Stage 11.7g, D585)
    // (the queue bar's mode buttons: web/features/queue since Stage 8.6g, tests/web-queue.test.tsx)
  });
});


// Stage 2.1 sessions: rename / archive / delete. pi-durable 1.3.0 cannot delete a conversation, so delete is a
// deletedAt tombstone in the piayn.meta document (plus abort); SessionMeta stays at document version 1 with optional
// fields. No new parser (titles are plain text), so the pathological-input check below is only a cheap guard.
describe("Stage 2.1 sessions: rename / archive / delete", () => {
  test("harness: meta v1 + optional fields, rename (titleSet, updatedAt kept), archive, delete (busy, steered), lock order", async () => {
    const A = await import("../src/agent.ts");
    const { summarizedState } = await import("./helpers/agent-state.ts");
    const { openAgent, createSession, sendMessage, listSessions, getSession, renameSession, archiveSession, deleteSession, SessionMeta, SessionGone, TitleInvalid, summarize, context } = A;
    const dir = join(tmp, "s21");
    mkdirSync(dir, { recursive: true });
    const dbPath = join(dir, "s.sqlite");
    let agent = await openAgent({ stub: true, dbPath, workspace: dir, shellPath: "/bin/sh", modelId: "x", log() {} });
    let h: any = agent.harness;
    h.resume();
    // (Stage 5.4l) a run held by a gate never opened (tests/helpers/gate.ts): only a delete or a Stop ends it
    const held = gate(dir, "held").hold;
    const row = async (id: string, archived = false) => (await listSessions(agent, { archived })).find((s) => s.id === id);
    const state = (c: any) => summarizedState(c);
    try {
      // (1) version 1; a meta without the new fields lists as archived:false
      expect((SessionMeta as any).definition.version).toBe(1);
      const a: any = await createSession(agent, dir);
      const aid = String(a.id);
      expect(await row(aid)).toMatchObject({ id: aid, title: "(untitled)", archived: false });
      // (2) rename: title set, updatedAt unchanged; whitespace collapsed; invalid titles throw TitleInvalid before writing
      const before = (await row(aid))!.updatedAt;
      await Bun.sleep(5);
      expect(await renameSession(a, " a \n b ")).toMatchObject({ id: aid, title: "a b", archived: false, updatedAt: before });
      expect(await row(aid)).toMatchObject({ title: "a b", updatedAt: before });
      for (const bad of ["", "   ", "x".repeat(81), 5, null]) await expect(renameSession(a, bad)).rejects.toBeInstanceOf(TitleInvalid);
      expect((await renameSession(a, "x".repeat(80))).title).toBe("x".repeat(80));
      await renameSession(a, "내 세션");
      await sendMessage(a, "first message after rename");
      await a.waitForIdle(context);
      expect(await row(aid)).toMatchObject({ title: "내 세션" }); // titleSet: the first message does not set the title
      expect((await row(aid))!.updatedAt).toBeGreaterThan(before);
      // (3) archive: hidden from the default list, in the archived one, still openable; a message un-archives it
      expect(await archiveSession(a, true)).toMatchObject({ id: aid, archived: true });
      expect([await row(aid), (await row(aid, true))?.archived, !!(await getSession(agent, aid))]).toEqual([undefined, true, true]);
      expect(await archiveSession(a, false)).toMatchObject({ archived: false });
      await archiveSession(a, true);
      await sendMessage(a, "back to the list");
      await a.waitForIdle(context);
      expect([(await row(aid))?.archived, await row(aid, true)]).toEqual([false, undefined]);
      // (1b) the new fields survive close + reopen
      await archiveSession(a, true);
      await h.close(context);
      agent = await openAgent({ stub: true, dbPath, workspace: dir, shellPath: "/bin/sh", modelId: "x", log() {} });
      h = agent.harness;
      h.resume();
      const a2: any = await getSession(agent, aid);
      expect(await row(aid, true)).toMatchObject({ title: "내 세션", archived: true });
      expect(await h.snapshot(SessionMeta, a2.id, context)).toMatchObject({ titleSet: true });
      // (4) delete a busy session with a steered message: aborted (no run, no queue), hidden, every action SessionGone
      const b: any = await createSession(agent, dir);
      const bid = String(b.id);
      await sendMessage(b, held);
      await poll("the held run streaming", async () => (await state(b)).items.some((x: any) => x.type === "assistant" && x.live));
      await sendMessage(b, "steered while busy");
      expect((await state(b)).busy).toBe(true);
      await deleteSession(b);
      const sb = await state(b);
      expect([sb.busy, sb.items.filter((i: any) => i.queued).length]).toEqual([false, 0]);
      expect([await getSession(agent, bid), await row(bid), await row(bid, true)]).toEqual([undefined, undefined, undefined]);
      await expect(sendMessage(b, "x")).rejects.toBeInstanceOf(SessionGone);
      await expect(deleteSession(b)).rejects.toBeInstanceOf(SessionGone);
      await expect(renameSession(b, "y")).rejects.toBeInstanceOf(SessionGone);
      await expect(archiveSession(b, true)).rejects.toBeInstanceOf(SessionGone);
      await poll("the deleted session idle", async () => !(await state(b)).busy);
      // (5) send and delete started together: whichever runs first, nothing is running afterwards
      for (let i = 0; i < 2; i++) {
        const c: any = await createSession(agent, dir);
        const r = i ? await Promise.allSettled([deleteSession(c), sendMessage(c, held)]) : await Promise.allSettled([sendMessage(c, held), deleteSession(c)]);
        expect(r.map((x) => x.status)).toEqual(i ? ["fulfilled", "rejected"] : ["fulfilled", "fulfilled"]);
        await poll("the deleted session idle", async () => !(await state(c)).busy); // (a held run only a delete or a Stop ends)
      }
      // (6) a conversation created without piayn's meta is not listed (and getSession 404s it)
      const raw: any = await h.createConversation({ ownership: { kind: "ownerless" }, agent: { model: agent.model, cwd: dir } }, context);
      expect([await row(String(raw.id)), await row(String(raw.id), true), await getSession(agent, String(raw.id))]).toEqual([undefined, undefined, undefined]);
    } finally { await h.close(context).catch(() => {}); }
  }, 60000);

  test("server: rename (masked), archive, delete (SSE `event: gone`, 404 everywhere), validation, Origin/Content-Type", async () => {
    maskingOn();
    const secret = "stub-session-title-secret-8812";
    const h = join(tmp, "s21-srv");
    const s = await startServer({ home: maskingOn(h), host: "127.0.0.1", port: SRV_PORT, seedProject: true, env: { PIAYN_STUB_SECRET: secret } });
    try {
      const B = s.base, O = { origin: B }, OJ = { ...O, ...J };
      const post = (path: string, body?: unknown, headers: Record<string, string> = OJ) => fetch(`${B}${path}`, { method: "POST", headers, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
      const list = async (q = "") => (await (await fetch(`${B}/api/sessions${q}`)).json()).sessions as any[];
      const id = (await (await post("/api/sessions", { projectId: TEST_PROJECT })).json()).id;
      const S = `/api/sessions/${id}`;
      // (7) rename: display-masked in the response and the list (a known secret and a vendor-shaped key)
      const r1 = await post(`${S}/rename`, { title: `제목 ${secret} 끝` });
      const b1 = await r1.json();
      expect([r1.status, b1.ok, b1.session.title.includes("[REDACTED]"), JSON.stringify(b1).includes(secret)]).toEqual([200, true, true, false]);
      const listed = JSON.stringify(await list());
      expect([listed.includes("[REDACTED]"), listed.includes(secret)]).toEqual([true, false]);
      const key = "sk-ant-api03-" + "Z".repeat(40);
      const b2 = await (await post(`${S}/rename`, { title: `key ${key}` })).json();
      expect([b2.session.title.startsWith("key "), b2.session.title.includes("Z".repeat(20)), b2.session.title.includes("REDACTED")]).toEqual([true, false, true]);
      // (8) validation, size cap, global checks
      const status = async (p: Promise<Response>) => (await p).status;
      expect(await status(post(`${S}/rename`, {}))).toBe(400);
      expect(await status(post(`${S}/rename`, { title: "" }))).toBe(400);
      expect(await status(post(`${S}/rename`, { title: "  " }))).toBe(400);
      expect(await status(post(`${S}/rename`, { title: "x".repeat(81) }))).toBe(400);
      expect(await status(post(`${S}/rename`, { title: "x".repeat(5000) }))).toBe(413);
      expect(await status(post(`${S}/rename`, "{nope"))).toBe(400);
      expect(await status(post(`${S}/archive`, { archived: "yes" }))).toBe(400);
      expect(await status(post(`${S}/archive`, {}))).toBe(400);
      for (const v of ["rename", "archive", "delete"]) {
        expect([v, await status(post(`${S}/${v}`, {}, J))]).toEqual([v, 403]);
        expect([v, await status(post(`${S}/${v}`, {}, { ...O, "content-type": "text/plain" }))]).toEqual([v, 415]);
        expect([v, await status(post(`/api/sessions/999999/${v}`, {}))]).toEqual([v, 404]);
        expect([v, await status(fetch(`${B}${S}/${v}`, { headers: O }))]).toEqual([v, 405]);
        expect([v, await status(post(`${S}/${v}/1`, {}))]).toEqual([v, 404]);
      }
      // (9) archive: out of the default list, in ?archived=1, /state 200; a message un-archives it
      const ar = await (await post(`${S}/archive`, { archived: true })).json();
      expect(ar.session).toMatchObject({ id, archived: true });
      expect([(await list()).some((x) => x.id === id), (await list("?archived=1")).find((x) => x.id === id)?.archived, (await list("?archived=yes")).some((x) => x.id === id)]).toEqual([false, true, false]);
      expect((await fetch(`${B}${S}/state`)).status).toBe(200);
      expect((await post(`${S}/messages`, { text: "hello again" })).status).toBe(202);
      expect([(await list()).find((x) => x.id === id)?.archived, (await list("?archived=1")).some((x) => x.id === id)]).toEqual([false, false]);
      // (10) delete with an open event stream: the stream ends with `event: gone`, hubs are released, everything 404s
      const ev = await sseEvents(`${B}${S}/events`);
      await ev.until("the first state", (e) => e.some((x) => x.event === undefined));
      expect(await (await fetch(`${B}/api/debug/streams`)).json()).toEqual({ streams: 1, hubs: 1 });
      const del = await post(`${S}/delete`);
      expect([del.status, await del.json()]).toEqual([200, { ok: true }]);
      await ev.until("the stream's end", () => ev.ended);
      expect(ev.text).toContain("event: gone");
      expect(ev.text).not.toContain("event: logout");
      expect(await (await fetch(`${B}/api/debug/streams`)).json()).toEqual({ streams: 0, hubs: 0 });
      expect((await fetch(`${B}${S}/state`)).status).toBe(404);
      expect((await fetch(`${B}${S}/events`)).status).toBe(404);
      for (const [v, body] of [["messages", { text: "x" }], ["abort", {}], ["rename", { title: "t" }], ["archive", { archived: true }], ["delete", {}]] as const) {
        expect([v, await status(post(`${S}/${v}`, body))]).toEqual([v, 404]);
      }
      expect((await fetch(`${B}${S}/queue`, { method: "DELETE", headers: OJ })).status).toBe(404);
      expect([...(await list()), ...(await list("?archived=1"))].some((x) => x.id === id)).toBe(false);
      await waitLog(s, `session ${id} deleted`);
      expect(s.log()).not.toContain(secret);
    } finally { await s.stop(); }
  }, 90000);

  test("lib.js: normalizeTitle (server rule), isArchived; pathological whitespace", () => {
    expect([UI.TITLE_MAX, UI.normalizeTitle(""), UI.normalizeTitle(" \n\t "), UI.normalizeTitle(" a \n  b "), UI.normalizeTitle(null)]).toEqual([80, "", "", "a b", ""]);
    expect([UI.normalizeTitle("x".repeat(80)), UI.normalizeTitle("x".repeat(81)), UI.normalizeTitle(` ${"x".repeat(80)}  `)]).toEqual(["x".repeat(80), "", "x".repeat(80)]);
    expect([UI.isArchived({ archived: true }), UI.isArchived({ archived: false }), UI.isArchived(undefined)]).toEqual([true, false, false]);
    expect(UI.normalizeTitle(" \t".repeat(500000) + "x")).toBe("x"); // (its time: tests/timing.serial.test.ts, Stage 4.8g)
  });

  // UI wiring: rows, menu, archived list, gone event, delete confirm, auto-open only active sessions (web/core/page/sessions.ts since Stage 8.8j, D429)
  // (Stage 8.9b, D439: run instead of read) the first listed active session opens, an archived one never, the archived
  // list looked in for the open one: tests/web-page-sessions.test.ts "refreshSessions: … the first listed opens",
  // "refreshSessions: only an active session opens by itself"; the gone event on the session's stream only: tests/web-sse.test.ts "the page's
  // handlers: … gone (the session's)"; sessionGone: tests/web-page-sessions.test.ts "sessionGone: … no login form",
  // tests/web-session.test.ts "gone with a session open: …"; the rows drawn with the row
  // menu kept: tests/web-page-sessions.test.ts "renderSessions: a row menu …"
  // (Stage 8.5g: the delete, its confirmation first (Stage 2.5q: no window.confirm), web/features/menus/actions.ts: tests/web-menus.test.tsx)
  // (Stage 11.7g, D585: run instead of read) an #id outside the lists checked with its state (checkSession):
  // tests/web-page-sessions.test.ts "sessionUsable: a 401 shows the login form; a state names its title …"; the row and
  // menu icons (more, archive, archive-restore, trash) once in the sprite and used: tests/icons.test.ts; #side-view and
  // #title-input in the frame: tests/web-app-shell.test.tsx (IDS); the title button, #title ("New session" until a
  // session has a title) and the archived pill: tests/web-topbar.test.tsx "with none open: …", "an open session: …";
  // none open: the top bar's none(): tests/web-page-sessions.test.ts "refreshSessions with none to open: …"

  // (Stage 8.5a, D421) the lists' order rules are web/core/list.ts's, run on held answers in tests/web-list.test.ts
  // (D237, D240, D242, D243); here, that app.js's refreshSessions and the session's end go through them, in this order
  test("4.8a (D237), 4.8d (D240), 4.8f (D242): refreshSessions asks through the list (its ask when the request goes), takes its answer, then catches up before it draws", () => {
    // (the browser proofs: tests/e2e.d/session-tags.ts step 2, limits.ts step 1; the forgotten session: tests/web-list.test.ts)
    // (Stage 8.8j: web/core/page/sessions.ts; run in tests/web-page-sessions.test.ts)
    // (Stage 8.9b, D439: read by the parser) refreshSessions' calls in this order
    const calls = callsIn(fnNode("web/core/page/sessions.ts", "refreshSessions"));
    const at = (s: string) => { const i = calls.indexOf(s); expect([s, i >= 0]).toEqual([s, true]); return i; };
    const order = [at("LIST().startActive"), at("LIST().takeActive"), at("LIST().loadArchived"), at("LIST().forgotten"), at("LIST().catchUp"), at("renderSessions")];
    expect([...order].sort((x, y) => x - y)).toEqual(order);
    // (the list forgets a session at sessionForget 10: tests/hooks.test.ts "sessionForget / sessionClose …"; onActivity
    // through the list: tests/web-page-sessions.test.ts "onActivity: …")
    // (a project's own list: web/features/sidebar asks pageList().ensureProjectList itself; app.js's adapter, unused, went in 8.8j)
    // (the deleted session's changes look: React since Stage 8.3e, tests/web-changes.test.tsx)
  });

  test("4.8e (D241): the menus that close on a window resize close only when its size changed; (7.1b, D378) on a touch screen a change of the height alone (the keyboard) and a scroll of their list move them to their opener", () => {
    // (the browser proofs: tests/e2e.d/core-menus.ts 4.8e step; 4.7v's session-tags row menu closed by a same-size resize;
    // tests/e2e.d/phone-keyboard.ts 7.1b steps: an Android phone's keyboard going down after the menu took the focus)
    // (onViewportResize, followOpener: web/core/viewport.ts since Stage 8.7i; run in tests/web-frame.test.tsx
    // "onViewportResize: only a size that changed; on a touch screen a height alone is the keyboard; followOpener")
    // (Stage 8.5g: the session and project header menus' own: web/features/menus/Menus.tsx listen, the same lent helpers)
    // (the session menu's and the chooser's: tests/web-menus.test.tsx "the list's scroll closes the session menu and the chooser ...")
    // (Stage 8.6i: the fork menu's, web/features/fork/ForkMenu.tsx listen)
    // (tests/web-fork.test.tsx "the log's scroll closes it ...")
    // (Stage 8.9b, D439: read by the parser) none of the page's parts listens to a bare "resize" (each goes through
    // onViewportResize, which skips a resize of the same size); the opener out of sight closes: web-frame's test above
    const resizeListeners = (file: string) => { let n = 0; const v = (x: ts.Node): void => { if (ts.isCallExpression(x) && /addEventListener$/.test(x.expression.getText()) && x.arguments[0] && ts.isStringLiteral(x.arguments[0]) && x.arguments[0].text === "resize") n++; ts.forEachChild(x, v); }; v(fileNode(file)); return n; };
    for (const f of ["app", "sessions", "me", "composer", "commands", "lent"]) expect([f, resizeListeners(`web/core/page/${f}.ts`)]).toEqual([f, 0]);
  });

  // 7.3b (D382): the drawer's search with the keyboard up lets its head, view tabs and foot wait; the shape stays after a
  // tap moved the focus until the screen is no longer low or the drawer closes
  // (the browser proof: tests/e2e.d/phone-keyboard.ts 7.3b step: three rows or more at 360 x 320, a result's ⋯ menu)
  // (the drawer: web/features/frame/drawer.ts since Stage 8.7i) its close drops the shape
  // (the search field's listeners: web/features/sidebar since Stage 8.5d) a blur keeps it on a low screen (a tap's
  // mousedown moved the focus; its click comes after). (Stage 11.7g, D585) run, with the rule (parsed), in
  // tests/web-sidebar.test.tsx "its focus gives the list room (.side-search); a blur drops it unless the screen is low; …"
  // (its close drops the shape: run in tests/web-frame.test.tsx "a phone: the menu button opens it … Esc and Back close it")
});


// Stage 2.2a: a cut-off answer (stopReason "aborted") says why. A scheduler-written entry (fault, no byTaskId) ->
// "cut_off"; after a restart the resumed generation sends the request again, so the run is still that task or a later
// answer by it exists -> "resumed"; Stop only on a positive record (stopSession puts the run's task in meta.stoppedTasks,
// summarize gets it as opts.stopped) -> "aborted" ("Stopped."); anything else -> "cut_off", never "Stopped." without a
// Stop (a resumed generation that ended without answering).
describe("Stage 2.2a: Stop vs restart wording for cut-off answers", () => {
  const cut = { role: "assistant", stopReason: "aborted", content: [{ type: "text", text: "partial" }] };
  const done = { role: "assistant", stopReason: "stop", content: [{ type: "text", text: "full" }] };
  const user = { kind: "pi.user", id: 1, model: [{ role: "user", content: "go" }] };
  const notes = (s: any) => s.items.filter((i: any) => i.type === "note").map((i: any) => i.code);
  test("summarize: stop (recorded) / resumed (run still that task, or a later answer by it) / cut_off (no record, no task scope)", async () => {
    const { summarize } = await import("../src/agent.ts");
    const a = (id: number, model: any, by?: number) => ({ kind: "pi.assistant", id, ...(by === undefined ? {} : { byTaskId: by }), model: [model] });
    const st = { stopped: new Set([7]) };
    expect(notes(summarize({ entries: [user, a(2, cut, 7)], docs: {} }, st))).toEqual(["aborted"]);
    // no stop record (a resumed generation that ended unanswered: no model, a fault before its first partial; or a Stop
    // from before the record existed): never "Stopped."
    expect(notes(summarize({ entries: [user, a(2, cut, 7)], docs: {} }))).toEqual(["cut_off"]);
    expect(notes(summarize({ entries: [user, a(2, cut, 7)], docs: {} }, { stopped: new Set([8]) }))).toEqual(["cut_off"]);
    // Stop in a tool round: aborted tool results by the same task follow; still a stop
    const tr = { kind: "pi.tool-result", id: 3, byTaskId: 7, data: { diagnostics: [{ code: "aborted" }] }, model: [{ role: "toolResult", toolCallId: "x", isError: true, content: [] }] };
    expect(notes(summarize({ entries: [user, a(2, cut, 7), tr], docs: {} }, st))).toEqual(["aborted"]);
    // resumed wins over a record: the task went on after this cut (it was stopped later, during the retry)
    expect(notes(summarize({ entries: [user, a(2, cut, 7)], docs: { "pi.live": { run: { taskId: 7, inputs: [] } } } }, st))).toEqual(["resumed"]);
    expect(notes(summarize({ entries: [user, a(2, cut, 7), a(3, done, 7)], docs: {} }))).toEqual(["resumed"]);
    // a later answer by another task (the next message's run) does not make it a restart
    expect(notes(summarize({ entries: [user, a(2, cut, 7), { ...user, id: 3 }, a(4, done, 9)], docs: { "pi.live": { run: { taskId: 9, inputs: [] } } } }, st))).toEqual(["aborted"]);
    // no byTaskId (scheduler fault): never "resumed" or "aborted", even with no run (undefined === undefined) or a running other task
    expect(notes(summarize({ entries: [user, a(2, cut)], docs: {} }, st))).toEqual(["cut_off"]);
    expect(notes(summarize({ entries: [user, a(2, cut), a(3, done)], docs: { "pi.live": { run: { taskId: 5, inputs: [] } } } }))).toEqual(["cut_off"]);
    // restarted, then stopped during the retry: the first is "resumed", the second "aborted"
    expect(notes(summarize({ entries: [user, a(2, cut, 7), a(3, cut, 7)], docs: {} }, st))).toEqual(["resumed", "aborted"]);
    // the English fallback texts: Stop promises no retry; assistant items carry no aborted flag (the note says why)
    const s1 = summarize({ entries: [user, a(2, cut, 7)], docs: {} }, st);
    expect(s1.items.find((i: any) => i.type === "note").text).toBe("Stopped.");
    expect(s1.items.find((i: any) => i.type === "assistant")).toEqual({ type: "assistant", text: "partial", live: false, entryId: 2, forkable: true }); // entryId: Stage 2.3c; forkable: 2.3e
    expect(summarize({ entries: [user, a(2, cut)], docs: {} }).items.find((i: any) => i.type === "note").text).toBe("Answer was cut off; it was not retried.");
  });

  test("harness: Stop -> aborted; close mid-answer + reopen -> the same task asks again -> resumed", async () => {
    const A: any = await import("../src/agent.ts");
    const { summarizedState } = await import("./helpers/agent-state.ts");
    const { openAgent, createSession, getSession, sendMessage, stopSession, stoppedTasks, summarize, context } = A;
    const dir = join(tmp, "s22a");
    mkdirSync(dir, { recursive: true });
    const dbPath = join(dir, "s.sqlite");
    const open = () => openAgent({ stub: true, dbPath, workspace: dir, shellPath: "/bin/sh", modelId: "x", log() {} });
    let agent = await open();
    let h: any = agent.harness;
    h.resume();
    const state = async (c: any) => summarizedState(c, { stopped: await stoppedTasks(agent, c) });
    // (Stage 5.4l) the answers are held by a gate never opened (tests/helpers/gate.ts), so only the Stop, the abort or
    // the close ends them; each is cut once it streams (was: STUB_LONG:300 at 20 tokens a second and 800 ms)
    const held = gate(dir, "held").hold;
    const streaming = (c: any) => poll("the answer streaming", async () => { const st = await state(c); return st.items.some((x: any) => x.type === "assistant" && x.live) && st; });
    try {
      const s: any = await createSession(agent, dir);
      await sendMessage(s, held);
      await streaming(s);
      let recorded: number | undefined;
      await stopSession(s, (t: number) => { recorded = t; });
      expect([notes(await state(s)), [...(await stoppedTasks(agent, s))]]).toEqual([["aborted"], [recorded]]);
      // a bare pi-durable abort (no record) never reads as "Stopped."
      const q: any = await createSession(agent, dir);
      await sendMessage(q, held);
      await streaming(q);
      await q.abort(context);
      expect(notes(await state(q))).toEqual(["cut_off"]);
      // stopping an idle session records nothing
      await stopSession(q);
      expect((await stoppedTasks(agent, q)).size).toBe(0);
      const r: any = await createSession(agent, dir);
      const rid = String(r.id);
      await sendMessage(r, held);
      await streaming(r);
      await h.close(context); // a crash as far as the run is concerned: it is still running in storage
      agent = await open();
      h = agent.harness;
      h.resume();
      const r2: any = await getSession(agent, rid);
      // wait until the retry streams (its partial is live), so stopping it cuts a second answer by the same task
      // (the cut answer of before the close can read live until the retry begins: wait for the retry's own note too)
      const during = await poll("the retry streaming", async () => { const st = await state(r2); return notes(st).includes("resumed") && st.items.some((x: any) => x.type === "assistant" && x.live) && st; });
      expect([notes(during), during.busy, during.items.some((x: any) => x.type === "assistant" && x.live)]).toEqual([["resumed"], true, true]);
      await stopSession(r2); // stopping the retry: the crash cut stays "resumed", the retried attempt reads as a stop
      expect(notes(await state(r2))).toEqual(["resumed", "aborted"]);
    } finally {
      await h.close(context);
    }
  }, 30000);

  test("server: POST /abort records the stop; an open SSE view and GET /state both say \"Stopped.\"", async () => {
    const h = join(tmp, "s22a-srv");
    const s = await startServer({ home: h, host: "127.0.0.1", port: SRV_PORT, seedProject: true });
    const ctl = new AbortController();
    try {
      const B = s.base, O = { origin: B };
      const id = (await (await fetch(`${B}/api/sessions`, { method: "POST", headers: { ...O, ...J }, body: PJ })).json()).id;
      // the view (hub) is open before the Stop: the abort route updates its set, no re-read of meta needed
      const ev = await sseEvents(`${B}/api/sessions/${id}/events`, { signal: ctl.signal });
      expect((await fetch(`${B}/api/sessions/${id}/messages`, { method: "POST", headers: { ...O, ...J }, body: JSON.stringify({ text: gate(h, "held").hold }) })).status).toBe(202); // (Stage 5.4l: held until the Stop, tests/helpers/gate.ts)
      await ev.until("the answer streaming", (_, t) => t.includes('"live":true'), 5000);
      expect((await fetch(`${B}/api/sessions/${id}/abort`, { method: "POST", headers: { ...O, ...J } })).status).toBe(200);
      await ev.until("the aborted note", (_, t) => t.includes('"code":"aborted"'), 5000);
      expect([ev.text.includes('"code":"aborted"'), ev.text.includes('"code":"cut_off"')]).toEqual([true, false]);
      const st = await (await fetch(`${B}/api/sessions/${id}/state`)).json();
      expect(notes(st)).toEqual(["aborted"]);
      ctl.abort();
    } finally { ctl.abort(); await s.stop(); }
  }, 60000);
});

// Stage 5.0b: the list says when it stopped short (`more`): its scan cap counts the conversations it skips (subagents,
// archived, deleted, PiP), so a home with many of them gets fewer than 200 rows that are still not every session; the
// page counted rows and took such a list for all of them (pruned the older sessions' drafts, never loaded their projects).
describe("Stage 5.0b: GET /api/sessions `more`", () => {
  test("a scan the cap stopped short of 200 rows says more; a complete one does not; the route carries it", async () => {
    const A = await import("../src/agent.ts");
    const dir = join(tmp, "s50b");
    mkdirSync(dir, { recursive: true });
    const failed: unknown[] = [];
    const agent = await A.openAgent({ stub: true, dbPath: join(dir, "s.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log() {}, onStorageFailed: (e) => failed.push(e) });
    const h: any = agent.harness;
    h.resume();
    try {
      const made: any[] = [];
      for (let i = 0; i < 8; i++) made.push(await A.createSession(agent, dir));
      // (Stage 13.3g, D675) one read the storage refuses fails alone: not closed
      expect([await made[0].entries({}, 1, "no cursor of its", A.context).then(() => "read", (e: Error) => e.name), failed]).toEqual(["StorageRequestError", []]);
      for (const c of made.slice(3)) await A.archiveSession(c, true); // the newest five take the scan's first slots
      const capped = await A.listSessionPage(agent, { scanMax: 5 });
      expect([capped.rows.length, capped.more]).toEqual([0, true]);
      const page = await A.listSessionPage(agent);
      expect([page.rows.length, page.more]).toEqual([3, false]);
      expect((await A.listSessionPage(agent, { archived: true })).more).toBe(false);
      expect((await A.listSessions(agent)).map((r: any) => r.id)).toEqual(page.rows.map((r: any) => r.id));
    } finally { await h.close(A.context).catch(() => {}); }
    // (Stage 13.3g) a full disk by SQLite's own error, as node:sqlite throws it, or by the system's in a cause
    const full = new DatabaseSync(":memory:");
    full.exec("CREATE TABLE t(x); PRAGMA max_page_count=3");
    const why = (() => { try { for (;;) full.prepare("INSERT INTO t VALUES (?)").run("x".repeat(3000)); } catch (e) { return e; } finally { full.close(); } })();
    expect([A.diskFull(why), A.diskFull(new Error("write", { cause: new Error("ENOSPC: no space left on device, write") })), A.diskFull(new Error("disk I/O error")), A.diskFull(undefined), failed]).toEqual([true, true, false, false, []]);
    const home = join(tmp, "s50b-srv");
    let s = await startServer({ home, host: "127.0.0.1", seedProject: true });
    const ids: string[] = [];
    try {
      const r = await fetch(`${s.base}/api/sessions`).then((x) => x.json());
      expect(r.more).toBe(false);
      for (let i = 0; i < 2; i++) ids.push((await (await fetch(`${s.base}/api/sessions`, { method: "POST", headers: { origin: s.base, ...J }, body: PJ })).json()).id);
    } finally { await s.stop(); }
    // (Stage 13.2w) a storage that cannot be read (its table away; a new server: nothing cached) is no deleted session: a
    // 500, which the tab's question takes for an error; an unknown id is "no such session" as before. (pi-durable then
    // refuses every read until it is opened again: one error made every session look deleted)
    s = await startServer({ home, host: "127.0.0.1" });
    try {
      const db = new Database(join(home, "data", "piayn.sqlite"));
      const { name } = db.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE '%conversations'").get() as { name: string };
      const { probeSession } = await import("../web/lib/core-sessions.ts");
      const ask = async (x: string) => [(await fetch(`${s.base}/api/sessions/${x}/state`)).status, (await fetch(`${s.base}/api/sessions/${x}/events`, { signal: AbortSignal.timeout(20_000) }).then((r) => { void r.body?.cancel(); return r.status; })), await probeSession(x, (p: string) => fetch(s.base + p))];
      expect([await ask(ids[0]!), await ask("999")]).toEqual([[200, 200, "ok"], [404, 404, "missing"]]);
      // (Stage 13.3g, D675) the images' routes the same; a file one request could not read is a 500 of its own, and the
      // storage goes on. A run at work and a tab with no session open (the list's feed) as it closes
      const get = (p: string) => fetch(s.base + p, { signal: AbortSignal.timeout(20_000) });
      const post = (p: string, body: unknown) => fetch(s.base + p, { method: "POST", headers: { origin: s.base, ...J }, body: JSON.stringify(body) });
      const images = async (x: string) => Promise.all(["uploads/a.png", "uploads?names=a.png", "image/1/0"].map(async (p) => (await get(`/api/sessions/${x}/${p}`)).status));
      const me = async () => (await get("/api/me")).json() as Promise<{ boot: string; storage?: string }>;
      expect((await post(`/api/sessions/${ids[0]}/uploads`, { name: "a.png", data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==" })).status).toBe(201);
      expect([await images(ids[0]!), await images("999")]).toEqual([[200, 200, 404], [404, 404, 404]]);
      const png = join(home, "workspace", ".piayn", "uploads", ids[0]!, "a.png");
      chmodSync(png, 0o000);
      try { expect(await images(ids[0]!)).toEqual([500, 200, 404]); } finally { chmodSync(png, 0o600); }
      // (Stage 13.3m) the answer names no path of the server's, the log does (once, however often a tab asks)
      const said = () => s.log().split("\n").filter((l) => l.includes("stored file not read") && l.includes("a.png")).length;
      const n = await poll("the file's line", said);
      chmodSync(dirname(png), 0o000);
      try {
        const asked = () => get(`/api/sessions/${ids[0]}/uploads?names=a.png`).then(async (r) => [r.status, await r.json()]);
        const want = [500, { error: "the file could not be read", code: "fs" }];
        expect([await asked(), await asked()]).toEqual([want, want]);
        expect(await poll("the folder's line", said, { ok: (x) => x > n })).toBe(n + 1);
      } finally { chmodSync(dirname(png), 0o755); }
      expect((await post(`/api/sessions/${ids[0]}/messages`, { text: `STUB_HOLD:${join(tmp, "s50b-never")}` })).status).toBe(202);
      await poll("the run at work", async () => (await (await get("/api/drain")).json()).counts.sessions === 1);
      const before = await me(), feed = (await fetch(`${s.base}/api/sessions/events`)).text();
      expect(before.storage).toBeUndefined();
      db.run(`ALTER TABLE "${name}" RENAME TO away`);
      try {
        expect(await ask(ids[1]!)).toEqual([500, 500, "error"]);
        // closed: /api/me says so without it, every stream ended (the tab asks /api/me then), the log says it once, the
        // same process goes on, and a restart "when idle" waits for no run
        expect([await me(), await images(ids[1]!), (await (await get("/api/drain")).json()).counts.sessions]).toEqual([{ ...before, storage: "failed" }, [500, 500, 500], 0]);
        expect(await feed).toContain("event: sessions");
        expect((await waitLog(s, "the storage is closed")).split("the storage is closed").length).toBe(2);
      } finally { db.run(`ALTER TABLE away RENAME TO "${name}"`); db.close(); }
      expect((await ask(ids[0]!))[2]).toBe("error");
    } finally { await s.stop(); }
  }, 60000);

  // (Stage 11.9j, FX17) the 200 rows are the most recently active sessions, not the 200 most recently made: a session
  // made before 200 others and in use again is a row (before, it fell out of the sidebar and its #id load fetched /state)
  test("a session made before 200 others that gets a message is a row again, ahead of them", async () => {
    const s = await startServer({ home: join(tmp, "s119j-srv"), host: "127.0.0.1", seedProject: true });
    try {
      const B = s.base, O = { origin: B }, post = (p: string, body: string) => fetch(`${B}${p}`, { method: "POST", headers: { ...O, ...J }, body });
      const ids: string[] = [];
      for (let i = 0; i < 201; i++) ids.push((await (await post("/api/sessions", PJ)).json()).id);
      const before = await fetch(`${B}/api/sessions`).then((x) => x.json());
      expect([before.sessions.length, before.more, before.sessions.some((r: any) => r.id === ids[0])]).toEqual([200, true, false]);
      expect((await post(`/api/sessions/${ids[0]}/messages`, JSON.stringify({ text: "hi" }))).status).toBe(202);
      const after = await fetch(`${B}/api/sessions`).then((x) => x.json());
      expect([after.sessions.length, after.more, after.sessions[0].id]).toEqual([200, true, ids[0]]);
      expect(after.sessions.some((r: any) => r.id === ids[1])).toBe(false); // the least recently active one goes
    } finally { await s.stop(); }
  }, 60000);
});
