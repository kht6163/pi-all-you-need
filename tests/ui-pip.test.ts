// The PiP panel in the UI (Stage 3.3i, D99): lib.d/pip.js (pipRows folding PiP's state into the panel's rows, pipRefs,
// pipUnread, pipInfo, pipSwitch, Alt+A, the shortcut / error / command entries), the pip.* texts in every language, and
// app.d/pip.js: its registrations (orders ending in 4, track 3.3-pip: hooks, the "pip" overlay, the stream handlers, the
// aux stream kind, /pip), the userCard hook in fillUser (Stage 3.3i: its one emit), the rows and the "via PiP" mark
// rendered on a fake DOM, the isolation from the main view (no render / fillItem / attachSse / EventSource of its own),
// Esc and drops kept in the panel, CSS and CSP; the window's stepped size (Stage 3.4n, D110: PIP_SIZE, pipSizeRead,
// pipSizeStep, pipSizeKey, the grip, data-pip-w / data-pip-h and their CSS steps); PiP's model (Stage 3.4o, D110:
// pipModelLabel, pipModelOptions, the chip and its own menu, the "pip-model" overlay, Esc closing the menu before the
// panel, no use of the main #model-menu); PiP's context (Stage 3.4p, D110: pipCompactCmd, pipCompactFailure,
// pipCompactNews, the meter in the foot as the compact button, the context dialog and "/compact" in PiP's box on PiP's
// own /compact, the outcome and failure lines fed through pipCompactWatch on a fake DOM). Browser-less
// (tests/e2e.d/pip.ts drives the panel in Chrome).
// Run: bun test tests/ui-pip.test.ts
import { describe, expect, test } from "bun:test";
import { FakeEl, fakeDoc, ser } from "./helpers/fakedom.ts";
import { appSource, commandRunner, cssSource, fnBody, hooks, loadLib, menuEntry, overlayRegs, publicSource, sseRegs } from "./helpers/source.ts";

for (const f of ["ko", "en", "ja", "zh-CN"]) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const UI = loadLib();
const app = appSource();
const frag = publicSource("app.d/pip.js");
const css = cssSource();

