// "!cmd" (Stage 8.7c; was public/app.d/shell.js — the source pins and the fake-DOM fillShell of tests/ui-shell.test.ts
// came here): web/features/shell. The card (item "shell": the bang, the command, the badge, local or not, open unless
// folded, its output, Copy, the whole output of a clipped one), the running bar (from the open session's state, Stop with
// its id), the submit (hook 60: a "!" text runs — its own request id slot, the box emptied and the text in the ↑ ring
// once it started; a message while one runs waits; one at a time; an empty command says so). The lib helpers
// (parseShell, shellBadge): tests/ui-shell.test.ts; the browser: tests/e2e.test.ts "!cmd".
// Run: bun test tests/web-shell.test.tsx
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";

const W = await webEnv();
const { act, render } = W;
const g = globalThis as any;
const { stores } = await import("../web/core/store.ts");
const { setApi } = await import("../web/core/api.ts");
const { ShellBar, ShellRow } = await import("../web/features/shell/Shell.tsx");
const S = await import("../web/features/shell/index.ts");
const T = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);

let calls: [string, any][], notices: [string, string | undefined][], copied: string[], answer: (path: string) => unknown, cleared = 0;
beforeEach(() => { calls = []; notices = []; cleared = 0; copied = []; answer = () => ({}); document.body.replaceChildren(); try { localStorage.clear(); } catch {} });
afterEach(() => { setPage(null); delete g.__piaynPageComposer; });

function page(sid: string | null = "7") {
  W.stores();
  act(() => { stores().session.setState({ sid }); });
  setApi(async (path: string, init?: RequestInit) => { calls.push([path, init?.body ? JSON.parse(String(init.body)) : null]); const v = answer(path); if (v instanceof Error) throw v; return v; });
  setPage({
    copyText: async (s: string) => { copied.push(s); return true; }, notice: (m: () => string) => notices.push([m(), undefined]),
    loggedOut: () => false, askedForProject: () => false, ensureSession: async () => "8",
  });
  g.__piaynPageComposer = {
    autosize() {}, sync() {}, scheduleDraft() {}, dropDraft() {}, setPastes() {}, texts: new Map(),
    notice: (m: string | (() => string), kind?: string) => notices.push([typeof m === "function" ? m() : m, kind]), clearNotice: () => { cleared++; },
  };
  const ta = document.createElement("textarea");
  ta.id = "text";
  document.body.append(ta);
  return { ta };
}
const item = (o: object = {}) => ({ type: "shell", entryId: 41, command: "echo hi", context: true, status: "done", code: 0, output: "hi\n", ms: 1200, at: Date.UTC(2026, 11, 4, 3, 0), ...o });
function card(it: any) {
  const host = document.createElement("div");
  document.body.append(host);
  const r = render(<ShellRow item={it} rowKey="k1" rowRef={() => {}} />, { container: host });
  return { host, d: () => host.querySelector("details.shell") as HTMLDetailsElement, r };
}

