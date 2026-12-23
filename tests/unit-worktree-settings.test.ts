// A project's worktree settings (Stage 10.3a, D484; src/worktree-settings.ts): checked on write (400
// bad_worktree_settings {field}), broken fields dropped on read, stored compact (defaults left out), an old
// projects.json without them = all defaults. Run: bun test tests/unit-worktree-settings.test.ts
import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ProjectStore } from "../src/projects.ts";
import { registerSecret } from "../src/mask.ts";
import { MAX_SHELL_COMMAND } from "../src/shell.ts";
import { envOf, fullWorktreeSettings, MAX_SETUP_COMMAND, mergeWorktreeSettings, readWorktreeSettings, refShape, REMOTE_NAME, WORKTREE_DEFAULTS } from "../src/worktree-settings.ts";
import { tmpHome } from "./helpers/env.ts";
import { maskingOn } from "./helpers/masking.ts";

const fail = (f: () => unknown) => { try { f(); } catch (e: any) { return [e.status, e.code, e.params]; } return "no error"; };

describe("worktree settings (Stage 10.3a)", () => {
  test("defaults: here, head, no fetch, carry, copy off (the owner's answer 3), no setup, piayn/", () => {
    expect(fullWorktreeSettings(undefined)).toEqual({ env: "here", base: { kind: "head" }, fetch: false, carry: true, copy: { use: "off", patterns: [] }, setup: null, branchPrefix: "piayn/" });
    expect(WORKTREE_DEFAULTS.copy.use).toBe("off");
    // (D638) env never picked: ask where a worktree can be made, else (or not known) here; a picked one as it is
    expect([envOf(undefined, true), envOf({ base: { kind: "default" } }, true), envOf(undefined, false), envOf(undefined, undefined), envOf({ env: "here" }, true), envOf({ env: "worktree" }, false)])
      .toEqual(["ask", "ask", "here", "here", "here", "worktree"]);
    expect(mergeWorktreeSettings(undefined, { env: "here" })).toEqual({ env: "here" });
  });
  test("merge: partial, null = the default, defaults not stored, each bad field named", () => {
    const a = mergeWorktreeSettings(undefined, { env: "worktree", carry: true, fetch: false, base: { kind: "ref", ref: "refs/remotes/origin/main" } });
    expect(a).toEqual({ env: "worktree", base: { kind: "ref", ref: "refs/remotes/origin/main" } });
    const b = mergeWorktreeSettings(a, { env: null, copy: { use: "auto" }, setup: { command: "  bun install  ", timeoutS: 30 } });
    expect(b).toEqual({ base: { kind: "ref", ref: "refs/remotes/origin/main" }, copy: { use: "auto" }, setup: { command: "bun install", timeoutS: 30 } });
    expect(mergeWorktreeSettings(b, { base: { kind: "head" }, copy: null, setup: null })).toBeUndefined();
    const bad: [unknown, string][] = [
      [[], "settings"], [{ env: "x" }, "env"], [{ base: "head" }, "base"], [{ base: { kind: "ref", ref: "refs/tags/v1" } }, "base"],
      [{ base: { kind: "ref", ref: "refs/heads/x.lock" } }, "base"], [{ base: { kind: "ref", ref: `refs/heads/${"a".repeat(200)}` } }, "base"],
      [{ fetch: "true" }, "fetch"], [{ carry: 0 }, "carry"], [{ copy: { use: "all" } }, "copy"],
      [{ copy: { use: "custom", patterns: Array(21).fill("a") } }, "copy"], [{ copy: { use: "custom", patterns: ["a\u0001"] } }, "copy"],
      [{ setup: { command: "x".repeat(4097) } }, "setup"], [{ setup: { command: "x", timeoutS: 3601 } }, "setup"], [{ setup: "x" }, "setup"],
      [{ branchPrefix: "a b/" }, "branchPrefix"], [{ branchPrefix: "x".repeat(41) }, "branchPrefix"], [{ branchPrefix: "a..b/" }, "branchPrefix"], [{ other: 1 }, "other"],
    ];
    for (const [patch, field] of bad) expect([patch, fail(() => mergeWorktreeSettings(undefined, patch))]).toEqual([patch, [400, "bad_worktree_settings", { field }]]);
  });
  test("refShape: full refs/heads or refs/remotes/<r>/ names git takes", () => {
    for (const ok of ["refs/heads/main", "refs/heads/feat/x", "refs/remotes/origin/main", "refs/remotes/up-1/a.b"]) expect([ok, refShape(ok)]).toEqual([ok, true]);
    for (const no of ["main", "refs/heads/", "refs/remotes/origin", "refs/heads/-x", "refs/heads/a..b", "refs/heads/a@{1}", "refs/heads/a b", "refs/heads/a:b", "refs/heads/.a", "refs/heads/a/", "refs/heads/a//b", "refs/heads/@", "refs/heads/a~1", "refs/heads/a*"]) expect([no, refShape(no)]).toEqual([no, false]);
  });
  test("(Stage 10.3s, SR3 O5, O6, O7) a remote name never starts with a dot; no prefix in piayn/ but piayn/; !cmd's length; a stored command with a secret registered since is kept (its run says why)", () => {
    maskingOn();
    for (const ok of ["origin", "up-1", "a.b", "_x"]) expect([ok, REMOTE_NAME.test(ok)]).toEqual([ok, true]);
    for (const no of [".", "..", ".x", "a..b", "-x"]) expect([no, REMOTE_NAME.test(no)]).toEqual([no, false]);
    for (const p of ["piayn/x/", "piayn/1"]) expect([p, fail(() => mergeWorktreeSettings(undefined, { branchPrefix: p }))]).toEqual([p, [400, "bad_worktree_settings", { field: "branchPrefix" }]]);
    expect(mergeWorktreeSettings(undefined, { branchPrefix: "piayn/" })).toBeUndefined();
    expect(mergeWorktreeSettings(undefined, { branchPrefix: "piayn-" })).toEqual({ branchPrefix: "piayn-" });
    expect(MAX_SETUP_COMMAND).toBe(MAX_SHELL_COMMAND);
    expect(fail(() => mergeWorktreeSettings(undefined, { setup: { command: "x".repeat(MAX_SHELL_COMMAND + 1) } }))).toEqual([400, "bad_worktree_settings", { field: "setup" }]);
    const secret = `sr3-o7-${"s".repeat(24)}`;
    expect(mergeWorktreeSettings(undefined, { setup: { command: `echo ${secret}` } })).toEqual({ setup: { command: `echo ${secret}` } });
    registerSecret(secret, "a test secret");
    expect(fail(() => mergeWorktreeSettings(undefined, { setup: { command: `echo ${secret}` } }))).toEqual([400, "bad_worktree_settings", { field: "setup" }]);
    expect(readWorktreeSettings({ setup: { command: `echo ${secret}` } })).toEqual({ setup: { command: `echo ${secret}` } });
  });
  test("read: broken fields dropped (logged), good ones kept", () => {
    const lines: string[] = [];
    expect(readWorktreeSettings({ env: "worktree", base: { kind: "ref", ref: "nope" }, copy: { use: "custom", patterns: [".env"] }, fetch: "x" }, (l) => lines.push(l))).toEqual({ env: "worktree", copy: { use: "custom", patterns: [".env"] } });
    expect(lines.length).toBe(1);
    expect(readWorktreeSettings("junk")).toBeUndefined();
    expect(readWorktreeSettings(undefined)).toBeUndefined();
  });
  test("ProjectStore: stored compact in projects.json (D638: a picked env kept, here too), an old file = defaults, the row's {env, set, chosen}", () => {
    const dir = tmpHome("piayn-unit-wts-"), file = join(dir, "projects.json"), folder = join(dir, "f");
    mkdirSync(folder);
    writeFileSync(file, JSON.stringify({ v: 1, projects: [{ id: "pabcdefghij", path: folder, name: "", color: null, createdAt: 1, lastUsed: 1 }] }));
    const st = new ProjectStore({ file });
    st.load();
    expect(st.get("pabcdefghij")!.worktree).toBeUndefined();
    expect(st.row(st.get("pabcdefghij")!).worktree).toEqual({ env: "here", set: false, chosen: false });
    // (D638) never picked: ask where a worktree can be made (as the server last found), else here
    st.capable.set("pabcdefghij", true);
    expect(st.row(st.get("pabcdefghij")!).worktree).toEqual({ env: "ask", set: false, chosen: false });
    st.setWorktree("pabcdefghij", { env: "here" });
    expect(JSON.parse(readFileSync(file, "utf8")).projects[0].worktree).toEqual({ env: "here" });
    expect(st.row(st.get("pabcdefghij")!).worktree).toEqual({ env: "here", set: true, chosen: true });
    st.setWorktree("pabcdefghij", { env: "ask", fetch: false });
    expect(JSON.parse(readFileSync(file, "utf8")).projects[0].worktree).toEqual({ env: "ask" });
    const again = new ProjectStore({ file });
    again.load();
    expect(again.row(again.get("pabcdefghij")!).worktree).toEqual({ env: "ask", set: true, chosen: true });
    again.setWorktree("pabcdefghij", { env: null });
    expect("worktree" in JSON.parse(readFileSync(file, "utf8")).projects[0]).toBe(false);
    expect(fail(() => again.setWorktree("pzzzzzzzzzz", {}))).toEqual([404, "no_such_project", undefined]);
  });
});
