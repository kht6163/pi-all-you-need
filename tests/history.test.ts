// Earlier history and full tool output (Stage 2.3d): summarize's earlier flag, truncated + resultEntryId on clipped tool
// cards, agent.ts historyItems / toolResultText over a fake conversation (paging, whole entries, masking, bad ids),
// lib.js oldestEntryId / earlierView / mergeEarlier, the app.js / index.html / app.css / i18n wiring (source checks), and
// GET /api/sessions/:id/history and /entry/:entryId over HTTP (stub server, temp home).
// Run: bun test tests/history.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import * as A from "../src/agent.ts";
import { registerSecret } from "../src/mask.ts";
import { I18N_LOCALES } from "../src/static.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { startServer } from "./helpers/server.ts";
import { appSource, cssSource, fnBody, hookFns, htmlSource, loadLib } from "./helpers/source.ts";

cleanEnv();

const ROOT = join(import.meta.dir, "..");
for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const UI = loadLib();
const LOCALES = (globalThis as any).PiaynLocales;
const tmp = tmpHome("piayn-history-");
const SECRET = "history-known-secret-value-8d2e41c07a9b";
registerSecret(SECRET, "history test secret");

/** A conversation's entries() as pi-durable scans them: inclusive id bounds, descending by default, cursor paging. */
function fakeConv(entries: any[]) {
  const calls: any[] = [];
  return {
    calls,
    entries: async (q: any, limit: number, cursor: number | undefined) => {
      calls.push({ ...q, limit, cursor });
      let list = entries.filter((e) => (q.minEntryId === undefined || e.id >= q.minEntryId) && (q.maxEntryId === undefined || e.id <= q.maxEntryId));
      if (q.order !== "ascending") list = [...list].reverse();
      const start = cursor ?? 0;
      return { items: list.slice(start, start + limit), next: start + limit < list.length ? start + limit : undefined };
    },
  };
}
const user = (id: number, text: string) => ({ id, kind: "pi.user", model: [{ role: "user", content: text, timestamp: 1_760_000_000_000 + id }] });
const call = (id: number, cid: string, cmd: string, text = "") => ({ id, kind: "pi.assistant", byTaskId: 1, model: [{ role: "assistant", stopReason: "toolUse", content: [...(text ? [{ type: "text", text }] : []), { type: "toolCall", id: cid, name: "bash", arguments: { command: cmd } }] }] });
const result = (id: number, cid: string, out: string) => ({ id, kind: "pi.tool-result", model: [{ role: "toolResult", toolCallId: cid, content: [{ type: "text", text: out }], isError: false }] });
const answer = (id: number, text: string) => ({ id, kind: "pi.assistant", byTaskId: 1, model: [{ role: "assistant", stopReason: "stop", content: [{ type: "text", text }] }] });

describe("summarize: clipped tool output and the earlier flag", () => {
  test("a tool output over 8000 characters keeps its end, is marked truncated and names its result entry", () => {
    const s: any = A.summarize({ entries: [call(1, "c1", "seq"), result(2, "c1", `${"a".repeat(100)}${"b".repeat(8000)}`), call(3, "c2", "ls"), result(4, "c2", "short")], docs: {} });
    const [big, small] = s.items.filter((i: any) => i.type === "tool");
    expect([big.output.length, big.output.startsWith("b"), big.truncated, big.resultEntryId, big.entryId]).toEqual([A.MAX_TOOL_OUTPUT, true, true, 2, 1]);
    expect([small.output, small.truncated, small.resultEntryId]).toEqual(["short", undefined, 4]);
    const full: any = A.summarize({ entries: [call(1, "c1", "seq"), result(2, "c1", "x".repeat(9000))], docs: {} }, { full: true });
    expect([full.items[0].output.length, full.items[0].truncated]).toEqual([9000, undefined]);
  });

  test("earlier: only after a compaction / reset head marker or past the 400-item window", () => {
    expect(A.summarize({ entries: [user(1, "a")], docs: {} }).earlier).toBeUndefined();
    expect(A.summarize({ entries: [{ id: 5, kind: "pi.compaction", head: 3, model: [{ role: "user", content: "sum" }] }, user(3, "kept")], docs: {} }).earlier).toBe(true);
    expect(A.summarize({ entries: [{ id: 5, kind: "pi.reset", head: "self" }], docs: {} }).earlier).toBe(true);
    const many = Array.from({ length: A.MAX_ITEMS + 1 }, (_, i) => user(i + 1, `m${i}`));
    const s: any = A.summarize({ entries: many, docs: {} });
    expect([s.items.length, s.earlier]).toEqual([A.MAX_ITEMS, true]);
    expect(A.summarize({ entries: many, docs: {} }, { full: true }).earlier).toBeUndefined(); // (the export has it all)
  });
});

