// The log's basic item views as React (Stage 8.6e; web/features/transcript/items.tsx): a stored user message (its time,
// Edit / Resend, a long one folded), a note's parts, an answer (its markdown through fillMarkdown, Copy, Fork only when
// forkable, nothing while it streams), thinking and a tool card (open by status, a reader's toggle kept by key, Keep
// activity folded), a script's calls with the gap, a clipped output loaded in full, toolCard parts after each draw, a
// tool-call group (its line, open / folded, the cut and Show earlier, members keyed in its body), a type nobody
// registered drawn as a note. Replaces app.js fill* checks (tests/ui-item-types.test.ts fake-DOM ones; source pins moved
// in ui-groups, ui-diff, ui-providers, fork, ui-goals, resend, live-line, images, ui-memory-call, ui-viewer,
// transcript-stamps, ui-context, export, history). Chrome: tests/e2e.d/group-fold.ts, activity-fold.ts, render.ts, find.
// Stage 8.6f: the working row (its slot workingRow), a run failure, a PR watch card, an @agent call (more.tsx).
// Run: bun test tests/web-items.test.tsx
import { describe, expect, test } from "bun:test";
import { createElement, Profiler } from "react";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";
import { cssSelectors, cssValues } from "./helpers/css-rules.ts";
import { spriteSource } from "./helpers/source.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const W = await webEnv();
const { act, render, waitFor } = W;
const { KeyedRows } = await import("../web/features/transcript/rows.tsx");
const items = await import("../web/features/transcript/items.tsx");
const { itemView, NoteView } = items;
const folds = await import("../web/features/transcript/folds.ts");
const { stores } = await import("../web/core/store.ts");
// (Stage 12.1i) the feature cards that share the log's folds (the redraw test below)
const { ShellRow } = await import("../web/features/shell/Shell.tsx");
const { BgRow } = await import("../web/features/background/BgParts.tsx");
const { SaReportRow } = await import("../web/features/subagents/Cards.tsx");

const g = globalThis as any;
let fold = false;
const legacy: Record<string, unknown> = {
  copyText: async () => true,
  api: async (p: string) => ({ text: `full of ${p}`, truncated: false }),
  handlers: () => [],
};
setPage(legacy);
// (Stage 8.8r) Keep activity folded is the ui store's foldActivity
W.keep(() => stores().ui.setState({ foldActivity: fold }));

const views = (item: any) => itemView(item) ?? (item?.type === "mystery" ? NoteView : undefined);
function draw(items: [string, any][]) {
  const col = document.createElement("div");
  document.body.append(col);
  const rows = (list: [string, any][]) => list.map(([key, item]) => ({ key, item, sig: `en${JSON.stringify(item)}` }));
  const r = render(createElement(KeyedRows, { container: col, rows: rows(items), views }), { container: document.createElement("div") });
  return { col, again: (list: [string, any][]) => act(() => { r.rerender(createElement(KeyedRows, { container: col, rows: rows(list), views })); }), done: () => { r.unmount(); col.remove(); } };
}
const at = Date.UTC(2026, 0, 2, 3, 4);

describe("messages, notes and answers", () => {
  test("a stored user message: its bubble, Edit / Resend and its time; the node keeps __entryId / __text; a queued one is the same view", () => {
    act(() => { stores().session.setState({ sid: "1" }); });
    const d = draw([["u", { type: "user", text: "hi <b>", entryId: 3, at }]]);
    const u = d.col.firstElementChild as HTMLElement & Record<string, unknown>;
    expect([u.className, u.dataset.key, u.dataset.eid, u.dataset.itype, u.querySelector(".bubble")!.textContent, !!u.querySelector("b")]).toEqual(["msg-user", "u", "3", "user", "hi <b>", false]);
    expect([!!u.querySelector(".user-actions .msg-edit"), !!u.querySelector(".msg-resend[aria-haspopup=menu]"), !!u.querySelector(".user-actions time.msg-time"), u.__entryId, u.__text]).toEqual([true, true, true, 3, "hi <b>"]);
    expect(itemView({ type: "user", queued: true })).toBe(itemView({ type: "user" })); // (a queued one too, Stage 8.6l: tests/web-queue.test.tsx)
    expect(u.querySelector(".sched-mark")).toBeNull();
    // (Stage 11.7u, was ui-schedules' parsed names) a scheduled message: the mark (clock, sched.mark) before its bubble
    d.again([["u", { type: "user", text: "later", entryId: 3, at, scheduled: { id: "s1" } }]]);
    const m = d.col.querySelector(".msg-user > .sched-mark") as HTMLElement;
    expect([m.querySelector("use")!.getAttribute("href"), m.textContent, m.nextElementSibling!.className]).toEqual(["#i-clock", W.I18N.t("sched.mark"), "bubble"]);
    d.done();
  });

  test("(Stage 11.7f) a sent template shows what was typed, the expanded text folded under it; the node's __text is the typed one (was ui-commands' source checks)", () => {
    act(() => { stores().session.setState({ sid: "1" }); });
    const d = draw([["u", { type: "user", text: "the whole review prompt", entryId: 4, command: { kind: "template", name: "review", typed: "/review x" } }]]);
    const u = d.col.firstElementChild as HTMLElement & Record<string, unknown>;
    const b = u.querySelector(".bubble.cmd-msg")!, det = b.querySelector("details.cmd-expanded") as HTMLDetailsElement;
    expect([b.querySelector(".cmd-typed")!.textContent, det.open, det.querySelector("summary")!.textContent, det.querySelector(".cmd-expanded-text")!.textContent, u.__text])
      .toEqual(["/review x", false, W.I18N.t("cmd.expandedTemplate", { name: "review" }), "the whole review prompt", "/review x"]);
    // (Stage 12.7b, D659) the skills it expanded, all of them (a template's after its name)
    d.again([["s", { type: "user", text: "blocks", entryId: 5, command: { kind: "skill", name: "fix", typed: "/skill:fix go /skill:lint", skills: ["fix", "lint"] } }],
      ["t", { type: "user", text: "blocks", entryId: 6, command: { kind: "template", name: "review", typed: "/review /skill:lint", skills: ["lint"] } }]]);
    expect([...d.col.querySelectorAll(".cmd-expanded summary")].map((s) => s.textContent)).toEqual([
      W.I18N.t("cmd.expandedSkill", { name: "fix, lint" }), `${W.I18N.t("cmd.expandedTemplate", { name: "review" })} · ${W.I18N.t("cmd.expandedSkill", { name: "lint" })}`]);
    d.done();
  });

  test("a long message folds with Show more; opened, it stays open while its text is the same", () => {
    const text = Array.from({ length: 30 }, (_, i) => `line ${i}`).join("\n");
    const d = draw([["u", { type: "user", text, entryId: 1 }]]);
    const more = () => d.col.querySelector(".msg-more") as HTMLButtonElement;
    expect([d.col.querySelector(".bubble")!.className, more().getAttribute("aria-expanded")]).toEqual(["bubble long folded", "false"]);
    act(() => { more().click(); });
    expect([d.col.querySelector(".bubble")!.className, more().getAttribute("aria-expanded"), more().textContent]).toEqual(["bubble long", "true", W.I18N.t("chat.showLess")]);
    d.again([["u", { type: "user", text, entryId: 1, at }]]);
    expect(d.col.querySelector(".bubble")!.className).toBe("bubble long");
    d.done();
    // (Stage 11.7f, was ui-paste's source checks) folded, one that fits after all (its scroll height within its box) is
    // "fits": no fade, no Show more; a hidden one (0 high, above) is not decided
    const P = HTMLElement.prototype, was = ["clientHeight", "scrollHeight"].map((k) => [k, Object.getOwnPropertyDescriptor(P, k)] as const);
    Object.defineProperty(P, "clientHeight", { configurable: true, get: () => 100 });
    Object.defineProperty(P, "scrollHeight", { configurable: true, get: () => 101 });
    try {
      const f = draw([["u2", { type: "user", text, entryId: 2 }]]);
      expect(f.col.querySelector(".bubble")!.className).toBe("bubble long folded fits");
      f.done();
    } finally { for (const [k, dsc] of was) if (dsc) Object.defineProperty(P, k, dsc); else delete (P as any)[k]; }
  });

  test("notes: a server code in the UI language, the handoff, a folded summary in a focusable region, a Retry; the time as its title; an unknown type as a note", () => {
    const d = draw([
      ["a", { type: "note", code: "aborted", text: "x", at }],
      ["b", { type: "note", text: "Compacted", summary: "S <i>" }],
      ["c", { type: "note", text: "n", handoff: "H" }],
      ["d", { type: "note", text: "fail", retryable: true, entryId: 9 }],
      ["e", { type: "mystery", text: "plain", summary: "ignored" }],
      ["f", { type: "note", code: "goal_failed", params: { code: 1 }, text: "x", output: "OUT <b>" }],
    ]);
    const n = [...d.col.children] as HTMLElement[];
    expect([n[0]!.textContent, n[0]!.title !== ""]).toEqual([W.I18N.t("note.aborted"), true]);
    const box = n[1]!.querySelector("details.summary .summary-text") as HTMLElement;
    expect([box.textContent, box.tabIndex, box.getAttribute("role"), box.getAttribute("aria-label"), n[1]!.querySelector("details.summary > summary")!.textContent]).toEqual(["S <i>", 0, "region", W.I18N.t("note.compaction_summary"), W.I18N.t("note.compaction_summary")]);
    expect(n[2]!.querySelector(".handoff")!.textContent).toBe("H");
    expect([!!n[3]!.querySelector("button.note-retry"), (n[3] as any).__entryId]).toEqual([true, 9]);
    expect([n[4]!.className, n[4]!.textContent]).toEqual(["note", "plain"]);
    // (Stage 11.7u, was ui-goals' parsed names) a goal check's output folded like a summary, under the note's text
    const out = n[5]!.querySelector("details.summary .summary-text.check-output") as HTMLElement;
    expect([n[5]!.firstElementChild!.textContent, n[5]!.querySelector("details.summary > summary")!.textContent, out.textContent, out.getAttribute("aria-label"), out.tabIndex, !!out.querySelector("b")])
      .toEqual([W.I18N.t("note.goal_failed", { code: 1 }), W.I18N.t("note.goal_output"), "OUT <b>", W.I18N.t("note.goal_output"), 0, false]);
    d.done();
  });

  test("an answer: its markdown filled, Copy then Copied; Fork only when forkable; while it streams no actions", async () => {
    // (its markdown: web/features/rich fillMarkdown, tests/web-rich.test.tsx)
    const d = draw([["a", { type: "assistant", text: "**hi**", live: true }]]);
    expect([d.col.querySelector(".md strong")?.textContent, !!d.col.querySelector(".answer-actions"), d.col.firstElementChild!.className]).toEqual(["hi", false, "msg-assistant live"]);
    d.again([["a", { type: "assistant", text: "**hi** there", entryId: 4, at, forkable: false }]]);
    const para = d.col.querySelector(".md > p");
    expect([d.col.querySelector(".md")!.textContent, !!d.col.querySelector(".ans-copy"), !!d.col.querySelector(".ans-fork")]).toEqual(["hi there", true, false]);
    await act(async () => { (d.col.querySelector(".ans-copy") as HTMLButtonElement).click(); await Promise.resolve(); });
    expect(d.col.querySelector(".ans-copy span")!.textContent).toBe(W.I18N.t("code.copied"));
    d.again([["a", { type: "assistant", text: "**hi** there", entryId: 4, at, forkable: true }]]);
    expect([!!d.col.querySelector(".ans-fork[aria-haspopup=menu]"), d.col.querySelector(".md > p") === para]).toEqual([true, true]); // (the same text: not filled again)
    d.done();
  });
});

