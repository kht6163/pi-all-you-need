// The PiP panel in the UI (Stage 3.3i, D99): lib.d/pip.js (pipRows folding PiP's state into the panel's rows, pipRefs,
// pipUnread, pipInfo, pipSwitch, Alt+A, the shortcut / error / command entries; PiP's model, Stage 3.4o, D110:
// pipModelLabel, pipModelOptions; PiP's context, Stage 3.4p: pipCompactCmd, pipCompactFailure, pipCompactNews), the pip.*
// texts in every language, the userCard hook in fillUser (Stage 3.3i: its one emit), CSS, and the log's rows and an
// answer's Copy rendered on a fake DOM (app.d/pip-rows.js, kept vanilla in Stage 8.3a: the session preview shares them).
// The panel itself is React since Stage 8.3a (D419): tests/web-pip.test.tsx; the window's geometry:
// tests/ui-pip-window.test.ts; tests/e2e.d/pip.ts drives the panel in Chrome.
// Run: bun test tests/ui-pip.test.ts
import { describe, expect, test } from "bun:test";
import { FakeEl, fakeDoc, ser } from "./helpers/fakedom.ts";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";
import { appSource, cssSource, fnBody, loadLib, publicSource } from "./helpers/source.ts";

for (const f of ["ko", "en", "ja", "zh-CN"]) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const UI = loadLib();
const app = appSource();
const frag = publicSource("app.d/pip-rows.js");
/** The panel's own code (Stage 8.3a): web/features/pip and the rows it shares. */
const panel = [frag, ...readdirSync(join(ROOT, "web", "features", "pip")).map((f) => readFileSync(join(ROOT, "web", "features", "pip", f), "utf8"))].join("\n");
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
    expect(rows[0]).toEqual({ kind: "user", key: rows[0].key, text: "what is up?", queued: false, mode: "", via: false, scheduled: false, attachments: 0, images: [] });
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

describe("lib.d/pip.js images (Stage 3.5f)", () => {
  test("pipImageFiles, pipDragKind, pipRows' images", () => {
    const f = (name: string, type: string) => ({ name, type });
    const files = [f("a.png", "image/png"), f("b.txt", "text/plain"), f("c.jpg", "image/jpeg"), f("d.svg", "image/svg+xml"), f("e", ""), f("g.webp", "image/webp"), f("h.gif", "image/gif")];
    const split = UI.pipImageFiles(files);
    expect([split.images.map((x: any) => x.name), split.others.map((x: any) => x.name)]).toEqual([["a.png", "c.jpg", "g.webp", "h.gif"], ["b.txt", "d.svg", "e"]]);
    expect(UI.pipImageFiles(null)).toEqual({ images: [], others: [] });
    expect([UI.PIP_MAX_IMAGES, UI.PIP_IMAGE_TYPES]).toEqual([4, ["image/png", "image/jpeg", "image/gif", "image/webp"]]);
    // a drag: its file items' types (a type not told yet may be one: the drop sorts them), else its files', else "Files"
    const item = (type: string, kind = "file") => ({ kind, type });
    expect([
      UI.pipDragKind(null), UI.pipDragKind({ items: [item("text/plain", "string")], types: ["text/plain"] }),
      UI.pipDragKind({ items: [item("image/png")], types: ["Files"] }), UI.pipDragKind({ items: [item("application/json")], types: ["Files"] }),
      UI.pipDragKind({ items: [item("application/json"), item("image/webp")], types: ["Files"] }), UI.pipDragKind({ items: [item("")], types: ["Files"] }),
      UI.pipDragKind({ files: [f("x.txt", "text/plain")], types: [] }), UI.pipDragKind({ files: [], types: ["Files"] }), UI.pipDragKind({ items: [item("image/svg+xml")], types: ["Files"] }),
    ]).toEqual([null, null, "images", "other", "images", "images", "other", "images", "other"]);
    // a user row's images: stored names only, at most 4; the count stays every attachment's
    const atts = [{ name: "a.png", display: "화면.png", image: true }, { name: "notes.txt", image: false }, { name: "../x.png", image: true }, { name: "b.png", image: true }, { name: "c.png", display: "", image: true }, { name: "d.png", image: true }, { name: "e.png", image: true }];
    const [row] = UI.pipRows({ items: [{ type: "user", text: "", attachments: atts }] });
    expect([row.attachments, row.images]).toEqual([7, [{ name: "a.png", display: "화면.png" }, { name: "b.png", display: "b.png" }, { name: "c.png", display: "c.png" }, { name: "d.png", display: "d.png" }]]);
    expect(UI.pipRows({ items: [{ type: "user", text: "x", attachments: "no" }] })[0].images).toEqual([]);
  });
});