describe("the 400-item window cuts at an entry boundary", () => {
  // 1..10 users, then an answer (11) with thinking, text and 8 tool calls (10 items), its results (12..19), and users
  // 20..414: 415 items, so the plain cut (the newest 400) would keep only the answer's last 5 items
  const multi = (id: number) => ({ id, kind: "pi.assistant", byTaskId: 1, model: [{ role: "assistant", stopReason: "toolUse", content: [{ type: "thinking", thinking: "hm" }, { type: "text", text: "doing" }, ...Array.from({ length: 8 }, (_, k) => ({ type: "toolCall", id: `m${k}`, name: "bash", arguments: { command: `c${k}` } }))] }] });
  const entries: any[] = [];
  for (let i = 1; i <= 10; i++) entries.push(user(i, `u${i}`));
  entries.push(multi(11));
  for (let k = 0; k < 8; k++) entries.push(result(12 + k, `m${k}`, `out${k}`));
  for (let i = 20; i <= 414; i++) entries.push(user(i, `u${i}`));

  test("an entry straddling the cut is left out whole; GET /history returns all of it, with its results", async () => {
    const whole = A.summarize({ entries, docs: {} }, { full: true }).items;
    expect(whole.length).toBe(415);
    const s: any = A.summarize({ entries, docs: {} });
    expect([s.earlier, s.items.length, UI.oldestEntryId(s.items)]).toEqual([true, 395, 20]);
    const r = await A.historyItems(fakeConv(entries), UI.oldestEntryId(s.items), 400);
    const of11 = r.items.filter((i: any) => i.entryId === 11);
    expect(of11.map((i: any) => i.type)).toEqual(["thinking", "assistant", ...Array(8).fill("tool")]);
    expect(of11.filter((i: any) => i.type === "tool").every((i: any) => i.status === "done")).toBe(true);
    // every item is reachable through the state and history, once (earlierView keeps them all)
    const shown = [...UI.earlierView(r.items, s.items).items, ...s.items];
    expect(shown.map((i: any) => `${i.entryId}:${i.type}`)).toEqual(whole.map((i: any) => `${i.entryId}:${i.type}`));
  });

  test("windowItems: no cut under the window; one entry wider than it keeps the plain cut", () => {
    const few = [{ entryId: 1 }, { entryId: 2 }];
    expect(A.windowItems(few)).toBe(few);
    const wide = Array.from({ length: A.MAX_ITEMS + 5 }, () => ({ entryId: 7 }));
    expect(A.windowItems(wide).length).toBe(A.MAX_ITEMS);
    // items without an entry (a live answer, queued) never move the cut
    const live = [...Array.from({ length: A.MAX_ITEMS }, (_, i) => ({ entryId: i + 1 })), { type: "assistant", live: true }];
    expect(A.windowItems(live).length).toBe(A.MAX_ITEMS);
  });
});

