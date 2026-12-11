// Session titles written by the model (Stage 2.5r; adapted from pi-pocket (MIT) test/titles.test.ts): titles.ts
// (wantsTitle, cleanTitle, titleRequest), the stub's title replies (models.ts), the agent's title request after a
// session's first answer (agent.ts writeTitle: setting off, a rename, a short message, a reply that is no title, a secret,
// a fork, only the first answer), the setting (provider.ts autoTitles), and over HTTP POST /api/settings/titles, GET
// /api/models' autoTitles and `event: title`. Also the browser side: lib.js applyTitle, the Settings > Models card and the
// SSE listeners (source checks), the four locales. The stub model answers; no network. Run:
//   bun test tests/titles.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as A from "../src/agent.ts";
import { registerSecret } from "../src/mask.ts";
import { ProviderStore } from "../src/provider.ts";
import { ANSWER_CHARS, cleanTitle, LONG_WORDS, MAX_TITLE, READ_CHARS, TITLE_PROMPT, titleRequest, wantsTitle } from "../src/titles.ts";
import { I18N_LOCALES } from "../src/static.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { sseEvents } from "./helpers/http.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";
import { htmlSource, loadLib, pageSource, publicSource, sessionsSource } from "./helpers/source.ts";
import { summarizedState } from "./helpers/agent-state.ts";

cleanEnv();
for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("./helpers/i18n.ts");
const UI = loadLib();

const ROOT = join(import.meta.dir, "..");
const ctx = A.context;
const tmp = tmpHome("piayn-titles-");
const SECRET = "title-secret-value-0123456789abcdef";
process.env.PIAYN_STUB_SECRET = SECRET; // the stub's STUB_TITLE_SECRET reply (read per reply)
registerSecret(SECRET, "test");
const LONG = "please refactor the parser module so that it handles nested quotes correctly";

describe("titles.ts", () => {
  test("wantsTitle: long in words or characters, or more than one line", () => {
    expect(wantsTitle("fix the bug")).toBe(false);
    expect(wantsTitle("   ")).toBe(false);
    expect(wantsTitle(Array.from({ length: LONG_WORDS }, (_, i) => `w${i}`).join(" "))).toBe(true);
    expect(wantsTitle(Array.from({ length: LONG_WORDS - 1 }, (_, i) => `w${i}`).join(" "))).toBe(false);
    expect(wantsTitle("short\nsecond line")).toBe(true);
    expect(wantsTitle("パーサーのモジュールを直して、入れ子の引用符を正しく扱えるようにしてください。お願いします。")).toBe(true);
  });

  test("cleanTitle: first line, no label, quotes or end punctuation; prose and empty refused; long cut", () => {
    expect(cleanTitle(`Title: "Fix parser quotes".`)).toBe("Fix parser quotes");
    expect(cleanTitle("**Session title: Nested quote handling**\nmore text")).toBe("Nested quote handling");
    expect(cleanTitle("「パーサーの修正」。")).toBe("パーサーの修正");
    expect(cleanTitle("<think>about it</think>\nParser fix")).toBe("Parser fix");
    expect(cleanTitle("reasoning without an opening tag</think>\nParser fix")).toBe("Parser fix");
    expect(cleanTitle("Use <think> tags in prompts")).toBe("Use <think> tags in prompts");
    expect(cleanTitle("")).toBeUndefined();
    expect(cleanTitle(`"" .`)).toBeUndefined();
    expect(cleanTitle("Well, I think this session is mostly about something the user wants done, so a title could be many")).toBeUndefined();
    const long = cleanTitle("x".repeat(100))!;
    expect([long.length, long.endsWith("…")]).toEqual([MAX_TITLE, true]);
  });

  test("titleRequest: the prompt, the message cut to READ_CHARS, the answer (if any) cut to ANSWER_CHARS", () => {
    const r = titleRequest(`  ${"m".repeat(READ_CHARS + 50)}  `, "a".repeat(ANSWER_CHARS + 50));
    expect(r.startsWith(`${TITLE_PROMPT}\n\n<message>\n`)).toBe(true);
    expect(r).toContain(`<message>\n${"m".repeat(READ_CHARS)}\n</message>`);
    expect(r).toContain(`<answer>\n${"a".repeat(ANSWER_CHARS)}\n</answer>`);
    expect(titleRequest("hi")).toBe(`${TITLE_PROMPT}\n\n<message>\nhi\n</message>`);
  });
});