describe("folding cards", () => {
  test("a tool card stays folded in every state, its preview under the row (Stage 10.9x, D553); a reader's toggle is kept by key; Keep activity folded: no preview", () => {
    act(() => { stores().session.setState({ sid: "2" }); });
    fold = false; stores().ui.setState({ foldActivity: fold });
    const tool = (status: string, output = "out") => ({ type: "tool", id: "a", name: "bash", args: { command: "ls" }, status, output });
    const d = draw([["t:a", tool("running")]]);
    const card = () => d.col.firstElementChild as HTMLDetailsElement;
    const peek = (n: HTMLElement = card()) => { const s = n.querySelector(":scope > summary") as HTMLElement; return [s.dataset.peek ?? null, [...s.querySelectorAll(":scope > .tool-peek > .pk-line")].map((l) => l.textContent)]; };
    // running: folded (it no longer opens and folds again a moment later), its output under the row; the body has it all
    expect([card().tagName, card().open, card().dataset.status, card().querySelector("summary .target")!.textContent, card().querySelector(".term")!.textContent, peek()]).toEqual(["DETAILS", false, "running", "ls", "out", ["1", ["out"]]]); // (Stage 9.9d: the verb says it ran; no "$ ")
    expect(card().querySelector(".tool-peek")!.getAttribute("aria-hidden")).toBe("true");
    // the lines grow up to 3 and then follow the newest; done, the same 3 (the row's height never changes back)
    const seen: unknown[] = [];
    for (const out of ["a", "a\nb", "a\nb\nc\n", "a\nb\nc\nd"]) { d.again([["t:a", tool("running", out)]]); seen.push(peek()); }
    d.again([["t:a", tool("done", "a\nb\nc\nd\n\n")]]);
    seen.push(peek(), card().open);
    expect(seen).toEqual([["1", ["a"]], ["2", ["a", "b"]], ["3", ["a", "b", "c"]], ["3", ["b", "c", "d"]], ["3", ["b", "c", "d"]], false]);
    expect(card().querySelector(":scope > summary")!.hasAttribute("data-more")).toBe(true); // (a 4th line: the chevron stays)
    // the reader opens it: kept when it changes again (opened, the CSS shows the body instead of the preview)
    act(() => { card().open = true; card().dispatchEvent(new Event("toggle")); });
    expect(folds.cardChoice("t:a")).toBe(true);
    d.again([["t:a", { ...tool("done"), output: "more" }]]);
    expect([card().open, card().dataset.user]).toEqual([true, "1"]);
    // a failure folds too: its tail (a command's exit line is last); Keep activity folded: the one line, no preview
    const d2 = draw([["t:b", { ...tool("error", "x\ny\nz\n\n  \nCommand exited with code 1"), id: "b" }]]); // (blank lines left out)
    const b = () => d2.col.firstElementChild as HTMLDetailsElement;
    expect([b().open, peek(b())]).toEqual([false, ["3", ["y", "z", "Command exited with code 1"]]]);
    fold = true; stores().ui.setState({ foldActivity: fold });
    act(() => { folds.foldsChanged(); });
    expect([b().open, peek(b()), card().open]).toEqual([false, [null, []], true]);
    fold = false; stores().ui.setState({ foldActivity: fold });
    act(() => { folds.foldsChanged(); });
    expect(peek(b())[0]).toBe("3");
    d.done(); d2.done();
  });

  test("previews by tool (D553): none before any output; 3 lines or fewer whole, no chevron kept; a script's calls with '… N more'; read / write / edit one line unless failed; another tool's first lines", () => {
    act(() => { stores().session.setState({ sid: "2" }); });
    const tt = W.I18N.t;
    const calls = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i + 1, name: i % 2 ? "bash" : "read", target: `t${i}`, path: `t${i}`, status: i === n - 1 ? "running" : "ok" }));
    const d = draw([
      ["t:p", { type: "tool", id: "p", name: "bash", args: { command: "sleep 1" }, status: "running", output: "" }],
      ["t:q", { type: "tool", id: "q", name: "bash", args: { command: "ls" }, status: "done", output: "a\nb" }],
      ["t:s", { type: "tool", id: "s", name: "codemode", args: { code: "x" }, status: "running", calls: calls(5), output: "" }],
      ["t:s2", { type: "tool", id: "s2", name: "codemode", args: { code: "x" }, status: "done", calls: calls(2), output: "" }],
      ["t:s3", { type: "tool", id: "s3", name: "codemode", args: { code: "x" }, status: "done", output: "1\n2\n3\n4" }],
      ["t:r", { type: "tool", id: "r", name: "read", args: { path: "a.ts" }, status: "done", output: "l1\nl2\nl3\nl4" }],
      ["t:e", { type: "tool", id: "e", name: "edit", args: { path: "a.ts", oldText: "a", newText: "b" }, status: "error", output: "Could not find the text\nin a.ts" }],
      ["t:m", { type: "tool", id: "m", name: "mcp__x__q", args: {}, status: "done", output: `first\nsecond\nthird\nfourth\n${"w".repeat(900)}` }],
    ]);
    const [p, q, s, s2, s3, r, e, m] = [...d.col.children] as HTMLElement[];
    const sum = (n: HTMLElement) => n.querySelector(":scope > summary") as HTMLElement;
    const lines = (n: HTMLElement) => [...sum(n).querySelectorAll(":scope > .tool-peek > .pk-line")].map((l) => l.textContent);
    const look = (n: HTMLElement) => [sum(n).dataset.peek ?? null, sum(n).hasAttribute("data-more"), lines(n)];
    expect(look(p!)).toEqual([null, false, []]); // (no room held: a command with no output stays one line throughout)
    expect(look(q!)).toEqual(["2", false, ["a", "b"]]);
    // a script: "… 3 more" then its newest 2 calls, each one line (its status, verb and target; no path link)
    expect(look(s!)).toEqual(["3", true, [tt("tool.peekMore", { count: 3 }), "basht3", "readt4"]]);
    expect([[...s!.querySelectorAll(".pk-call")].map((c) => (c as HTMLElement).dataset.status), !!sum(s!).querySelector(".tool-peek [data-path]")]).toEqual([["ok", "running"], false]);
    expect(look(s2!)).toEqual(["2", true, ["readt0", "basht1"]]);
    expect(look(s3!)).toEqual(["3", true, ["2", "3", "4"]]);
    expect([look(r!), look(e!)]).toEqual([[null, false, []], ["2", false, ["Could not find the text", "in a.ts"]]]);
    // another tool's output comes at once: its first lines (a long line is cut; the CSS ends it at the row's edge)
    expect(look(m!)).toEqual(["3", true, ["first", "second", "third"]]);
    // the preview's room: padding per line on a folded row's summary, the lines one 18px mono line each, cut at the edge
    expect([1, 2, 3].map((n) => cssValues(null, `.tool.tr:not([open]) > summary[data-peek="${n}"]`, "padding-bottom"))).toEqual([["calc(5px + 1 * 18px)"], ["calc(5px + 2 * 18px)"], ["calc(5px + 3 * 18px)"]]);
    expect([cssValues(null, ".pk-line", "height"), cssValues(null, ".pk-line", "white-space"), cssValues(null, ".pk-line", "text-overflow"), cssValues(null, ".tool-peek", "display")]).toEqual([["18px"], ["pre"], ["ellipsis"], ["none"]]);
    d.done();
  });

  test("a tool call is a row: verb, target, result — no .tool card", async () => {
    // (Stage 9.9d, D467; design 9.8 F17, sheet s4 Trace; Stage 12.1t, D620: the tool's own name in every language), the target (a path or a command in mono, a
    // tool's arguments as text), the result in a word; no status or tool icons; the chevron last
    act(() => { stores().session.setState({ sid: "2" }); });
    const d = draw([
      ["t:e", { type: "tool", id: "e", name: "edit", args: { path: "src/a.ts", oldText: "a\nb", newText: "a\nc\nd" }, status: "done", output: "ok" }],
      ["t:b", { type: "tool", id: "b", name: "bash", args: { command: "bun test" }, status: "error", output: "2 fail" }],
      ["t:r", { type: "tool", id: "r", name: "bash", args: { command: "bun run lint" }, status: "running", output: "" }],
      ["t:w", { type: "tool", id: "w", name: "web_search", args: { query: "zod" }, status: "done", output: "x" }],
    ]);
    const [e, b, r, w] = [...d.col.children] as HTMLElement[];
    const row = (n: HTMLElement) => [...n.querySelector(":scope > summary")!.children].map((c) => `${c.tagName.toLowerCase()}.${[...c.classList].join(".")}:${c.textContent}`);
    const tt = W.I18N.t;
    expect([e!.className, row(e!)]).toEqual(["tool tr", ["span.verb:edit", "code.target:src/a.ts", "span.r.num.count:+2 −1", "svg.i.chev:"]]);
    expect(row(b!)).toEqual(["span.verb:bash", "code.target:bun test", `span.r.badge.bad.st-fail:${tt("tool.badge.error")}`, "svg.i.chev:", "span.tool-peek:2 fail"]);
    expect([r!.className, row(r!)]).toEqual(["tool tr live", ["span.verb:bash", "code.target:bun run lint", `span.r:${tt("trace.running")}`, "svg.i.chev:"]]);
    // (Stage 10.1c, review R100 small 15) a running one without output yet: no "(running…)" box under its head (the
    // head says it), and its state word is not the verb again ("실행 … 실행 중")
    expect([[...r!.querySelectorAll("pre.term")].every((p) => (p as HTMLElement).hidden), tt("trace.running", {}) !== "" && r!.querySelector(".verb")!.textContent !== tt("trace.running")]).toEqual([true, true]);
    expect(row(w!)).toEqual(["span.verb:web_search", 'span.target.plain:{"query":"zod"}', "svg.i.chev:", "span.tool-peek:x"]);
    // Korean: the same names (no 고침 / 실행); the state word still translated
    await act(async () => { W.I18N.setLocale("ko", { persist: false }); });
    expect([e, b, r, w].map((n) => n!.querySelector(".verb")!.textContent)).toEqual(["edit", "bash", "bash", "web_search"]);
    // (Stage 12.9z) ko's one word for running, a tool's too (the verb is the tool's name, so no "실행 … 실행 중")
    expect(r!.querySelector("summary > span.r")!.textContent).toBe("실행 중");
    await act(async () => { W.I18N.setLocale("en", { persist: false }); });
    // no card: the row has no frame, face or radius of its own; a failure is its word, not a red frame
    for (const p of ["border", "border-width", "border-style", "background", "background-color", "border-radius", "box-shadow"]) expect([p, cssValues(null, ".tool", p)]).toEqual([p, []]);
    expect(cssValues(null, ".tool summary .r.bad", "color")).toEqual(["var(--danger)"]);
    // (review R98) reduced motion: every running spinner of the log stops (each running rule has its own override)
    const RM = "(prefers-reduced-motion: reduce)";
    const spins = (m: string | null) => [".tool[data-status=running] .st", ".tool-group[data-live=\"1\"] .tool-group-head .st", ".call[data-status=running] .cst"].map((s) => [s, cssValues(m, s, "animation").length ? cssValues(m, s, "animation") : cssValues(m, s.replace(/=(\w+)\]/, '="$1"]'), "animation")]);
    expect(spins(RM).map(([s, v]) => [s, (v as string[]).at(-1)])).toEqual(spins(null).map(([s]) => [s, "none"]));
    d.done();
    // (Stage 13.0b) the working row right under a running tool says it ("Working… 0s"): the tool's word is for a screen
    // reader only there; no working row right under it saying so — the session not streaming, compacting or retrying,
    // a subagent's rows (liveShown(state)), another item between — the word shows
    const { liveShown } = await import("../web/features/transcript/shown.ts");
    const run = { type: "tool", id: "r", name: "bash", args: { command: "sleep 120" }, status: "running", output: "" };
    const st = { busy: true, items: [{ type: "user", text: "go" }, run] };
    const shown = (s: any, w?: Record<string, unknown>) => liveShown(s, w).items.map((x: any) => (x.type === "tool" ? `tool${x.liveBelow ? " below" : ""}` : x.type));
    expect([shown(st, { active: true }), shown({ ...st, busy: false }, { active: true }), shown(st), shown(st, { active: true, compacting: true }), shown(st, { active: true, retry: { at: 1 } }),
      shown({ ...st, items: [run, { type: "assistant", text: "so" }] }, { active: true }), shown({ ...st, items: [{ ...run, status: "done" }] }, { active: true })])
      .toEqual([["user", "tool below", "working"], ["user", "tool"], ["user", "tool", "working"], ["user", "tool", "working"], ["user", "tool", "working"], ["tool", "assistant", "working"], ["tool", "working"]]);
    // (Stage 13.0c) two at work at once: both words show (the lower one alone without its word looked stopped), in a tool
    // group too (two calls in a row are one); one ended: the one left hides its word again when the row is right under it
    const pair = (a: string, b: string) => liveShown({ busy: true, items: [{ ...run, status: a }, { ...run, id: "r2", status: b }] }, { active: true })
      .items.map((x: any) => (x.type === "group" ? x.members.map((m: any) => `${m.status}${m.liveBelow ? " below" : ""}`) : x.type));
    expect(pair("running", "running")).toEqual([["running", "running"], "working"]);
    expect([pair("done", "running"), pair("running", "done")]).toEqual([[["done", "running below"], "working"], [["running", "done"], "working"]]);
    const v = liveShown(st, { active: true });
    const d3 = draw(v.items.map((x: any, i: number): [string, any] => [v.keys[i]!, x]).filter(([, x]) => x.type === "tool"));
    const sr = d3.col.querySelector("summary > span.r")!;
    expect([sr.className, sr.textContent, cssValues(null, ".tool summary .r.r-sr", "position"), cssValues(null, ".tool summary .r.r-sr", "clip-path")]).toEqual(["r r-sr", tt("trace.running"), ["absolute"], ["inset(50%)"]]);
    d3.done();
  });

  test("reasoning says how long it thought; the message, answer and code block v2; action rows hover-only on a pointer, always on touch (Q6)", async () => {
    // (Stage 9.9d, D467; sheet s4 Reasoning, Message, CodeBlock) the seconds as this page saw it stream (none for a stored one)
    act(() => { stores().session.setState({ sid: "9" }); });
    const { thoughtSecs } = items;
    expect([thoughtSecs("k", true, 1000), thoughtSecs("k", true, 5000), thoughtSecs("k", false, 12_400), thoughtSecs("k", false, 99_000), thoughtSecs("other", false, 1)]).toEqual([undefined, undefined, 11, 11, undefined]);
    // (Stage 12.1t, D620) "Thinking…", "Thinking · Ns", "Thinking" in every language (here Korean); the seconds read out
    await act(async () => { W.I18N.setLocale("ko", { persist: false }); });
    const d = draw([["th", { type: "thinking", text: "hm", open: true, live: true }]]);
    const label = () => d.col.querySelector(".reasoning > summary span")!.textContent;
    expect(label()).toBe("Thinking…");
    d.again([["th", { type: "thinking", text: "hm.", open: false, live: true }]]);
    expect([label(), d.col.querySelector(".reasoning > summary")!.getAttribute("aria-label")]).toEqual(["Thinking · 1s", "Thinking 1 second"]);
    const d2 = draw([["th2", { type: "thinking", text: "old", entryId: 5 }]]);
    expect([d2.col.querySelector(".reasoning > summary span")!.textContent, d2.col.querySelector(".reasoning > summary")!.hasAttribute("aria-label")]).toEqual(["Thinking", false]);
    d.done(); d2.done();
    await act(async () => { W.I18N.setLocale("en", { persist: false }); });
    // the person's words on --bubble with no frame; the answer as prose; a code block a face without a frame; the
    // reasoning's text under a 1px guide line, not a side band
    expect([cssValues(null, ".bubble", "background"), cssValues(null, ".bubble", "border"), cssValues(null, ".msg-assistant > .md", "line-height")]).toEqual([["var(--bubble)"], [], ["var(--lh-copy)"]]);
    expect([cssValues(null, ".codeblock", "border"), cssValues(null, ".codeblock", "background"), cssValues(null, ".cb-head", "border-bottom")]).toEqual([["0px"], ["var(--code-bg)"], []]);
    expect([cssValues(null, ".reasoning-text", "box-shadow"), cssValues(null, ".reasoning-text", "border-left")]).toEqual([["inset 1px 0 0 var(--border)"], []]);
    // Q6: hidden until hovered only where a pointer hovers; no top-level rule hides them (a touch screen always shows them)
    for (const s of [".answer-actions", ".user-actions"]) expect([s, cssValues(null, s, "opacity"), cssValues("(hover: hover)", s, "opacity")]).toEqual([s, [], ["0"]]);
  });

  test("a clipped output loads in full on its button (and by its __load, as find does); a path is marked for the viewer; toolCard parts after each draw", async () => {
    // a vanilla toolCard handler (the hub's): called with the card, the item and its body after each draw of a new item
    const seen: string[] = [];
    legacy.handlers = (name: string) => (name === "toolCard" ? [{ order: 63, fn: (n: HTMLElement, it: any, body: HTMLElement) => { seen.push(`${n.tagName}:${it.status}:${body.className}`); } }] : []);
    act(() => { stores().session.setState({ sid: "2" }); });
    const item = { type: "tool", id: "c", name: "read", args: { path: "src/a.ts" }, status: "done", output: "tail", truncated: true, resultEntryId: 12 };
    const d = draw([["t:c", item]]);
    const b = d.col.querySelector(".tool-full") as HTMLButtonElement & { __load?: () => Promise<void> };
    const target = d.col.querySelector("code.target") as HTMLElement;
    expect([target.getAttribute("data-path"), b.dataset.entry, typeof b.__load]).toEqual(["src/a.ts", "12", "function"]);
    expect([target.getAttribute("role"), target.tabIndex, target.title]).toEqual(["button", 0, W.I18N.t("viewer.open", { path: "src/a.ts" })]); // (a button to the keyboard)
    await act(async () => { await b.__load!(); });
    expect([d.col.querySelector(".term")!.textContent, !!d.col.querySelector(".tool-full")]).toEqual(["full of /api/sessions/2/entry/12", false]);
    expect(seen[0]).toBe("DETAILS:done:tool-body");
    // (Stage 13.0k) the masking switch changed: the state's text again, and the button; pressed, asked again; an answer
    // on its way as it changed (masked as before) is never shown: asked for again
    const { maskingChanged } = await import("../web/features/transcript/earlier.ts");
    const was = legacy.api, had = legacy.refreshSessions, term = () => [d.col.querySelector(".term")!.textContent, !!d.col.querySelector(".tool-full")];
    legacy.refreshSessions = async () => {};
    try {
      act(() => { maskingChanged(); });
      expect(term()).toEqual(["tail", true]);
      const waits: ((v: unknown) => void)[] = [];
      legacy.api = () => new Promise((r) => { waits.push(r); });
      const load = (d.col.querySelector(".tool-full") as typeof b).__load!();
      act(() => { maskingChanged(); });
      await act(async () => { waits[0]!({ text: "as before the switch" }); await new Promise((r) => setTimeout(r, 0)); });
      expect([...term(), waits.length]).toEqual(["tail", true, 2]);
      await act(async () => { waits[1]!({ text: "as now" }); await load; });
      expect(term()).toEqual(["as now", false]);
    } finally { legacy.api = was; legacy.refreshSessions = had; }
    legacy.handlers = () => [];
    d.done();
    // (restored 11.7i: J3 left this weak) a path with a line break, or another tool's path, is not marked
    const d2 = draw([["t:n", { ...item, id: "n", args: { path: "src/a.ts\nb" }, truncated: false }], ["t:b", { ...item, id: "b", name: "bash", args: { path: "src/a.ts", command: "ls" }, truncated: false }]]);
    expect([d2.col.querySelectorAll("details.tool").length, d2.col.querySelectorAll("[data-path]").length]).toEqual([2, 0]);
    d2.done();
  });

  test("(Stage 11.7f) an edit's card: its arguments' hunk, drawn again with the real diff (its line numbers) once it comes (was ui-diff's source checks)", async () => {
    const { generateDiffString } = await import("../node_modules/@earendil-works/pi-durable/dist/tools/edit-diff.js");
    const old = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join("\n"), neu = old.replace("line 20\n", "line twenty\n");
    const item = { type: "tool", id: "e", name: "edit", args: { path: "a.ts", oldText: "line 20", newText: "line twenty" }, status: "done", output: "ok" };
    const d = draw([["t:e", item]]);
    const rows = () => [...d.col.querySelectorAll(".diff .ln")].map((n) => [n.className, [...n.querySelectorAll(".no")].map((x) => x.textContent).join("|")]);
    const before = rows();
    d.again([["t:e", { ...item, diff: generateDiffString(old, neu).diff }]]);
    expect([before, rows().filter(([c]) => c !== "ln ctx"), rows().length]).toEqual([[["ln del", ""], ["ln add", ""]], [["ln del", "20|"], ["ln add", "|20"]], 10]);
    d.done();
  });

  test("(RV6 #2) cut arguments: no hunk and no count from them, the cut text and Show full; loaded whole, the write's hunk", async () => {
    act(() => { stores().session.setState({ sid: "2" }); });
    const was = legacy.api;
    const asked: string[] = [];
    legacy.api = async (p: string) => { asked.push(p); return { entryId: 7, args: { path: "a.ts", content: "one\ntwo\nthree\n" } }; };
    try {
      const item = { type: "tool", id: "w/1", name: "write", args: { path: "a.ts", content: "one\ntw…" }, argsClipped: true, status: "done", output: "ok", entryId: 7 };
      const d = draw([["t:w", item]]);
      const b = d.col.querySelector(".tool-full-args") as HTMLButtonElement;
      expect([!!d.col.querySelector(".diff"), d.col.querySelector("pre.args")!.textContent!.includes("tw…"), !!d.col.querySelector(".count"), b.textContent]).toEqual([false, true, false, W.I18N.t("tool.showFull")]);
      await act(async () => { b.click(); await Promise.resolve(); });
      await waitFor(() => { expect(d.col.querySelectorAll(".diff .ln.add").length).toBe(3); });
      expect([asked, !!d.col.querySelector(".tool-full-args"), !!d.col.querySelector("pre.args")]).toEqual([["/api/sessions/2/entry/7?call=w%2F1"], false, false]);
      // (Stage 13.0k) the masking switch changed: the cut arguments again
      const { maskingChanged } = await import("../web/features/transcript/earlier.ts"), had = legacy.refreshSessions;
      legacy.refreshSessions = async () => {};
      act(() => { maskingChanged(); });
      legacy.refreshSessions = had;
      expect([!!d.col.querySelector(".tool-full-args"), d.col.querySelector("pre.args")?.textContent?.includes("tw…")]).toEqual([true, true]);
      // whole arguments (no argsClipped): the hunk and the count as before
      d.done();
      const e = draw([["t:x", { ...item, id: "x", args: { path: "a.ts", content: "x\ny\n" }, argsClipped: undefined }]]);
      expect([e.col.querySelectorAll(".diff .ln.add").length, e.col.querySelector(".count")!.textContent, !!e.col.querySelector(".tool-full-args")]).toEqual([2, "+2", false]);
      e.done();
    } finally { legacy.api = was; }
  });

  test("a script card: its calls in rows, the gap after the server's first 50, an error folded behind its first line", () => {
    const calls = Array.from({ length: 52 }, (_, i) => ({ id: i + 1, name: i === 2 ? "bash" : "read", target: `f${i}`, path: `f${i}`, line: i === 0 ? 12 : i === 1 ? 1 : undefined, status: i === 51 ? "error" : "ok", error: i === 51 ? "bad\nmore" : undefined }));
    const d = draw([["t:s", { type: "tool", id: "s", name: "codemode", args: { code: "await read('x')" }, status: "done", calls, callsDropped: 9, output: "" }]]);
    const lis = [...d.col.querySelectorAll("ol.calls > li")];
    expect([lis.length, lis[50]!.className, lis[50]!.textContent, d.col.querySelector(".codeblock.script") !== null || d.col.querySelector(".tool-body > div")!.className.includes("codeblock")]).toEqual([53, "calls-more", W.I18N.t("tool.callsDropped", { count: 9 }), true]);
    expect([lis[52]!.querySelector("details.call-err summary")!.textContent, lis[52]!.dataset.status]).toEqual(["bad", "error"]);
    // (restored 11.7i: was ui-viewer's text check) a read / write / edit call opens its whole path, at a read's line past
    // the first (codemode.ts callPath); another tool's path is not marked
    expect(lis.slice(0, 3).map((li) => li.querySelector("[data-path]")?.getAttribute("data-path") ?? null)).toEqual(["f0:12", "f1", null]);
    d.done();
  });

  test("a group: its line with the failed count, open in the newest turn, a click keeps the choice; a long one draws its newest 24 with Show earlier", () => {
    act(() => { stores().session.setState({ sid: "3" }); });
    const member = (i: number, status = "done") => ({ type: "tool", id: `m${i}`, name: "bash", args: { command: `c${i}` }, status });
    const group = (n: number, recent: boolean) => ({ type: "group", members: Array.from({ length: n }, (_, i) => member(i, i === 0 ? "error" : i === 1 ? "interrupted" : "done")), memberKeys: Array.from({ length: n }, (_, i) => `t:m${i}`), live: false, recent });
    const d = draw([["g:t:m0", group(3, true)]]);
    const gEl = () => d.col.firstElementChild as HTMLElement & { __item?: unknown };
    expect(gEl().querySelector(".badge.st-q")!.textContent).toBe(W.I18N.t("toolGroup.interrupted", { count: 1 })); // (Stage 11.7f: was ui-groups' source check)
    expect([gEl().className, gEl().querySelector(".badge.st-fail")!.textContent, [...gEl().querySelectorAll(".tool-group-body > details.tool")].map((c) => (c as HTMLElement).dataset.key), !!gEl().__item]).toEqual(["tool-group open", W.I18N.t("toolGroup.failed", { count: 1 }), ["t:m0", "t:m1", "t:m2"], true]);
    act(() => { (gEl().querySelector(".tool-group-head") as HTMLButtonElement).click(); });
    expect([gEl().className, gEl().querySelector(".tool-group-head")!.getAttribute("aria-expanded"), (gEl().querySelector(".tool-group-body") as HTMLElement).hidden]).toEqual(["tool-group", "false", true]);
    d.again([["g:t:m0", group(30, true)]]);
    expect(gEl().className).toBe("tool-group"); // (the choice holds)
    act(() => { (gEl().querySelector(".tool-group-head") as HTMLButtonElement).click(); });
    const earlier = gEl().querySelector(".tool-group-earlier") as HTMLButtonElement;
    expect([gEl().querySelectorAll(".tool-group-body > *").length, earlier.hidden, earlier.textContent]).toEqual([24, false, W.I18N.t("toolGroup.earlier", { count: 6 })]);
    act(() => { earlier.click(); });
    expect([gEl().querySelectorAll(".tool-group-body > *").length, earlier.hidden, folds.groupWholeHas(folds.foldKey("g:t:m0"))]).toEqual([30, true, true]);
    d.done();
  });

  test("(Stage 12.1d, W1) a fold redraws its own row only: of 200 rows, a card, a group's line, a member card, a long message, Show earlier; Keep activity folded redraws them all", () => {
    act(() => { stores().session.setState({ sid: "4" }); });
    fold = false; stores().ui.setState({ foldActivity: fold });
    // each row's view in a Profiler named by its key: what it rendered in a commit, the row itself or a member inside it
    const drawn = new Set<string>();
    const wrapped = new Map<unknown, unknown>();
    // (Stage 12.1i) the feature cards in the log too: a shell card, a background task's, the parent's reports
    const featureViews: Record<string, unknown> = { shell: ShellRow, background: BgRow, "subagent-report": SaReportRow };
    const profiled = (item: any) => {
      const V = (featureViews[item.type] ?? itemView(item)) as any;
      if (!V) return undefined;
      if (!wrapped.has(V)) wrapped.set(V, (p: any) => createElement(Profiler, { id: p.rowKey, onRender: (id: string) => drawn.add(id) }, createElement(V, p)));
      return wrapped.get(V) as any;
    };
    const text = Array.from({ length: 30 }, (_, i) => `line ${i}`).join("\n");
    const member = (i: number) => ({ type: "tool", id: `m${i}`, name: "bash", args: { command: `c${i}` }, status: "done", output: "o" });
    const list: [string, any][] = Array.from({ length: 200 }, (_, i): [string, any] => {
      if (i === 0) return ["g", { type: "group", members: Array.from({ length: 30 }, (_, j) => member(j)), memberKeys: Array.from({ length: 30 }, (_, j) => `t:m${j}`), live: false, recent: true }];
      if (i % 4 === 1) return [`u${i}`, { type: "user", text, entryId: i }];
      if (i % 4 === 2) return [`th${i}`, { type: "thinking", text: "hm" }];
      if (i === 15) return ["sh15", { type: "shell", entryId: i, command: "echo hi", context: true, status: "done", code: 0, output: "hi\n", ms: 5, at }];
      if (i === 19) return ["bg19", { type: "background", entryId: i, command: "sleep 1", status: "done", code: 0 }];
      if (i === 23) return ["sa23", { type: "subagent-report", entryId: i, reports: [{ name: "a", status: "answered" }], text: "[subagent a answered] ok" }];
      return [`t${i}`, { type: "tool", id: `x${i}`, name: "bash", args: { command: `ls ${i}` }, status: "done", output: "out" }];
    });
    const col = document.createElement("div");
    document.body.append(col);
    const r = render(createElement(KeyedRows, { container: col, rows: list.map(([key, item]) => ({ key, item, sig: `en${JSON.stringify(item)}` })), views: profiled }), { container: document.createElement("div") });
    const row = (k: string) => col.querySelector(`[data-key="${k}"]`) as HTMLElement;
    expect(drawn.size).toBe(200);
    const after = (go: () => void) => { drawn.clear(); act(go); return [...drawn].sort(); };
    const toggle = (d: HTMLDetailsElement) => { d.open = !d.open; d.dispatchEvent(new Event("toggle")); };
    // (the old code: every row selected the one revision — 200 rows drawn for each)
    expect(after(() => toggle(row("t7") as HTMLDetailsElement))).toEqual(["t7"]);
    expect([(row("t7") as HTMLDetailsElement).open, row("t7").dataset.user, folds.cardChoice("t7")]).toEqual([true, "1", true]);
    expect(after(() => toggle(row("th6") as HTMLDetailsElement))).toEqual(["th6"]);
    // the feature cards: each redraws on its own fold alone (the old code: on any row's, with t7 above)
    for (const k of ["sh15", "bg19", "sa23"]) {
      const d = row(k) as HTMLDetailsElement, was = d.open;
      expect(after(() => toggle(d))).toEqual([k]);
      expect([d.open, d.dataset.user, folds.cardChoice(k)]).toEqual([!was, "1", !was]);
    }
    expect(after(() => (row("g").querySelector(".tool-group-head") as HTMLButtonElement).click())).toEqual(["g"]);
    expect(row("g").className).toBe("tool-group");
    expect(after(() => (row("g").querySelector(".tool-group-head") as HTMLButtonElement).click())).toEqual(["g"]);
    expect(after(() => toggle(row("g").querySelector('[data-key="t:m20"]') as HTMLDetailsElement))).toEqual(["g"]); // (its member card, inside the group's row)
    expect(after(() => (row("g").querySelector(".tool-group-earlier") as HTMLButtonElement).click())).toEqual(["g"]);
    expect(row("g").querySelectorAll(".tool-group-body > *").length).toBe(30);
    expect(after(() => (row("u5").querySelector(".msg-more") as HTMLButtonElement).click())).toEqual(["u5"]);
    expect(row("u5").querySelector(".msg-more")!.getAttribute("aria-expanded")).toBe("true");
    // the vanilla page's write by the full key (find, the context panel): that group alone
    expect(after(() => folds.setGroupChoiceByKey(folds.foldKey("g"), false))).toEqual(["g"]);
    // Keep activity folded: every row reads it
    fold = true; stores().ui.setState({ foldActivity: fold });
    expect(after(() => folds.foldsChanged()).length).toBe(200);
    expect([(row("t7") as HTMLDetailsElement).open, (row("t11") as HTMLDetailsElement).open]).toEqual([true, false]);
    fold = false; stores().ui.setState({ foldActivity: fold });
    act(() => { folds.foldsChanged(); });
    r.unmount(); col.remove();
  });
});