describe("historyItems", () => {
  // 1..300: user / call / result / answer turns, with a secret and a long output in the oldest turn
  const entries: any[] = [];
  for (let t = 0; t < 75; t++) {
    const b = t * 4 + 1;
    entries.push(user(b, t === 0 ? `key ${SECRET}` : `q${t}`), call(b + 1, `c${t}`, `cmd${t}`, `on ${t}`), result(b + 2, `c${t}`, t === 0 ? "z".repeat(9000) : `out${t}`), answer(b + 3, `a${t}`));
  }

  test("items of older entries only, oldest first, whole entries, masked and clipped; hasMore", async () => {
    const conv = fakeConv(entries);
    const r = await A.historyItems(conv, 21, 400);
    expect(r.hasMore).toBe(false);
    expect(Math.max(...r.items.map((i: any) => i.entryId))).toBeLessThan(21);
    expect(r.items.map((i: any) => i.entryId)).toEqual([...r.items.map((i: any) => i.entryId)].sort((x: number, y: number) => x - y));
    expect(r.items[0]).toMatchObject({ type: "user", entryId: 1 });
    expect(JSON.stringify(r.items)).not.toContain(SECRET);
    const t0 = r.items.find((i: any) => i.type === "tool" && i.id === "c0");
    expect([t0.status, t0.output.length, t0.truncated, t0.resultEntryId]).toEqual(["done", A.MAX_TOOL_OUTPUT, true, 3]);
    expect(conv.calls[0]).toMatchObject({ maxEntryId: 20 });
  });

  test("a limit cuts at entry boundaries (the newest entries kept); paging back covers every item once", async () => {
    const conv = fakeConv(entries);
    const r = await A.historyItems(conv, 301, 7);
    expect(r.hasMore).toBe(true);
    expect(r.items.length).toBeLessThanOrEqual(7);
    expect(r.items.at(-1)).toMatchObject({ type: "assistant", text: "a74", entryId: 300 });
    // an entry's items all come together: the call entry gives its text and its tool card
    const whole = A.summarize({ entries, docs: {} }, { full: true }).items;
    for (const id of new Set(r.items.map((i: any) => i.entryId))) expect(r.items.filter((i: any) => i.entryId === id).length).toBe(whole.filter((i: any) => i.entryId === id).length);
    // page back with before = the oldest entry shown, until there is no more
    const all: any[] = [...r.items];
    let more = r.hasMore, pages = 1;
    while (more) {
      const next = await A.historyItems(conv, UI.oldestEntryId(all), 50);
      all.unshift(...next.items);
      more = next.hasMore;
      if (++pages > 100) throw new Error("no end");
    }
    expect(all.map((i: any) => `${i.entryId}:${i.type}`)).toEqual(whole.map((i: any) => `${i.entryId}:${i.type}`));
    expect(all.filter((i: any) => i.type === "tool").every((i: any) => i.status === "done")).toBe(true); // calls met their results
  });

  test("a result whose call is older than the page shows nothing, and comes with its call on the next page", async () => {
    const conv = fakeConv(entries);
    // before 5 at limit 1: entry 4 (answer a0) fills it; entry 3 (c0's result) has no item of its own; entry 2 (its
    // call) would pass the limit
    const r = await A.historyItems(conv, 5, 1);
    expect([r.items.map((i: any) => [i.entryId, i.type]), r.hasMore]).toEqual([[[4, "assistant"]], true]);
    // a limit smaller than an entry still gives that entry whole: the call's text and card, with its result
    const r2 = await A.historyItems(conv, UI.oldestEntryId(r.items), 1);
    expect(r2.items.map((i: any) => [i.entryId, i.type])).toEqual([[2, "assistant"], [2, "tool"]]);
    expect(r2.items[1]).toMatchObject({ status: "done", resultEntryId: 3, truncated: true });
    const r3 = await A.historyItems(conv, 2, 1);
    expect([r3.items.map((i: any) => i.entryId), r3.hasMore]).toEqual([[1], false]);
  });

  test("a long run of entries without items is scanned past: never an empty page that says hasMore", async () => {
    const list: any[] = [user(1, "old"), answer(2, "a-old")];
    for (let i = 3; i < 5000; i++) list.push({ id: i, kind: "pi.other", data: {} });
    const r = await A.historyItems(fakeConv(list), 5000, 50);
    expect([r.items.map((i: any) => i.entryId), r.hasMore]).toEqual([[1, 2], false]);
  });

  test("a cut-off answer whose retry is on a newer page reads as resumed, as in the state", async () => {
    const aborted = (id: number, by: number) => ({ id, kind: "pi.assistant", byTaskId: by, model: [{ role: "assistant", stopReason: "aborted", content: [{ type: "text", text: "partial" }] }] });
    const retry = (id: number, by: number) => ({ ...answer(id, "again"), byTaskId: by });
    const list = [user(1, "q"), aborted(2, 7), retry(3, 7), user(4, "q2"), aborted(5, 8)];
    const note = (r: any) => r.items.find((i: any) => i.type === "note")?.code;
    expect(note(await A.historyItems(fakeConv(list), 3))).toBe("resumed");
    expect(note(A.summarize({ entries: list, docs: {} }))).toBe("resumed");
    // task 8 never answered again
    expect(note(await A.historyItems(fakeConv(list.slice(3)), 6))).toBe("cut_off");
  });

  test("clipItems: a script call's running output keeps its end, marked truncated", () => {
    const items = A.clipItems([{ type: "tool", output: "", calls: [{ id: "a", output: `x${"y".repeat(A.MAX_CALL_OUTPUT)}` }, { id: "b", output: "short" }] }]);
    expect([items[0].calls[0].output.length, items[0].calls[0].output.startsWith("y"), items[0].calls[0].truncated, items[0].calls[1].truncated]).toEqual([A.MAX_CALL_OUTPUT, true, true, undefined]);
  });

  test("before 1 or a session with nothing older: no items; the limit is clamped", async () => {
    expect(await A.historyItems(fakeConv(entries), 1)).toEqual({ items: [], hasMore: false });
    expect(await A.historyItems(fakeConv([]), undefined)).toEqual({ items: [], hasMore: false });
    const r = await A.historyItems(fakeConv(entries), undefined, 10_000);
    expect(r.items.length).toBeLessThanOrEqual(A.MAX_HISTORY_LIMIT);
    expect(r.hasMore).toBe(false); // (300 entries, 375 items: under the 400 most)
  });
});

