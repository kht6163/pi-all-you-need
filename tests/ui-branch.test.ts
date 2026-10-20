// The branch picker in the web UI (Stage 3.1e, public/lib.d/branch.js, public/app.d/branch.js, public/css.d/branch.css):
// lib helpers (branchesUrl, asBranchName, branchBlock, branchRows, branchStep), the error, note and picker texts in
// every language, and source checks of its registrations (the overlay, the launcher / session menu / project header
// menu entries, the state / sessionOpen / sessionClose / relocalize hooks) and of the pill it turns into a button.
// Stage 3.2c: the "/branch [name | -c name]" slash command (branchCommandArg, its registration and runner) and the
// current branch's upstream line (branchTrack).
// Browser-less (tests/e2e.test.ts opens it in Chrome).
import { describe, expect, test } from "bun:test";
import { I18N_LOCALES } from "../src/static.ts";
import { appSource, commandRunner, cssSource, fnBody, hooks, htmlSource, loadLib, menuEntry, overlayRegs } from "./helpers/source.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const UI = loadLib();
const I18N = (globalThis as any).PiaynI18n;
const LOCALES = (globalThis as any).PiaynLocales;
const withLocale = <T,>(l: string, f: () => T): T => { const prev = I18N.locale(); I18N.setLocale(l, { persist: false }); try { return f(); } finally { I18N.setLocale(prev, { persist: false }); } };
const app = appSource();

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
      for (const [code, params] of [["branch_unavailable", {}], ["bad_branch", {}], ["no_such_branch", {}], ["branch_exists", {}], ["branch_in_use", {}], ["uncommitted_changes", { count: 2 }], ["sessions_busy", { busy: 1 }]] as const) {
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

describe("app.d/branch.js and css.d/branch.css (sources)", () => {
  test("served with the app; the pill stays index.html's span and becomes a button for the picker", () => {
    expect(app).toContain("function openBranchPicker()");
    expect(htmlSource()).toMatch(/<span id="wt-pill" class="pill wt-pill" hidden>/);
    const build = fnBody(app, "buildBranchPicker");
    expect(build).toContain('pill.setAttribute("role", "button")');
    expect(build).toContain("pill.tabIndex = 0");
    expect(build).toContain('pill.setAttribute("aria-haspopup", "dialog")');
    expect(build).toContain("document.body.append(box)"); // outside #app, which the picker makes inert
    expect(app).toContain('$("wt-pill").addEventListener("click", () => openBranchPicker());');
    expect(app).not.toMatch(/innerHTML/);
    expect(cssSource()).toContain(".bp-pill{ cursor:pointer; }");
  });
  test("an overlay (login, hashchange, other overlays, the launcher, settings); its open closes the others and pushes Back", () => {
    const reg = overlayRegs(app).find((o) => o.name === "branch-picker");
    expect(reg).toMatchObject({ close: "() => closeBranchPicker()", closeOn: { login: 55, hashchange: 25, "open:overlay": 15, "open:launcher": 35, "open:settings": 35 } });
    const open = fnBody(app, "openBranchPicker");
    expect(open).toContain('App.closeOverlays("open:overlay")');
    expect(open).toContain('backStack.open("branch", () => closeBranchPicker(true))');
    const close = fnBody(app, "closeBranchPicker");
    expect(close.indexOf("if (!bp) return;")).toBeLessThan(close.indexOf('backStack.close("branch")'));
  });
  test("entries: the launcher, the open session's menu, the project header menu (only for a session in the project folder)", () => {
    expect(hooks(app, "launcher").find((h) => h.fn.includes("openBranchPicker"))?.order).toBe(65);
    const sm = menuEntry(app, "sessionMenu", "branch");
    expect(sm).toContain('label: "branch.menu"');
    expect(sm).toContain("hidden: s.id !== current || !branchPickable()");
    const hm = menuEntry(app, "headMenu", "branch");
    expect(hm).toContain("currentProjectId() !== p.id");
    expect(hm).toContain("openInWorktree()");
    expect(fnBody(app, "openInWorktree")).toContain("e ? e.worktree : current && sessionWorktrees[current]"); // as the pill: a session older than the list too
  });
  test("hooks: the open state re-reads the list when the branch changes; another session or none closes it; a language switch relabels it", () => {
    expect(hooks(app, "state").find((h) => h.fn === "syncBranchPicker")?.order).toBe(185);
    expect(hooks(app, "sessionOpen").find((h) => h.fn.includes("closeBranchPicker"))?.order).toBe(45);
    expect(hooks(app, "sessionClose").find((h) => h.fn.includes("closeBranchPicker"))?.order).toBe(65);
    expect(hooks(app, "relocalize").find((h) => h.fn.includes("labelBranchPicker"))?.order).toBe(275);
    const sync = fnBody(app, "syncBranchPicker");
    expect(sync).toContain("if (branch !== bp.branch)");
    expect(sync).toContain("void loadBranches()");
  });
  test("picking: a blocked row says why, the current one closes, the rest POST {name, create?}; a refusal shows, stays and re-reads", () => {
    const pick = fnBody(app, "pickBranch");
    expect(pick).toContain("if (r.block) { bp.error = t(r.block.key, r.block.params);");
    expect(pick).toContain('{ name: r.name, create: true }');
    expect(pick).toContain("res = await postBranch(sid, body)");
    expect(app).toContain('const postBranch = (sid, body) => api(window.PiaynLib.branchesUrl(sid), { method: "POST", body: JSON.stringify(body) });');
    expect(pick).toContain('t("branch.failed", { error: requestErrorText(err.code, err.message, err.params) })');
    // the refusal stays while the list is read again (only typing or the next pick clears it)
    expect(pick).toContain("void loadBranches({ keepError: true })");
    const load = fnBody(app, "loadBranches");
    expect(load).toContain("if (!keepError) bp.error = null;");
    expect(load).not.toMatch(/^\s*bp\.error = null;/m);
    // a branch past the list's first ones offered as new: branch_exists, so it is switched to
    expect(pick).toContain('if (body.create && err.code === "branch_exists" && bp && bp.list && bp.list.more > 0) res = await postBranch(sid, { name: body.name });');
    // a worktree session's answer carries its row: the lists name the branch its worktree is on now (the picker's and
    // /branch's switches both)
    expect(pick).toContain("branchSwitched(sid, res);");
    const done = fnBody(app, "branchSwitched");
    expect(done).toContain("if (res.session)");
    expect(done).toContain("patchProjLists(sid, res.session)");
    // a subagent's switch in its owner's worktree: the owner's row comes too (Stage 3.2i)
    expect(done).toContain("sessionWorktrees[o.id] = o.worktree;");
    expect(done).toContain("patchProjLists(o.id, o);");
    // a worktree shared with subagents says how many share it, as the project folder does (GET shared)
    expect(fnBody(app, "renderBranchPicker")).toContain('L.shared ? ["bp-shared", t("branch.sharedWorktree", { count: L.shared })] : ["bp-own", t("branch.ownWorktree")]');
    expect(done).toContain('notice(() => t(res.created ? "branch.created" : "branch.switched", { branch: res.branch }), "info")');
  });
  test("the cached worktrees of the other sessions in a switched worktree follow (Stage 3.3e): from the answer's sharers, and from the open session's state", () => {
    const run = (cache: Record<string, any>, current: string, bp: any = null) => new Function("sessionWorktrees", "current", "bp", "sessionList", "archivedList", "patchProjLists", "renderSessions", "notice", "t", "busy", "loadBranches", "renderBranchPicker",
      `"use strict";\n${fnBody(app, "branchSwitched")}\n}\n${fnBody(app, "syncBranchPicker")}\n}\nreturn { branchSwitched, syncBranchPicker };`)(
      cache, current, bp, [], [], () => {}, () => {}, () => {}, (k: string) => k, false, () => {}, () => {});
    // the answer: a known sharer's cached worktree is replaced; an unknown one is not made up; one without a worktree is skipped
    const cache: Record<string, any> = { 5: { branch: "old" }, 7: { branch: "old" } };
    run(cache, "9").branchSwitched("9", { session: { id: "9", worktree: { branch: "new" } }, sharers: [{ id: "5", worktree: { branch: "new" } }, { id: "6", worktree: { branch: "new" } }, { id: "7" }], branch: "new" });
    expect(cache).toEqual({ 9: { branch: "new" }, 5: { branch: "new" }, 7: { branch: "old" } });
    // another tab: the open session's state names the branch its (shared) worktree is on now; not while the head is
    // pending or detached; a session with no cached worktree gets none
    const c2: Record<string, any> = { 5: { branch: "old", shared: true } };
    const f = run(c2, "5");
    f.syncBranchPicker({ branch: "x", branchPending: true });
    f.syncBranchPicker({ branch: "abc1234", detached: true });
    expect(c2).toEqual({ 5: { branch: "old", shared: true } });
    f.syncBranchPicker({ branch: "topic" });
    expect(c2).toEqual({ 5: { branch: "topic", shared: true } });
    const c3: Record<string, any> = {};
    run(c3, "8").syncBranchPicker({ branch: "main" });
    expect(c3).toEqual({});
  });
  test("a long branch name shows whole: it wraps on a phone and has its title", () => {
    expect(fnBody(app, "renderBranchPicker")).toContain("name.title = b.name;");
    expect(cssSource()).toContain(".bp-opt .bp-name, .bp-opt.bp-create .ln-label{ white-space:normal; overflow-wrap:anywhere; }");
  });
  test("/branch's runner (Stage 3.2c): usage and no branch here are info notices; no name opens the picker; a name POSTs through the picker's route", () => {
    const run = commandRunner(app, "branch");
    expect(run.startsWith('App.command("branch", async (arg, sid) => {')).toBe(true);
    expect(run).toContain("const c = window.PiaynLib.branchCommandArg(arg);");
    expect(run).toContain('if (c.usage) return () => t("branch.cmdUsage");');
    expect(run).toContain('if (c.open) { if (!branchPickable()) return () => t("branch.cmdUnavailable"); openBranchPicker(); return; }');
    expect(run).toContain("await postBranch(sid, c.create ? { name: c.name, create: true } : { name: c.name })");
    // a typed name that is no branch says how to make it (never made implicitly)
    expect(run).toContain('if (err.code === "no_such_branch") err.why = () => t("branch.cmdNoSuch", { name: c.name }); throw err;');
    expect(run).toContain('if (!res.changed) return () => t("branch.cmdSame", { branch: res.branch });');
    expect(run).toContain("branchSwitched(sid, res);");
    // runCommand shows err.why for a refusal (cmd.failed)
    expect(fnBody(app, "runCommand")).toContain("const why = err.why || ");
  });
  test("the upstream line (Stage 3.2c): only on the current branch's row, its own class that wraps, the hint as its title", () => {
    const render = fnBody(app, "renderBranchPicker");
    expect(render).toContain("const track = b.current ? window.PiaynLib.branchTrack(L) : null;");
    expect(render).toContain('el("span", "ln-detail bp-track", t(track.key, track.params))');
    expect(render).toContain('line.title = t("branch.trackHint")');
    expect(cssSource()).toContain(".bp-opt .bp-track{ white-space:normal; overflow-wrap:anywhere; }");
  });
});
