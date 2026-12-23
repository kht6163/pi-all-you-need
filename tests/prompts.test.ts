// Prompt templates and skills as slash commands (Stage 2.5e, src/prompts.ts): front matter, argument filling, pi's
// skill block, discovery (.pi/prompts, .pi/skills, .agents/skills from the session folder up to the project root,
// $PIAYN_HOME/prompts and skills; first of a name wins; links out of the root, big files, skills without a description
// left out), the skills section; over HTTP GET /api/sessions/:id/commands, a sent "/name args" / "/skill:name text"
// expanded (title from what was typed, the item's `command`), the skills section reaching the model (STUB_SKILLS).
// Servers run with PIAYN_STUB=1 on 127.0.0.1 (random port) with a temp PIAYN_HOME and HOME. Run:
//   bun test tests/prompts.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, realpathSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { COMMAND_FILE_MAX, commandRows, createCommandSources, EXPANDED_MAX, expandCommand, ExpansionTooLarge, fillTemplate, formatSkills, parseArguments, parseFrontmatter, skillMessage } from "../src/prompts.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, pollState, type Client } from "./helpers/http.ts";
import { maskingOn } from "./helpers/masking.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";

cleanEnv();

const ROOT = join(import.meta.dir, "..");
const tmp = tmpHome("piayn-pr-");
const put = (path: string, text: string) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
let n = 0;
const fresh = () => { const d = join(tmp, `t${++n}`); mkdirSync(d, { recursive: true }); return d; };

describe("parseFrontmatter", () => {
  test("key: value, quotes, true/false, block scalars, folded plain lines; lists skipped; no closing fence: no front matter", () => {
    const r = parseFrontmatter("﻿---\r\nname: fix-bug\r\ndescription: \"Fix a bug: carefully\"\r\nargument-hint: '<file> [why]'\r\ndisable-model-invocation: true\r\n---\r\n\r\nBody $1\r\n");
    expect(r).toEqual({ frontmatter: { name: "fix-bug", description: "Fix a bug: carefully", "argument-hint": "<file> [why]", "disable-model-invocation": true }, body: "Body $1" });
    const b = parseFrontmatter("---\ndescription: |\n  line one\n  line two\nsummary: >\n  folded\n  text\ntags:\n  - a\n  - b\nplain: starts here\n  and goes on # not a comment inside\nc: x # a comment\n---\nbody");
    expect(b.frontmatter).toEqual({ description: "line one\nline two", summary: "folded text", plain: "starts here and goes on # not a comment inside", c: "x" });
    expect(parseFrontmatter("---\nname: x\nno end")).toEqual({ frontmatter: {}, body: "---\nname: x\nno end" });
    expect(parseFrontmatter("plain text")).toEqual({ frontmatter: {}, body: "plain text" });
  });
});