describe("lib.d/pip.js", () => {
  test("pipRows: bubbles, answers, one steps line per run of calls (thinking dropped), reports, notes; working before the queued", () => {
    const state = {
      busy: true,
      items: [
        { type: "user", text: "what is up?", entryId: 1 },
        { type: "thinking", text: "hmm" },
        { type: "tool", id: "a", name: "sessions", status: "done" },
        { type: "thinking", text: "more" },
        { type: "tool", id: "b", name: "session_read", status: "error" },
        { type: "tool", id: "c", name: "session_send", status: "running" },
        { type: "assistant", text: "Session #12 works." },
        { type: "assistant", text: "" },
        { type: "pip-report", reports: [{ sessionId: "12", title: "Fix", status: "answered" }, { sessionId: "../x", title: "bad" }, { sessionId: 13, title: "", status: "weird" }], text: "[report] …" },
        { type: "note", code: "aborted", params: { a: 1 }, text: "Stopped" },
        { type: "shell", text: "" },
        null,
        { type: "user", text: "later", queued: true, mode: "steer", id: "q1" },
      ],
    };
    const rows = UI.pipRows(state);
    expect(rows.map((r: any) => r.kind)).toEqual(["user", "steps", "answer", "report", "note", "working", "user"]);
    expect(rows[0]).toEqual({ kind: "user", key: rows[0].key, text: "what is up?", queued: false, mode: "", via: false, scheduled: false, attachments: 0 });
    expect(rows[1]).toMatchObject({ kind: "steps", count: 3, name: "session_send", running: true, failed: 1 });
    expect(rows[1].key).toBe("s:t:a"); // (keyed by its first call: the line stays one node while the run grows)
    expect(rows[2]).toMatchObject({ kind: "answer", text: "Session #12 works.", live: false });
    expect(rows[3].reports).toEqual([{ sessionId: "12", title: "Fix", status: "answered" }, { sessionId: "13", title: "", status: "answered" }]);
    expect(rows[4]).toMatchObject({ kind: "note", code: "aborted", params: { a: 1 }, text: "Stopped" });
    expect(rows[5]).toEqual({ kind: "working", key: "working", compacting: false });
    expect(rows[6]).toMatchObject({ kind: "user", queued: true, mode: "steer", key: "q:q1" });
    expect(new Set(rows.map((r: any) => r.key)).size).toBe(rows.length);
    // a message PiP sent or a schedule fired, an attachment-only message
    expect(UI.pipRows({ items: [{ type: "user", text: "x", via: "pip", scheduled: true }, { type: "user", text: "", attachments: [{}, {}] }] }).map((r: any) => [r.via, r.scheduled, r.attachments])).toEqual([[true, true, 0], [false, false, 2]]);
    // idle: no working row; compacting: one, saying so; the newest `max` rows only
    expect(UI.pipRows({ items: [{ type: "user", text: "a" }] }).map((r: any) => r.kind)).toEqual(["user"]);
    expect(UI.pipRows({ compacting: true, items: [] })).toEqual([{ kind: "working", key: "working", compacting: true }]);
    const many = { items: Array.from({ length: 100 }, (_, i) => ({ type: "user", text: String(i) })) };
    expect(UI.pipRows(many).length).toBe(UI.PIP_ROWS);
    expect(UI.pipRows(many, 3).map((r: any) => r.text)).toEqual(["97", "98", "99"]);
    expect([UI.pipRows(null), UI.pipRows({}), UI.pipRows({ items: "x" })]).toEqual([[], [], []]);
    // a run of calls ended by text starts a new line after it
    const two = UI.pipRows({ items: [{ type: "tool", id: "a", name: "x" }, { type: "assistant", text: "t" }, { type: "tool", id: "b", name: "y" }] });
    expect(two.map((r: any) => [r.kind, r.count ?? null])).toEqual([["steps", 1], ["answer", null], ["steps", 1]]);
    // Stage 3.4q: a bubble's and an answer's time (a finite number only; a queued message has none yet), nothing else gets one
    const timed = UI.pipRows({ items: [
      { type: "user", text: "a", at: 1000 }, { type: "assistant", text: "b", at: 2000 }, { type: "assistant", text: "c", at: "3000" },
      { type: "note", text: "n", at: 4000 }, { type: "tool", id: "t", name: "x", at: 5000 }, { type: "user", text: "q", queued: true, id: "q", at: 6000 },
      { type: "user", text: "inf", at: Infinity },
    ] });
    expect(timed.map((r: any) => [r.kind, r.at ?? null])).toEqual([["user", 1000], ["answer", 2000], ["answer", null], ["note", null], ["steps", null], ["user", null], ["user", null]]);
  });

  test("pipRefs: #12 outside words, paths and entities; [its title](#12)", () => {
    expect(UI.pipRefs("see #12, and (#7). #3")).toEqual(["see ", { id: "12" }, ", and (", { id: "7" }, "). ", { id: "3" }]);
    expect(UI.pipRefs("#5")).toEqual([{ id: "5" }]);
    for (const s of ["a#1", "x/#2", "&#38;", "##4", "#12abc", "#", "#x", "issue#9", `#${"1".repeat(16)}`]) expect([s, UI.pipRefs(s)]).toEqual([s, [s]]);
    expect([UI.pipRefs(""), UI.pipRefs(undefined)]).toEqual([[], []]);
    // the link form PiP is told to use (src/pip.ts): its title, linked; an empty title reads as the bare reference
    expect(UI.pipRefs("Started. Link: [Fix tests](#12)")).toEqual(["Started. Link: ", { id: "12", label: "Fix tests" }]);
    expect(UI.pipRefs("[a](#1) and #2, x[ b ](#3)")).toEqual([{ id: "1", label: "a" }, " and ", { id: "2" }, ", x", { id: "3", label: "b" }]);
    expect(UI.pipRefs("[](#4)")).toEqual([{ id: "4" }]);
    for (const s of ["[T](#12abc)", "[T](#x)", "[T](https://e.x/#1)", `[T](#${"1".repeat(16)})`, "[a\nb](#1)"]) expect([s, UI.pipRefs(s).some((p: any) => typeof p !== "string" && p.label)]).toEqual([s, false]);
    // renderMarkdown leaves that form as text (safeHref: http(s) only), where the panel's pipLinkify finds it
    const doc = { ...fakeDoc };
    const p = UI.renderMarkdown(doc, "Started. Link: [Fix tests](#12)")[0];
    expect(ser(p)).toBe("<p>Started. Link: [Fix tests](#12)</p>");
    expect(UI.pipRefs(p.textContent)).toEqual(["Started. Link: ", { id: "12", label: "Fix tests" }]);
  });

  test("pipUnread, pipInfo, pipSwitch, pipToolKey", () => {
    expect(UI.pipUnread({ endedAt: 20 }, "10", false)).toBe(true);
    expect([UI.pipUnread({ endedAt: 20 }, "20", false), UI.pipUnread({ endedAt: 20 }, null, true), UI.pipUnread({ endedAt: 20, busy: true }, null, false), UI.pipUnread({}, null, false), UI.pipUnread(null, null, false)]).toEqual([false, false, false, false, false]);
    expect(UI.pipInfo({ enabled: true, id: "9", busy: true, endedAt: 5 })).toEqual({ enabled: true, id: "9", busy: true, endedAt: 5 });
    expect(UI.pipInfo({ enabled: true })).toEqual({ enabled: true, id: null, busy: false });
    expect(UI.pipInfo({ enabled: "yes", id: "../x", busy: true, endedAt: "1" })).toEqual({ enabled: false, id: null, busy: false });
    expect(UI.pipInfo(null)).toEqual({ enabled: false, id: null, busy: false });
    expect(UI.pipSwitch({ extensions: [{ id: "memory", on: true }, { id: "pip", on: false }] })).toBe(false);
    expect([UI.pipSwitch({ extensions: [{ id: "pip", on: "x" }] }), UI.pipSwitch({ extensions: [] }), UI.pipSwitch(null)]).toEqual([undefined, undefined, undefined]);
    expect(UI.PIP_TOOLS.map(UI.pipToolKey)).toEqual(UI.PIP_TOOLS.map((n: string) => `pip.tool.${n}`));
    expect(UI.pipToolKey("bash")).toBeNull();
  });

  test("Alt+A by its key code; never with AltGr, Ctrl, ⌘, Shift, on auto-repeat, in an IME, or while typing on a Mac", () => {
    const k = (o: object) => ({ altKey: true, code: "KeyA", key: "a", ...o });
    expect(UI.pipShortcut(k({}))).toBe(true);
    expect(UI.pipShortcut(k({ key: "å" }), { mac: true })).toBe(true); // (not typing: Option+A is the shortcut)
    for (const [e, env] of [[k({ ctrlKey: true }), {}], [k({ metaKey: true }), {}], [k({ shiftKey: true }), {}], [k({ repeat: true }), {}], [k({ isComposing: true }), {}], [k({ keyCode: 229 }), {}], [k({ altKey: false }), {}], [k({ code: "KeyQ" }), {}], [k({}), { altGraph: true }], [k({}), { mac: true, typing: true }]] as [object, object][]) {
      expect([e, env, UI.pipShortcut(e, env)]).toEqual([e, env, false]);
    }
    expect(UI.pipShortcut(null)).toBe(false);
    // the "?" list names it; the error code and the command are registered
    const general = UI.SHORTCUTS.find(([s]: [string]) => s === "keys.general");
    expect(general[1]).toContainEqual(["Alt A", "keys.pip"]);
    expect(UI.requestErrorText("pip_off", "x")).not.toBe("x");
    const cmd = UI.COMMANDS.find((c: any) => c.name === "pip");
    expect(cmd).toMatchObject({ name: "pip", args: true });
    expect(cmd.session).toBeFalsy(); // (works with no session open)
  });

  test("the window's size (Stage 3.4n): steps 320..720 x 360..960 by 40; read safely, the px's nearest step, the grip's keys", () => {
    expect(UI.PIP_SIZE).toEqual({ w: { min: 320, step: 40, steps: 11, def: 2 }, h: { min: 360, step: 40, steps: 16, def: 6 } });
    const px = (axis: "w" | "h", k: number) => UI.PIP_SIZE[axis].min + k * UI.PIP_SIZE[axis].step;
    expect([px("w", UI.PIP_SIZE.w.def), px("h", UI.PIP_SIZE.h.def), px("w", 10), px("h", 15)]).toEqual([400, 600, 720, 960]); // (the default: today's 400 x 600)
    // read: integers clamped per axis; bad JSON, floats, strings, arrays, null: that axis's default
    const def = { w: 2, h: 6 };
    expect(UI.pipSizeRead('{"w":7,"h":9}')).toEqual({ w: 7, h: 9 });
    expect(UI.pipSizeRead('{"w":99,"h":-3}')).toEqual({ w: 10, h: 0 });
    expect(UI.pipSizeRead('{"w":3.5,"h":"4"}')).toEqual(def);
    expect(UI.pipSizeRead('{"w":0}')).toEqual({ w: 0, h: 6 });
    for (const bad of [null, undefined, "", "{", "[1,2]", "null", "7", '"x"', 5]) expect([bad, UI.pipSizeRead(bad)]).toEqual([bad, def]);
    // the nearest step, clamped at both ends; not a number: the default
    expect([UI.pipSizeStep("w", 400), UI.pipSizeStep("w", 600), UI.pipSizeStep("w", 619), UI.pipSizeStep("w", 621)]).toEqual([2, 7, 7, 8]);
    expect([UI.pipSizeStep("w", 0), UI.pipSizeStep("w", 5000), UI.pipSizeStep("h", -1e9), UI.pipSizeStep("h", 1e9)]).toEqual([0, 10, 0, 15]);
    expect([UI.pipSizeStep("w", NaN), UI.pipSizeStep("h", Infinity), UI.pipSizeStep("h", "600")]).toEqual([2, 6, 6]);
    // keys: left / right = wider / narrower, up / down = taller / shorter (the same at an end), Home resets
    const key = (k: string, o: object = {}) => ({ key: k, ...o });
    expect(UI.pipSizeKey(key("ArrowLeft"), { w: 2, h: 6 })).toEqual({ w: 3, h: 6 });
    expect(UI.pipSizeKey(key("ArrowRight"), { w: 2, h: 6 })).toEqual({ w: 1, h: 6 });
    expect(UI.pipSizeKey(key("ArrowUp"), { w: 2, h: 6 })).toEqual({ w: 2, h: 7 });
    expect(UI.pipSizeKey(key("ArrowDown"), { w: 2, h: 6 })).toEqual({ w: 2, h: 5 });
    expect([UI.pipSizeKey(key("ArrowLeft"), { w: 10, h: 0 }), UI.pipSizeKey(key("ArrowDown"), { w: 10, h: 0 })]).toEqual([{ w: 10, h: 0 }, { w: 10, h: 0 }]);
    expect(UI.pipSizeKey(key("ArrowRight"), { w: 0, h: 15 })).toEqual({ w: 0, h: 15 });
    expect(UI.pipSizeKey(key("ArrowUp"), null)).toEqual({ w: 2, h: 7 }); // (a bad current size: from the default)
    expect(UI.pipSizeKey(key("Home"), { w: 9, h: 9 })).toBe("reset");
    for (const e of [key("End"), key("a"), key("ArrowLeft", { altKey: true }), key("ArrowLeft", { ctrlKey: true }), key("ArrowUp", { metaKey: true }), key("ArrowUp", { shiftKey: true }), key("Home", { isComposing: true }), key("ArrowUp", { keyCode: 229 }), null]) {
      expect([e, UI.pipSizeKey(e, { w: 2, h: 6 })]).toEqual([e, null]);
    }
  });

  // a sample catalog (not the real providers): two providers, a reasoning model with levels, an id holding "/"
  const ROWS = [
    { provider: "zeta", providerName: "Zeta", id: "z-1", name: "Zeta One", reasoning: false, thinkingLevels: ["off"] },
    { provider: "alpha", providerName: "Alpha", id: "org/a-big", name: "A Big", reasoning: true, thinkingLevels: ["off", "low", "high"] },
    { provider: "alpha", providerName: "Alpha", id: "a-small", name: "", reasoning: true, thinkingLevels: ["off", "high"], needsSignIn: true },
  ];
  test("pipModelLabel (Stage 3.4o): the stream's \"provider/id\" matched whole (ids may hold /) or GET /model's ref; the name, else the id", () => {
    expect(UI.pipModelLabel("alpha/org/a-big", ROWS)).toBe("A Big");
    expect(UI.pipModelLabel({ provider: "alpha", modelId: "org/a-big" }, ROWS)).toBe("A Big");
    expect(UI.pipModelLabel("alpha/a-small", ROWS)).toBe("a-small"); // (no name: its id)
    expect(UI.pipModelLabel("gone/x/y", ROWS)).toBe("gone/x/y"); // (not in the list: the string as is)
    expect(UI.pipModelLabel({ provider: "gone", modelId: "x" }, ROWS)).toBe("x");
    expect(UI.pipModelLabel("alpha/org/a-big", null)).toBe("alpha/org/a-big");
    for (const none of ["", null, undefined, {}, { provider: "a" }, 5]) expect([none, UI.pipModelLabel(none, ROWS)]).toEqual([none, ""]);
  });

  test("pipModelOptions (Stage 3.4o): follow first, favorites first then providers by name, the current model's levels, a search, pinned locks", () => {
    const view = (os: any[]) => os.map((o) => (o.kind === "model" ? `${o.key}${o.selected ? "*" : ""}${o.current ? "@" : ""}${o.levels.length ? `[${o.levels}]` : ""}` : o.kind === "group" ? `#${o.label}` : `follow${o.selected ? "*" : ""}`));
    // following the default (alpha/org/a-big now): "follow" chosen, no model chosen, the current one's levels shown
    const follow = { model: { provider: "alpha", modelId: "org/a-big" }, thinkingLevel: "low", modelSet: false, pinned: false };
    expect(view(UI.pipModelOptions(ROWS, follow, [], ""))).toEqual(["follow*", "#Alpha", "alpha/org/a-big@[off,low,high]", "alpha/a-small", "#Zeta", "zeta/z-1"]);
    // its own pick, a starred model: the favorites group first (the provider in its sub), the pick chosen
    const own = { model: { provider: "zeta", modelId: "z-1" }, thinkingLevel: "off", modelSet: true, pinned: false };
    const os = UI.pipModelOptions(ROWS, own, ["alpha/a-small"], "");
    expect(view(os)).toEqual(["follow", `#${UI.groupModelRows(ROWS, ["alpha/a-small"])[0].label}`, "alpha/a-small", "#Alpha", "alpha/org/a-big", "#Zeta", "zeta/z-1*@"]);
    expect(os.find((o: any) => o.key === "alpha/a-small")).toMatchObject({ kind: "model", provider: "alpha", modelId: "a-small", label: "a-small", sub: "Alpha · a-small", needsSignIn: true, locked: false });
    expect(os.find((o: any) => o.key === "zeta/z-1").levels).toEqual([]); // (not a reasoning model)
    expect(os.find((o: any) => o.key === "alpha/org/a-big")).toMatchObject({ label: "A Big", sub: "org/a-big" });
    // a search: no "follow" row, only the matching models and their groups
    expect(view(UI.pipModelOptions(ROWS, own, [], "big"))).toEqual(["#Alpha", "alpha/org/a-big"]);
    expect(view(UI.pipModelOptions(ROWS, own, [], "nothing here"))).toEqual([]);
    // pinned (--model): every row locked
    const pinned = UI.pipModelOptions(ROWS, { ...own, pinned: true }, [], "");
    expect(pinned.filter((o: any) => o.kind !== "group").every((o: any) => o.locked === true)).toBe(true);
    // no info yet, a bad list: follow chosen, the rows without a provider / id left out
    expect(view(UI.pipModelOptions([null, { id: "x" }, ...ROWS.slice(0, 1)], null, null, undefined))).toEqual(["follow*", "#Zeta", "zeta/z-1"]);
    expect(UI.pipModelOptions(null, null, null, "")).toEqual([{ kind: "follow", key: "@follow", selected: true, locked: false }]);
  });
});