describe("the title request in the agent", () => {
  type Opened = Awaited<ReturnType<typeof A.openAgent>>;
  const send = (agent: Opened, c: any, text: string) => A.sendMessage(c, text, { whenBusy: "steer", choose: agent.chooseNext });
  async function run(agent: Opened, c: any, text: string) { await send(agent, c, text); await c.waitForIdle(ctx); await agent.settleTitles(); }
  const meta = async (agent: Opened, c: any): Promise<any> => agent.harness.snapshot(A.SessionMeta, c.id, ctx);

  async function withAgent(name: string, fn: (agent: Opened, c: any, o: { on: boolean; titles: [string, string][]; logs: string[]; hook?: (c: any) => Promise<void> }) => Promise<void>, extra: Partial<Parameters<typeof A.openAgent>[0]> = {}) {
    const dir = join(tmp, name);
    mkdirSync(dir, { recursive: true });
    const o: { on: boolean; titles: [string, string][]; logs: string[]; hook?: (c: any) => Promise<void> } = { on: true, titles: [], logs: [] };
    let conv: any;
    const agent = await A.openAgent({
      stub: true, dbPath: join(dir, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log: (...a) => o.logs.push(a.map(String).join(" ")),
      // read after each answer: a test's hook runs there first (a rename before the request)
      autoTitles: () => { if (o.hook) { const h = o.hook; o.hook = undefined; void h(conv); } return o.on; },
      onTitle: (id, title) => o.titles.push([id, title]),
      ...extra,
    });
    agent.harness.resume();
    try {
      conv = await A.createSession(agent, dir);
      await fn(agent, conv, o);
    } finally {
      await agent.harness.close(ctx).catch(() => {});
      await agent.codemode.close().catch(() => {});
    }
  }

  test("on: after the first answer the model's title replaces the first message's; once only", async () => {
    await withAgent("on", async (agent, c, o) => {
      await run(agent, c, LONG);
      const m = await meta(agent, c);
      expect([m.title, m.titleSet, typeof m.titleTried]).toEqual(["Stub please refactor the", undefined, "number"]);
      expect(o.titles).toEqual([[String(c.id), "Stub please refactor the"]]);
      expect(o.logs).toContain(`session ${c.id} titled by its model (24 characters)`);
      expect(o.logs.join("\n")).not.toContain("Stub please"); // the log names no title
      expect((await A.listSessions(agent)).find((s: any) => s.id === String(c.id))?.title).toBe("Stub please refactor the");
      // the next answer asks nothing (looked at once)
      await run(agent, c, "another long message that has more than nine words in it");
      expect(o.titles.length).toBe(1);
      // a rename afterwards stays
      await A.renameSession(c, "Mine", agent);
      await run(agent, c, "and one more long message with more than nine words in it");
      expect((await meta(agent, c)).title).toBe("Mine");
    });
  }, 60000);

  // (Stage 4.9a) a side request: no cache kept, out of the session's Anthropic thread (Pi 1.5.1), aborted by its own timer
  test("the request: no cache, no continuation, its own signal", async () => {
    const asked: any[] = [];
    const wrap = (m: any) => new Proxy(m, { get(t, p) {
      const v = Reflect.get(t, p);
      if (p === "completeSimple") return (...a: any[]) => { asked.push(a[2]); return v.apply(t, a); };
      return typeof v === "function" ? v.bind(t) : v;
    } });
    await withAgent("opts", async (agent, c) => {
      await run(agent, c, LONG);
      expect(asked.map((o) => [o.cacheRetention, o.disableContinuation, o.signal instanceof AbortSignal])).toEqual([["none", true, true]]);
    }, { limits: { wrap } as any });
  }, 60000);

  test("with a goal: the title job runs before the answer is stored (the check holds the commit) and still titles", async () => {
    // pi-durable calls onYield before it stores the answer; a slow goal check keeps it unstored while the job looks
    let checks = 0;
    await withAgent("goal", async (agent, c, o) => {
      await A.setGoal(c, "check", agent);
      await run(agent, c, LONG);
      expect(checks).toBe(1);
      expect([(await meta(agent, c)).title, o.titles.length]).toEqual(["Stub please refactor the", 1]);
    }, { runGoalCheck: async () => { checks++; await new Promise((r) => setTimeout(r, 400)); return { code: 0, output: "ok", timedOut: false }; } });
  }, 60000);

  test("off: nothing asked; turned on later, a session past its first answer keeps its title", async () => {
    await withAgent("off", async (agent, c, o) => {
      o.on = false;
      await run(agent, c, LONG);
      let m = await meta(agent, c);
      expect([m.title, m.titleTried]).toEqual([LONG, undefined]);
      o.on = true;
      await run(agent, c, "a second message that is long enough to want a title too");
      m = await meta(agent, c);
      expect([m.title, typeof m.titleTried]).toEqual([LONG, "number"]);
      expect(o.titles).toEqual([]);
    });
  }, 60000);

  test("a rename before the request: never overwritten; a short first message: no request", async () => {
    await withAgent("renamed", async (agent, c, o) => {
      o.hook = (cv) => A.renameSession(cv, "User title", agent).then(() => {});
      await run(agent, c, LONG);
      expect((await meta(agent, c)).title).toBe("User title");
      expect(o.titles).toEqual([]);
    });
    await withAgent("short", async (agent, c, o) => {
      await run(agent, c, "fix the bug");
      const m = await meta(agent, c);
      expect([m.title, typeof m.titleTried]).toEqual(["fix the bug", "number"]);
      expect(o.titles).toEqual([]);
    });
  }, 60000);

  test("a reply that is no title, or cut off: the first title stays; a secret in the reply is masked", async () => {
    for (const [name, word] of [["prose", "STUB_TITLE_PROSE"], ["cut", "STUB_TITLE_CUT"]]) {
      await withAgent(name, async (agent, c, o) => {
        const text = `${LONG} ${word}`;
        await run(agent, c, text);
        expect((await meta(agent, c)).title).toBe(text.slice(0, A.TITLE_MAX));
        expect(o.titles).toEqual([]);
        expect(o.logs.some((l) => l.startsWith(`session ${c.id}: no title`))).toBe(true);
      });
    }
    await withAgent("secret", async (agent, c, o) => {
      await run(agent, c, `${LONG} STUB_TITLE_SECRET`);
      const m = await meta(agent, c);
      expect(m.title).toBe("[REDACTED] rollout notes");
      expect(JSON.stringify([m, o.titles, o.logs])).not.toContain(SECRET);
    });
  }, 60000);

  test("a fork keeps its \"(fork)\" title", async () => {
    await withAgent("fork", async (agent, c, o) => {
      o.on = false;
      await run(agent, c, LONG);
      o.on = true;
      const s = await summarizedState(c);
      const fork: any = await A.forkSession(agent, c, s.items.at(-1).entryId, { id: "", path: join(tmp, "fork") });
      await run(agent, fork, "a long message in the fork that would want a title of its own");
      expect((await meta(agent, fork)).title).toBe(A.forkTitle(LONG));
      expect(o.titles).toEqual([]);
    });
  }, 60000);

  test("firstExchange: the first message and the first finished answer with its task", async () => {
    await withAgent("first", async (agent, c, o) => {
      o.on = false;
      await run(agent, c, "hello there");
      await run(agent, c, "second");
      const f = await A.firstExchange(c);
      expect([f?.text, f?.answer, typeof f?.taskId]).toEqual(["hello there", "stub reply: hello there", "string"]);
      // a pending (yielded, not yet stored) answer counts only when no finished one is stored
      const pending = { taskId: "99", answer: { stopReason: "stop", content: [{ type: "text", text: "later" }] } };
      expect((await A.firstExchange(c, pending))?.taskId).toBe(f?.taskId);
    });
  }, 60000);
});

describe("the setting (provider.json autoTitles)", () => {
  test("off by default; on stored as true, off as absent; kept by other writes; a bad value refused", () => {
    const dir = join(tmp, "store");
    mkdirSync(join(dir, "data"), { recursive: true, mode: 0o700 });
    const st = new ProviderStore({ dataDir: join(dir, "data"), modelsJson: join(dir, "models.json"), log: () => {}, managedExternally: false });
    st.load();
    expect(st.autoTitles()).toBe(false);
    const code = (f: () => unknown) => { try { f(); return "ok"; } catch (e: any) { return `${e.code}/${e.status}`; } };
    for (const bad of ["on", 1, null, undefined, {}]) expect(code(() => st.setAutoTitles(bad))).toBe("bad_auto_titles/400");
    expect(st.setAutoTitles(true)).toBe(true);
    const file = () => JSON.parse(readFileSync(join(dir, "data", "provider.json"), "utf8"));
    expect(file().autoTitles).toBe(true);
    st.setCodeMode("only"); // another setting's write keeps it
    expect([file().autoTitles, file().codeMode]).toEqual([true, "only"]);
    st.load();
    expect(st.autoTitles()).toBe(true);
    expect(st.setAutoTitles(false)).toBe(false);
    expect("autoTitles" in file()).toBe(false);
    writeFileSync(join(dir, "data", "provider.json"), JSON.stringify({ ...file(), autoTitles: "yes" }));
    st.load();
    expect(st.autoTitles()).toBe(false);
  });
});

const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
// (as tests/goals.test.ts) a stub server that knows SECRET as PIAYN_STUB_SECRET
const SERVER_ENV = { HOME: testHome, PIAYN_STUB_SECRET: SECRET };

describe("over HTTP", () => {
  const home = join(tmp, "home");
  const P = join(tmp, "proj");
  mkdirSync(P, { recursive: true });
  let s: Srv | undefined;
  afterAll(async () => { await s?.stop(); });
  const call = async (path: string, init: RequestInit = {}) => {
    const r = await fetch(`${s!.base}${path}`, init);
    const t = await r.text();
    let j: any = {};
    try { j = JSON.parse(t); } catch {}
    return { status: r.status, j };
  };
  const post = (path: string, body: unknown) => call(path, { method: "POST", headers: { origin: s!.base, "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) });

  test("the setting: GET /api/models, POST /api/settings/titles; then a first answer brings `event: title`", async () => {
    s = await startServer({ home, env: SERVER_ENV });
    expect((await call("/api/models")).j.autoTitles).toBe(false);
    for (const [body, status] of [[{}, 400], [{ on: "yes" }, 400], ["null", 400]] as const) expect((await post("/api/settings/titles", body)).status).toBe(status);
    expect((await call("/api/settings/titles")).status).toBe(405);
    expect((await call("/api/settings/titles", { method: "POST", headers: { "content-type": "application/json" }, body: "{\"on\":true}" })).status).toBe(403); // no Origin
    let r = await post("/api/settings/titles", { on: true });
    expect([r.status, r.j.ok, r.j.autoTitles]).toEqual([200, true, true]);
    expect((await call("/api/models")).j.autoTitles).toBe(true);
    expect(JSON.parse(readFileSync(join(home, "data", "provider.json"), "utf8")).autoTitles).toBe(true);

    const p = await post("/api/projects", { path: P });
    const pid = p.j.project?.id ?? p.j.id;
    r = await post("/api/sessions", { projectId: pid });
    const sid = String(r.j.id);
    // the list's own feed (no session open) carries `event: title`
    const events: any[] = [];
    const ac = new AbortController();
    const reading = sseEvents(`${s!.base}/api/sessions/events`, { signal: ac.signal, each: (e) => { if (e.event === "title") events.push(JSON.parse(e.data)); } });
    await Bun.sleep(200);
    r = await post(`/api/sessions/${sid}/messages`, { text: `${LONG} STUB_TITLE_SECRET` });
    expect(r.status).toBeLessThan(300);
    for (let i = 0; i < 200 && !events.length; i++) await Bun.sleep(50);
    expect(events).toEqual([{ id: sid, title: "[REDACTED] rollout notes" }]);
    expect((await call("/api/sessions")).j.sessions.find((x: any) => x.id === sid)?.title).toBe("[REDACTED] rollout notes");
    ac.abort();
    await reading;
    await waitLog(s, `session ${sid} titled by its model (24 characters)`);
    await waitLog(s, "session titles by the model: on");
    expect(s.log()).not.toContain(SECRET);
  }, 60000);
});

describe("browser side", () => {
  const html = htmlSource();

  test("applyTitle: the session's rows in both lists; nothing for a bad event or no change", () => {
    const active = [{ id: "1", title: "a" }, { id: "2", title: "b" }], archived = [{ id: "2", title: "b", archived: true }];
    expect(UI.applyTitle([active, archived], { id: "2", title: "New" })).toBe(true);
    expect([active[1].title, archived[0].title, active[0].title]).toEqual(["New", "New", "a"]);
    expect(UI.applyTitle([active, archived], { id: "2", title: "New" })).toBe(false);
    expect(UI.applyTitle([active], { id: "9", title: "x" })).toBe(false);
    for (const bad of [null, {}, { id: 2, title: "x" }, { id: "1", title: "" }, { id: "1" }]) expect(UI.applyTitle([active], bad)).toBe(false);
    expect(UI.applyTitle([undefined, null], { id: "1", title: "x" })).toBe(false);
    // the header of an open session outside every list: the title kept for it wins over its state's first message
    expect(UI.headerTitle(undefined, { items: [{ type: "user", text: "first message" }] }, "Model title")).toBe("Model title");
  });

  test("wiring: the Settings > Models card, the save, both SSE feeds", () => {
    // (the card: web/features/models-tab since Stage 8.7h; its behaviour: tests/web-models-tab.test.tsx)
    const pane = readFileSync(join(ROOT, "web/features/models-tab/ModelsPane.tsx"), "utf8"), store = readFileSync(join(ROOT, "web/features/models-tab/store.ts"), "utf8");
    for (const s of ['id="sm-titles"', "data-titles-opt={x}", 'id="sm-titles-msg"']) expect(pane).toContain(s);
    expect(store).toContain('api("/api/settings/titles", { method: "POST", body: JSON.stringify({ on }) })');
    expect(store).toContain('if (r && typeof r.autoTitles === "boolean" && !s.titlesBusy) p.autoTitles = r.autoTitles;');
    expect(pageSource()).toContain('taken: (r) => callPort("modelsTaken", r),'); // (GET /api/models' answer: web/core/models.ts load, Stage 8.7d; its env: web/core/page/me.ts, Stage 8.8i)
    // (Stage 8.9b, D439) the title event on both streams: tests/web-sse.test.ts "the page's handlers: … title (both) …";
    // onTitleEvent's run: tests/web-page-sessions.test.ts "a `title` event: …"
    expect(sessionsSource()).toContain("if (LIST().applyTitle(ev)) { renderSessions(); return; }"); // (Stage 8.5a: web/core/list.ts applyTitle, tests/web-list.test.ts)
    expect(sessionsSource()).toContain("LIST().setTitle(cur!, rawTitle(ev.title));");
    // (Stage 4.9a) the title request's options: "the title request in the agent" "the request: no cache, no continuation, its own signal"
  });

  test("i18n: every key in the four locales", () => {
    const keys = ["settings.autoTitles", "settings.autoTitles.off", "settings.autoTitles.on", "settings.autoTitles.hint", "settings.autoTitles.savedOn", "settings.autoTitles.savedOff", "settings.autoTitles.error"];
    for (const f of I18N_LOCALES) {
      const src = publicSource(`i18n/${f}.js`);
      for (const k of keys) expect([f, k, src.includes(`"${k}":`)]).toEqual([f, k, true]);
    }
  });
});