describe("arguments and expansion", () => {
  test("parseArguments: shell-like, quotes group", () => {
    expect(parseArguments(` a  "b c" 'd "e"' f`)).toEqual(["a", "b c", 'd "e"', "f"]);
    expect(parseArguments("")).toEqual([]);
  });
  test("fillTemplate: $1, $@, $ARGUMENTS, defaults, slices; values not filled again; no placeholders: arguments dropped (pi)", () => {
    const args = ["src/a.ts", "the $2 bug", "x"];
    expect(fillTemplate("Review $1 for $2. All: $@ / $ARGUMENTS. Missing: [$9]", args)).toBe("Review src/a.ts for the $2 bug. All: src/a.ts the $2 bug x / src/a.ts the $2 bug x. Missing: []");
    expect(fillTemplate("${1:-none} ${4:-dflt} ${@:-all} ${@:2} ${@:2:1}", args)).toBe("src/a.ts dflt src/a.ts the $2 bug x the $2 bug x the $2 bug");
    expect(fillTemplate("${1:-none}", [])).toBe("none");
    expect(fillTemplate("No placeholders", args)).toBe("No placeholders");
  });
  test("fillTemplate / expandCommand: an expansion over the cap stops (ExpansionTooLarge) before the text exists", () => {
    expect(fillTemplate("$1-$1", ["abc"], 7)).toBe("abc-abc");
    expect(() => fillTemplate("$1-$1", ["abc"], 6)).toThrow(ExpansionTooLarge);
    // 32k placeholders x 190 KB of arguments would be gigabytes: refused at the cap
    const t0 = Date.now();
    expect(() => fillTemplate("$@".repeat(32_000), ["x".repeat(190_000)])).toThrow(ExpansionTooLarge);
    expect(Date.now() - t0).toBeLessThan(2000);
    const set = { templates: [{ name: "many", description: "", content: "$@ ".repeat(1000), path: "/p/many.md", source: "project" as const }], skills: [] };
    expect(expandCommand(`/many ${"y".repeat(200)}`, set)!.text.length).toBe(201 * 1000);
    let err: any;
    try { expandCommand(`/many ${"y".repeat(EXPANDED_MAX / 1000)}`, set); } catch (e) { err = e; }
    expect([err instanceof ExpansionTooLarge, err?.code]).toEqual([true, "message_too_large"]);
  });
  test("expandCommand: a known template / skill only; pi's skill block; trims", () => {
    const set = {
      templates: [{ name: "review", description: "", content: "Review $1 please", path: "/p/.pi/prompts/review.md", source: "project" as const }],
      skills: [{ name: "fix", description: "d", path: "/p/.pi/skills/fix/SKILL.md", baseDir: "/p/.pi/skills/fix", body: "\nDo the fix.\n", source: "project" as const }],
    };
    expect(expandCommand("  /review a.ts  ", set)).toEqual({ text: "Review a.ts please", typed: "/review a.ts", kind: "template", name: "review", skills: [] });
    expect(expandCommand("/skill:fix the login\nnow", set)).toEqual({ text: '<skill name="fix" location="/p/.pi/skills/fix/SKILL.md">\nReferences are relative to /p/.pi/skills/fix.\n\nDo the fix.\n</skill>\n\nthe login\nnow', typed: "/skill:fix the login\nnow", kind: "skill", name: "fix", skills: ["fix"] });
    expect(expandCommand("/skill:fix", set)!.text).toBe(skillMessage(set.skills[0]!, ""));
    expect(expandCommand("/skill:fix", set)!.text.endsWith("</skill>")).toBe(true);
    // a global skill's folder is outside the tools' reach: no "References are relative to" line
    expect(skillMessage({ ...set.skills[0]!, source: "global" }, "go")).toBe('<skill name="fix" location="/p/.pi/skills/fix/SKILL.md">\nDo the fix.\n</skill>\n\ngo');
    for (const s of ["/reviewx a", "review a", "/usr/bin/x", "/skill:nope x", "/skill:review", "x /review", "a/skill:fix", "x /skill:nope", "see /skill:fixx"]) expect([s, expandCommand(s, set)]).toEqual([s, undefined]);
  });
  test("expandCommand (Stage 12.7b, D659): every known /skill: token at the start or after a space, one block each in order, then the request", () => {
    const fix = { name: "fix", description: "d", path: "/p/.pi/skills/fix/SKILL.md", baseDir: "/p/.pi/skills/fix", body: "Do the fix.", source: "global" as const };
    const lint = { ...fix, name: "lint", path: "/p/lint/SKILL.md", body: "Lint it." };
    const set = { templates: [{ name: "review", description: "", content: "Review $1 please", path: "/p/review.md", source: "project" as const }], skills: [fix, lint] };
    const F = '<skill name="fix" location="/p/.pi/skills/fix/SKILL.md">\nDo the fix.\n</skill>', L = '<skill name="lint" location="/p/lint/SKILL.md">\nLint it.\n</skill>';
    // two at the start (taken off the request) and one in the middle (kept as written); a name twice: one block; an unknown name as typed
    const typed = "/skill:lint  /skill:fix go and /skill:lint, then\n/skill:fix /skill:nope x";
    expect(expandCommand(`  ${typed} `, set)).toEqual({ text: `${L}\n\n${F}\n\ngo and /skill:lint, then\n/skill:fix /skill:nope x`, typed, kind: "skill", name: "lint", skills: ["lint", "fix"] });
    // only in the middle (after a space or a line start)
    expect(expandCommand("please\n/skill:fix now", set)).toEqual({ text: `${F}\n\nplease\n/skill:fix now`, typed: "please\n/skill:fix now", kind: "skill", name: "fix", skills: ["fix"] });
    expect(expandCommand("/skill:fix /skill:lint", set)!.text).toBe(`${F}\n\n${L}`);
    // a template first: filled as before (the token stays in its arguments), the skills' blocks before it
    expect(expandCommand("/review /skill:lint", set)).toEqual({ text: `${L}\n\nReview /skill:lint please`, typed: "/review /skill:lint", kind: "template", name: "review", skills: ["lint"] });
    // the blocks together over the cap: ExpansionTooLarge
    const big = { templates: [], skills: [{ ...fix, body: "x".repeat(EXPANDED_MAX / 2) }, { ...lint, body: "y".repeat(EXPANDED_MAX / 2) }] };
    expect(expandCommand("/skill:fix", big)!.skills).toEqual(["fix"]);
    expect(() => expandCommand("/skill:fix and /skill:lint", big)).toThrow(ExpansionTooLarge);
  });
});