describe("toolResultText", () => {
  const big = `${SECRET}\n${"y ".repeat(A.MAX_FULL_OUTPUT)}`;
  const conv = fakeConv([user(1, "q"), call(2, "c1", "cat"), result(3, "c1", `first line\n${SECRET}\nlast`), call(4, "c2", "big"), result(5, "c2", big)]);

  test("the whole text of a tool result, masked", async () => {
    const r: any = await A.toolResultText(conv, 3);
    expect([r.entryId, r.toolCallId, r.truncated, r.text.startsWith("first line\n"), r.text.endsWith("\nlast"), r.text.includes(SECRET)]).toEqual([3, "c1", false, true, true, false]);
  });

  test("cut at the display cap (1 MiB), masked, without maskAll's English note", async () => {
    const r: any = await A.toolResultText(conv, 5);
    expect([r.text.length <= A.MAX_FULL_OUTPUT, r.text.length > A.MAX_FULL_OUTPUT - 100, r.truncated, r.text.includes(SECRET), r.text.includes("more characters")]).toEqual([true, true, true, false, false]);
  });

  test("not a tool result, none, or a bad id: undefined", async () => {
    for (const id of [1, 2, 99, 0, -3, 1.5, NaN]) expect(await A.toolResultText(conv, id)).toBeUndefined();
  });
});

describe("lib.js earlier helpers", () => {
  test("oldestEntryId: the smallest entryId, ignoring queued and live items", () => {
    expect(UI.oldestEntryId([{ entryId: 9 }, { entryId: 4 }, { type: "assistant", live: true }, { queued: true, entryId: 1 }])).toBe(4);
    expect(UI.oldestEntryId([{ type: "assistant" }])).toBeUndefined();
    expect(UI.oldestEntryId(undefined)).toBeUndefined();
  });

  test("earlierView: drops entries the live items show; h: keys never collide with live keys", () => {
    const hist = [{ type: "user", text: "a", entryId: 1 }, { type: "assistant", text: "b", entryId: 2 }, { type: "user", text: "kept", entryId: 5 }];
    const live = [{ type: "note", code: "compaction", entryId: 9 }, { type: "user", text: "kept", entryId: 5 }];
    const v = UI.earlierView(hist, live);
    expect(v.items.map((i: any) => i.entryId)).toEqual([1, 2]);
    expect(v.keys.every((k: string) => k.startsWith("h:"))).toBe(true);
    const liveKeys = new Set(UI.itemKeys(live));
    expect(v.keys.some((k: string) => liveKeys.has(k))).toBe(false);
  });

  test("mergeEarlier: appends what the live window dropped from the anchor on; null when a gap would remain", () => {
    const hist = [{ entryId: 1 }, { entryId: 2 }];
    expect(UI.mergeEarlier(hist, 3, 6, { items: [{ entryId: 2 }, { entryId: 3 }, { entryId: 5 }], hasMore: true })).toEqual({ items: [{ entryId: 1 }, { entryId: 2 }, { entryId: 3 }, { entryId: 5 }], anchor: 6 });
    expect(UI.mergeEarlier(hist, 3, 6, { items: [{ entryId: 4 }, { entryId: 5 }], hasMore: false })).toEqual({ items: [...hist, { entryId: 4 }, { entryId: 5 }], anchor: 6 });
    expect(UI.mergeEarlier(hist, 3, 60, { items: [{ entryId: 40 }], hasMore: true })).toBeNull();
  });
});