describe("lib.d/pip.js: PiP's context (Stage 3.4p)", () => {
  test("pipCompactCmd: the whole command, the rest of the line as the focus; anything else is a message", () => {
    expect(UI.pipCompactCmd("/compact")).toEqual({ focus: "" });
    expect(UI.pipCompactCmd("  /compact  ")).toEqual({ focus: "" });
    expect(UI.pipCompactCmd("/compact keep the #12 plan")).toEqual({ focus: "keep the #12 plan" });
    expect(UI.pipCompactCmd("/compact\nline one\n  line two \n")).toEqual({ focus: "line one\n  line two" });
    // a long focus is not cut and never falls through to a message: the server refuses it (413 text_too_long)
    expect(UI.pipCompactCmd(`/compact ${"x".repeat(9000)}`)!.focus.length).toBe(9000);
    for (const s of ["/compacts", "/compact-now", "compact", "please /compact", "/Compact", "/reset", "", undefined, null]) expect([s, UI.pipCompactCmd(s)]).toEqual([s, null]);
  });

  test("pipCompactFailure: PiP's own (pipCompact) or pi-durable's (compactionFailure), the newer task; bad shapes are none", () => {
    expect(UI.pipCompactFailure({})).toBeNull();
    expect(UI.pipCompactFailure(null)).toBeNull();
    expect(UI.pipCompactFailure({ pipCompact: { taskId: 5, error: "own" } })).toEqual({ taskId: 5, error: "own" });
    expect(UI.pipCompactFailure({ compactionFailure: { taskId: 4, reason: "manual", error: "durable" } })).toEqual({ taskId: 4, error: "durable" });
    expect(UI.pipCompactFailure({ pipCompact: { taskId: 5, error: "own" }, compactionFailure: { taskId: 9, error: "durable" } })).toEqual({ taskId: 9, error: "durable" });
    expect(UI.pipCompactFailure({ pipCompact: { taskId: 9, error: 3 }, compactionFailure: { taskId: 5, error: "durable" } })).toEqual({ taskId: 9, error: "" });
    for (const bad of [{ pipCompact: { taskId: "5" } }, { pipCompact: { taskId: 1.5 } }, { pipCompact: "x" }, { compactionFailure: { error: "no id" } }]) expect(UI.pipCompactFailure(bad)).toBeNull();
  });

  test("pipCompactNews: the first state learns; a newer failure is told once (automatic); a manual one's end, failure, or none while its request runs", () => {
    const fail = (taskId: number, error = "boom") => ({ pipCompact: { taskId, error } });
    const N = (state: any, seen: any, pending: any) => UI.pipCompactNews(state, seen, pending);
    // PiP's first state: what is there is learned, not told
    expect(N(fail(3), undefined, null)).toEqual({ seen: 3, pending: null, line: null });
    expect(N({}, undefined, null)).toEqual({ seen: null, pending: null, line: null });
    // known, or none: nothing; a newer one (an automatic compaction's): told once, as automatic
    expect(N(fail(3), 3, null)).toEqual({ seen: 3, pending: null, line: null });
    expect(N({}, 3, null)).toEqual({ seen: 3, pending: null, line: null }); // (a later summary cleared it)
    expect(N(fail(4, "down"), 3, null)).toEqual({ seen: 4, pending: null, line: { key: "pip.compactAutoFailed", params: { error: "down" }, kind: "error" } });
    expect(N({ compactionFailure: { taskId: 6, error: "durable" } }, null, null).line).toEqual({ key: "pip.compactAutoFailed", params: { error: "durable" }, kind: "error" });
    // a manual one still summarizing (202 with its task): its failure, or its end
    expect(N({ compacting: true }, null, 8)).toEqual({ seen: null, pending: 8, line: null });
    expect(N({ compacting: true, ...fail(3) }, 3, 8)).toEqual({ seen: 3, pending: 8, line: null });
    expect(N(fail(8, "no notes"), 3, 8)).toEqual({ seen: 8, pending: null, line: { key: "ctx.compactFailed", params: { error: "no notes" }, kind: "error" } });
    expect(N({ compacting: false, ...fail(3) }, 3, 8)).toEqual({ seen: 3, pending: null, line: { key: "ctx.compacted", params: {}, kind: "info" } });
    expect(N(fail(8), undefined, 8)).toEqual({ seen: 8, pending: null, line: { key: "ctx.compactFailed", params: { error: "boom" }, kind: "error" } });
    // its request not answered yet: a failure its state shows is the answer's to tell (not learned meanwhile)
    expect(N(fail(9), 3, "post")).toEqual({ seen: 3, pending: "post", line: null });
    expect(N(fail(9), undefined, "post")).toEqual({ seen: undefined, pending: "post", line: null }); // (not even the first state learns: it may be the request's own)
    // answered "failed": the failure it made is learned once when it shows (before or after the answer), never told
    expect(N(fail(9), 3, "told")).toEqual({ seen: 9, pending: null, line: null });
    expect(N({}, 3, "told")).toEqual({ seen: 3, pending: "told", line: null });
    expect(N(fail(10), 9, null).line!.key).toBe("pip.compactAutoFailed"); // (the next one is told again)
    // nothing learned before the answer (a fresh page, "/pip /compact"): the first failure there is its own; the next is told
    expect(N(fail(9), undefined, "told")).toEqual({ seen: 9, pending: null, line: null });
    expect(N({}, undefined, "told")).toEqual({ seen: null, pending: "told", line: null });
    expect(N(fail(9), null, "told")).toEqual({ seen: 9, pending: null, line: null });
    expect(N(fail(10), 9, null)).toEqual({ seen: 10, pending: null, line: { key: "pip.compactAutoFailed", params: { error: "boom" }, kind: "error" } });
    // only a newer task is news: after a server restart PiP's own failure (memory) is gone and an older pi-durable one
    // (kept) comes back - not told, not learned over the newer one, and not the end of one still told
    expect(N({ compactionFailure: { taskId: 4, error: "old" } }, 9, null)).toEqual({ seen: 9, pending: null, line: null });
    expect(N({ compactionFailure: { taskId: 4, error: "old" } }, 9, "told")).toEqual({ seen: 9, pending: "told", line: null });
    expect(N({ compactionFailure: { taskId: 4, error: "old" } }, 9, "post")).toEqual({ seen: 9, pending: "post", line: null });
  });
});