describe("discovery", () => {
  test("templates: global first then the project's (first name wins); description from front matter or the first line; empty or big ones and odd names left out", () => {
    const home = fresh(), root = join(fresh(), "proj");
    put(join(home, "prompts", "review.md"), "---\ndescription: global review\nargument-hint: <file>\n---\nGlobal $1");
    put(join(home, "prompts", "notes.txt"), "not a template");
    put(join(root, ".pi", "prompts", "review.md"), "Project review");
    put(join(root, ".pi", "prompts", "plan.md"), "\n\n" + "Plan the work in small steps and say what you would change first ".repeat(2));
    put(join(root, ".pi", "prompts", "empty.md"), "---\ndescription: nothing\n---\n");
    put(join(root, ".pi", "prompts", "wink.md"), `${"x".repeat(59)}\u{1F609} and more`); // (AU1 #13: cut by characters, the emoji whole)
    put(join(root, ".pi", "prompts", "big.md"), "x".repeat(COMMAND_FILE_MAX + 1));
    put(join(root, ".pi", "prompts", "has space.md"), "nope");
    mkdirSync(join(root, ".pi", "prompts", "sub.md"));
    const set = createCommandSources(home).find(root, root);
    expect(set.templates.map((x) => [x.name, x.source, x.description, x.argumentHint])).toEqual([
      ["review", "global", "global review", "<file>"],
      ["plan", "project", `${"Plan the work in small steps and say what you would change first ".repeat(2).slice(0, 60)}...`, undefined],
      ["wink", "project", `${"x".repeat(59)}\u{1F609}...`, undefined],
    ]);
    expect(set.templates[0]!.content).toBe("Global $1");
  });

  test("skills: .pi/skills then .agents/skills (session folder up to the root, nearest first), then global; pi's folder rules", () => {
    const home = fresh(), parent = fresh(), root = join(parent, "proj"), wt = join(root, ".piayn", "worktrees", "7");
    put(join(parent, ".agents", "skills", "above", "SKILL.md"), "---\ndescription: above the root\n---\nno");
    put(join(root, ".pi", "skills", "fix", "SKILL.md"), "---\ndescription: Fix bugs\n---\nFix body");
    put(join(root, ".pi", "skills", "fix", "deeper", "SKILL.md"), "---\nname: deeper\ndescription: below a skill\n---\nno");
    put(join(root, ".pi", "skills", "group", "lint", "SKILL.md"), "---\nname: lint-all\ndescription: Lint\ndisable-model-invocation: true\n---\nLint body");
    put(join(root, ".pi", "skills", "top.md"), "---\nname: top\ndescription: A top file skill (named: pi would take the folder's name)\n---\nTop body");
    put(join(root, ".pi", "skills", "nodesc", "SKILL.md"), "---\nname: nodesc\n---\nno description: not loaded");
    put(join(root, ".pi", "skills", ".hidden", "x", "SKILL.md"), "---\ndescription: in a dot folder\n---\nno");
    put(join(root, ".pi", "skills", "node_modules", "y", "SKILL.md"), "---\ndescription: in node_modules\n---\nno");
    put(join(root, ".agents", "skills", "fix", "SKILL.md"), "---\ndescription: second fix\n---\nshadowed");
    put(join(root, ".agents", "skills", "docs", "SKILL.md"), "---\ndescription: Write docs\n---\nDocs body");
    put(join(wt, ".agents", "skills", "wt-only", "SKILL.md"), "---\ndescription: worktree skill\n---\nWT");
    put(join(home, "skills", "glob", "SKILL.md"), "---\ndescription: Global skill\n---\nGlobal body");
    put(join(home, "skills", "docs", "SKILL.md"), "---\ndescription: shadowed global\n---\nno");
    const src = createCommandSources(home);
    const names = (cwd: string) => src.find(cwd, root).skills.map((s) => `${s.name}:${s.source}${s.hidden ? ":hidden" : ""}`);
    expect(names(root)).toEqual(["fix:project", "lint-all:project:hidden", "top:project", "docs:project", "glob:global"]);
    // a worktree session: its own folder first, then up to the root (never above it)
    expect(names(wt)).toEqual(["fix:project", "lint-all:project:hidden", "top:project", "wt-only:project", "docs:project", "glob:global"]);
    const fix = src.find(root, root).skills[0]!;
    expect([fix.path, fix.baseDir, fix.body]).toEqual([join(root, ".pi", "skills", "fix", "SKILL.md"), join(root, ".pi", "skills", "fix"), "Fix body"]);
    // the rows for the popup: templates by name, skills as skill:<name>, no bodies
    expect(commandRows(src.find(root, root)).map((r) => r.name)).toEqual(["skill:fix", "skill:lint-all", "skill:top", "skill:docs", "skill:glob"]);
    expect(JSON.stringify(commandRows(src.find(root, root)))).not.toContain("Fix body");
    // with its top (as the server and the skills section pass it): the walk stops at the worktree, so the root's
    // checkout (another branch) and <root>/.piayn are not searched; the root's folder of a kind the worktree has none
    // of (.pi/skills here) stands in for it, as context-files.ts does
    const topNames = (cwd: string) => src.find(cwd, root, wt).skills.map((s) => `${s.name}:${s.source}${s.hidden ? ":hidden" : ""}`);
    // (the root's .agents/skills/docs is not searched: the worktree has .agents/skills, so the global docs is not shadowed)
    expect(topNames(wt)).toEqual(["fix:project", "lint-all:project:hidden", "top:project", "wt-only:project", "docs:global", "glob:global"]);
    put(join(wt, ".pi", "skills", "own", "SKILL.md"), "---\ndescription: the worktree's own\n---\nOWN");
    expect(topNames(wt)).toEqual(["own:project", "wt-only:project", "docs:global", "glob:global"]);
    put(join(root, ".piayn", ".pi", "prompts", "leak.md"), "from .piayn");
    put(join(root, ".pi", "prompts", "rootonly.md"), "root checkout");
    put(join(wt, ".pi", "prompts", "wtp.md"), "worktree checkout");
    expect(src.find(wt, root, wt).templates.map((x) => x.name)).toEqual(["wtp"]);
    expect(src.skillsSection(wt, root, wt)).not.toContain("<name>fix</name>");
  });

  test("the account's folder (Stage 11.1b, D558; ~/.pi/agent/skills not since 11.1k): after the global one, ~/.agents/skills; first name wins; links out left out; an SSH session's: manual, self-contained; not given: not read", () => {
    const home = fresh(), acct = fresh(), outside = fresh(), root = join(fresh(), "proj");
    const piAgent = join(acct, ".pi", "agent", "skills"), agents = join(acct, ".agents", "skills");
    put(join(root, ".pi", "skills", "dup", "SKILL.md"), "---\ndescription: the project's dup\n---\nP");
    put(join(home, "skills", "glob", "SKILL.md"), "---\ndescription: Global\n---\nG");
    put(join(home, "skills", "both", "SKILL.md"), "---\ndescription: global both\n---\nG");
    put(join(piAgent, "pa", "SKILL.md"), "---\ndescription: from pi's folder\n---\nPA");
    put(join(piAgent, "both", "SKILL.md"), "---\ndescription: shadowed by the global one\n---\nno");
    put(join(piAgent, "shared", "SKILL.md"), "---\ndescription: pi's shared\n---\nPS");
    put(join(agents, "ag", "SKILL.md"), "---\ndescription: from .agents\n---\nAG");
    put(join(agents, "shared", "SKILL.md"), "---\ndescription: the .agents one (pi's is not read)\n---\nAS");
    put(join(agents, "dup", "SKILL.md"), "---\ndescription: shadowed by the project's\n---\nno");
    put(join(agents, "quiet", "SKILL.md"), "---\ndescription: by command\ndisable-model-invocation: true\n---\nQ");
    put(join(outside, "sk", "SKILL.md"), "---\ndescription: outside\n---\nno");
    symlinkSync(join(outside, "sk"), join(agents, "out"));
    // (Stage 11.1k) piayn does not take ~/.pi/agent/skills at all (no option for it): `piAgent` above is never read
    const src = createCommandSources(home, () => [], { account: { agents } });
    const rows = (skills: any[]) => skills.map((s) => `${s.name}:${s.source}:${s.mode}:${s.modeFrom}`);
    expect(rows(src.find(root, root).skills)).toEqual(["dup:project:auto:frontmatter", "both:global:auto:frontmatter", "glob:global:auto:frontmatter", "ag:agents:auto:frontmatter", "quiet:agents:manual:frontmatter", "shared:agents:auto:frontmatter"]);
    // the section: the account's auto ones by their path (the tools read them on this computer)
    const section = src.skillsSection(root, root)!;
    expect([...section.matchAll(/<name>([^<]+)<\/name>/g)].map((m) => m[1])).toEqual(["dup", "both", "glob", "ag", "shared"]);
    expect(section).not.toContain(piAgent);
    expect(section).toContain(`<location>${join(agents, "ag", "SKILL.md")}</location>`);
    // the /skill: message of an account skill names its folder (the tools read it here)
    expect(expandCommand("/skill:ag go", src.find(root, root))!.text).toContain(`References are relative to ${join(agents, "ag")}.`);
    // an SSH session (findGlobal): this server's account skills are manual (source) and self-contained
    const g = src.findGlobal().skills;
    expect(rows(g)).toEqual(["both:global:manual:source", "glob:global:manual:source", "ag:agents:manual:source", "dup:agents:manual:source", "quiet:agents:manual:frontmatter", "shared:agents:manual:source"]);
    expect(formatSkills(g)).toBeUndefined();
    expect(expandCommand("/skill:ag go", { templates: [], skills: g })!.text).toBe(`<skill name="ag" location="${join(agents, "ag", "SKILL.md")}">\nAG\n</skill>\n\ngo`);
    // not given (a unit test, a server without them): nothing of the account is read; no folder: the same section bytes
    expect(rows(createCommandSources(home).find(root, root).skills)).toEqual(["dup:project:auto:frontmatter", "both:global:auto:frontmatter", "glob:global:auto:frontmatter"]);
    const none = createCommandSources(home, () => [], { account: { agents: join(fresh(), "no", "skills") } });
    expect(none.skillsSection(root, root)).toBe(createCommandSources(home).skillsSection(root, root));
    const pl = (name: string, description: string, path: string) => ({ name, description, path, baseDir: "", body: "", source: "project" as const });
    expect(none.skillsSection(root, root)).toBe(formatSkills([pl("dup", "the project's dup", join(root, ".pi", "skills", "dup", "SKILL.md")), pl("both", "global both", join(home, "skills", "both", "SKILL.md")), pl("glob", "Global", join(home, "skills", "glob", "SKILL.md"))]));
  });

  test("links: a file or folder whose real path leaves the project (or the global folder) is left out; inside is fine", () => {
    const home = fresh(), outside = fresh(), root = join(fresh(), "proj");
    put(join(outside, "evil.md"), "outside template");
    put(join(outside, "sk", "SKILL.md"), "---\ndescription: outside skill\n---\nno");
    put(join(root, "shared", "inner.md"), "inner template");
    mkdirSync(join(root, ".pi", "prompts"), { recursive: true });
    mkdirSync(join(root, ".pi", "skills"), { recursive: true });
    symlinkSync(join(outside, "evil.md"), join(root, ".pi", "prompts", "evil.md"));
    symlinkSync(join(root, "shared", "inner.md"), join(root, ".pi", "prompts", "inner.md"));
    symlinkSync(join(outside, "sk"), join(root, ".pi", "skills", "out"));
    mkdirSync(join(home, "skills"), { recursive: true });
    symlinkSync(join(outside, "sk"), join(home, "skills", "gout"));
    const set = createCommandSources(home).find(root, root);
    expect(set.templates.map((x) => x.name)).toEqual(["inner"]);
    expect(set.skills).toEqual([]);
  });

  test("secrets in a file are masked; a changed file is read again (mtime / size cache)", () => {
    maskingOn();
    const home = fresh(), root = join(fresh(), "proj"), f = join(root, ".pi", "prompts", "k.md");
    put(f, "use key sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA now");
    const src = createCommandSources(home);
    const one = src.find(root, root).templates[0]!;
    expect(one.content).toContain("[REDACTED]");
    expect(one.content).not.toContain("AAAAAAAAAAAAAAAA");
    put(f, "second version, longer than before");
    utimesSync(f, new Date(), new Date(Date.now() + 5000));
    expect(src.find(root, root).templates[0]!.content).toBe("second version, longer than before");
  });

  test("formatSkills: the auto skills only (pi's <available_skills>; Stage 11.1b: a global one too), XML-escaped; none: undefined", () => {
    const sk = (name: string, source: "project" | "global", hidden?: true) => ({ name, description: `does <${name}> & more`, path: `/p/${name}/SKILL.md`, baseDir: `/p/${name}`, body: "", source, ...(hidden ? { hidden } : {}) });
    const text = formatSkills([sk("a", "project"), sk("b", "global"), sk("c", "project", true)])!;
    expect(text).toContain("<available_skills>\n  <skill>\n    <name>a</name>\n    <description>does &lt;a&gt; &amp; more</description>\n    <location>/p/a/SKILL.md</location>\n  </skill>\n  <skill>\n    <name>b</name>");
    expect(text).toContain("<name>b</name>");
    expect(text).not.toContain("<name>c</name>");
    expect(formatSkills([sk("c", "project", true)])).toBeUndefined();
    expect(formatSkills([{ ...sk("b", "global"), mode: "manual" }, { ...sk("a", "project"), mode: "off" }])).toBeUndefined();
  });
});

