// The composer's slash commands (Stage 8.7c; was public/app.d/commands.js — the source pins of tests/ui-commands.test.ts's
// wiring describe and ui-thinking.test.ts's popup lines came here): web/features/composer/commands.ts over the
// `composer` store with Popups.tsx's CommandPopup and the page's runner registry (web/core/commands.ts). The popup
// (the built-ins, the session's templates and skills after them, none needing a session without one), ↑/↓, Tab, Enter
// (a command without an argument runs at once, one with waits for it), Esc until the text changes, nothing while an
// IME composes, a recalled text offers nothing, /help without a session (all, the session-only marked off),
// "/thinking <level>"'s rows; the submit (hook 100): a known name runs its runner, a refusal keeps the text as an info
// notice, a failure says why, success empties the box and its draft, while a message is on its way only /stop runs.
// The lib helpers: tests/ui-commands.test.ts; the browser: tests/e2e.test.ts, tests/e2e.d/thinking.ts.
// Run: bun test tests/web-commands.test.tsx
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { setPage } from "../web/core/page-ref.ts";
import { webEnv } from "./helpers/web.ts";

const W = await webEnv();
const { act, render } = W;
const g = globalThis as any;
const { stores } = await import("../web/core/store.ts");
const R = await import("../web/core/commands.ts");
const CMD = await import("../web/features/composer/commands.ts");
const { CommandPopup } = await import("../web/features/composer/Popups.tsx");
const T = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);

let asked: string[], notices: [string, string | undefined][], dropped: string[], pastes: [string | null, unknown][], submits: number, args: any, cleared = 0;
let parked = new Map<string, string>();
beforeEach(() => { asked = []; notices = []; cleared = 0; dropped = []; pastes = []; parked = new Map(); submits = 0; args = null; R.resetCommands(); CMD.resetCommandsPopup(); document.body.replaceChildren(); });
afterEach(() => { setPage(null); delete g.__piaynPageComposer; });

function page(sid: string | null = "1") {
  W.stores();
  act(() => { stores().session.setState({ sid }); });
  setPage({
    api: async (path: string) => { asked.push(path); return { commands: [{ name: "review", kind: "template", description: "review it", argumentHint: "<what>" }, { name: "skill:fix", kind: "skill", description: "fix it" }, { name: "skill:find", kind: "skill", description: "find it" }] }; },
    newTarget: () => "p1", loggedOut: () => false,
    thinkingArgs: () => args,
  });
  g.__piaynPageComposer = {
    autosize() {}, sync() {}, scheduleDraft() {}, dropDraft: (id: string) => dropped.push(id), setPastes: (id: string | null, v: unknown) => pastes.push([id, v]), texts: parked,
    notice: (m: string | (() => string), kind?: string) => notices.push([typeof m === "function" ? m() : m, kind]), clearNotice: () => { cleared++; },
  };
  const form = document.createElement("form"), ta = document.createElement("textarea"), host = document.createElement("span");
  form.id = "form"; ta.id = "text";
  form.requestSubmit = () => { submits++; };
  form.append(ta);
  document.body.append(host, form);
  render(<CommandPopup />, { container: host });
  const settle = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); });
  const type = async (v: string, at = v.length) => { await act(async () => { ta.value = v; ta.setSelectionRange(at, at); CMD.update(); }); await settle(); };
  const key = async (k: string, o: { isComposing?: boolean } = {}) => {
    const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true });
    Object.defineProperty(e, "isComposing", { value: !!o.isComposing });
    let took = false;
    await act(async () => { took = CMD.key(e); });
    return took;
  };
  const box = () => document.getElementById("cmd")!;
  const rows = () => [...box().querySelectorAll(".cmd-opt")].map((n) => `${n.getAttribute("aria-selected") === "true" ? ">" : ""}${n.classList.contains("cmd-off") ? "off:" : ""}${n.querySelector(".cmd-name")!.textContent}`);
  return { ta, box, rows, type, key, settle };
}
const L = () => W.lib;