describe("UI wiring (source checks)", () => {
  const app = appSource();
  const html = htmlSource();
  const css = cssSource();

  test("index.html: the earlier column (button, #hist) above #col", () => {
    expect(html).toMatch(/<section id="log"[^>]*><div id="forked" class="col forked" hidden><\/div><div id="earlier" class="col earlier" hidden><button id="earlier-btn"[^]*?<div id="hist" class="hist"><\/div><\/div><div id="col" class="col"><\/div><\/section>/);
  });

  test("app.js: history is fetched by the oldest entry shown, kept in #hist, the reading position kept; full output on the card", () => {
    expect(app).toContain("/history?before=${before}");
    expect(app).toContain('reconcile($("hist"), shown.keys, shown.items');
    expect(fnBody(app, "loadEarlier")).toContain("keepMark(log, mark);"); // (Stage 8.6b: the item read back at its place, every item drawn: tests/e2e.d/device-cache.ts)
    expect(fnBody(app, "keepMark")).toContain("landLog((l) => {");
    expect(hookFns(app, "sessionOpen")).toContain("resetEarlier");
    expect(app).toContain("/api/sessions/${sid}/entry/${id}");
    expect(app).toContain('$("log").addEventListener("click"');
    expect(app).toContain("const out = toolOutput(body, item);");
    // the gap refill keeps the reading position too (or the end when following)
    expect(app).toMatch(/async function fillEarlierGap[^]*?if \(stick\) log\.scrollTop = log\.scrollHeight; else keepMark\(log, mark\);\n  syncJump\(\);/);
    expect(app).toContain('el("div", "call-cut", t("tool.callCut"))');
  });

  // (Stage 5.3j, review fe-perf §1) syncEarlier runs on every state; #hist is drawn again only when what it shows can
  // change: other loaded items (a load, a gap fill, a reset), other live entries among them (earlierView leaves those
  // out), another locale or day (the signatures'). A streaming tick redraws nothing of it; the button still follows.
  test("syncEarlier: #hist is reconciled only when its items, the live entries among them or the locale change", () => {
    const decl = /^let histDrawn = [^\n]*;$/m.exec(app)?.[0] ?? ""; // (what it was drawn from, kept between states)
    const calls = { reconcile: 0, view: 0 };
    const span = { textContent: "" };
    const els: any = { hist: { id: "hist" }, earlier: { hidden: true }, "earlier-btn": { hidden: true, disabled: false, querySelector: () => span } };
    let locale = "en", drawn: any[] = [];
    const earlier: any = { sid: "1", items: [], hasMore: true, loading: false, anchor: undefined };
    const env: any = {
      $: (id: string) => els[id], oldestEntryId: UI.oldestEntryId, groupItems: UI.groupItems, makeItem: () => ({}), fillItem: () => {},
      earlierView: (h: any, l: any) => { calls.view++; return UI.earlierView(h, l); },
      reconcile: (_p: any, keys: string[], items: any[]) => { calls.reconcile++; drawn = items.map((i) => i.entryId); expect(keys.every((k) => k.startsWith("h:"))).toBe(true); },
      I18N: { locale: () => locale }, t: (k: string) => k, fillEarlierGap: () => {}, earlier,
    };
    const sync = new Function("env", `with (env) { ${decl}\n${fnBody(app, "syncEarlier")}\n}\nreturn syncEarlier; }`)(env);
    const msg = (e: number, text = `m${e}`) => ({ type: "user", text, entryId: e });
    const live = [msg(10), msg(11), { type: "assistant", text: "stream", live: true }];
    sync({ items: live, earlier: true });
    expect([calls.reconcile, els["earlier-btn"].hidden, els.earlier.hidden]).toEqual([1, false, false]); // (nothing loaded yet)
    earlier.items = [msg(1), msg(2), msg(3)]; earlier.anchor = 10; earlier.hasMore = false;
    sync({ items: live });
    expect([calls.reconcile, drawn]).toEqual([2, [1, 2, 3]]);
    // streaming ticks: new live text, the loading button: #hist is not drawn again
    for (let i = 0; i < 5; i++) sync({ items: [...live.slice(0, 2), { type: "assistant", text: `stream ${i}`, live: true }] });
    earlier.loading = true; sync({ items: live });
    expect([calls.reconcile, calls.view, span.textContent, els["earlier-btn"].hidden, els.earlier.hidden]).toEqual([2, 2, "log.loadingEarlier", true, false]);
    earlier.loading = false;
    // a live window that shows a loaded entry (a compaction kept it): drawn without it; gone again: with it
    sync({ items: [msg(3), ...live] });
    expect([calls.reconcile, drawn]).toEqual([3, [1, 2]]);
    sync({ items: [msg(3), ...live] });
    sync({ items: live });
    expect([calls.reconcile, drawn]).toEqual([4, [1, 2, 3]]);
    // another locale; other loaded items (a new array: loads and gap fills never change it in place)
    locale = "ko"; sync({ items: live });
    earlier.items = [msg(0), ...earlier.items]; sync({ items: live }); sync({ items: live });
    expect([calls.reconcile, drawn]).toEqual([6, [0, 1, 2, 3]]);
    // a reset: nothing loaded, nothing more: the column hides
    earlier.items = []; sync({ items: live });
    expect([calls.reconcile, drawn, els.earlier.hidden]).toEqual([7, [], true]);
  });

  test("app.css: the button's [hidden] and the full-output button", () => {
    for (const s of [".earlier[hidden], .earlier-btn[hidden]{ display:none; }", ".tool-full{", ".hist{", ".call-cut{"]) expect(css).toContain(s);
  });

  test("i18n: every new key in every locale", () => {
    const keys = ["log.loadEarlier", "log.loadingEarlier", "log.loadEarlierFailed", "tool.showFull", "tool.showFullFailed", "tool.fullCut", "tool.callCut"];
    for (const l of I18N_LOCALES) for (const k of keys) expect(typeof LOCALES[l][k] === "string" && LOCALES[l][k] !== "").toBe(true);
    for (const l of I18N_LOCALES) for (const k of ["log.loadEarlierFailed", "tool.showFullFailed"]) expect(LOCALES[l][k]).toContain("{error}");
  });
});