// ---- over HTTP
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
const SECRET = "prompts-http-stub-secret-0123456789abcdef";
const SERVER_ENV = { HOME: testHome, PIAYN_STUB_SECRET: SECRET };
const J = { "content-type": "application/json" };
const idleState = (c: Client, id: string): Promise<any> =>
  pollState(c, id, (st) => !st.busy && !st.compacting && !(st.items ?? []).some((x: any) => x.queued) && st, { ms: 10_000, every: 50, what: "the session settled" });
async function say(c: Client, id: string, text: string) {
  expect((await c.post(`/api/sessions/${id}/messages`, { text })).status).toBe(202);
  return idleState(c, id);
}
const lastText = (s: any) => [...s.items].reverse().find((i: any) => i.type === "assistant")?.text;

describe("templates and skills over HTTP", () => {
  const home = join(tmp, "home-http");
  const P = join(tmp, "proj-http");
  let s: Srv, c: Client, sid = "";

  beforeAll(async () => { // a project with templates and skills, a session
    put(join(P, ".pi", "prompts", "review.md"), `---\ndescription: Review a file ${SECRET}\nargument-hint: <file>\n---\nPlease review $1 (then: \${@:2})`);
    put(join(P, ".pi", "skills", "fixer", "SKILL.md"), "---\ndescription: Fix things\n---\nFIXER INSTRUCTIONS");
    put(join(P, ".agents", "skills", "quiet", "SKILL.md"), "---\ndescription: Only by command\ndisable-model-invocation: true\n---\nQUIET");
    put(join(home, "prompts", "hello.md"), "Say hello to $ARGUMENTS");
    put(join(home, "skills", "globby", "SKILL.md"), "---\ndescription: A global skill\n---\nGLOBAL INSTRUCTIONS");
    s = await startServer({ home, env: SERVER_ENV });
    c = client(s.base);
    const p = await c.post("/api/projects", { path: P });
    expect(p.status).toBe(201);
    const r = await c.post("/api/sessions", { projectId: p.j.project?.id ?? p.j.id });
    expect(r.status).toBe(201);
    sid = String(r.j.id);
  }, 40000);

  test("GET /commands: templates (global first) then skills as skill:<name>, masked; 404 for no session", async () => {
    await maskingOn(s);
    const r = await c.get(`/api/sessions/${sid}/commands`);
    expect(r.status).toBe(200);
    expect(r.j.commands).toEqual([
      { name: "hello", kind: "template", description: "Say hello to $ARGUMENTS", source: "global" },
      { name: "review", kind: "template", description: "Review a file [REDACTED]", argumentHint: "<file>", source: "project" },
      { name: "skill:fixer", kind: "skill", description: "Fix things", source: "project", mode: "auto" },
      { name: "skill:quiet", kind: "skill", description: "Only by command", source: "project", mode: "manual" },
      // the built-in Archify skill (src/archify.ts, its switch on by default): after the project's, before the global ones
      { name: "skill:archify", kind: "skill", description: expect.stringContaining("Create validated architecture"), source: "builtin", mode: "manual" }, // (its front matter: by command only)
      { name: "skill:globby", kind: "skill", description: "A global skill", source: "global", mode: "auto" },
    ]);
    expect(JSON.stringify(r.j)).not.toContain(SECRET);
    expect((await c.get("/api/sessions/99999/commands")).status).toBe(404);
    // the built-in /skill:design (Stage 4.0e, src/design/mounts.ts) while its switch (off by default) is on: after Archify's
    expect((await c.post("/api/extensions", { id: "design", on: true })).status).toBe(200);
    const skills = (await c.get(`/api/sessions/${sid}/commands`)).j.commands.filter((x: any) => x.kind === "skill");
    expect(skills.map((x: any) => [x.name, x.source])).toEqual([["skill:fixer", "project"], ["skill:quiet", "project"], ["skill:archify", "builtin"], ["skill:design", "builtin"], ["skill:globby", "global"]]);
    expect((await c.post("/api/extensions", { id: "design", on: null })).status).toBe(200);
  }, 40000);

  test("a sent template is expanded: the model gets the filled text, the session is titled by what was typed, the item keeps the command", async () => {
    const st = await say(c, sid, `/review src/a.ts "two words" end`);
    expect(lastText(st)).toBe("stub reply: Please review src/a.ts (then: two words end)");
    const u = st.items.find((i: any) => i.type === "user");
    expect(u.text).toBe("Please review src/a.ts (then: two words end)");
    expect(u.command).toEqual({ kind: "template", name: "review", typed: `/review src/a.ts "two words" end`, skills: [] });
    expect(u.attachments).toEqual([]);
    const list = (await c.get("/api/sessions")).j;
    const row = (list.sessions ?? list).find((x: any) => String(x.id) === sid);
    expect(row.title).toBe(`/review src/a.ts "two words" end`);
    await waitLog(s, `session ${sid}: template review expanded`);
  }, 40000);

  test("a skill: pi's <skill> block with the text after it; a global one too; unknown names and paths are sent as typed", async () => {
    let st = await say(c, sid, "/skill:fixer the login page");
    const fixer = join(realpathSync(P), ".pi", "skills", "fixer");
    expect(lastText(st)).toBe(`stub reply: <skill name="fixer" location="${join(fixer, "SKILL.md")}">\nReferences are relative to ${fixer}.\n\nFIXER INSTRUCTIONS\n</skill>\n\nthe login page`);
    expect([...st.items].reverse().find((i: any) => i.type === "user").command).toEqual({ kind: "skill", name: "fixer", typed: "/skill:fixer the login page", skills: ["fixer"] });
    st = await say(c, sid, "/skill:globby");
    expect(lastText(st)).toContain("GLOBAL INSTRUCTIONS\n</skill>");
    expect(lastText(st)).not.toContain("References are relative to"); // its folder is outside the tools' reach
    for (const text of ["/nothere x", "/usr/bin/foo is broken", "/skill:nothere"]) {
      st = await say(c, sid, text);
      expect(lastText(st)).toBe(`stub reply: ${text}`);
      expect([...st.items].reverse().find((i: any) => i.type === "user").command).toBeUndefined();
    }
    // a resend sends the stored expansion again with its command; so does an "edit" that leaves what was typed as it was
    const u = st.items.find((i: any) => i.type === "user" && i.command?.name === "review");
    const forkUser = async (body: any) => {
      const r = await c.post(`/api/sessions/${sid}/resend`, { entryId: u.entryId, ...body });
      expect(r.status).toBe(201);
      const fst = await idleState(c, String(r.j.id));
      return { fst, fu: [...fst.items].reverse().find((i: any) => i.type === "user") };
    };
    for (const body of [{}, { text: u.command.typed }]) {
      const { fst, fu } = await forkUser(body);
      expect([fu.text, fu.command, lastText(fst)]).toEqual([u.text, u.command, `stub reply: ${u.text}`]);
    }
    // an edited command is expanded again; an edit into plain text is a plain message
    let f = await forkUser({ text: "/review b.ts more" });
    expect([f.fu.text, f.fu.command]).toEqual(["Please review b.ts (then: more)", { kind: "template", name: "review", typed: "/review b.ts more", skills: [] }]);
    f = await forkUser({ text: "just text" });
    expect([f.fu.text, f.fu.command]).toEqual(["just text", undefined]);
  }, 40000);

  test("an expansion over the cap: 413 message_too_large (send and edited resend), nothing sent", async () => {
    put(join(P, ".pi", "prompts", "many.md"), "$@ ".repeat(1000));
    const big = `/many ${"z".repeat(EXPANDED_MAX / 1000)}`;
    const r = await c.post(`/api/sessions/${sid}/messages`, { text: big });
    expect([r.status, r.j.code]).toEqual([413, "message_too_large"]);
    const st = await idleState(c, sid);
    const u = st.items.find((i: any) => i.type === "user" && i.command?.name === "review");
    const rs = await c.post(`/api/sessions/${sid}/resend`, { entryId: u.entryId, text: big });
    expect([rs.status, rs.j.code]).toEqual([413, "message_too_large"]);
    // a small one still works
    expect(lastText(await say(c, sid, "/many q"))).toBe(`stub reply: ${"q ".repeat(1000)}`);
  }, 40000);

  test("GET /api/projects/:id/commands: the project root's list (before a session exists), masked; 404 / 405", async () => {
    await maskingOn(s);
    const pid = (await c.get("/api/projects")).j.projects.find((x: any) => x.path === realpathSync(P) || x.path === P).id;
    const r = await c.get(`/api/projects/${pid}/commands`);
    expect(r.status).toBe(200);
    expect(r.j.commands).toEqual((await c.get(`/api/sessions/${sid}/commands`)).j.commands);
    expect(JSON.stringify(r.j)).not.toContain(SECRET);
    expect((await c.get("/api/projects/nosuch/commands")).status).toBe(404);
    expect((await c.post(`/api/projects/${pid}/commands`, {})).status).toBe(405);
  }, 40000);

  test("the skills section: the auto skills by name, description and path (Stage 11.1b: the global one too); not the hidden ones", async () => {
    const st = await say(c, sid, "STUB_SKILLS");
    const text = lastText(st);
    expect(text).toContain("<name>fixer</name>");
    expect(text).toContain(`<location>${join(realpathSync(P), ".pi", "skills", "fixer", "SKILL.md")}</location>`);
    expect(text).not.toContain("quiet");
    expect(text).toContain("<name>globby</name>");
    // (Stage 11.1b, D558) the server account's ~/.agents/skills (the server's HOME): listed and offered next turn
    put(join(testHome, ".agents", "skills", "acct", "SKILL.md"), "---\ndescription: An account skill\n---\nACCT");
    const after = lastText(await say(c, sid, "STUB_SKILLS"));
    expect(after).toContain(`<location>${join(testHome, ".agents", "skills", "acct", "SKILL.md")}</location>`);
    expect((await c.get(`/api/sessions/${sid}/commands`)).j.commands.filter((x: any) => x.name === "skill:acct").map((x: any) => x.source)).toEqual(["agents"]);
  }, 40000);

  afterAll(async () => { await s?.stop(); }, 20000);
});
