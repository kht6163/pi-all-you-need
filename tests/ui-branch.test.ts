// related: whole-tree web/core/
// The branch picker in the web UI (Stage 3.1e, public/lib.d/branch.js, public/app.d/branch.js, public/css.d/branch.css):
// lib helpers (branchesUrl, asBranchName, branchBlock, branchRows, branchStep), the error, note and picker texts in
// every language, the pill app.d/branch.js turns into a button and the session lists after a switch. The picker, its
// registrations and /branch's runner (app.d/branch.js until Stage 8.3g): tests/web-branch.test.tsx.
// Stage 3.2c: the "/branch [name | -c name]" slash command (branchCommandArg) and the upstream line (branchTrack).
// Browser-less (tests/e2e.test.ts opens it in Chrome).
import { describe, expect, test } from "bun:test";
import { I18N_LOCALES } from "../src/static.ts";
import { loadLib, withLocale } from "./helpers/source.ts";
import { names, pageFiles } from "./helpers/ast-names.ts";
import { decls } from "./helpers/sheet.ts";
import { fileNode } from "./helpers/fn-ast.ts";
import ts from "typescript";

// (Stage 11.7e, D585) A file's JSX elements by their AST: tag and attributes (a string literal's value, "{}" for an
// expression, true for a bare one) - not its text.
const jsx = (file: string) => {
  const out: { tag: string; attrs: Record<string, string | true> }[] = [];
  const v = (n: ts.Node): void => {
    if (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) {
      const attrs: Record<string, string | true> = {};
      for (const a of n.attributes.properties) if (ts.isJsxAttribute(a)) attrs[a.name.getText()] = !a.initializer ? true : ts.isStringLiteral(a.initializer) ? a.initializer.text : "{}";
      out.push({ tag: n.tagName.getText(), attrs });
    }
    ts.forEachChild(n, v);
  };
  v(fileNode(file));
  return out;
};
/** An object literal's properties in `file` by their AST: name -> its value's code. */
const props = (file: string) => {
  const out = new Map<string, string>();
  const v = (n: ts.Node): void => { if (ts.isPropertyAssignment(n)) out.set(n.name.getText(), n.initializer.getText()); ts.forEachChild(n, v); };
  v(fileNode(file));
  return out;
};

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("./helpers/i18n.ts");
const UI = loadLib();
const I18N = (globalThis as any).PiaynI18n;
const LOCALES = (globalThis as any).PiaynLocales;

const LIST = {
  folder: "root", shared: 2, head: { branch: "main" }, more: 0, changed: 0,
  branches: [
    { name: "main", current: true, at: 1, subject: "init", elsewhere: { where: "root" } },
    { name: "feature/x", current: false, at: 3, subject: "work" },
    { name: "piayn/7", current: false, elsewhere: { where: "session", sessionId: "7" } },
    { name: "Dev", current: false, elsewhere: { where: "other" } },
    { name: "[REDACTED]", current: false, masked: true },
  ],
};