describe("the page", () => {
  test("every language has the PiP texts, with the same placeholders as English; every key the panel uses exists", () => {
    const dicts: Record<string, Record<string, string>> = (globalThis as any).PiaynLocales;
    const keys = Object.keys(dicts.en!).filter((k) => k.startsWith("pip.") || k.startsWith("ext.pip.") || ["err.pip_off", "cmd.pip", "cmd.pip.args", "keys.pip"].includes(k));
    for (const k of ["err.pip_off", "cmd.pip", "cmd.pip.args", "keys.pip", "pip.via", "pip.askAbout"]) expect(keys).toContain(k);
    for (const n of UI.PIP_TOOLS) expect(keys).toContain(`pip.tool.${n}`);
    for (const s of ["answered", "finished", "stopped", "failed", "gone"]) expect(keys).toContain(`pip.status.${s}`);
    const used = [...frag.matchAll(/"(pip\.[\w.]+|err\.pip_off)"/g)].map((m) => m[1]!);
    expect(used.length).toBeGreaterThan(30);
    expect(used.filter((k) => !(k in dicts.en!))).toEqual([]);
    const holes = (s: string) => [...new Set([...s.matchAll(/\{(\w+)/g)].map((m) => m[1]))].sort();
    for (const l of Object.keys(dicts)) for (const k of keys) {
      expect([l, k, typeof dicts[l]![k]]).toEqual([l, k, "string"]);
      expect([l, k, holes(dicts[l]![k]!)]).toEqual([l, k, holes(dicts.en![k]!)]);
    }
  });

  test("registrations: hooks, menu and launcher entries, the overlay, the stream handlers (orders ending in 4); the aux kind; /pip", () => {
    const want: [string, string, number][] = [["sessionOpen", "pipNotAPage", 34], ["relocalize", "", 284], ["launcher", "", 46], ["sessionMenu", "", 56], ["userCard", "pipUserCard", 54], ["sessionForget", "", 54]];
    for (const [hook, fn, order] of want) {
      const h = hooks(frag, hook);
      expect([hook, h.length, h[0]?.order]).toEqual([hook, 1, order]);
      if (fn) expect(h[0]!.fn).toBe(fn);
    }
    expect(menuEntry(app, "sessionMenu", "pip")).toContain('label: "pip.askAbout", hidden: !pipNow.enabled, run: (s) => pipAskAbout(s)');
    const ov = overlayRegs(app).find((o) => o.name === "pip");
    expect(ov).toMatchObject({ close: "() => closePip(false)", closeOn: { login: 64, settings: 34, "open:settings": 44 } });
    expect(Object.keys(ov!.closeOn)).not.toContain("hashchange"); // (the window stays while sessions change)
    // #<PiP's id> as the route: guarded first thing in the app's hashchange, before the route is read
    expect(overlayRegs(app).find((o) => o.name === "pip-route")).toMatchObject({ close: "pipRoute", closeOn: { hashchange: 24 } });
    expect(fnBody(frag, "pipRoute")).toContain("syncHash();"); // (a route write goes through syncHash: tests/ui-back.test.ts)
    const hc = app.slice(app.indexOf('addEventListener("hashchange", () => {'));
    expect(hc.indexOf('App.closeOverlays("hashchange");')).toBeLessThan(hc.indexOf("const h = location.hash.slice(1)"));
    const sse = sseRegs(frag).map((r) => [r.event, r.fn, r.stream, r.order]);
    expect(sse).toEqual([["open", "() => { pipSync(); }", "both", 94], ["extensions", "onPipSwitch", "both", 104], ["sessions", "onPipActivity", "both", 114]]);
    expect(frag).toMatch(/^App\.auxStream\("pip", \{ state: pipStreamState, open: \(\) => pipMark\(""\), down: \(\) => pipMark\("reconnecting"\), closed: pipStreamClosed \}\);$/m);
    expect(commandRunner(app, "pip")).toContain("await openPip();");
  });

  test("the userCard hook: declared, emitted once at the end of fillUser with the row and its item", () => {
    expect(app).toMatch(/hookRegistry\(\[[^\]]*"userCard"[^\]]*\]\)/);
    expect(app.split('App.emit("userCard"').length).toBe(2);
    expect(fnBody(app, "fillUser").trimEnd().endsWith('n.replaceChildren(...kids);\n  App.emit("userCard", n, item);')).toBe(true);
  });

  test("the panel stays out of the main view: its own stream and renderer; Esc and drops stay in it; no inline styles", () => {
    for (const bad of ["render(", "fillItem(", "makeItem(", "App.attachSse(", "new EventSource", ".style.", "innerHTML", "lastState", "events.", "listEvents"]) expect([bad, frag.includes(bad)]).toEqual([bad, false]);
    expect(frag).toContain('App.openAux("pip", pipNow.id)');
    const build = fnBody(frag, "pipBuild");
    expect(build).toContain('if (e.key === "Escape" && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); e.stopPropagation(); if (pipModelOpen) pipModelClose(true); else closePip(true); }');
    expect(build).toContain('for (const type of ["dragenter", "dragover", "drop"]) box.addEventListener(type, (e) => { e.preventDefault(); e.stopPropagation(); if (e.dataTransfer) e.dataTransfer.dropEffect = "none";');
    expect(build).toContain('$("app").append(scrim, box);'); // (inside #app: a modal's #app.inert covers it)
    // opening: the sheet only gets a Back entry; closing gives it back and closes the stream
    const open = fnBody(frag, "openPip");
    expect(open).toContain('if (sheet) backStack.open("pip", () => closePip(true));');
    const close = fnBody(frag, "closePip");
    expect(close).toContain('const done = backStack.close("pip");');
    expect(close).toContain("s.close();");
    // the window form marks the body (the main column keeps its composer clear of it); closing clears it
    expect(open).toContain('document.body.classList.toggle("pip-window", !sheet);');
    expect(close).toContain('document.body.classList.remove("pip-window");');
    // an answer's code block buttons work in the panel (the main log's #log delegate never sees #pip-log)
    expect(build).toContain('const fold = e.target.closest(".cb-fold");');
    expect(build).toContain('setFold(w, w.dataset.fold !== "open", true);');
    expect(build).toContain("pipCopy(copy);");
    expect(fnBody(frag, "pipCopy")).toContain('await copyText(typeof w.__code === "string" ? w.__code : w.querySelector("pre code").textContent);');
    // an answer's Copy (Stage 3.4q): the panel's own class in its own delegate (never #log's .ans-copy)
    expect(build).toContain('const ans = e.target.closest(".pip-copy");');
    expect(build).toContain("pipCopyAnswer(ans);");
    for (const cls of ['"ans-copy"', '".ans-copy"']) expect([cls, frag.includes(cls)]).toEqual([cls, false]);
    expect(fnBody(frag, "pipCopyAnswer")).toContain('await copyText(b.closest(".pip-answer").__text || "");');
    // a file dragged over the panel or pasted: the panel's line says PiP takes none (still swallowed: never the main
    // composer's). The line comes on "dragenter": the drop effect "none" means a browser fires no "drop" on the panel
    expect(build).toContain('if (type !== "dragover" && pipHasFiles(e.dataTransfer)) pipNoFiles(); });');
    expect(build).toContain('text.addEventListener("paste", (e) => { if (pipHasFiles(e.clipboardData)) pipNoFiles(); });');
    expect(fnBody(frag, "pipNoFiles")).toContain('if (pipErr !== pipNoFilesText) pipSetErr(pipNoFilesText, "info");');
    expect(fnBody(frag, "pipNoFilesText")).toContain('return t("pip.noFiles");');
    // opening closes the app's open menus first (Stage 3.4q: Alt+A over the session / fork menu), as openFiles
    expect(open).toContain('App.closeOverlays("open:overlay");');
    expect(open.indexOf('App.closeOverlays("open:overlay");')).toBeLessThan(open.indexOf("pipShown = {"));
    // a load on #<PiP's id> as this browser knew it: dropped at the fragment's top level, before boot reads the route
    // (boot is app.js's queued microtask), with syncHash (no history call of its own: tests/ui-back.test.ts)
    expect(frag).toMatch(/^if \(pipGet\("local", "piayn\.pip\.id"\) && location\.hash === `#\$\{pipGet\("local", "piayn\.pip\.id"\)\}`\) \{ pipPut\("session", "piayn\.pip\.open", "1"\); syncHash\(\); \}$/m);
    expect(app).toMatch(/\nqueueMicrotask\(async \(\) => \{\n  const r = await fetch\("\/api\/me"/);
    expect(frag).not.toMatch(/history\.(replaceState|pushState)/);
    for (const fn of ["pipSync", "pipConnect", "pipStreamClosed"]) expect([fn, fnBody(frag, fn).includes("pipRemember(")]).toEqual([fn, true]);
    // the shortcut: not behind a modal or the picker, not while off
    expect(frag).toContain('if ($("app").hidden || $("app").inert || pk || e.defaultPrevented || !pipNow.enabled) return;');
  });

  test("the window's size (Stage 3.4n): a grip in the panel, <body>'s data-* only, remembered through pipGet / pipPut", () => {
    const build = fnBody(frag, "pipBuild");
    expect(build).toContain('const grip = el("button", "pip-grip");');
    expect(build).toContain('grip.type = "button";');
    for (const ev of ['"pointerdown", pipGripDown', '"pointermove", pipGripMove', '"keydown", pipGripKey', '"dblclick", pipGripReset']) expect(build).toContain(`grip.addEventListener(${ev})`);
    expect(build).toContain('for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) grip.addEventListener(type, pipGripStop);');
    expect(fnBody(frag, "pipTexts")).toContain('label(d.grip, "pip.resize");'); // (again on a language switch: relocalize 284)
    // the size lives on <body> (ready before the first open), from the load on; none at the default
    expect(frag).toMatch(/^let pipSize = pipSizeRead\(pipGet\("local", "piayn\.pip\.size"\)\);$/m);
    expect(frag).toMatch(/^pipApplySize\(\);$/m);
    const apply = fnBody(frag, "pipApplySize");
    expect(apply).toContain("const b = document.body.dataset;");
    expect(apply).toContain("delete b.pipW;");
    expect(apply).toContain("delete b.pipH;");
    // stored only through the try/catch wrappers (a private window or blocked storage: works, not remembered)
    const save = fnBody(frag, "pipSaveSize");
    expect(save).toContain('pipPut("local", "piayn.pip.size", def ? null :');
    for (const fn of ["pipSaveSize", "pipApplySize", "pipGripDown", "pipGripMove", "pipGripStop", "pipGripKey", "pipGripReset"]) expect([fn, /localStorage|sessionStorage|\.style\b|getBoundingClientRect/.test(fnBody(frag, fn))]).toEqual([fn, false]);
    // a drag starts from the step's px (not the drawn rect, which --pip-max may clamp); left / up = wider / taller
    expect(fnBody(frag, "pipGripDown")).toContain("w: PIP_SIZE.w.min + pipSize.w * PIP_SIZE.w.step, h: PIP_SIZE.h.min + pipSize.h * PIP_SIZE.h.step");
    expect(fnBody(frag, "pipGripDown")).toContain("if (e.button !== 0 || !pipShown || pipShown.sheet) return;");
    expect(fnBody(frag, "pipGripMove")).toContain('pipSizeStep("w", pipDrag.w + (pipDrag.x - e.clientX))');
    expect(fnBody(frag, "pipGripMove")).not.toContain("buttons"); // (pointer capture marks the drag; CDP moves carry no buttons)
    // it ends on a resize and when the panel closes (body.pip-resizing never stays); saved only when it moved
    expect(frag).toMatch(/^addEventListener\("resize", pipGripStop\);$/m);
    expect(fnBody(frag, "closePip")).toContain("pipGripStop();");
    expect(fnBody(frag, "pipGripStop")).toContain('document.body.classList.remove("pip-resizing");');
    expect(fnBody(frag, "pipGripStop")).toContain("if (moved) pipSaveSize();");
    // the keys: Esc is not taken (it goes on to the panel's own handler and closes it)
    const key = fnBody(frag, "pipGripKey");
    expect(key).toContain("const k = pipSizeKey(e, pipSize);");
    expect(key).not.toContain("stopPropagation");
  });

  test("PiP's model (Stage 3.4o): a chip in the foot, its own menu in the panel on PiP's /model; the overlay; Esc closes the menu first", () => {
    const build = fnBody(frag, "pipBuild");
    expect(build).toContain('const foot = el("div", "pip-foot"), model = el("button", "pip-model")');
    expect(build).toContain('box.append(head, log, err, form, foot, menu, grip);'); // (the menu inside the panel: #app.inert covers it)
    expect(build).toContain('const f = [...box.querySelectorAll("button, textarea, input, a[href], summary")]'); // (the sheet's Tab reaches the search field)
    expect(build).toContain('menu.addEventListener("keydown", pipModelKeys);');
    // the menu: one overlay line, closed with the other menus and overlays and by the launcher; the panel's close closes
    // it too (so no login / settings / hashchange / open:settings of its own)
    const ov = overlayRegs(app).find((o) => o.name === "pip-model");
    expect(ov).toMatchObject({ close: "() => pipModelClose(false)" });
    expect(ov!.closeOn).toEqual({ "open:overlay": 14, "open:menu": 14, "open:launcher": 34 });
    expect(fnBody(frag, "closePip")).toContain("pipModelClose(false);");
    const open = fnBody(frag, "pipModelMenu");
    expect(open.indexOf('App.closeOverlays("open:menu");')).toBeGreaterThan(-1);
    expect(open.indexOf('App.closeOverlays("open:menu");')).toBeLessThan(open.indexOf("pipModelOpen = true;"));
    expect(open).toContain('addEventListener("pointerdown", pipModelOutside, true);');
    expect(fnBody(frag, "pipModelClose")).toContain('removeEventListener("pointerdown", pipModelOutside, true);');
    // Esc in the menu closes it (a search text first) and never reaches the panel's own Esc
    const keys = fnBody(frag, "pipModelKeys");
    expect(keys).toContain("e.stopPropagation(); // (the panel's own Esc would close the panel)");
    expect(keys).toContain("pipModelClose(true);");
    // PiP's own /model (GET on open and when the stream's model changes, POST to choose); never the main menu's code
    expect(fnBody(frag, "pipModelLoad")).toContain("await api(`/api/sessions/${id}/model`)");
    expect(fnBody(frag, "pipModelChoose")).toContain("await api(`/api/sessions/${id}/model`, { method: \"POST\", body: JSON.stringify(body) })");
    expect(fnBody(frag, "pipStreamState")).toContain("if (sig !== pipModelSig) { pipModelSig = sig; pipModelLoad(); }");
    // a PiP that follows the default: the default changing (app.js meSig) reads PiP's /model again, though PiP's own
    // stream state stays the same until it runs (on each draw and every second while the panel shows)
    expect(fnBody(frag, "pipModelFollow")).toContain("if (pipShown && pipNow.id && pipModelMeSig !== null && meSig !== pipModelMeSig) pipModelLoad();");
    expect(fnBody(frag, "pipModelLoad")).toContain("pipModelMeSig = meSig;");
    expect(fnBody(frag, "pipRender")).toContain("pipModelFollow();");
    expect(fnBody(frag, "openPip")).toContain("pipModelTick = setInterval(pipModelFollow, 1000);");
    expect(fnBody(frag, "closePip")).toContain("clearInterval(pipModelTick);");
    // Tab out of the menu or of the chip (the chip counts as inside) closes it
    expect(build).toContain('menu.addEventListener("focusout", tabOut);');
    expect(build).toContain('model.addEventListener("focusout", tabOut);');
    for (const bad of [".mm-opt", "#model-menu", '$("model-', "chipRef(", "chooseModel(", "renderModelMenu(", "sessionInfo", "ensureSession("]) expect([bad, frag.includes(bad)]).toEqual([bad, false]);
    // the chip follows PiP's state (every draw) and the language (pipTexts: relocalize 284)
    expect(fnBody(frag, "pipRender")).toContain("pipModelChip();");
    expect(fnBody(frag, "pipTexts")).toContain("pipModelChip();");
    for (const k of ["pip.model", "pip.modelFollow", "pip.modelSearch", "pip.modelMenu"]) expect([k, frag.includes(`"${k}"`)]).toEqual([k, true]);
  });

  test("PiP's context (Stage 3.4p): the meter in the foot opens the context dialog on PiP's own /compact; \"/compact\" in the box; Stop; the lines", () => {
    const build = fnBody(frag, "pipBuild");
    expect(build).toContain('const meter = el("button", "pip-meter"), meterPct = el("span", "pip-meter-pct");');
    expect(build).toContain('meter.type = "button";');
    expect(build).toContain("foot.append(model, meter);"); // (the foot under PiP's box, after the model chip)
    expect(build).toContain("meter.onclick = () => pipCompactDialog();");
    // the meter follows every draw (and so the language: relocalize 284 draws); its percentage, level and title
    expect(fnBody(frag, "pipRender")).toContain("pipSyncMeter();");
    const meter = fnBody(frag, "pipSyncMeter");
    expect(meter).toContain("const d = pipDom, v = pipLast ? meterView(pipLast.usage) : null;");
    expect(meter).toContain('const pct = v.pct === null ? "" : v.pctText;'); // (never "null%")
    expect(meter).toContain("if (v.level) d.meter.dataset.level = v.level; else delete d.meter.dataset.level;");
    // the dialog: app.js openCtxDialog with its contract (texts as functions, max, submit returning an error function)
    const dialog = fnBody(frag, "pipCompactDialog");
    expect(dialog).toContain("openCtxDialog({");
    for (const k of ['title: () => t("pip.compactTitle"),', 'lead: () => [["", t("pip.compactLead")], ["cf-note", t("ctx.compactNote")]],', "max: CX_MAX.compact, text: \"\",", "submit: async (text) => { const err = await pipCompact(text); return err ? cxFailed(err) : undefined; },"]) expect([k, dialog.includes(k)]).toEqual([k, true]);
    expect(dialog).toContain("pipModelClose(false);");
    // PiP's own /compact: never the main view's compaction code (it follows the open session)
    expect(fnBody(frag, "pipCompact")).toContain("await api(`/api/sessions/${id}/compact`, { method: \"POST\", body: JSON.stringify(focus.trim() ? { instructions: focus } : {}) })");
    for (const bad of ["compactDialog(", "runCompact(", "compactPending", "watchCompaction", "seenFailures", "notice("]) expect([bad, frag.includes(bad)]).toEqual([bad, false]);
    // "/compact" in PiP's box (and "/pip /compact"): checked before the message goes, compacts PiP, sends nothing
    const send = fnBody(frag, "pipSend");
    expect(send).toContain("const cmd = pipCompactCmd(value);");
    expect(send.indexOf("if (cmd) { const err = await pipCompact(cmd.focus); if (err) throw err; }")).toBeGreaterThan(-1);
    expect(send.indexOf("if (cmd) {")).toBeLessThan(send.indexOf("/messages`"));
    expect(send).toContain("else await api(`/api/sessions/${pipNow.id}/messages`");
    // every state goes through the watch; Stop clears a summarizing compaction before its request
    expect(fnBody(frag, "pipStreamState")).toContain("pipCompactWatch(state);");
    const stop = fnBody(frag, "pipStop");
    expect(stop.indexOf("if (waited) pipCompactPending = null;")).toBeLessThan(stop.indexOf("/abort`"));
    // the line's kind survives a language switch (the one relocalize handler)
    expect(frag).toContain('App.on("relocalize", () => { pipTexts(); pipRender(); pipSetErr(pipErr, pipErrKind); pipSyncButton(); }, 284);');
    for (const k of ["pip.compact", "pip.compactTitle", "pip.compactLead", "pip.meter"]) expect([k, frag.includes(`"${k}"`)]).toEqual([k, true]);
    expect(publicSource("lib.d/pip.js")).toContain('"pip.compactAutoFailed"'); // (pipCompactNews's line; every language has it: the texts test)
    const pcss = publicSource("css.d/pip.css");
    for (const sel of [".pip-meter[hidden], .pip-meter-pct[hidden]{ display:none; }", ".pip-meter[data-level=warn]{", ".pip-meter[data-level=high]{", ".pip-err[data-kind=info]{"]) expect([sel, pcss.includes(sel)]).toEqual([sel, true]);
  });

  test("CSS: the window and the sheet forms, hidden rules, the button's dot by data-state, tokens only", () => {
    const pcss = publicSource("css.d/pip.css");
    expect(css).toContain(pcss.trim().slice(0, 80)); // (served after app.css)
    for (const sel of [".pip[hidden], .pip-scrim[hidden]{ display:none; }", ".pip[data-form=sheet]{", ".pip-btn[data-state=unread] .pip-dot{", ".pip-btn[data-state=busy] .pip-dot{", ".pip-via{"]) expect([sel, pcss.includes(sel)]).toEqual([sel, true]);
    expect(pcss).not.toMatch(/#[0-9a-f]{3,8}\b/i); // (colors from the theme's tokens: light and dark)
    // the window clear of the main composer: above it, or from 1200px (no docked Files tile) the chat makes room
    expect(pcss).toContain(".pip[data-form=window]{ bottom:calc(140px + env(safe-area-inset-bottom));");
    // the size (Stage 3.4n): the window takes --pip-w / --pip-h within --pip-max, the room beside it the same width
    expect(pcss).toContain("width:min(var(--pip-w, 400px), var(--pip-max));");
    expect(pcss).toContain("body.pip-window:not(.files-open) .main > :is(.find-bar, .log, .empty, .composer-wrap){ padding-right:calc(min(var(--pip-w, 400px), var(--pip-max)) + var(--s-4) + var(--s-3)); }");
    expect(pcss.split("height:min(var(--pip-h, 600px), ").length).toBe(4); // (above the composer, above an empty session's higher one; from 1200px at the bottom)
    // an empty session's composer has max(18vh, --s-6) under it instead of --s-4 (app.css): the window rises as much
    expect(css).toContain(":root[data-view=empty] .composer-wrap{ background:none; padding-bottom:max(18vh, var(--s-6)); }");
    expect(pcss).toContain(":root[data-view=empty] .pip[data-form=window]{ bottom:calc(140px - var(--s-4) + max(18vh, var(--s-6)) + env(safe-area-inset-bottom));");
    expect(pcss).toContain("calc(100vh - var(--topbar) - 140px + var(--s-4) - max(18vh, var(--s-6)) - var(--s-2))");
    expect(pcss).toContain(":root{ --pip-max:calc(100vw - 2 * var(--s-4)); }");
    expect(pcss).toContain("@media (min-width: 1200px){ :root{ --pip-max:max(320px, calc(100vw - 800px)); } }"); // (800px for the sidebar and the main column)
    // one rule per step, exactly once each, at its px
    for (const [axis, a] of [["w", UI.PIP_SIZE.w], ["h", UI.PIP_SIZE.h]] as const) {
      const rules = [...pcss.matchAll(new RegExp(`body\\[data-pip-${axis}="(\\d+)"\\]\\{ --pip-${axis}:(\\d+)px; \\}`, "g"))].map((m) => [Number(m[1]), Number(m[2])]);
      expect(rules).toEqual(Array.from({ length: a.steps }, (_, k) => [k, a.min + k * a.step]));
    }
    // the stored size is the window's only: the --pip-* variables appear in no sheet rule, and the sheet hides the grip
    for (const rule of pcss.split("}").filter((r) => r.includes("[data-form=sheet]"))) expect([rule, rule.includes("--pip-")]).toEqual([rule, false]);
    expect(pcss).toContain(".pip[data-form=sheet] .pip-grip{ display:none; }");
    expect(pcss).toContain("body.pip-resizing{ cursor:nwse-resize; user-select:none;");
    // PiP's model (Stage 3.4o): the menu inside the panel above the foot (its height: the menu's bottom), at most 60% high
    expect(pcss).toContain(".pip-model-menu{ position:absolute; z-index:2; left:var(--s-2); bottom:34px;");
    expect(pcss).toContain("max-height:60%;");
    expect(pcss).toContain(".pip-foot{ flex:none; display:flex; align-items:center; gap:var(--s-2); height:32px;");
    expect(pcss).toContain(".pip[data-form=sheet] .pip-model-menu{ bottom:calc(34px + env(safe-area-inset-bottom)); }");
    expect(pcss).toContain(".pip-model[hidden], .pip-model-lv[hidden], .pip-model-menu[hidden], .pip-model-note[hidden], .pip-model-search[hidden]{ display:none; }");
  });
});

describe("rendered on a fake DOM", () => {
  class El extends FakeEl {
    open = false;
    title = "";
    href = "";
    type = "";
    get firstElementChild() { return (this.children[0] as El) ?? null; }
    querySelector(sel: string): El | null {
      for (const part of sel.split(",").map((s) => s.trim().replace(/^:scope > /, ""))) {
        const c = (this.children as El[]).find((x) => (x.className || "").split(" ").includes(part.slice(1)));
        if (c) return c;
      }
      return null;
    }
  }
  const doc = { ...fakeDoc, createElement: (t: string) => new El(t.toUpperCase()) };
  const el = (tag: string, cls?: string, text?: string) => { const n = doc.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const texts: Record<string, string> = { "pip.steps": "{count} steps", "pip.stepsFailed": "{count} failed", "pip.tool.session_read": "read a session", "pip.reports": "Report · {count}", "pip.status.answered": "answered", "pip.status.failed": "failed", "pip.via": "via PiP", "pip.working": "Working…", "live.compacting": "Compacting…", "sched.mark": "Scheduled", "queue.metaSteer": "Waiting to steer", "pip.welcome": "Hello", "pip.suggest.status": "S1", "pip.suggest.start": "S2", "pip.suggest.follow": "S3", "note.aborted": "Stopped here", "pip.attachments": "{count} files" };
  const t = (k: string, p: any = {}) => (texts[k] ?? k).replace(/\{(\w+)\}/g, (_m, n) => String(p[n]));
  const icon = (name: string) => el("svg", `i ${name}`);
  const md: string[] = [];
  // app.js timeNode's stand-in: a <time> with the number as its text (none without one)
  const timeNode = (at: unknown) => (typeof at === "number" ? el("time", "msg-time", `@${at}`) : null);
  const f = new Function("el", "icon", "t", "I18N", "pipToolKey", "fillMarkdown", "pipLinkify", "timeNode",
    `"use strict";\n${["pipRef", "pipAnswerBar", "pipFillRow", "pipUserCard"].map((n) => `${fnBody(frag, n)}\n}\n`).join("")}return { pipFillRow, pipUserCard };`)(
    el, icon, t, { has: (k: string) => k in texts }, UI.pipToolKey, (n: El, text: string, sid: unknown) => { md.push(`${text}|${sid}`); n.textContent = text; }, () => {}, timeNode);

  test("rows: a user bubble (queued: its mode), a steps line, an answer as markdown with no folder, a report with its links, a note, working, the welcome", () => {
    const user = el("div");
    f.pipFillRow(user, { kind: "user", text: "hi", queued: true, mode: "steer", scheduled: true, via: false, attachments: 0 });
    expect(ser(user)).toBe('<div class="pip-msg pip-user queued"><div class="pip-mark">Scheduled</div><div class="pip-bubble">hi</div><div class="pip-mark">Waiting to steer</div></div>');
    const steps = el("div");
    f.pipFillRow(steps, { kind: "steps", count: 3, name: "session_read", running: true, failed: 1 });
    expect(ser(steps)).toBe('<div class="pip-steps running"><svg class="i loader"></svg><span>3 steps · read a session · 1 failed</span></div>');
    f.pipFillRow(steps, { kind: "steps", count: 4, name: "other_tool", running: false, failed: 0 });
    expect(ser(steps)).toBe('<div class="pip-steps"><svg class="i wrench"></svg><span>4 steps · other_tool</span></div>');
    const ans = el("div");
    f.pipFillRow(ans, { kind: "answer", text: "**ok** #4", live: false });
    expect(md).toEqual(["**ok** #4|undefined"]);
    const bar = '<div class="pip-acts"><button aria-label="answer.copy" class="pip-copy"><svg class="i copy"></svg><span>code.copy</span></button></div>';
    expect(ser(ans)).toBe(`<div class="pip-msg pip-answer"><div class="pip-md">**ok** #4</div>${bar}</div>`);
    expect([(ans as El).__text, (ans.children[1]!.children[0] as El).type, (ans.children[1]!.children[0] as El).title]).toEqual(["**ok** #4", "button", "answer.copy"]);
    const rep = el("details");
    f.pipFillRow(rep, { kind: "report", reports: [{ sessionId: "12", title: "Fix", status: "answered" }, { sessionId: "13", title: "", status: "failed" }], text: "[report] x" });
    expect(ser(rep)).toBe('<details class="pip-report"><summary>Report · 2</summary><ul class="pip-report-list"><li><a class="pip-ref">Fix (#12)</a><span class="pip-status answered">answered</span></li><li><a class="pip-ref">#13</a><span class="pip-status failed">failed</span></li></ul><div class="pip-report-text">[report] x</div></details>');
    expect((rep.children[1]!.children[0]!.children[0] as El).href).toBe("#12");
    expect((rep.children[1]!.children[0]!.children[0] as El).dataset.sid).toBe("12");
    const note = el("div");
    f.pipFillRow(note, { kind: "note", text: "Stopped", code: "aborted", params: {} });
    expect(ser(note)).toBe('<div class="pip-note">Stopped here</div>');
    f.pipFillRow(note, { kind: "note", text: "plain", code: "", params: {} });
    expect(ser(note)).toBe('<div class="pip-note">plain</div>');
    const work = el("div");
    f.pipFillRow(work, { kind: "working", compacting: true });
    expect(ser(work)).toBe('<div class="pip-working"><svg class="i loader"></svg><span>Compacting…</span></div>');
    const hello = el("div");
    f.pipFillRow(hello, { kind: "welcome" });
    expect(ser(hello)).toBe('<div class="pip-welcome"><p>Hello</p><button class="pip-suggest">S1</button><button class="pip-suggest">S2</button><button class="pip-suggest">S3</button></div>');
    expect((hello.children[1] as El).dataset.text).toBe("S1");
    // Stage 3.4q: the times; a streaming answer has no Copy row (it comes once it is finished, with its time), the markdown node stays
    const timedUser = el("div");
    f.pipFillRow(timedUser, { kind: "user", text: "hi", queued: false, scheduled: false, via: false, attachments: 0, at: 5 });
    expect(ser(timedUser)).toBe('<div class="pip-msg pip-user"><div class="pip-bubble">hi</div><time class="msg-time">@5</time></div>');
    const live = el("div");
    f.pipFillRow(live, { kind: "answer", text: "part", live: true, at: 6 });
    const mdNode = live.children[0];
    expect(ser(live)).toBe('<div class="pip-msg pip-answer"><div class="pip-md">part</div></div>');
    f.pipFillRow(live, { kind: "answer", text: "part done", live: false, at: 7 });
    expect(live.children[0]).toBe(mdNode);
    expect(ser(live)).toBe(`<div class="pip-msg pip-answer"><div class="pip-md">part done</div>${bar.replace("</div>", '<time class="msg-time">@7</time></div>')}</div>`);
    f.pipFillRow(live, { kind: "answer", text: "part done", live: false, at: 7 });
    expect(live.children.length).toBe(2); // (a refill: one row, not two)
    // a row whose kind changed is emptied first
    f.pipFillRow(hello, { kind: "user", text: "", attachments: 2 });
    expect(ser(hello)).toBe('<div class="pip-msg pip-user"><div class="pip-bubble">2 files</div></div>');
  });

  test("an answer's Copy (Stage 3.4q): the answer's text copied, the label says so (or that it failed), then Copy again; a file in a drag or paste", async () => {
    const copied: string[] = [];
    let ok = true;
    const timers: (() => void)[] = [];
    const g = new Function("el", "icon", "t", "copyText", "setTimeout", "clearTimeout", "timeNode",
      `"use strict";\n${["pipAnswerBar", "pipCopyAnswer", "pipCopied", "pipHasFiles"].map((n) => `${fnBody(frag, n)}\n}\n`).join("")}return { pipAnswerBar, pipCopyAnswer, pipHasFiles };`)(
      el, icon, t, async (x: string) => { copied.push(x); return ok; }, (fn: () => void) => { timers.push(fn); return timers.length; }, () => {}, () => null);
    const row = el("div") as El;
    row.__text = "**the** answer";
    const bar = g.pipAnswerBar(undefined);
    row.append(bar);
    const b = bar.children[0] as El;
    b.closest = (sel: string) => (sel === ".pip-answer" ? row : null);
    b.querySelector = (sel: string) => (sel === "span" ? (b.children.find((c) => c.nodeName === "SPAN") as El) : null);
    expect(ser(bar)).toBe('<div class="pip-acts"><button aria-label="answer.copy" class="pip-copy"><svg class="i copy"></svg><span>code.copy</span></button></div>'); // (no time: none shown)
    await g.pipCopyAnswer(b);
    expect(copied).toEqual(["**the** answer"]);
    expect(ser(b)).toBe('<button aria-label="answer.copy" class="pip-copy"><svg class="i check"></svg><span>code.copied</span></button>');
    timers.shift()!();
    expect(ser(b)).toBe('<button aria-label="answer.copy" class="pip-copy"><svg class="i copy"></svg><span>code.copy</span></button>');
    ok = false;
    await g.pipCopyAnswer(b);
    expect(ser(b)).toContain('<svg class="i alert"></svg><span>code.copyFailed</span>');
    // files: a list with one, or the type "Files" (a drag's list is empty until the drop); text or a link is not one
    expect([g.pipHasFiles(null), g.pipHasFiles({ files: [], types: ["text/plain"] }), g.pipHasFiles({ files: [{}], types: [] }), g.pipHasFiles({ files: [], types: ["Files"] }), g.pipHasFiles({ types: ["text/uri-list"] })]).toEqual([false, false, true, true, false]);
    // the line: set once while it shows (a drag enters each of the panel's children: no repeated status), again after
    // another line replaced it
    const set: string[] = [];
    const h = new Function("t", "set", `"use strict";\nlet pipErr = null;\nfunction pipSetErr(fn, kind) { pipErr = fn; if (fn) set.push(kind + ":" + fn()); }\n${["pipNoFiles", "pipNoFilesText"].map((n) => `${fnBody(frag, n)}\n}\n`).join("")}return { pipNoFiles, other: () => pipSetErr(() => "x", "info") };`)(t, set);
    h.pipNoFiles();
    h.pipNoFiles();
    expect(set).toEqual(["info:pip.noFiles"]);
    h.other();
    h.pipNoFiles();
    expect(set).toEqual(["info:pip.noFiles", "info:x", "info:pip.noFiles"]);
  });

  test("the main log: a message PiP sent shows \"via PiP\" over its bubble (after a schedule's mark); others have none", () => {
    const n = el("div");
    n.append(el("div", "sched-mark"), el("div", "bubble", "from pip"), el("div", "user-actions"));
    f.pipUserCard(n, { type: "user", text: "from pip", via: "pip" });
    expect(ser(n)).toBe('<div><div class="sched-mark"></div><div class="pip-via"><svg class="i message"></svg><span>via PiP</span></div><div class="bubble">from pip</div><div class="user-actions"></div></div>');
    const m = el("div");
    m.append(el("div", "bubble", "mine"));
    f.pipUserCard(m, { type: "user", text: "mine" });
    expect(ser(m)).toBe('<div><div class="bubble">mine</div></div>');
  });

  // PiP's compactions (Stage 3.4p): pipCompact / pipStop / pipCompactWatch and the line under PiP's log (pipSetErr), with
  // an api answering as scripted
  function compactHarness() {
    const calls: [string, any][] = [], answers: any[] = [], err = el("div");
    err.hidden = true;
    const tt = (k: string, p: any = {}) => `${k}${Object.keys(p).length ? JSON.stringify(p) : ""}`;
    const api = async (url: string, o: any) => { calls.push([url, o && o.body ? JSON.parse(o.body) : null]); const a = answers.shift(); if (a instanceof Error) throw a; return (typeof a === "function" ? a() : a) ?? {}; };
    const names = ["pipSetErr", "pipCompactTrack", "pipCompactLine", "pipCompactWatch", "pipCompact", "pipStop"];
    const h = new Function("t", "pipCompactNews", "api", "requestErrorText", "err",
      `"use strict";\nlet pipNow = { id: "7" }, pipLast = null, pipErr = null, pipErrKind = "", pipCompactFor = null, pipCompactSeen, pipCompactPending = null;\nconst pipDom = { err };\n${names.map((n) => `${fnBody(frag, n)}\n}\n`).join("")}` +
      "return { pipCompact, pipStop, state(s) { pipLast = s; pipCompactWatch(s); }, setId(x) { pipNow = { id: x }; }, get pending() { return pipCompactPending; }, again() { pipSetErr(pipErr, pipErrKind); } };")(
      tt, UI.pipCompactNews, api, (c: string) => `E:${c}`, err);
    const line = () => (err.hidden ? null : [err.dataset.kind ?? "", err.attrs.role, err.textContent]);
    return { h, calls, answers, line, err };
  }

  test("PiP's compactions: each outcome a line (info or error); a summary still running ends from the state; Stop; automatic failures told once", async () => {
    const { h, calls, answers, line } = compactHarness();
    h.state({ busy: false, compacting: false, pipCompact: { taskId: 2, error: "old" } }); // (the first state: learned, not told)
    expect(line()).toBeNull();
    // the immediate outcomes: info lines (a status, not an alert); the focus as the instructions, none without one
    for (const [outcome, key] of [["done", "ctx.compacted"], ["nothing", "ctx.nothing"], ["aborted", "ctx.compactAborted"]]) {
      answers.push({ ok: true, outcome });
      expect(await h.pipCompact(outcome === "done" ? "keep the plan" : "  ")).toBeNull();
      expect([outcome, line()]).toEqual([outcome, ["info", "status", key]]);
      expect(h.pending).toBeNull();
    }
    expect(calls.map((c) => c[1])).toEqual([{ instructions: "keep the plan" }, {}, {}]);
    expect(calls.every((c) => c[0] === "/api/sessions/7/compact")).toBe(true);
    h.again(); // (a language switch keeps its kind)
    expect(line()).toEqual(["info", "status", "ctx.compactAborted"]);
    // failed (PiP's own summary declined): an error line; the failure its state shows (before or after the answer) is not told again
    h.state({ compacting: false, pipCompact: { taskId: 5, error: "x" } }); // (no request of the panel's runs: an automatic one, told)
    expect(line()).toEqual(["", "alert", 'pip.compactAutoFailed{"error":"x"}']);
    answers.push({ ok: true, outcome: "failed", error: "PiP's summary failed: down" });
    await h.pipCompact("");
    expect(line()).toEqual(["", "alert", `ctx.compactFailed{"error":"PiP's summary failed: down"}`]);
    expect(h.pending).toBe("told");
    h.state({ compacting: false, pipCompact: { taskId: 6, error: "PiP's summary failed: down" } });
    expect([h.pending, line()![2]]).toEqual([null, `ctx.compactFailed{"error":"PiP's summary failed: down"}`]);
    // still summarizing (202 with its task, after its state said so): "compacting…", then the state's end says compacted
    const started = (task: number) => () => { h.state({ compacting: true }); return { ok: true, outcome: "started", task }; };
    answers.push(started(9));
    await h.pipCompact("");
    expect([h.pending, line()]).toEqual([9, ["info", "status", "ctx.compacting"]]);
    h.state({ compacting: true, pipCompact: { taskId: 6, error: "y" } });
    expect(line()![2]).toBe("ctx.compacting");
    h.state({ compacting: false });
    expect([h.pending, line()]).toEqual([null, ["info", "status", "ctx.compacted"]]);
    // ... or its failure
    answers.push(started(11));
    await h.pipCompact("");
    h.state({ compacting: false, pipCompact: { taskId: 11, error: "no notes" } });
    expect([h.pending, line()]).toEqual([null, ["", "alert", 'ctx.compactFailed{"error":"no notes"}']]);
    // ... or Stop: cleared before the abort goes, so the state's end is not "compacted"; the line says cancelled
    answers.push(started(12));
    await h.pipCompact("");
    answers.push({ ok: true });
    await h.pipStop();
    expect(calls.at(-1)![0]).toBe("/api/sessions/7/abort");
    h.state({ compacting: false });
    expect([h.pending, line()]).toEqual([null, ["info", "status", "ctx.compactAborted"]]);
    // a request error is returned (the dialog or the box shows it); nothing pending stays
    const e = Object.assign(new Error("busy"), { code: "compacting" });
    answers.push(e);
    expect(await h.pipCompact("")).toBe(e);
    expect([h.pending, line()]).toEqual([null, null]); // (the line went with the request: its caller shows the error)
    // a second one while one still summarizes (409 compacting): the first stays watched and its end is told
    answers.push(started(13));
    await h.pipCompact("");
    answers.push(e);
    expect(await h.pipCompact("")).toBe(e);
    expect(h.pending).toBe(13);
    h.state({ compacting: false });
    expect([h.pending, line()]).toEqual([null, ["info", "status", "ctx.compacted"]]);
    // another PiP (a lower task id than the last one's): its first state only learns; its next failure is told
    h.setId("8");
    h.state({ compacting: false, pipCompact: { taskId: 1, error: "theirs" } });
    expect(line()![2]).toBe("ctx.compacted"); // (nothing new told)
    h.state({ compacting: false, pipCompact: { taskId: 2, error: "next" } });
    expect(line()).toEqual(["", "alert", 'pip.compactAutoFailed{"error":"next"}']);
    // a second one while the first's POST still waits (409 compacting): the first keeps its "post", so the failure its
    // state shows meanwhile is not told as automatic; the first's answer tells it once and the next automatic one is told
    let release: (v: any) => void = () => {};
    answers.push(() => new Promise((r) => { release = r; }));
    const first = h.pipCompact("");
    answers.push(e);
    expect(await h.pipCompact("")).toBe(e);
    expect(h.pending).toBe("post");
    h.state({ compacting: false, pipCompact: { taskId: 3, error: "mine" } });
    expect(line()).toBeNull();
    release({ ok: true, outcome: "failed", error: "mine" });
    expect(await first).toBeNull();
    expect([h.pending, line()]).toEqual([null, ["", "alert", 'ctx.compactFailed{"error":"mine"}']]);
    h.state({ compacting: false, pipCompact: { taskId: 4, error: "auto" } });
    expect(line()).toEqual(["", "alert", 'pip.compactAutoFailed{"error":"auto"}']);
  });

  test("PiP's compaction failed before the panel learned anything (Stage 3.5p): the answer's task is learned, so an older failure in the first state does not make it told twice", async () => {
    const { h, err, answers, line } = compactHarness();
    // the POST waits; the panel's first state comes meanwhile with an older failure (learned nothing: it is "post")
    let release: (v: any) => void = () => {};
    answers.push(() => new Promise((r) => { release = r; }));
    const first = h.pipCompact("");
    h.state({ compacting: false, pipCompact: { taskId: 4, error: "older" } });
    expect([h.pending, line()]).toEqual(["post", null]);
    // the answer: failed, with its task (src/server.ts: task on every outcome) - told once, nothing left pending
    release({ ok: true, outcome: "failed", error: "mine", task: 5 });
    expect(await first).toBeNull();
    expect([h.pending, line()]).toEqual([null, ["", "alert", 'ctx.compactFailed{"error":"mine"}']]);
    err.hidden = true; // (any line from here on is a second tell)
    h.state({ compacting: false, pipCompact: { taskId: 5, error: "mine" } });
    expect([h.pending, line()]).toEqual([null, null]);
    // a newer failure is still news (automatic)
    h.state({ compacting: false, pipCompact: { taskId: 6, error: "auto" } });
    expect(line()).toEqual(["", "alert", 'pip.compactAutoFailed{"error":"auto"}']);
  });
});