describe("the working row and the smaller rows (Stage 8.6f, more.tsx)", () => {
  test("the working row: what it does for screen readers, the seconds hidden from them, a feature's line in its slot", () => {
    const slots = require("../web/core/slots.ts");
    slots.contribute("workingRow", { order: 62, id: "probe", Component: () => <div className="live-limit">wait</div> });
    act(() => { stores().session.setState({ sid: "4", liveNow: { startedAt: Date.now() - 5000 }, liveActive: false, compacting: false }); });
    const d = draw([["working", { type: "working", compacting: false, active: false, retry: null, startedAt: 1 }]]);
    const row = d.col.firstElementChild as HTMLElement;
    const st = row.querySelector(".shimmer")!;
    expect([row.className, row.dataset.key, st.getAttribute("role"), st.textContent, row.querySelector(".live-time")!.getAttribute("aria-hidden"), row.querySelector(":scope > .live-limit")!.textContent]).toEqual(["thinking live", "working", "status", "Thinking…", "true", "wait"]); // (D620: in every language)
    expect(row.querySelector(".live-wait")!.getAttribute("aria-hidden")).toBe("true"); // (the countdown too: Stage 11.7g, was tests/live-line.test.ts)
    d.done();
    slots.resetSlots();
  });

  test("the working row: the run's newest answer's speed, its words in the title; hidden without one", () => {
    const sp = { ttftMs: 1000, tokensPerSec: 20, output: 9 }, v = W.lib.speedView(sp);
    act(() => { stores().session.setState({ sid: "5", liveNow: { startedAt: Date.now(), speed: sp }, liveActive: true, compacting: false }); });
    const d = draw([["working", { type: "working", compacting: false, active: true, retry: null, startedAt: 1 }]]);
    const el = () => (d.col.firstElementChild as HTMLElement).querySelector(".live-speed") as HTMLElement;
    expect([el().hidden, el().textContent, el().title, !!v.text]).toEqual([false, v.text, v.title, true]);
    act(() => { stores().session.setState({ liveNow: { startedAt: Date.now() } }); });
    expect([el().hidden, el().textContent]).toEqual([true, ""]);
    d.done();
  });

  test("(Stage 11.0g, D557) a backoff with its start: a quiet bar of the wait that has passed, its words in the title; without a start, the seconds left alone", () => {
    const t0 = Date.now();
    // the backoff began 5 s ago, is due in 7 s (12 s): a tab that joined mid-backoff
    act(() => { stores().session.setState({ sid: "6", liveNow: { start: t0 - 5000, retry: { from: t0 - 5000, at: t0 + 7000, attempt: 2, what: "generation", error: "busy" } }, liveActive: false, compacting: false }); });
    const d = draw([["working", { type: "working", compacting: false, active: false, retry: null, startedAt: 1 }]]);
    const row = d.col.firstElementChild as HTMLElement;
    const wait = row.querySelector(".live-wait") as HTMLElement, bar = row.querySelector(".live-wait-bar") as HTMLElement;
    expect([wait.hidden, wait.getAttribute("title"), bar?.getAttribute("aria-hidden")]).toEqual([false, W.I18N.t("live.retryWaited", { waited: 5, total: 12 }), "true"]);
    const pct = Number(bar.querySelector("rect")!.getAttribute("width")); // (an SVG attribute, no style: Stage 11.7y)
    expect(pct).toBeGreaterThan(49.9); expect(pct).toBeLessThan(51); // where it will be a second later: 6/12
    expect([bar.tagName.toLowerCase(), bar.getAttribute("viewBox"), bar.hasAttribute("style"), bar.querySelector("rect")!.hasAttribute("style")]).toEqual(["svg", "0 0 100 1", false, false]);
    d.done();
    // Pi 1.8.0's backoff (no `from`): the row as before — no bar, no title
    act(() => { stores().session.setState({ sid: "7", liveNow: { start: t0, retry: { at: t0 + 7000, attempt: 2, what: "generation", error: "busy" } } }); });
    const e = draw([["working", { type: "working", compacting: false, active: false, retry: null, startedAt: 1 }]]);
    const w2 = (e.col.firstElementChild as HTMLElement).querySelector(".live-wait") as HTMLElement;
    expect([w2.hidden, w2.hasAttribute("title"), !!w2.querySelector(".live-wait-bar"), w2.textContent]).toEqual([false, false, false, W.I18N.t("live.retryIn", { seconds: 7 })]);
    e.done();
  });

  test("(Stage 11.0h) a backoff that arrives between the shared clock's ticks: read the clock afresh (left ≤ whole, from 0), the bar fills by its end, a new backoff a new bar", () => {
    const { setClock } = require("../web/core/tick.ts");
    let T = Date.UTC(2026, 0, 2, 3, 4);
    act(() => { setClock(() => T); stores().session.setState({ sid: "8", liveNow: { start: T }, liveActive: false, compacting: false }); });
    const d = draw([["working", { type: "working", compacting: false, active: false, retry: null, startedAt: 1 }]]);
    const row = d.col.firstElementChild as HTMLElement;
    const look = () => {
      const w = row.querySelector(".live-wait") as HTMLElement, fill = w.querySelector(".live-wait-bar > rect");
      // (Stage 11.7y) the rect's width attribute: where the bar will be a second later (its 1 s transition's end)
      return { w, fill, text: w.textContent, title: w.getAttribute("title"), anim: fill ? fill.getAttribute("width") : null };
    };
    const retry = (from: number, at: number) => act(() => { stores().session.setState({ liveNow: { start: T - 60_000, retry: { from, at, attempt: 3, what: "generation", error: "busy" } } }); });
    // 0.8 s after the shared tick read the clock, an 8 s backoff begins: 8 s left of 8, none passed, the bar from 0 to the end
    T += 800;
    const from = T, end = T + 8000;
    retry(from, end);
    const a = look();
    expect([a.text, a.title, a.anim]).toEqual([W.I18N.t("live.retryIn", { seconds: 8 }), W.I18N.t("live.retryWaited", { waited: 0, total: 8 }), "12.5"]);
    // its state again 7.6 s in (no tick between): 1 s left, 7 passed; the same bar, full at the end
    T = from + 7600;
    retry(from, end);
    const b = look();
    expect([b.text, b.title, b.fill === a.fill, b.anim]).toEqual([W.I18N.t("live.retryIn", { seconds: 1 }), W.I18N.t("live.retryWaited", { waited: 7, total: 8 }), true, "100"]);
    // a span not a whole number of seconds: the seconds left never more than the whole
    T = from + 8100;
    retry(T, T + 8400);
    expect([look().text, look().title]).toEqual([W.I18N.t("live.retryIn", { seconds: 8 }), W.I18N.t("live.retryWaited", { waited: 0, total: 8 })]);
    // the next backoff (16 s), seen 0.1 s after it began: a new bar (no shrinking from the last one's width), a second
    // ahead of the time passed
    const prev = look().fill;
    T = from + 9000;
    retry(T - 100, T - 100 + 16_000);
    const c = look();
    expect([c.fill === prev, c.title, c.anim]).toEqual([false, W.I18N.t("live.retryWaited", { waited: 0, total: 16 }), "6.875"]);
    // a 1 s linear width transition (not backwards: a new backoff is a new bar), none with reduced motion; a quiet fill
    expect([cssValues(null, ".thinking .live-wait-bar > rect", "transition"), cssValues("(prefers-reduced-motion: reduce)", ".thinking .live-wait-bar > rect", "transition"), cssValues(null, ".thinking .live-wait-bar > rect", "fill")]).toEqual([["width 1s linear"], ["none"], ["var(--fg-subtle)"]]);
    // reduced motion: the width of the whole seconds passed (no second ahead)
    const mm = globalThis.matchMedia;
    try {
      (globalThis as any).matchMedia = (q: string) => ({ matches: q === "(prefers-reduced-motion: reduce)" });
      T += 1000;
      retry(T - 2000, T + 6000);
      expect(look().anim).toEqual("25");
    } finally { (globalThis as any).matchMedia = mm; }
    d.done();
    act(() => { setClock(null); });
  });

  test("a run failure: its reason and detail as text, Continue posts once; a PR watch's card; an @agent call", async () => {
    act(() => { stores().session.setState({ sid: "5" }); });
    const posted: [string, string | undefined, any][] = [];
    (await import("../web/core/api.ts")).setApi(async (path, init) => { posted.push([path, init?.method, JSON.parse(String(init?.body))]); return {}; });
    // (Stage 11.7u) the card's chunk comes with the transcript's lazy stylesheet (withCss): the first stylesheet names it
    // on :root; the card draws only once its <link> has loaded (happy-dom's own load / error events held back here)
    const hold = (e: Event) => { if (!(e as any).byTest) e.stopImmediatePropagation(); };
    for (const ty of ["load", "error"]) document.addEventListener(ty, hold, true);
    const hd = g.happyDOM?.settings, wasOk = hd?.handleDisabledFileLoadingAsSuccess;
    if (hd) hd.handleDisabledFileLoadingAsSuccess = true; // (else happy-dom throws for the link it may not load)
    document.documentElement.style.setProperty("--piayn-css-transcript", '"7 css-transcript-t1.css"');
    const d = draw([
      ["r", { type: "run-failure", reason: "model_error", detail: "<b>x</b>", continuable: true }],
      ["p", { type: "pr-event", number: 7, failed: ["ci"], text: "log", url: "https://github.com/o/n/pull/7" }],
      ["a", { type: "agent-call", agent: "rev", text: "@rev look" }],
    ]);
    const link = () => [...document.querySelectorAll<HTMLLinkElement>("link[data-css-place]")].find((l) => l.getAttribute("href") === "/assets/web/css-transcript-t1.css");
    try {
      for (let i = 0; i < 100 && !link(); i++) await new Promise((r) => setTimeout(r, 10)); // (waitFor here waits on the suspended card)
      for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
      expect([link()?.getAttribute("data-css-place"), d.col.querySelector(".rf-card")]).toEqual(["7", null]);
      await act(async () => { const e = new Event("load") as any; e.byTest = true; link()!.dispatchEvent(e); });
    } finally {
      for (const ty of ["load", "error"]) document.removeEventListener(ty, hold, true);
      if (hd) hd.handleDisabledFileLoadingAsSuccess = wasOk;
      document.documentElement.style.removeProperty("--piayn-css-transcript");
    }
    await waitFor(() => expect(d.col.querySelector(".rf-card")).toBeTruthy()); // (Stage 10.1c: a lazy chunk)
    link()!.remove();
    (await import("../web/core/css.ts")).resetCss();
    const [r, p, a] = [...d.col.children] as HTMLElement[];
    // (Stage 10.1c, mock d2's failure card) a card: one sentence (no italics), the cause in mono, one button in the band
    expect([r!.className, r!.querySelector(".rf-detail code")!.textContent, !!r!.querySelector("b"), r!.querySelectorAll("button").length, !!r!.querySelector(".card-f > .rf-continue")]).toEqual(["run-failure rf-card", "<b>x</b>", false, 1, true]);
    expect(r!.querySelector(".rf-continue")!.textContent).toBe(W.I18N.t("runfail.continue"));
    // (Stage 13.1v) over plain http there is no crypto.randomUUID: the page's uuid makes the request's id
    const { uuid } = await import("../web/core/page-head.ts");
    const rnd = Object.getOwnPropertyDescriptor(crypto, "randomUUID");
    Object.defineProperty(crypto, "randomUUID", { value: undefined, configurable: true });
    setPage({ ...legacy, uuid });
    try {
      await act(async () => { (r!.querySelector(".rf-continue") as HTMLButtonElement).click(); await Promise.resolve(); });
      expect(posted).toEqual([["/api/sessions/5/continue", "POST", { requestId: expect.stringMatching(/^continue:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/) }]]);
    } finally {
      setPage(legacy);
      if (rnd) Object.defineProperty(crypto, "randomUUID", rnd); else delete (crypto as any).randomUUID;
    }
    expect([p!.tagName, p!.className, p!.querySelector(".prw-card-chip")!.getAttribute("data-kind"), p!.querySelector(".prw-card-link")!.getAttribute("rel")]).toEqual(["DETAILS", "tool prw-card", "failed", "noopener noreferrer"]);
    // a bad address is no link; an Enterprise host's PR links there; clipped: said so
    d.again([["p", { type: "pr-event", number: 1, url: "javascript:alert(1)", failed: [], text: "x", clipped: true }], ["q", { type: "pr-event", number: 2, url: "https://ghe.example.com/o/n/pull/2", failed: [], text: "y" }]]);
    const [p2, q2] = [...d.col.children] as HTMLElement[];
    expect([!!p2!.querySelector(".prw-card-link"), !!p2!.querySelector(".prw-cut"), q2!.querySelector(".prw-card-link")!.getAttribute("href")]).toEqual([false, true, "https://ghe.example.com/o/n/pull/2"]);
    expect([a!.className, a!.querySelector(".ag-at")!.textContent, a!.querySelector(".bubble")!.textContent]).toEqual(["msg-user ag-call", "@rev", "@rev look"]);
    d.done();
  });

  test("(Stage 10.1c) a model error's failure: the answer's error note just before gives the card its cause (the note marked, hidden by CSS); a context overflow: Summarize and send again", async () => {
    const note = { type: "note", code: "model_error", params: { message: "400 context_length_exceeded: 203418 / 200000 tokens" }, text: "Model error: …", entryId: 4, retryable: true };
    const rf = { type: "run-failure", reason: "model_error", continuable: true };
    act(() => { stores().session.setState({ sid: "6", drawn: { items: [{ type: "user", text: "x", entryId: 3 }, note, rf] } }); });
    const posted: string[] = [];
    W.fakeApi({ "/api/sessions/6/compact": () => { posted.push("compact"); return { outcome: "done" }; }, "/api/sessions/6/continue": () => { posted.push("continue"); return {}; } });
    const d = draw([["n", note], ["r", rf]]);
    await waitFor(() => expect(d.col.querySelector(".rf-card")).toBeTruthy());
    const [n, r] = [...d.col.children] as HTMLElement[];
    expect([n!.dataset.code, r!.querySelector(".rf-detail code")!.textContent, r!.querySelectorAll("button").length]).toEqual(["model_error", note.params.message, 1]);
    const b = r!.querySelector(".card-f > .rf-compact") as HTMLButtonElement;
    expect(b.textContent).toBe(W.I18N.t("runfail.compactRetry"));
    await act(async () => { b.click(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    await waitFor(() => expect(posted).toEqual(["compact", "continue"]));
    d.done();
    act(() => { stores().session.setState({ drawn: null }); });
  });

  test("(Stage 10.1c) the CSS: the failure is a card without italics; the error note it took the cause from hides; an Ask card's answers are rows (mock d2 .opt), a check box 16", () => {
    const css = (f: string) => readFileSync(join(import.meta.dir, "..", f), "utf8");
    const tr = css("web/features/transcript/transcript.css"), ask = css("web/features/ask/ask.css"), parts = css("web/styles/parts.css");
    expect(tr).toContain(".note[data-code=model_error]:has(+ .rf-card){ display:none; }");
    expect(/\.rf-card\{[^}]*border-radius:var\(--r-lg\)/.test(tr)).toBe(true);
    expect(/\.ask-opt\{[^}]*border:0;[^}]*background:none/.test(ask) && /\.ask-opt\[aria-pressed=true\]\{ background:var\(--active\); \}/.test(ask)).toBe(true);
    expect(/\.ui-check-box\{[^}]*width:16px; height:16px/.test(parts)).toBe(true);
  });
});

// (Stage 11.7g, D585) run here instead of the source checks of tests/transcript-stamps, speed, images, export, history,
// resend and live-line.test.ts (they read items.tsx's and the stylesheet's text)
describe("the items' parts and their CSS (was source checks)", () => {
  test("a message's time: a <time> with its ISO date, its full time as the title; a queued one has none; a note's full time is its title; an answer's only once finished, in its actions", () => {
    act(() => { stores().session.setState({ sid: "1" }); });
    const d = draw([
      ["u", { type: "user", text: "a", entryId: 3, at }],
      ["q", { type: "user", text: "w", queued: true, id: "w1", mode: "write", at }],
      ["n", { type: "note", text: "n", at }],
      ["a", { type: "assistant", text: "x", entryId: 4, at }],
      ["l", { type: "assistant", text: "y", live: true, at }],
    ]);
    const [u, q, n, a, l] = [...d.col.children] as HTMLElement[];
    const tm = u!.querySelector("time.msg-time") as HTMLElement;
    expect([tm.getAttribute("datetime"), tm.title, tm.textContent]).toEqual([new Date(at).toISOString(), W.lib.fullTime(at), W.lib.msgTime(at)]);
    expect([!!q!.querySelector("time"), n!.title, a!.querySelector(".answer-actions > time.msg-time")?.textContent, !!l!.querySelector("time")]).toEqual([false, W.lib.fullTime(at), W.lib.msgTime(at), false]);
    expect((a as any).__text).toBe("x"); // (the node keeps its text for Copy and find)
    d.done();
  });

  test("an answer's speed beside its time, every figure in its title; a Fast / Ultra Fast tag after it (Stage 10.4s, D505); none without one", () => {
    const sp = { ttftMs: 1000, tokensPerSec: 20, output: 9 }, v = W.lib.speedView(sp);
    const d = draw([
      ["a", { type: "assistant", text: "x", entryId: 1, at, speed: sp }],
      ["b", { type: "assistant", text: "x", entryId: 2, at, speed: { ...sp, fast: "fast" } }],
      ["c", { type: "assistant", text: "x", entryId: 3, at, speed: { ...sp, fast: "ultrafast" } }],
      ["e", { type: "assistant", text: "x", entryId: 4, at }],
    ]);
    const s = [...d.col.children].map((n) => n.querySelector(".answer-actions > time + .msg-speed") as HTMLElement | null);
    expect([s[0]!.title, s[0]!.textContent, s[0]!.querySelector(".tag")]).toEqual([v!.title, v!.text, null]);
    expect([s[1]!.querySelector(".tag")!.textContent, s[2]!.querySelector(".tag")!.textContent, s[2]!.textContent!.startsWith(v!.text), s[3]]).toEqual(["Fast", "Ultra Fast", true, null]);
    d.done();
  });

  test("images: an answer's image paths from the session's folder; a tool card's thumbnails from its result entry, their count on its row, no 'no output' line", () => {
    act(() => { stores().session.setState({ sid: "2" }); });
    const d = draw([
      ["a", { type: "assistant", text: "![shot](img/a.png)", entryId: 1, at }],
      ["t:i", { type: "tool", id: "i", name: "read", args: { path: "a.png" }, status: "done", output: "", images: 2, resultEntryId: 12 }],
    ]);
    const [a, t] = [...d.col.children] as HTMLElement[];
    expect(a!.querySelector("img.md-img")!.getAttribute("src")).toBe(W.lib.viewUrl("2", "img/a.png", true));
    const thumbs = [...t!.querySelectorAll(".tool-images a.att-img")].map((x) => x.getAttribute("href"));
    expect([thumbs, t!.querySelector(".img-count")!.textContent, t!.textContent!.includes(W.I18N.t("tool.noOutput"))]).toEqual([["/api/sessions/2/image/12/0", "/api/sessions/2/image/12/1"], W.I18N.t("tool.images", { count: 2 }), false]);
    d.done();
  });

  test("thinking: its text in .reasoning-text, open while it streams unless Keep activity folded", () => {
    const d = draw([["th", { type: "thinking", text: "hm", open: true, live: true }]]);
    const el = () => d.col.firstElementChild as HTMLDetailsElement;
    expect([el().open, el().querySelector(".reasoning-text")!.textContent]).toEqual([true, "hm"]);
    d.done();
    fold = true; act(() => { stores().ui.setState({ foldActivity: true }); });
    const e = draw([["th2", { type: "thinking", text: "hm", open: true, live: true }]]);
    expect((e.col.firstElementChild as HTMLDetailsElement).open).toBe(false);
    e.done();
    fold = false; act(() => { stores().ui.setState({ foldActivity: false }); });
  });

  test("a script's running call with a cut output: the cut line above its last output", () => {
    const calls = [{ id: 1, name: "bash", target: "make", status: "running", output: "tail", truncated: true }, { id: 2, name: "bash", target: "ls", status: "running", output: "all" }];
    const d = draw([["t:s", { type: "tool", id: "s", name: "codemode", args: { code: "x" }, status: "running", calls, output: "" }]]);
    const [one, two] = [...d.col.querySelectorAll("ol.calls > li")];
    expect([one!.querySelector(".call-cut + pre.term.mini")?.textContent, one!.querySelector(".call-cut")!.textContent, !!two!.querySelector(".call-cut")]).toEqual(["tail", W.I18N.t("tool.callCut"), false]);
    d.done();
  });

  test("the CSS the items use: times, speeds, actions, images, notes, thinking, the working row's parts", () => {
    const sel = new Set(cssSelectors());
    for (const s of [".msg-time", ".msg-user > .msg-time", ".msg-speed", ".thinking .live-speed", ".answer-actions", ".user-actions", ".note-retry", ".tool-images", ".tool-full", ".call-cut", ".note .summary-text", ".thinking .live-why", ".reasoning[open] > summary .chev"]) expect([s, sel.has(s)]).toEqual([s, true]);
    // the time shows on a message's hover (where a pointer hovers); an answer's images fit its column; the thinking setting hides reasoning
    expect([cssValues("(hover: hover)", ".msg-user:hover > .msg-time", "opacity"), cssValues(null, ".md img.md-img", "display"), cssValues(null, ".md img.md-img", "max-width"), cssValues(null, ".hide-thinking .reasoning", "display")]).toEqual([["1"], ["block"], ["100%"], ["none"]]);
    // the countdown and the elapsed time told apart (a separator before the time when both show)
    expect(cssSelectors().some((s) => s.startsWith(".thinking .live-wait:not([hidden]) + .live-time:not([hidden])") && s.endsWith("::before"))).toBe(true);
    // the ctx dialog's option hidden until its opener gives one (the resend's "other session" option)
    expect(cssValues(null, ".cx-opt[hidden]", "display")).toEqual(["none"]);
  });

  test("the icons the items and the log use are in the sprite", () => {
    const doc = new DOMParser().parseFromString(spriteSource(), "image/svg+xml");
    for (const id of ["i-image", "i-download", "i-arrow-down"]) expect([id, doc.querySelector(`symbol#${id}`)?.getAttribute("viewBox")]).toEqual([id, "0 0 24 24"]);
  });
});