describe("lib.d/branch.js", () => {
  test("branchesUrl, asBranchName", () => {
    expect(UI.branchesUrl("12")).toBe("/api/sessions/12/branches");
    expect(UI.asBranchName("  my new  topic ")).toBe("my-new-topic");
    expect(UI.asBranchName(undefined)).toBe("");
  });
  test("branchBlock: masked, elsewhere (root / a session's worktree / another), the current one never", () => {
    expect(UI.branchBlock(LIST.branches[0])).toBeNull();
    expect(UI.branchBlock(LIST.branches[1])).toBeNull();
    expect(UI.branchBlock(LIST.branches[2])).toEqual({ key: "branch.inSession", params: { id: "7" } });
    expect(UI.branchBlock(LIST.branches[3])).toEqual({ key: "branch.inOther" });
    expect(UI.branchBlock(LIST.branches[4])).toEqual({ key: "branch.masked" });
    expect(UI.branchBlock({ name: "m", elsewhere: { where: "root" } })).toEqual({ key: "branch.inRoot" });
    expect(UI.branchBlock({ name: "m", elsewhere: { where: "session" } })).toEqual({ key: "branch.inSessionAny" });
  });
  test("branchRows: every branch in order with no query; a filter (any case); a new name's create row; none before the list", () => {
    const all = UI.branchRows(LIST, "");
    expect(all.rows.map((r: any) => [r.kind, r.branch?.name, !!r.block])).toEqual([["branch", "main", false], ["branch", "feature/x", false], ["branch", "piayn/7", true], ["branch", "Dev", true], ["branch", "[REDACTED]", true]]);
    expect(all.first).toBe(0);
    const dev = UI.branchRows(LIST, "dev");
    expect(dev.rows.map((r: any) => r.kind === "create" ? `+${r.name}` : r.branch.name)).toEqual(["Dev", "+dev"]);
    expect(dev.first).toBe(1);
    expect(UI.branchRows(LIST, "feature/x").rows.map((r: any) => r.kind)).toEqual(["branch"]); // its own name: no create row
    expect(UI.branchRows(LIST, " my fix ").rows).toEqual([{ kind: "create", name: "my-fix" }]);
    expect(UI.branchRows(null, "x")).toEqual({ rows: [], first: -1 });
    expect(UI.branchRows({ branches: [{ name: "a", elsewhere: { where: "other" } }] }, "").first).toBe(-1);
  });
  test("branchStep: the next pickable row either way, wrapping; the same row when there is none", () => {
    const { rows } = UI.branchRows(LIST, "");
    expect(UI.branchStep(rows, 0, 1)).toBe(1);
    expect(UI.branchStep(rows, 1, 1)).toBe(0); // past the blocked ones, wrapping
    expect(UI.branchStep(rows, 0, -1)).toBe(1);
    expect(UI.branchStep(rows, -1, 1)).toBe(0);
    const blocked = UI.branchRows({ branches: [{ name: "a", masked: true }] }, "").rows;
    expect(UI.branchStep(blocked, 0, 1)).toBe(0);
  });
  test("branchCommandArg (Stage 3.2c): nothing opens the picker, a name switches, -c / --create makes one; other options are usage", () => {
    expect(UI.branchCommandArg("")).toEqual({ open: true });
    expect(UI.branchCommandArg("  ")).toEqual({ open: true });
    expect(UI.branchCommandArg(undefined)).toEqual({ open: true });
    expect(UI.branchCommandArg("dev")).toEqual({ name: "dev", create: false });
    expect(UI.branchCommandArg(" feature/x ")).toEqual({ name: "feature/x", create: false });
    expect(UI.branchCommandArg("my fix")).toEqual({ name: "my-fix", create: false }); // (as the picker: spaces become dashes)
    expect(UI.branchCommandArg("-c topic")).toEqual({ name: "topic", create: true });
    expect(UI.branchCommandArg("--create  new  thing")).toEqual({ name: "new-thing", create: true });
    for (const a of ["-c", "--create", "-c   ", "-x dev", "-cdev", "--force dev", "-"]) expect([a, UI.branchCommandArg(a)]).toEqual([a, { usage: true }]);
  });
  test("branchTrack (Stage 3.2c): the upstream line's text key by ahead / behind; none without an upstream", () => {
    const at = (ahead: number, behind: number) => UI.branchTrack({ ...LIST, upstream: { name: "origin/main", ahead, behind } });
    expect(at(0, 0)).toEqual({ key: "branch.trackEven", params: { upstream: "origin/main", ahead: 0, behind: 0 } });
    expect(at(2, 0)?.key).toBe("branch.trackAhead");
    expect(at(0, 3)?.key).toBe("branch.trackBehind");
    expect(at(2, 3)).toEqual({ key: "branch.trackBoth", params: { upstream: "origin/main", ahead: 2, behind: 3 } });
    expect(UI.branchTrack(LIST)).toBeNull();
    expect(UI.branchTrack(null)).toBeNull();
    expect(UI.branchTrack({ upstream: { name: "o/m", ahead: "1", behind: 0 } })).toBeNull(); // (malformed: nothing shown)
  });
  test("/branch is a slash command: an entry with an argument for an open session; parsed like the others", () => {
    expect(UI.COMMANDS.find((c: any) => c.name === "branch")).toEqual({ name: "branch", args: true, session: true });
    expect(UI.parseCommand("/branch")).toMatchObject({ name: "branch", arg: "" });
    expect(UI.parseCommand("/branch -c topic")).toMatchObject({ name: "branch", arg: "-c topic" });
    expect(UI.COMMANDS.at(-1).name).toBe("help"); // (registered before help)
  });
  test("texts: the error codes, the notes and the picker's lines in every language (placeholders filled)", () => {
    for (const l of I18N_LOCALES) withLocale(l, () => {
      for (const [code, params] of [["branch_unavailable", {}], ["bad_branch", {}], ["no_such_branch", {}], ["branch_exists", {}], ["branch_in_use", {}], ["uncommitted_changes", { count: 2 }], ["sessions_busy", { busy: 1, title: "Fix login", project: "site", archived: 0, more: 0 }], ["subagents_busy", { busy: 1 }]] as const) {
        const text = UI.requestErrorText(code, "server text", params);
        expect([l, code, text !== "server text" && !/[{}]/.test(text)]).toEqual([l, code, true]);
      }
      expect(UI.requestErrorText("switch_failed", "git said no", {})).toBe("git said no"); // git's own (masked) words
      for (const k of ["branch.shared", "branch.sharedWorktree", "branch.dirty", "branch.more"]) expect(I18N.t(k, { count: 3 })).toContain("3");
      expect(I18N.t("branch.create", { name: "x", from: "main" })).toContain("main");
      for (const k of ["branch.trackEven", "branch.trackAhead", "branch.trackBehind", "branch.trackBoth"]) {
        const text = I18N.t(k, { upstream: "origin/main", ahead: 4, behind: 5 });
        expect([l, k, text.includes("origin/main"), /[{}]/.test(text)]).toEqual([l, k, true, false]);
        if (k === "branch.trackAhead" || k === "branch.trackBoth") expect(text).toContain("4");
        if (k === "branch.trackBehind" || k === "branch.trackBoth") expect(text).toContain("5");
      }
      expect(I18N.t("branch.cmdNoSuch", { name: "nope" })).toContain("/branch -c nope");
      expect(I18N.t("branch.cmdSame", { branch: "dev" })).toContain("dev");
      expect(I18N.t("note.branch_switched_by", { from: "a", to: "b", session: "9" })).toContain("9");
      for (const k of Object.keys(LOCALES.en).filter((k) => k.startsWith("branch."))) expect([l, k, typeof LOCALES[l][k]]).toEqual([l, k, "string"]);
    });
  });
});