// ---- over HTTP (a stub server on a random port, temp home) ----
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
const STUB_SECRET = "history-http-stub-secret-0123456789abcdef";
const SERVER_ENV = { HOME: testHome, PIAYN_STUB_SECRET: STUB_SECRET };

describe("GET /api/sessions/:id/history and /entry/:entryId", () => {
  const P = join(tmp, "proj");
  mkdirSync(P, { recursive: true });
  let srv: Awaited<ReturnType<typeof startServer>>;
  let base = "", sid = "", other = "";
  const post = (path: string, body: unknown) => fetch(`${base}${path}`, { method: "POST", headers: { origin: base, "content-type": "application/json" }, body: JSON.stringify(body) });
  const get = async (path: string) => { const r = await fetch(`${base}${path}`); return { status: r.status, body: await r.json().catch(() => null) as any }; };
  const idle = async (id = sid) => {
    for (let i = 0; i < 200; i++) {
      const st: any = await (await fetch(`${base}/api/sessions/${id}/state`)).json();
      if (!st.busy && !(st.items ?? []).some((x: any) => x.queued)) return st;
      await Bun.sleep(50);
    }
    throw new Error("session did not settle");
  };
  afterAll(async () => { await srv?.stop(); });

  test("a long tool output is clipped in the state and whole at /entry/<resultEntryId>", async () => {
    srv = await startServer({ home: join(tmp, "home"), env: SERVER_ENV });
    base = srv.base;
    const p: any = await (await post("/api/projects", { path: P })).json();
    sid = (await (await post("/api/sessions", { projectId: p.id })).json() as any).id;
    other = (await (await post("/api/sessions", { projectId: p.id })).json() as any).id;
    expect((await post(`/api/sessions/${sid}/messages`, { text: "STUB_BASH:seq -w 1 300 | sed \"s/^/line of padding text, number /\"" })).status).toBe(202);
    const st = await idle();
    const tool = st.items.find((i: any) => i.type === "tool");
    expect(tool).toMatchObject({ status: "done", truncated: true });
    expect(tool.output.length).toBe(8000);
    expect(tool.output.trimEnd().endsWith("line of padding text, number 300")).toBe(true);
    const r = await get(`/api/sessions/${sid}/entry/${tool.resultEntryId}`);
    expect(r.status).toBe(200);
    expect(r.body.text.startsWith("line of padding text, number 001\nline of padding text, number 002\n")).toBe(true);
    expect(r.body.text).toContain("\nline of padding text, number 300");
    expect([r.body.entryId, r.body.toolCallId, r.body.truncated]).toEqual([tool.resultEntryId, tool.id, false]);
    // not a tool result (the call's own entry), another session's entry, none, not a number, no id: 404
    expect((await get(`/api/sessions/${sid}/entry/${tool.entryId}`)).status).toBe(404);
    expect((await get(`/api/sessions/${other}/entry/${tool.resultEntryId}`)).status).toBe(404);
    expect((await get(`/api/sessions/${sid}/entry/999999999`)).status).toBe(404);
    expect((await get(`/api/sessions/${sid}/entry/abc`)).status).toBe(404);
    expect((await get(`/api/sessions/${sid}/entry`)).status).toBe(404);
    expect((await get(`/api/sessions/999999/entry/${tool.resultEntryId}`)).status).toBe(404);
    expect((await post(`/api/sessions/${sid}/entry/${tool.resultEntryId}`, {})).status).not.toBe(200);
  }, 60000);

  test("bad before / limit are 400; an unknown session is 404; a trailing id is not a history route", async () => {
    for (const q of ["before=abc", "before=0", "before=-1", "before=1.5", "limit=0", "limit=401", "limit=x"]) {
      const r = await get(`/api/sessions/${sid}/history?${q}`);
      expect([q, r.status]).toEqual([q, 400]);
    }
    expect((await get(`/api/sessions/999999/history`)).status).toBe(404);
    expect((await get(`/api/sessions/${sid}/history/3`)).status).toBe(404);
    const all = await get(`/api/sessions/${sid}/history`);
    expect(all.status).toBe(200);
    expect(all.body.hasMore).toBe(false);
    expect(all.body.items.some((i: any) => i.type === "tool" && i.truncated)).toBe(true);
  });

  test("after a compaction the history holds the earlier messages, masked; the state says there are earlier ones", async () => {
    for (const text of ["STUB_SECRET", `STUB_BIG:${"lorem ipsum ".repeat(8000)}`, `STUB_BIG:${"dolor sit amet ".repeat(7000)}`, "short one"]) {
      expect((await post(`/api/sessions/${sid}/messages`, { text })).status).toBe(202);
      await idle();
    }
    const r = await post(`/api/sessions/${sid}/compact`, {});
    expect(["done", "started"]).toContain((await r.json() as any).outcome);
    let st: any = await idle();
    for (let i = 0; i < 100 && st.compacting; i++) { await Bun.sleep(50); st = await idle(); }
    expect(st.items.some((i: any) => i.code === "compaction")).toBe(true);
    expect(st.earlier).toBe(true);
    expect(st.items.some((i: any) => i.type === "user" && i.text === "STUB_BASH:seq -w 1 300 | sed \"s/^/line of padding text, number /\"")).toBe(false);
    const before = UI.oldestEntryId(st.items);
    const h = await get(`/api/sessions/${sid}/history?before=${before}`);
    expect(h.status).toBe(200);
    expect(h.body.hasMore).toBe(false);
    expect(h.body.items.every((i: any) => i.entryId < before)).toBe(true);
    expect(h.body.items[0]).toMatchObject({ type: "user", text: "STUB_BASH:seq -w 1 300 | sed \"s/^/line of padding text, number /\"" });
    expect(JSON.stringify(h.body)).not.toContain(STUB_SECRET);
    // one item per page: still whole entries, and paging back ends
    const one = await get(`/api/sessions/${sid}/history?before=${before}&limit=1`);
    expect(one.body.hasMore).toBe(true);
    expect(new Set(one.body.items.map((i: any) => i.entryId)).size).toBe(1);
  }, 90000);
});