describe("the card (item \"shell\")", () => {
  test("the bang, the command, the badge, open; !! marked local; its output and Copy; a failed one its error", async () => {
    page();
    const c = card(item());
    const d = c.d();
    expect([d.className, d.dataset.status, d.open, d.dataset.eid, d.dataset.key, d.querySelector(".shell-bang")!.textContent, d.querySelector("code.target")!.textContent, d.querySelector(".term")!.textContent, !!d.querySelector(".shell-local")])
      .toEqual(["tool shell", "done", true, "41", "k1", "!", "echo hi", "hi\n", false]);
    expect(d.querySelector(".badge")!.textContent).toBe(T(W.lib.shellBadge(item()).key, W.lib.shellBadge(item()).params));
    await act(async () => { (d.querySelector(".shell-copy") as HTMLButtonElement).click(); });
    expect([copied, d.querySelector(".shell-copy span")!.textContent]).toEqual([["hi\n"], T("code.copied")]);
    c.r.rerender(<ShellRow item={item({ context: false, status: "failed", error: "boom", output: "" })} rowKey="k1" rowRef={() => {}} />);
    expect([c.d().querySelector(".shell-bang")!.textContent, !!c.d().querySelector(".shell-local"), c.d().querySelector(".term")!.textContent]).toEqual(["!!", true, "boom"]);
  });

  test("clipped: says so and offers the whole output (GET /shell/<entryId>); no output: says so", async () => {
    page();
    answer = () => ({ text: "1\n2\n3\n" });
    const c = card(item({ clipped: true, output: "3\n" }));
    expect([!!c.d().querySelector(".shell-cut"), !!c.d().querySelector(".shell-full")]).toEqual([true, true]);
    await act(async () => { (c.d().querySelector(".shell-full") as HTMLButtonElement).click(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect([calls.at(-1)![0], c.d().querySelector(".term")!.textContent, !!c.d().querySelector(".shell-full")]).toEqual(["/api/sessions/7/shell/41", "1\n2\n3\n", false]);
    // (Stage 13.0k) the masking switch changed: the state's text again, and the button; an answer on its way as it changed is asked for again
    const { maskingChanged } = await import("../web/features/transcript/earlier.ts");
    const term = () => [c.d().querySelector(".term")!.textContent, !!c.d().querySelector(".shell-full")];
    setPage({ refreshSessions: async () => {} });
    act(() => { maskingChanged(); });
    expect(term()).toEqual(["3\n", true]);
    const waits: ((v: unknown) => void)[] = [];
    answer = () => new Promise((r) => { waits.push(r); });
    await act(async () => { (c.d().querySelector(".shell-full") as HTMLButtonElement).click(); });
    act(() => { maskingChanged(); });
    for (const [i, text] of ["as before the switch", "as now"].entries()) {
      await act(async () => { waits[i]?.({ text }); await new Promise((r) => setTimeout(r, 0)); });
      expect(term()).toEqual(i ? ["as now", false] : ["3\n", true]);
    }
    const e = card(item({ output: "" }));
    expect(e.d().querySelector(".term")!.textContent).toBe(T("shell.noOutput"));
  });
});

describe("the running bar", () => {
  test("follows the open session's state; Stop posts /shell/stop with its id", async () => {
    page();
    const host = document.createElement("div");
    document.body.append(host);
    render(<ShellBar />, { container: host });
    const bar = () => document.getElementById("shell-bar")!;
    expect(bar().hidden).toBe(true);
    act(() => { stores().session.setState({ state: { shell: { running: { id: "r9", command: "sleep 9", context: false, at: Date.now() } } } as any }); });
    expect([bar().hidden, bar().querySelector(".shell-bar-cmd")!.textContent, bar().querySelector(".shell-bar-label")!.textContent]).toEqual([false, "sleep 9", T("shell.runningLocal")]);
    await act(async () => { (document.getElementById("shell-stop") as HTMLButtonElement).click(); });
    expect(calls.at(-1)).toEqual(["/api/sessions/7/shell/stop", { id: "r9" }]);
    // (Stage 10.4a) a new worktree's setup command (origin setup): "Setup command", not "Running"
    act(() => { stores().session.setState({ state: { shell: { running: { id: "r10", command: "bun i", context: true, at: Date.now(), origin: "setup" } } } as any }); });
    expect(bar().querySelector(".shell-bar-label")!.textContent).toBe(T("shell.setup"));
    act(() => { stores().session.setState({ state: null }); });
    expect(bar().hidden).toBe(true);
  });
});

describe("the submit (hook 60)", () => {
  test("a \"!\" text runs (its request id, the box emptied, ↑ keeps it); one at a time; an empty one says so; a message waits while one runs", async () => {
    const p = page();
    p.ta.value = "!ls -l";
    expect(S.submitShell({ value: "hello", full: "hello" })).toBe(false);
    await act(async () => { await S.submitShell({ value: p.ta.value, full: p.ta.value }); });
    expect(calls).toEqual([["/api/sessions/7/shell", { command: "ls -l", context: true, requestId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/) }]]); // (web/core/page-head.ts uuid)
    expect([p.ta.value, W.lib.readSent(localStorage).at(-1), stores().composer.getState().sending, stores().session.getState().stick, cleared]).toEqual(["", "!ls -l", false, true, 1]); // (the notice line cleared: composer clearNotice)
    await act(async () => { await S.submitShell({ value: "!", full: "!" }); });
    expect(notices.at(-1)).toEqual([T("shell.empty"), "info"]);
    act(() => { stores().composer.setState({ sending: true }); });
    await act(async () => { await S.submitShell({ value: "!pwd", full: "!pwd" }); });
    expect([notices.at(-1), calls.length]).toEqual([[T("shell.busy"), "info"], 1]);
    act(() => { stores().composer.setState({ sending: false }); stores().session.setState({ state: { shell: { running: { command: "x" } } } as any }); });
    expect(S.submitShell({ value: "a message", full: "a message" })).toBe(true);
    expect(notices.at(-1)).toEqual([T("shell.waitRunning"), "info"]);
    expect(S.submitShell({ value: "/stop", full: "/stop" })).toBe(false); // (a command still runs)
  });

  test("no session open: one is made first; a refused start keeps the text and says why", async () => {
    const p = page(null);
    answer = () => Object.assign(new Error("busy"), { code: "session_busy" });
    p.ta.value = "!!date";
    await act(async () => { await S.submitShell({ value: p.ta.value, full: p.ta.value }); });
    expect([calls[0]![0], p.ta.value, notices.at(-1)![0].startsWith(T("shell.runFailed", { error: "" }).slice(0, 3))]).toEqual(["/api/sessions/8/shell", "!!date", true]);
  });
});
