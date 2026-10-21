// The PiP panel in the UI (Stage 3.3i, D99): lib.d/pip.js (pipRows folding PiP's state into the panel's rows, pipRefs,
// pipUnread, pipInfo, pipSwitch, Alt+A, the shortcut / error / command entries), the pip.* texts in every language, and
// app.d/pip.js: its registrations (orders ending in 4, track 3.3-pip: hooks, the "pip" overlay, the stream handlers, the
// aux stream kind, /pip), the userCard hook in fillUser (Stage 3.3i: its one emit), the rows and the "via PiP" mark
// rendered on a fake DOM, the isolation from the main view (no render / fillItem / attachSse / EventSource of its own),
// Esc and drops kept in the panel, CSS and CSP. Browser-less (tests/e2e.d/pip.ts drives the panel in Chrome).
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
    expect(build).toContain('if (e.key === "Escape" && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); e.stopPropagation(); closePip(true); }');
    expect(build).toContain('for (const type of ["dragover", "drop"]) box.addEventListener(type, (e) => { e.preventDefault(); e.stopPropagation();');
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
    // a load on #<PiP's id> as this browser knew it: dropped at the fragment's top level, before boot reads the route
    // (boot is app.js's queued microtask), with syncHash (no history call of its own: tests/ui-back.test.ts)
    expect(frag).toMatch(/^if \(pipGet\("local", "piayn\.pip\.id"\) && location\.hash === `#\$\{pipGet\("local", "piayn\.pip\.id"\)\}`\) \{ pipPut\("session", "piayn\.pip\.open", "1"\); syncHash\(\); \}$/m);
    expect(app).toMatch(/\nqueueMicrotask\(async \(\) => \{\n  const r = await fetch\("\/api\/me"/);
    expect(frag).not.toMatch(/history\.(replaceState|pushState)/);
    for (const fn of ["pipSync", "pipConnect", "pipStreamClosed"]) expect([fn, fnBody(frag, fn).includes("pipRemember(")]).toEqual([fn, true]);
    // the shortcut: not behind a modal or the picker, not while off
    expect(frag).toContain('if ($("app").hidden || $("app").inert || pk || e.defaultPrevented || !pipNow.enabled) return;');
  });

  test("CSS: the window and the sheet forms, hidden rules, the button's dot by data-state, tokens only", () => {
    const pcss = publicSource("css.d/pip.css");
    expect(css).toContain(pcss.trim().slice(0, 80)); // (served after app.css)
    for (const sel of [".pip[hidden], .pip-scrim[hidden]{ display:none; }", ".pip[data-form=sheet]{", ".pip-btn[data-state=unread] .pip-dot{", ".pip-btn[data-state=busy] .pip-dot{", ".pip-via{"]) expect([sel, pcss.includes(sel)]).toEqual([sel, true]);
    expect(pcss).not.toMatch(/#[0-9a-f]{3,8}\b/i); // (colors from the theme's tokens: light and dark)
    // the window clear of the main composer: above it, or from 1200px (no docked Files tile) the chat makes room
    expect(pcss).toContain(".pip[data-form=window]{ bottom:calc(140px + env(safe-area-inset-bottom));");
    expect(pcss).toContain("body.pip-window:not(.files-open) .main > :is(.find-bar, .log, .empty, .composer-wrap){ padding-right:calc(400px + var(--s-4) + var(--s-3)); }");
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
  const f = new Function("el", "icon", "t", "I18N", "pipToolKey", "fillMarkdown", "pipLinkify",
    `"use strict";\n${["pipRef", "pipFillRow", "pipUserCard"].map((n) => `${fnBody(frag, n)}\n}\n`).join("")}return { pipFillRow, pipUserCard };`)(
    el, icon, t, { has: (k: string) => k in texts }, UI.pipToolKey, (n: El, text: string, sid: unknown) => { md.push(`${text}|${sid}`); n.textContent = text; }, () => {});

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
    expect(ser(ans)).toBe('<div class="pip-msg pip-answer"><div class="pip-md">**ok** #4</div></div>');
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
    // a row whose kind changed is emptied first
    f.pipFillRow(hello, { kind: "user", text: "", attachments: 2 });
    expect(ser(hello)).toBe('<div class="pip-msg pip-user"><div class="pip-bubble">2 files</div></div>');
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
});
