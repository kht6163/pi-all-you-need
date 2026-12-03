// The preview of a linked session (Stage 5.8s, D320): lib.d/peek.js (plainClick, peekRows: pipRows with the parent's
// brief, a team's messages and a report batch as rows of their own; PiP's rows unchanged), the links that open it (the
// card's Open, the boards', a workflow node's carry data-peek) and its texts and CSS. The preview itself is React since
// Stage 8.4a (web/features/peek): tests/web-peek.test.tsx. In Chrome: tests/e2e.d/peek.ts. Run: bun test tests/ui-peek.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";
import { appSource, cssSource, fnBody, loadLib, missingKeys, publicSource } from "./helpers/source.ts";

const UI = loadLib();
const app = appSource();

describe("lib.d/peek.js", () => {
  test("plainClick: the left button with no modifier only (any other click keeps the link's href: a new tab or window)", () => {
    const c = (o: Record<string, unknown> = {}) => UI.plainClick({ button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...o });
    expect([c(), c({ ctrlKey: true }), c({ metaKey: true }), c({ shiftKey: true }), c({ altKey: true }), c({ button: 1 }), c({ button: 2 }), UI.plainClick(null)]).toEqual([true, false, false, false, false, false, false, false]);
  });

  test("peekRows: a subagent's conversation: the parent's brief and team messages as bubbles that say who sent them, the person's own bubble, tool runs in a line, answers, a report batch, the working row", () => {
    const state = {
      busy: true,
      items: [
        { type: "subagent-message", fromId: "4", text: "**do** a.txt", at: 10 },
        { type: "tool", id: "t1", name: "read", status: "done" },
        { type: "thinking", text: "hm" },
        { type: "tool", id: "t2", name: "bash", status: "error" },
        { type: "assistant", text: "done", at: 20 },
        { type: "user", text: "and b.txt?", at: 30 },
        { type: "team-message", from: "lead", fromId: "7", text: "hi", at: 40 },
        { type: "team-message", from: "rev", fromId: "x9", text: "ok", at: 41 },
        { type: "subagent-report", reports: [{ name: "a" }, { name: 3 }], text: "[subagent a answered, no reply needed]" },
        { type: "note", code: "reset", text: "Context reset" },
        { type: "assistant", text: "work", live: true },
      ],
    };
    const rows = UI.peekRows(state);
    expect(rows.map((r: any) => r.kind)).toEqual(["user", "steps", "answer", "user", "user", "user", "reports", "note", "answer", "working"]);
    expect(rows[0]).toMatchObject({ kind: "user", text: "**do** a.txt", from: { kind: "parent", name: "", id: "4" }, at: 10 });
    expect(rows[1]).toMatchObject({ kind: "steps", count: 2, name: "bash", failed: 1 });
    expect(rows[3].from).toBeUndefined(); // (the person's own)
    expect([rows[4].from, rows[5].from]).toEqual([{ kind: "lead", name: "lead", id: "7" }, { kind: "member", name: "rev", id: "" }]);
    expect(rows[6]).toMatchObject({ kind: "reports", names: ["a"], text: "[subagent a answered, no reply needed]" });
    expect(rows[8]).toMatchObject({ kind: "answer", text: "work", live: true });
    // every key distinct and stable (the log is reconciled by them)
    expect(new Set(rows.map((r: any) => r.key)).size).toBe(rows.length);
    expect(UI.peekRows(state).map((r: any) => r.key)).toEqual(rows.map((r: any) => r.key));
    // PiP's own rows (no third argument) are as before: those items are notes when they have text
    expect(UI.pipRows(state).map((r: any) => r.kind)).toEqual(["note", "steps", "answer", "user", "note", "note", "note", "note", "answer", "working"]);
    expect(UI.peekMore({ type: "agent-call", text: "x" }, "k", {})).toBeUndefined();
  });
});

describe("the preview's links", () => {
  test("the card's Open carries the preview (data-peek, its name and kind) and keeps its href; its title says so", () => {
    const sync = fnBody(app, "saSyncCard");
    for (const s of ["open.href = `#${n.dataset.sid}`;", "open.dataset.peek = n.dataset.sid;", "open.dataset.peekName = n.dataset.name;", 'open.dataset.peekKind = team ? "team" : "subagent";', 'open.title = t("peek.openTitle");'])
      expect([s, sync.includes(s)]).toEqual([s, true]);
  });

  // (Stage 5.8u) the boards' opens and a workflow node's: the same preview, over the board one layer more
  test("(5.8u) the subagents board's, Running now's and a workflow node's opens carry the preview; a square's second click and Enter open it", () => {
    const board = publicSource("app.d/subagents-board.js"), running = publicSource("app.d/running.js"), wf = readFileSync(join(ROOT, "web/features/workflows/WorkflowCard.tsx"), "utf8"); // (React since Stage 8.2j)
    const main = fnBody(board, "renderBoardMain"), detail = fnBody(board, "renderBoardDetail");
    expect(main).toContain('sbPeekLink(link, r.id, title, "session");');
    expect(detail).toContain('sbPeekLink(session, a.sid, sessionTitle(row ? row.title : ""), "session");');
    expect(detail).toContain('sbPeekLink(open, a.id, a.name, a.workflow ? "workflow" : "subagent");');
    expect(fnBody(board, "sbPeekLink")).toContain("a.dataset.peek = id;");
    const go = fnBody(board, "sbGo");
    expect(go).toContain("if (id === current) { closeRunning(false); return; }");
    expect(go).toContain('bridgeCall("peekOpen", id, { label: a ? a.name : "", kind: a && a.workflow ? "workflow" : "subagent", opener: document.activeElement });');
    expect(go).not.toContain("location.hash");
    const matrix = fnBody(running, "renderRunningMatrix");
    for (const s of ["link.dataset.peek = r.id;", "link.dataset.peekName = title;", 'link.dataset.peekKind = "session";']) expect([s, matrix.includes(s)]).toEqual([s, true]);
    for (const s of ["data-peek={node.sessionId}", 'data-peek-kind="workflow"']) expect([s, wf.includes(s)]).toEqual([s, true]);
    // the boards' own handlers leave another session's link to the preview's delegate (the open session's: the board closes)
    expect(fnBody(board, "sbClick")).toContain("if (go) { if (go.dataset.go === current) { e.preventDefault(); closeRunning(false); } return; }");
    expect(fnBody(running, "rnClick")).toContain("if (go) { if (go.dataset.go === current) { e.preventDefault(); closeRunning(false); } return; }");
  });

  test("its texts in the dictionaries; CSS, no inline style (web/features/peek, React since Stage 8.4a)", () => {
    const code = ["index.ts", "store.ts", "Host.tsx", "Body.tsx"].map((f) => readFileSync(join(ROOT, "web/features/peek", f), "utf8")).join("\n") + readFileSync(join(ROOT, "web/ui/pip-rows.tsx"), "utf8");
    const keys = [...code.matchAll(/t\("((?:peek|sa|team|pip|status|queue|send|sched)\.[\w.]+)"/g)].map((m) => m[1]!);
    expect(keys.length).toBeGreaterThan(10);
    expect(missingKeys(keys)).toEqual([]);
    expect(code).not.toMatch(/style=|setProperty|innerHTML/);
    const css = cssSource();
    for (const sel of [".peek-panel{", ".peek-log{", ".peek-form{", ".peek-text{"]) expect([sel, css.includes(sel)]).toEqual([sel, true]);
  });
});