describe("app.d/branch.js (the pill and the session lists; the picker is React since Stage 8.3g: tests/web-branch.test.tsx) and css.d/branch.css", () => {
  test("the pill is a button for the picker (web/features/topbar since Stage 8.7j); the lists' helpers are lent to it", () => {
    // (its keys and click, its role and tabIndex: tests/web-topbar.test.tsx "an open session: …", "the branch pill opens
    // the picker …"; Stage 11.7e: what that test does not read, by the AST) a dialog it opens, its hint said, the hint hidden
    const els = jsx("web/features/topbar/Topbar.tsx");
    const pill = els.find((e) => e.attrs.id === "wt-pill"), hint = els.find((e) => e.attrs.id === "bp-hint");
    expect([pill?.tag, pill?.attrs["aria-haspopup"], pill?.attrs["aria-describedby"], hint?.tag, hint?.attrs.className, hint?.attrs.hidden]).toEqual(["span", "dialog", "bp-hint", "span", "bp-hint", true]);
    expect(names(pageFiles()).ids.has("innerHTML")).toBe(false); // (Stage 8.9c: the page's names, parsed)
    expect(decls(".bp-pill")?.cursor).toBe("pointer");
    expect(names(pageFiles()).strings.has("bp-hint")).toBe(false); // (the hint is React's, useT: no relocalize of the page's)
    // (Stage 8.8j) app.d/branch.js is web/core/page/sessions.ts's, run in tests/web-page-sessions.test.ts (a switch's
    // answer, the open session's state, openInWorktree - a session older than the list too); its state handler (185):
    // tests/web-page-app.test.ts "state" (Stage 8.9c)
    // (the lent object by its AST, Stage 11.7e; sessionBusy run: tests/web-page-app.test.ts "the lent object and __piayn
    // read the page when called")
    const lend = props("web/core/page/lent.ts");
    expect(["branchPickable", "openInWorktree", "branchSwitched"].map((k) => lend.get(k))).toEqual(["p.branchPickable", "p.openInWorktree", "p.branchSwitched"]);
  });
  test("a long branch name and the upstream line wrap on a phone (css.d)", () => {
    for (const s of [".bp-opt .bp-name", ".bp-opt.bp-create .ln-label", ".bp-opt .bp-track"]) {
      const d = decls(s);
      expect([s, d?.["white-space"], d?.["overflow-wrap"]]).toEqual([s, "normal", "anywhere"]);
    }
    // runCommand shows err.why for a refusal (cmd.failed: /branch's "no such branch"): run in tests/web-commands.test.tsx
    // "… a failure says why" (Stage 11.7a: was a check of commands.ts's text)
  });
});
