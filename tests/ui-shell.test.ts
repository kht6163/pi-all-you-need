// "!cmd" in the UI (Stage 3.1c): lib.d/shell.js parseShell / shellBadge and its error texts, the shell.* texts in every
// language, and app.d/shell.js: the "submit" handler before slash commands (and after the e2e fragment's 50), what it
// does with the box, draft and history, the running bar, the card (item type "shell") rendered on a fake DOM.
// Browser-less (tests/e2e.test.ts runs a command in Chrome). Run: bun test tests/ui-shell.test.ts
import { describe, expect, test } from "bun:test";
import { I18N_LOCALES } from "../src/static.ts";
import { FakeEl, fakeDoc, ser } from "./helpers/fakedom.ts";
import { appSource, cssSource, fnBody, hooks, itemTypeRegs, loadLib, publicSource } from "./helpers/source.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const UI = loadLib();
const app = appSource();

describe("lib.d/shell.js", () => {
  test("parseShell: ! in context, !! not, the rest trimmed; anything else is no command", () => {
    expect(UI.parseShell("!git status")).toEqual({ context: true, command: "git status" });
    expect(UI.parseShell("!!  ls -la \n")).toEqual({ context: false, command: "ls -la" });
    expect(UI.parseShell("!")).toEqual({ context: true, command: "" });
    expect(UI.parseShell("!!")).toEqual({ context: false, command: "" });
    expect(UI.parseShell("!!!x")).toEqual({ context: false, command: "!x" });
    for (const s of ["", " !ls", "ls!", "/help", "hello", null, undefined]) expect(UI.parseShell(s)).toBeNull();
  });

  test("shellBadge: the exit code's tone; timeout / failed are errors, stopped / killed interrupted", () => {
    expect(UI.shellBadge({ status: "done", code: 0 })).toEqual({ key: "shell.exit", params: { code: 0 }, tone: "done" });
    expect(UI.shellBadge({ status: "done", code: 2 })).toEqual({ key: "shell.exit", params: { code: 2 }, tone: "error" });
    expect(UI.shellBadge({ status: "done", code: null })).toEqual({ key: "shell.exit", params: { code: "?" }, tone: "error" });
    expect([UI.shellBadge({ status: "timeout" }), UI.shellBadge({ status: "failed" })].map((b: any) => [b.key, b.tone])).toEqual([["shell.timeout", "error"], ["shell.failed", "error"]]);
    expect([UI.shellBadge({ status: "stopped" }), UI.shellBadge({ status: "killed" })].map((b: any) => [b.key, b.tone])).toEqual([["shell.stopped", "interrupted"], ["shell.killed", "interrupted"]]);
  });

  test("the server's codes have texts (session_busy and text_too_long are the worktrees' / context's)", () => {
    for (const code of ["bad_shell", "shell_secret", "shell_running", "session_busy", "text_too_long", "input_unscannable"]) expect([code, UI.requestErrorText(code, "x") !== "x"]).toEqual([code, true]);
  });
});