describe("the / popup", () => {
  test("the built-ins, then the session's templates (GET /commands once); ↓ moves, Tab completes; Esc closes until the text changes; an IME's keys are not its", async () => {
    const p = page();
    await p.type("/");
    expect(asked).toEqual(["/api/sessions/1/commands"]);
    await p.type("/"); // (the list arrived: drawn again)
    const all = p.rows();
    expect([all[0]!.startsWith(">/"), all.length > 3, p.ta.getAttribute("aria-controls"), p.ta.getAttribute("aria-expanded")]).toEqual([true, true, "cmd", "true"]);
    await p.type("/rev");
    expect(p.rows()).toEqual([">/review"]);
    expect(await p.key("Tab", { isComposing: true })).toBe(false);
    expect(await p.key("Tab")).toBe(true);
    expect(p.ta.value).toBe("/review ");
    await p.type("/com");
    expect(await p.key("Escape")).toBe(true);
    expect(p.box().hidden).toBe(true);
    await p.type("/com"); // (the same text: stays closed)
    expect(p.box().hidden).toBe(true);
    await p.type("/comp");
    expect(p.rows()[0]).toBe(">/compact");
    // a recalled text (↑) offers nothing
    act(() => { stores().composer.setState({ browsing: { index: 0, draft: "", list: ["/compact"] } }); });
    await p.type("/comp");
    expect(p.box().hidden).toBe(true);
  });

  test("Enter: one taking an argument waits for it; one without runs at once (the form's submit); with no session: the project's list, none needing a session; /help lists them all, those marked off", async () => {
    const p = page();
    await p.type("/compa");
    expect(await p.key("Enter")).toBe(true);
    expect([p.ta.value, submits]).toEqual(["/compact ", 0]);
    await p.type("/sto");
    expect(await p.key("Enter")).toBe(true);
    expect([p.ta.value, submits, p.box().hidden]).toEqual(["/stop", 1, true]);
    act(() => { stores().session.setState({ sid: null }); });
    await p.type("/");
    expect([asked.at(-1), p.rows().some((r) => r.includes("/stop"))]).toEqual(["/api/projects/p1/commands", false]);
    CMD.registerHelp();
    await act(async () => { R.pageCommands().commandRun("help")!("", ""); });
    const off = p.rows().filter((r) => r.includes("off:"));
    expect(off.some((r) => r.includes("/stop"))).toBe(true);
    const i = p.rows().findIndex((r) => r.includes("/stop"));
    await act(async () => { (p.box().querySelectorAll(".cmd-opt")[i] as HTMLElement).click(); });
    expect(notices.at(-1)).toEqual([T("cmd.needSession", { name: "stop" }), "info"]);
  });

  test("(Stage 12.7b, D659) a / in the text (after a space or a line start): the skills only; a pick puts /skill:<name> there, the rest kept; none matching (a path): no popup", async () => {
    const p = page();
    await p.type("fix this /");
    expect(asked).toEqual(["/api/sessions/1/commands"]); // (the list is fetched for it too)
    await p.type("fix this /");
    expect([p.rows(), p.ta.getAttribute("aria-expanded")]).toEqual([[">/skill:fix", "/skill:find"], "true"]);
    await p.type("fix this /fin");
    expect(p.rows()).toEqual([">/skill:find"]);
    await p.type("fix this /skill:fi");
    expect(p.rows()).toEqual([">/skill:fix", "/skill:find"]);
    // the caret at a token's end in the middle; ↓ then Enter: that token becomes "/skill:find ", the rest kept, the caret after it
    await p.type("a\n/fi and more", 5);
    expect(p.rows()).toEqual([">/skill:fix", "/skill:find"]);
    expect(await p.key("ArrowDown")).toBe(true);
    expect(await p.key("Enter")).toBe(true);
    expect([p.ta.value, p.ta.selectionStart, submits]).toEqual(["a\n/skill:find and more", 14, 0]);
    // Tab completes the same way
    await p.type("go /fi");
    expect(await p.key("Tab")).toBe(true);
    expect(p.ta.value).toBe("go /skill:fix ");
    // no template, no built-in; nothing matching, a path, a word glued to the /, the caret inside a token: no popup
    for (const [v, at] of [["go /rev", 7], ["go /comp", 8], ["see /home/x", 11], ["see /zzz", 8], ["a/fi", 4], ["go /fix", 6]] as const) {
      await p.type(v, at);
      expect([v, p.box().hidden]).toEqual([v, true]);
    }
    // the start of the text alone: the whole list as before
    await p.type("/rev");
    expect(p.rows()).toEqual([">/review"]);
    // Esc closes it until the text changes
    await p.type("go /f");
    expect(await p.key("Escape")).toBe(true);
    await p.type("go /f");
    expect(p.box().hidden).toBe(true);
  });

  test("\"/thinking <level>\": the page's rows under their head, the current one picked; Enter on a row sends it", async () => {
    args = { head: "Levels of M", note: null, items: [{ fill: "/thinking low", name: "low", label: "", desc: "less", now: false }, { fill: "/thinking high", name: "high", label: "", desc: "more", now: true }] };
    const p = page();
    await p.type("/thinking ");
    expect([p.box().querySelector(".cmd-head")!.textContent, p.rows(), [...p.box().querySelectorAll(".cmd-opt")].map((o) => o.querySelector(".cmd-now")?.textContent ?? "")]).toEqual(["Levels of M", ["low", ">high"], ["", T("think.now")]]);
    expect(await p.key("Enter")).toBe(true);
    expect([p.ta.value, submits]).toEqual(["/thinking high", 1]);
    // (was tests/e2e.d/thinking.ts' 3.6h step) a model without levels: the note (why, the hint), the models that have them under their group; Tab fills "/model …"
    args = { head: "Levels of N", note: { text: "N has none", sub: "pick one", group: "With levels" }, items: [{ fill: "/model a/r", name: "/model", label: "R", desc: "Low · High", now: false }] };
    await p.type("/thinking ");
    expect([[...p.box().querySelectorAll(".cmd-head")].map((n) => n.textContent), p.box().querySelector(".cmd-note-text")!.textContent, p.rows(), p.box().querySelector(".cmd-level")!.textContent]).toEqual([["Levels of N", "With levels"], "N has nonepick one", [">/model"], "R"]);
    expect(await p.key("Tab")).toBe(true);
    expect([p.ta.value, submits]).toEqual(["/model a/r", 1]);
  });
});