describe("the page", () => {
  test("every language has the PiP texts, with the same placeholders as English; every key the panel uses exists", () => {
    const dicts: Record<string, Record<string, string>> = (globalThis as any).PiaynLocales;
    const keys = Object.keys(dicts.en!).filter((k) => k.startsWith("pip.") || k.startsWith("ext.pip.") || ["err.pip_off", "cmd.pip", "cmd.pip.args", "keys.pip"].includes(k));
    for (const k of ["err.pip_off", "cmd.pip", "cmd.pip.args", "keys.pip", "pip.via", "pip.askAbout"]) expect(keys).toContain(k);
    for (const n of UI.PIP_TOOLS) expect(keys).toContain(`pip.tool.${n}`);
    for (const s of ["answered", "finished", "stopped", "failed", "gone"]) expect(keys).toContain(`pip.status.${s}`);
    const used = [...panel.matchAll(/"(pip\.[\w.]+|err\.pip_off)"/g)].map((m) => m[1]!);
    expect(used.length).toBeGreaterThan(30);
    expect(used.filter((k) => !(k in dicts.en!))).toEqual([]);
  });


  test("the userCard hook: declared, emitted once at the end of fillUser with the row and its item", () => {
    expect(app).toMatch(/hookRegistry\(\[[^\]]*"userCard"[^\]]*\]\)/);
    expect(app.split('App.emit("userCard"').length).toBe(2);
    expect(fnBody(app, "fillUser").trimEnd().endsWith('n.replaceChildren(...kids);\n  App.emit("userCard", n, item);')).toBe(true);
  });







  test("CSS: the window and the sheet forms, hidden rules, the button's dot by data-state, tokens only", () => {
    const pcss = publicSource("css.d/pip.css");
    expect(css).toContain(pcss.trim().slice(0, 80)); // (served after app.css)
    for (const sel of [".pip[hidden], .pip-scrim[hidden]{ display:none; }", ".pip[data-form=sheet]{", ".pip-btn[data-state=unread] .pip-dot{", ".pip-btn[data-state=busy] .pip-dot{", ".pip-via{"]) expect([sel, pcss.includes(sel)]).toEqual([sel, true]);
    expect(pcss).not.toMatch(/#[0-9a-f]{3,8}\b/i); // (colors from the theme's tokens: light and dark)
    // the window clear of the main composer: above it, or from 1200px (no docked Files tile) the chat makes room
    // (Stage 5.0s) and above a composer grown taller: 8px over its top (--pip-rise), the height shrinking with it
    expect(pcss).toContain(".pip[data-form=window]{ --pip-up:max(calc(140px + env(safe-area-inset-bottom)), calc(var(--pip-rise, 0px) + 8px)); bottom:var(--pip-up);");
    expect(pcss.split("max(160px, calc(100vh - var(--topbar) - var(--pip-up) - var(--s-2)))").length).toBe(3);
    // the size (Stage 3.4n; Stage 3.6b): a docked window takes --pip-w / --pip-h within --pip-max, the room beside it its
    // committed width (--pip-pw), only while docked or a drag from docked lasts
    expect(pcss).toContain("width:min(var(--pip-w, 400px), var(--pip-max));");
    expect(pcss).toContain("body.pip-window:not(.files-open):is(:not([data-pip-ax]), .pip-hold) .main > :is(.find-bar, .log, .empty, .composer-wrap){ padding-right:calc(min(var(--pip-pw, 400px), var(--pip-max)) + var(--s-4) + var(--s-3)); }");
    expect(pcss.split("height:min(var(--pip-h, 600px), ").length).toBe(4); // (above the composer, above an empty session's higher one; from 1200px at the bottom)
    // an empty session's composer has max(18vh, --s-6) under it instead of --s-4 (app.css): the window rises as much
    expect(css).toContain(":root[data-view=empty] .composer-wrap{ background:none; padding-bottom:max(18vh, var(--s-6)); }");
    expect(pcss).toContain(":root[data-view=empty] .pip[data-form=window]{ --pip-up:max(calc(140px - var(--s-4) + max(18vh, var(--s-6)) + env(safe-area-inset-bottom)), calc(var(--pip-rise, 0px) + 8px));");
    expect(pcss).toContain(":root{ --pip-max:calc(100vw - 2 * var(--s-4)); }");
    expect(pcss).toContain("@media (min-width: 1200px){ :root{ --pip-max:max(320px, calc(100vw - 800px)); } }"); // (800px for the sidebar and the main column)
    // the stored size is the window's only: the --pip-* variables appear in no sheet rule, and the sheet hides the handles
    for (const rule of pcss.split("}").filter((r) => r.includes("[data-form=sheet]"))) expect([rule, rule.includes("--pip-")]).toEqual([rule, false]);
    expect(pcss).toContain(".pip[data-form=sheet] :is(.pip-grip, .pip-edge, .pip-dock){ display:none; }");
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
    replaceWith(n: El) { this.parentNode!.insertBefore(n, this); this.remove(); }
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
  const f = new Function("el", "icon", "t", "I18N", "pipToolKey", "fillMarkdown", "pipLinkify", "timeNode", "uploadUrl", "pipNow",
    `"use strict";\n${["pipRef", "pipAnswerBar", "pipThumbs", "pipFillRow"].map((n) => `${fnBody(frag, n)}\n}\n`).join("")}return { pipFillRow: (n, row) => pipFillRow(n, row, pipNow.id) };`)(
    el, icon, t, { has: (k: string) => k in texts }, UI.pipToolKey, (n: El, text: string, sid: unknown) => { md.push(`${text}|${sid}`); n.textContent = text; }, () => {}, timeNode, UI.uploadUrl, { id: "77" });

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

  test("a bubble's images (Stage 3.5f): thumbnails from PiP's folder after the bubble; one that fails to load becomes an icon", () => {
    const n = el("div");
    f.pipFillRow(n, { kind: "user", text: "", queued: false, scheduled: false, via: false, attachments: 3, images: [{ name: "a.png", display: "화면.png" }, { name: "b.png", display: "b.png" }], at: 5 });
    expect(ser(n)).toBe('<div class="pip-msg pip-user"><div class="pip-bubble">3 files</div><div class="pip-thumbs"><img class="pip-thumb"></img><img class="pip-thumb"></img></div><time class="msg-time">@5</time></div>');
    const [a, b] = n.children[1]!.children as El[];
    expect([a!.src, a!.alt, a!.title, a!.loading, b!.src]).toEqual(["/api/sessions/77/uploads/a.png", "화면.png", "화면.png", "lazy", "/api/sessions/77/uploads/b.png"]);
    a!.onerror();
    expect(ser(n.children[1]!)).toBe('<div class="pip-thumbs"><span role="img" aria-label="화면.png" class="pip-thumb gone"><svg class="i image"></svg></span><img class="pip-thumb"></img></div>');
    expect((n.children[1]!.children[0] as El).title).toBe("화면.png");
    // none (or none with a stored name): no row of thumbnails
    const m = el("div");
    f.pipFillRow(m, { kind: "user", text: "hi", queued: false, scheduled: false, via: false, attachments: 1, images: [] });
    expect(ser(m)).toBe('<div class="pip-msg pip-user"><div class="pip-bubble">hi</div></div>');
  });


  test("an answer's Copy (Stage 3.4q): the answer's text copied, the label says so (or that it failed), then Copy again (the images-only line: tests/web-pip.test.tsx)", async () => {
    const copied: string[] = [];
    let ok = true;
    const timers: (() => void)[] = [];
    const g = new Function("el", "icon", "t", "copyText", "setTimeout", "clearTimeout", "timeNode",
      `"use strict";\n${["pipAnswerBar", "pipCopyAnswer", "pipCopied"].map((n) => `${fnBody(frag, n)}\n}\n`).join("")}return { pipAnswerBar, pipCopyAnswer };`)(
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
  });




});