describe("the page", () => {
  test("every language has the shell texts, with the same placeholders as English", () => {
    const dicts: Record<string, Record<string, string>> = (globalThis as any).PiaynLocales;
    const keys = Object.keys(dicts.en).filter((k) => k.startsWith("shell.")).concat(["err.bad_shell", "err.shell_secret", "err.shell_running"]);
    expect(keys.length).toBeGreaterThanOrEqual(20);
    // every shell.* key the fragment uses is in the dictionary
    const used = [...publicSource("app.d/shell.js").matchAll(/t\("(shell\.\w+)"/g)].map((m) => m[1]!);
    expect(used.filter((k) => !(k in dicts.en))).toEqual([]);
    const holes = (s: string) => [...s.matchAll(/\{(\w+)/g)].map((m) => m[1]).sort();
    for (const l of Object.keys(dicts)) for (const k of keys) {
      expect([l, k, typeof dicts[l][k]]).toEqual([l, k, "string"]);
      expect([l, k, holes(dicts[l][k])]).toEqual([l, k, holes(dicts.en[k])]);
    }
  });

  test("submit: before slash commands (100), after the e2e fragment's (50); the box, draft and history once it started", () => {
    const sub = hooks(app, "submit");
    const mine = sub.find((h) => h.fn === "submitShell");
    const slash = sub.find((h) => h.fn === "submitCommand");
    expect(mine?.order).toBe(60);
    expect(mine!.order).toBeLessThan(slash!.order);
    expect(mine!.order).toBeGreaterThan(50);
    const f = fnBody(app, "submitShell");
    expect(f).toContain("const sh = parseShell(full);\n  if (sh) return runShell(sh, value, full);");
    // a message while the command runs waits (true: taken, nothing sent); a slash command still runs
    expect(f).toContain('if (shellRun && current && shellRun.sid === current && !parseCommand(full) && full.trim()) { notice(() => t("shell.waitRunning"), "info"); return true; }');
    const run = fnBody(app, "runShell");
    expect(run).toContain('if (!sh.command) { notice(() => t("shell.empty"), "info"); return; }');
    expect(run).toContain("sid = current || await ensureSession(rawTitle(full.slice(0, 80)));");
    expect(run).toContain("body: JSON.stringify({ command: sh.command, context: sh.context, requestId })");
    // (Stage 5.0v) its own request id slot beside the messages', kept until the server took it (a refusal or no answer keeps it)
    expect(run).toContain('const slot = `${sid}:shell`, requestId = window.PiaynLib.sendIdFor(store(), slot, window.PiaynLib.sendFingerprint(["shell", sh.command, sh.context]), uuid);');
    expect(run.indexOf("window.PiaynLib.sendIdDrop(store(), slot, requestId);")).toBeGreaterThan(run.indexOf("await api(`/api/sessions/${sid}/shell`"));
    // cleared only after the server took it: the box and its draft (clearCommandText), the history ring
    expect(run.indexOf("clearCommandText(sid, typed);")).toBeGreaterThan(run.indexOf("await api(`/api/sessions/${sid}/shell`"));
    expect(run).toContain("rememberSent(store(), full);");
    expect(run.indexOf("} finally { sending = false; syncComposer(); }")).toBeLessThan(run.indexOf("clearCommandText(sid, typed);"));
  });

  test("the running bar follows the state, resets with the session; Stop posts /shell/stop", () => {
    expect(hooks(app, "state").find((h) => h.fn === "syncShellRun")?.order).toBe(175);
    expect(hooks(app, "sessionOpen").some((h) => h.fn === "() => syncShellRun(null)")).toBe(true);
    expect(hooks(app, "sessionClose").some((h) => h.fn === "() => syncShellRun(null)")).toBe(true);
    expect(fnBody(app, "syncShellRun")).toContain("const r = state && state.shell && state.shell.running;");
    expect(fnBody(app, "shellBar")).toContain('$("notice").before(b);');
    // (with its id: a late Stop never stops a command started since)
    expect(fnBody(app, "stopShell")).toContain("await api(`/api/sessions/${sid}/shell/stop`, { method: \"POST\", body: JSON.stringify(shellRun.id ? { id: String(shellRun.id) } : {}) });");
    // ↑ / ↓ recall a sent text without an input event: the hint follows on keyup
    expect(app).toContain('text.addEventListener("keyup", (e) => { if (e.key === "ArrowUp" || e.key === "ArrowDown") syncShellHint(); });');
    // the card's buttons have classes of their own (app.js's #log handler acts on .ans-copy / .tool-full)
    expect(fnBody(app, "fillShell")).not.toMatch(/ans-copy|tool-full/);
    expect(fnBody(app, "syncShellHint")).toContain('t(sh.context ? "shell.hintContext" : "shell.hintLocal")');
    const css = cssSource();
    for (const sel of [".shell-bar{", ".shell-hint{", ".tool.shell .shell-bang{", ".shell-actions{"]) expect([sel, css.includes(sel)]).toEqual([sel, true]);
  });

  test("the card: item type shell, a folding card like a tool's", () => {
    const reg = itemTypeRegs(app).find((r) => r.type === "shell");
    expect(reg).toMatchObject({ make: "makeFoldCard", fill: "fillShell" });
    expect(app).toContain(`${fnBody(app, "fillShell")}\n}\n${reg!.line}\n`);
  });
});

describe("fillShell on a fake DOM", () => {
  class El extends FakeEl {
    open = false;
    querySelector(sel: string): El | null {
      for (const c of this.children as El[]) {
        if (sel.startsWith(".") ? (c.className || "").split(" ").includes(sel.slice(1)) : c.nodeName === sel.toUpperCase()) return c;
        const d = c.querySelector?.(sel);
        if (d) return d;
      }
      return null;
    }
  }
  const doc = { ...fakeDoc, createElement: (t: string) => new El(t.toUpperCase()) };
  const el = (tag: string, cls?: string, text?: string) => { const n = doc.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const texts: Record<string, string> = { "shell.exit": "exit {code}", "shell.local": "local", "shell.localTitle": "lt", "shell.noOutput": "(none)", "shell.copy": "Copy output", "code.copy": "Copy", "shell.truncated": "end only", "tool.showFull": "Show full", "shell.timeout": "timed out", "shell.failed": "could not run" };
  const t = (k: string, p: any = {}) => (texts[k] ?? k).replace(/\{(\w+)\}/g, (_m, n) => String(p[n]));
  const fillShell = new Function("el", "icon", "t", "window", "timeNode", "shellBadge", `"use strict";\n${fnBody(app, "fillShell")}\n}\nreturn fillShell;`)(
    el, (name: string, cls?: string) => el("svg", `i ${name}${cls ? ` ${cls}` : ""}`), t, { PiaynLib: UI }, () => null, UI.shellBadge);
  const card = (item: any) => { const n = el("details"); fillShell(n, item); return n; };

  test("summary: the bang, the command, the badge, the time; !! marked; the output with Copy", () => {
    const n = card({ type: "shell", command: "ls -la", context: true, status: "done", code: 0, ms: 1500, output: "a\nb\n", entryId: 3 });
    expect([n.className, n.dataset.status, n.open]).toEqual(["tool shell", "done", true]);
    const s = ser(n);
    expect(s).toContain('<summary><svg class="i terminal ti"></svg><span class="shell-bang">!</span><code class="target">ls -la</code><span class="badge badge-muted">exit 0</span><span class="shell-ms">1.5s</span><svg class="i chevron chev"></svg></summary>');
    expect(s).toContain('<pre class="term">a\nb\n</pre>');
    expect(s).toContain('<button aria-label="Copy output" class="shell-copy"><svg class="i copy"></svg><span>Copy</span></button>');
    const local = ser(card({ type: "shell", command: "ls", context: false, status: "done", code: 1, ms: 5, output: "" }));
    expect(local).toContain('<span class="shell-bang">!!</span>');
    expect(local).toContain('<span class="badge badge-danger">exit 1</span>');
    expect(local).toContain('<span class="chip shell-local">local</span>');
    expect(local).toContain('<pre class="term">(none)</pre>');
  });

  test("clipped: says so and offers the whole output; failed: its error; a user's fold is kept on refill", () => {
    const clipped = ser(card({ type: "shell", command: "seq", context: true, status: "timeout", code: null, ms: 9, output: "tail", truncated: true, clipped: true, entryId: 4 }));
    expect(clipped).toContain('<span class="badge badge-danger">timed out</span>');
    expect(clipped).toContain('<span class="shell-cut">end only</span>');
    expect(clipped).toContain('<button class="shell-full">Show full</button>');
    expect(ser(card({ type: "shell", command: "x", context: true, status: "failed", code: null, ms: 1, output: "", error: "not a folder" }))).toContain('<pre class="term">not a folder</pre>');
    const n = el("details");
    n.dataset.user = "1";
    n.open = false;
    fillShell(n, { type: "shell", command: "x", context: true, status: "done", code: 0, ms: 1, output: "o" });
    fillShell(n, { type: "shell", command: "x", context: true, status: "done", code: 0, ms: 1, output: "o2" });
    expect([n.open, n.querySelectorAll ? 0 : n.children.length]).toEqual([false, 2]);
    expect(ser(n)).toContain('<pre class="term">o2</pre>');
  });
});