describe("the submit (hook 100)", () => {
  test("a known name runs its runner with its argument and the session; done: the box and its draft empty; a refusal: an info notice, the text kept; a failure says why", async () => {
    const p = page();
    const seen: unknown[] = [];
    let answer: unknown = undefined;
    R.command("compact", (arg, sid) => { seen.push([arg, sid]); if (answer instanceof Error) throw answer; return answer; });
    p.ta.value = "/compact keep it short";
    expect(CMD.submitCommand({ value: "hello", full: "hello" })).toBe(false);
    await act(async () => { await CMD.submitCommand({ value: p.ta.value, full: p.ta.value }); });
    expect([seen, p.ta.value, dropped, pastes, cleared]).toEqual([[["keep it short", "1"]], "", ["1"], [["1", {}]], 1]); // (the notice line cleared: composer clearNotice)
    // (Stage 11.7f, was ui-paste's source count) switched away meanwhile: only that session's parked copy goes, its pastes too
    parked.set("1", "/compact x");
    act(() => { stores().session.setState({ sid: "2" }); });
    CMD.clearText("1", "/compact x");
    CMD.clearText("1", "/other");
    expect([dropped, pastes]).toEqual([["1", "1"], [["1", {}], ["1", {}]]]);
    act(() => { stores().session.setState({ sid: "1" }); });
    dropped.length = 0; pastes.length = 0;
    answer = () => "not now";
    p.ta.value = "/compact";
    await act(async () => { await CMD.submitCommand({ value: p.ta.value, full: p.ta.value }); });
    expect([p.ta.value, notices.at(-1)]).toEqual(["/compact", ["not now", "info"]]);
    answer = Object.assign(new Error("x"), { why: () => "too small" });
    await act(async () => { await CMD.submitCommand({ value: p.ta.value, full: p.ta.value }); });
    expect([p.ta.value, notices.at(-1)]).toEqual(["/compact", [T("cmd.failed", { name: "compact", error: "too small" }), undefined]]);
    expect(stores().composer.getState().sending).toBe(false);
    // (Stage 12.3h) a runner that says it was taken before it ends (/compact once the compaction runs): the box and its
    // draft empty then, while it still runs; words typed after that stay when it ends
    let end = () => {};
    R.command("reset", (arg, sid, accepted) => new Promise<void>((r) => { end = r; accepted!(); }));
    dropped.length = 0; pastes.length = 0;
    p.ta.value = "/reset";
    let ran!: Promise<void>;
    await act(async () => { ran = CMD.submitCommand({ value: "/reset", full: "/reset" }) as Promise<void>; await Promise.resolve(); });
    expect([p.ta.value, dropped, pastes, stores().composer.getState().sending]).toEqual(["", ["1"], [["1", {}]], true]);
    p.ta.value = "next words";
    await act(async () => { end(); await ran; });
    expect([p.ta.value, dropped, stores().composer.getState().sending]).toEqual(["next words", ["1"], false]);
  });

  test("while a message is on its way: /stop runs, the others say they wait", async () => {
    const p = page();
    let stops = 0;
    R.command("stop", () => { stops++; });
    R.command("compact", () => {});
    act(() => { stores().composer.setState({ sending: true }); });
    p.ta.value = "/compact";
    await act(async () => { await CMD.submitCommand({ value: "/compact", full: "/compact" }); });
    expect([notices.at(-1), p.ta.value]).toEqual([[T("cmd.busy", { name: "compact" }), "info"], "/compact"]);
    p.ta.value = "/stop";
    await act(async () => { await CMD.submitCommand({ value: "/stop", full: "/stop" }); });
    expect([stops, p.ta.value]).toEqual([1, ""]);
    expect(L().parseCommand("/usr/bin/x")).toBeNull();
  });
});
