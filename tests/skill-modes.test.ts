// Skills' load modes (Stage 11.1b, D559; src/skills/modes.ts, src/prompts.ts modeFor, src/features/skills.ts): the
// store's file (shape, 600, atomic, bad input), the order that decides a mode (the project's override, the global one,
// the front matter, the source), off (not listed, not offered, /skill: refused), and over HTTP GET /api/skills, POST
// /api/skills/mode, the `skills` SSE event and the next turn's skills section (a session whose project's skills did not
// change keeps its bytes). Servers run with PIAYN_STUB=1 on 127.0.0.1 (random port), a temp PIAYN_HOME and HOME. Run:
//   bun run t tests/skill-modes.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { commandRows, createCommandSources, expandCommand, formatSkills, modeFor, SkillOff, type Skill } from "../src/prompts.ts";
import { createSkillModes, SkillModeError } from "../src/skills/modes.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, pollState, sseEvents, type Client } from "./helpers/http.ts";
import { startServer, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-skm-");
const put = (path: string, text: string) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
let n = 0;
const fresh = () => { const d = join(tmp, `t${++n}`); mkdirSync(d, { recursive: true }); return d; };
const PA = "pabcdefghij", PB = "pbcdefghijk";

describe("the store (data/skill-modes.json)", () => {
  test("its shape, 600, written atomically; null removes; an emptied project goes; bad input refused; a broken file counts as empty", () => {
    const data = join(fresh(), "data");
    const logs: string[] = [];
    const m = createSkillModes(data, (l) => logs.push(l));
    expect(m.overrides(PA)).toEqual({ global: {} });
    expect(m.set("lint", "off")).toBe(true);
    expect(m.set("lint", "off")).toBe(false); // the same: nothing written
    expect(m.set("lint", "auto", PA)).toBe(true);
    expect(m.set("__proto__", "manual", PA)).toBe(true); // a name like any other
    expect(JSON.parse(readFileSync(m.file, "utf8"))).toEqual({ global: { lint: "off" }, projects: { [PA]: JSON.parse('{"lint":"auto","__proto__":"manual"}') } });
    expect(statSync(m.file).mode & 0o777).toBe(0o600);
    expect(readdirSync(data)).toEqual(["skill-modes.json"]); // no temp file left
    expect({ ...m.overrides(PA).project }).toEqual(JSON.parse('{"lint":"auto","__proto__":"manual"}'));
    expect(m.overrides(PB)).toEqual({ global: { lint: "off" } });
    // a new store reads the file
    expect(createSkillModes(data).overrides(PA).project?.lint).toBe("auto");
    expect(m.set("lint", null, PA)).toBe(true);
    expect(m.set("__proto__", null, PA)).toBe(true);
    expect(JSON.parse(readFileSync(m.file, "utf8"))).toEqual({ global: { lint: "off" }, projects: {} });
    for (const [name, mode, project, field] of [["has space", "off", undefined, "name"], ["x", "sometimes", undefined, "mode"], ["x", undefined, undefined, "mode"], ["x", "off", "../p", "project"], [3, "off", undefined, "name"]] as const) {
      let e: any;
      try { m.set(name, mode, project); } catch (x) { e = x; }
      expect([String(name), e instanceof SkillModeError, e?.code, e?.status, e?.params?.field]).toEqual([String(name), true, "bad_skill_mode", 400, field]);
    }
    // a file that is not JSON, or holds entries that are not a name and a mode: those are not used
    writeFileSync(m.file, "{not json");
    expect(createSkillModes(data, (l) => logs.push(l)).overrides()).toEqual({ global: {} });
    expect(logs.at(-1)).toBe("skill modes: skill-modes.json is not JSON: none used");
    writeFileSync(m.file, JSON.stringify({ global: { ok: "manual", "bad name": "off", x: "maybe" }, projects: { [PA]: { y: "off" }, nope: { z: "off" } } }));
    expect(createSkillModes(data).all()).toEqual({ global: { ok: "manual" }, projects: { [PA]: { y: "off" } } });
  });
});

describe("the order that decides a mode", () => {
  const sk = (name: string, source: Skill["source"], hidden?: true): Skill => ({ name, description: `${name} does things`, path: `/s/${name}/SKILL.md`, baseDir: `/s/${name}`, body: name.toUpperCase(), source, ...(hidden ? { hidden } : {}) });
  test("the project's override beats the global one, which beats the front matter; the source limits an SSH session's account skills", () => {
    const ov = { global: { a: "off", b: "manual", c: "auto" } as const, project: { a: "auto", d: "off" } as const };
    expect(modeFor(sk("a", "project"), false, ov)).toEqual({ mode: "auto", modeFrom: "project" });
    expect(modeFor(sk("b", "project"), false, ov)).toEqual({ mode: "manual", modeFrom: "global" });
    expect(modeFor(sk("c", "project", true), false, ov)).toEqual({ mode: "auto", modeFrom: "global" }); // an override beats the front matter
    expect(modeFor(sk("d", "builtin"), false, ov)).toEqual({ mode: "off", modeFrom: "project" });
    expect(modeFor(sk("e", "project"), false, ov)).toEqual({ mode: "auto", modeFrom: "frontmatter" });
    expect(modeFor(sk("e", "global", true), false, ov)).toEqual({ mode: "manual", modeFrom: "frontmatter" });
    expect(modeFor(sk("e", "agents"), false)).toEqual({ mode: "auto", modeFrom: "frontmatter" });
    // an SSH session: this server's account folders cannot be auto (not even by an override); off stays off
    for (const src of ["global", "agents"] as const) {
      expect([src, modeFor(sk("c", src), true, ov)]).toEqual([src, { mode: "manual", modeFrom: "source" }]);
      expect([src, modeFor(sk("x", src), true)]).toEqual([src, { mode: "manual", modeFrom: "source" }]);
      expect([src, modeFor(sk("d", src), true, ov)]).toEqual([src, { mode: "off", modeFrom: "project" }]);
    }
    expect(modeFor(sk("c", "remote-agents"), true, ov)).toEqual({ mode: "auto", modeFrom: "global" });
    expect(modeFor(sk("c", "builtin"), true, ov)).toEqual({ mode: "auto", modeFrom: "global" });
  });

  test("off: not in the section, not offered, /skill: refused (SkillOff 409 skill_off); a manual one is offered, not listed", () => {
    const home = fresh(), root = join(fresh(), "proj");
    put(join(root, ".pi", "skills", "aa", "SKILL.md"), "---\ndescription: first\n---\nAA");
    put(join(root, ".pi", "skills", "bb", "SKILL.md"), "---\ndescription: second\n---\nBB");
    put(join(home, "skills", "aa", "SKILL.md"), "---\ndescription: shadowed by the project's\n---\nno");
    const store = createSkillModes(join(home, "data"));
    const src = createCommandSources(home, () => [], { modes: (p) => store.overrides(p) });
    const before = src.skillsSection(root, root, undefined, PA);
    store.set("aa", "off", PA);
    store.set("bb", "manual");
    const set = src.find(root, root, undefined, PA);
    expect(set.skills.map((s) => `${s.name}:${s.source}:${s.mode}:${s.modeFrom}`)).toEqual(["aa:project:off:project", "bb:project:manual:global"]);
    expect(src.skillsSection(root, root, undefined, PA)).toBeUndefined();
    expect(formatSkills(set.skills)).toBeUndefined();
    expect(commandRows(set).map((r) => [r.name, (r as any).mode])).toEqual([["skill:bb", "manual"]]);
    let e: any;
    try { expandCommand("/skill:aa go", set); } catch (x) { e = x; }
    expect([e instanceof SkillOff, e?.code, e?.status, e?.params]).toEqual([true, "skill_off", 409, { name: "aa" }]);
    // (Stage 12.7b, D659) also in the middle, after a skill that is on
    e = undefined;
    try { expandCommand("/skill:bb go and /skill:aa", set); } catch (x) { e = x; }
    expect([e instanceof SkillOff, e?.code, e?.params]).toEqual([true, "skill_off", { name: "aa" }]);
    expect(expandCommand("/skill:bb go", set)!.text).toContain("BB");
    // the other project: only the global override applies (aa is not off there)
    expect(src.find(root, root, undefined, PB).skills.map((s) => `${s.name}:${s.mode}`)).toEqual(["aa:auto", "bb:manual"]);
    store.set("aa", null, PA);
    store.set("bb", null);
    expect(src.skillsSection(root, root, undefined, PA)).toBe(before); // back to the same bytes
  });
});

describe("over HTTP", () => {
  const home = join(tmp, "home-http");
  const P = join(tmp, "proj-a"), Q = join(tmp, "proj-b");
  let s: Srv, c: Client, pa = "", pb = "", sa = "", sb = "";
  const idle = (id: string): Promise<any> => pollState(c, id, (st) => !st.busy && !(st.items ?? []).some((x: any) => x.queued) && st, { ms: 10_000, every: 50, what: "the session settled" });
  const say = async (id: string, text: string) => { const r = await c.post(`/api/sessions/${id}/messages`, { text }); return r.status === 202 ? [...(await idle(id)).items].reverse().find((i: any) => i.type === "assistant")?.text : r; };

  beforeAll(async () => {
    for (const root of [P, Q]) {
      put(join(root, ".pi", "skills", "fixer", "SKILL.md"), "---\ndescription: Fix things\n---\nFIXER");
      put(join(root, ".pi", "skills", "quiet", "SKILL.md"), "---\ndescription: By command\ndisable-model-invocation: true\n---\nQUIET");
    }
    put(join(home, "skills", "globby", "SKILL.md"), "---\ndescription: A global skill\n---\nGLOBAL");
    s = await startServer({ home });
    c = client(s.base);
    const add = async (path: string) => { const r = await c.post("/api/projects", { path }); expect(r.status).toBe(201); return String(r.j.project?.id ?? r.j.id); };
    pa = await add(P);
    pb = await add(Q);
    sa = String((await c.post("/api/sessions", { projectId: pa })).j.id);
    sb = String((await c.post("/api/sessions", { projectId: pb })).j.id);
  }, 40000);
  afterAll(async () => { await s?.stop(); }, 20000);

  test("GET /api/skills: every skill with its source, path, mode and why; without a project this server's own; 400 / 404 / 405", async () => {
    const r = await c.get(`/api/skills?project=${pa}`);
    expect(r.status).toBe(200);
    expect(r.j.project).toBe(pa);
    const rows = r.j.skills.filter((x: any) => x.source !== "builtin");
    const at = (name: string) => expect.stringMatching(new RegExp(`/${name}/SKILL\\.md$`));
    expect(rows).toEqual([
      { name: "fixer", description: "Fix things", source: "project", path: at("fixer"), mode: "auto", modeFrom: "frontmatter" },
      { name: "quiet", description: "By command", source: "project", path: at("quiet"), mode: "manual", modeFrom: "frontmatter" },
      { name: "globby", description: "A global skill", source: "global", path: at("globby"), mode: "auto", modeFrom: "frontmatter" },
    ]);
    expect(r.j.skills.some((x: any) => x.name === "archify" && x.source === "builtin")).toBe(true);
    const own = await c.get("/api/skills");
    expect([own.status, own.j.project, own.j.skills.map((x: any) => x.name).includes("globby"), own.j.skills.some((x: any) => x.source === "project")]).toEqual([200, undefined, true, false]);
    expect((await c.get("/api/skills?project=../x")).j.code).toBe("bad_skill_scope");
    expect((await c.get("/api/skills?project=pzzzzzzzzzz")).status).toBe(404);
    expect((await c.post("/api/skills", {})).status).toBe(405);
  }, 20000);

  test("POST /api/skills/mode: saved, the skills event on the list and session streams, the next turn's section; the other project's bytes stay", async () => {
    const beforeA = await say(sa, "STUB_SKILLS"), beforeB = await say(sb, "STUB_SKILLS");
    expect([beforeA.includes("<name>fixer</name>"), beforeA.includes("<name>globby</name>"), beforeA.includes("quiet")]).toEqual([true, true, false]);
    const ac = new AbortController();
    const list = await sseEvents(`${s.base}/api/sessions/events`, { signal: ac.signal });
    const one = await sseEvents(`${s.base}/api/sessions/${sa}/events`, { signal: ac.signal });
    try {
      let r = await c.post("/api/skills/mode", { name: "fixer", mode: "off", project: pa });
      expect([r.status, r.j]).toEqual([200, { ok: true, changed: true, name: "fixer", mode: "off", project: pa }]);
      for (const st of [list, one]) await st.until("the skills event", (evs) => evs.find((e) => e.event === "skills" && JSON.parse(e.data).project === pa));
      r = await c.post("/api/skills/mode", { name: "quiet", mode: "auto" });
      expect(r.j.changed).toBe(true);
      await list.until("the global skills event", (evs) => evs.find((e) => e.event === "skills" && JSON.stringify(JSON.parse(e.data)) === "{}"));
    } finally { ac.abort(); }
    expect(JSON.parse(readFileSync(join(home, "data", "skill-modes.json"), "utf8"))).toEqual({ global: { quiet: "auto" }, projects: { [pa]: { fixer: "off" } } });
    // the next turn: A without fixer, with quiet (global auto); B with quiet too (the global override), fixer kept
    const afterA = await say(sa, "STUB_SKILLS"), afterB = await say(sb, "STUB_SKILLS");
    expect([afterA.includes("<name>fixer</name>"), afterA.includes("<name>quiet</name>"), afterB.includes("<name>fixer</name>"), afterB.includes("<name>quiet</name>")]).toEqual([false, true, true, true]);
    const rows = (await c.get(`/api/skills?project=${pa}`)).j.skills;
    expect(rows.filter((x: any) => x.source === "project").map((x: any) => [x.name, x.mode, x.modeFrom])).toEqual([["fixer", "off", "project"], ["quiet", "auto", "global"]]);
    // off: not offered (both command lists), /skill: refused with nothing sent; the other project still has it
    expect((await c.get(`/api/sessions/${sa}/commands`)).j.commands.map((x: any) => x.name)).not.toContain("skill:fixer");
    expect((await c.get(`/api/projects/${pa}/commands`)).j.commands.map((x: any) => x.name)).not.toContain("skill:fixer");
    const items = (await idle(sa)).items.length;
    const refused = await c.post(`/api/sessions/${sa}/messages`, { text: "/skill:fixer now" });
    expect([refused.status, refused.j.code, refused.j.params]).toEqual([409, "skill_off", { name: "fixer" }]);
    // (Stage 12.7b, D659) in the middle of the text too
    const mid = await c.post(`/api/sessions/${sa}/messages`, { text: "now /skill:fixer" });
    expect([mid.status, mid.j.code, mid.j.params]).toEqual([409, "skill_off", { name: "fixer" }]);
    expect((await idle(sa)).items.length).toBe(items);
    expect(await say(sb, "/skill:fixer now")).toContain("FIXER");
    // removed again (null): the same bytes as before the changes; a removal of nothing is no change
    expect((await c.post("/api/skills/mode", { name: "fixer", mode: null, project: pa })).j.changed).toBe(true);
    expect((await c.post("/api/skills/mode", { name: "quiet", mode: null })).j.changed).toBe(true);
    expect((await c.post("/api/skills/mode", { name: "quiet", mode: null })).j.changed).toBe(false);
    expect(await say(sa, "STUB_SKILLS")).toBe(beforeA);
    expect(await say(sb, "STUB_SKILLS")).toBe(beforeB);
    // refusals
    for (const [body, code, status] of [[{ name: "x y", mode: "off" }, "bad_skill_mode", 400], [{ name: "x", mode: "never" }, "bad_skill_mode", 400], [{ name: "x", mode: "off", project: "nope" }, "bad_skill_scope", 400], [{ name: "x", mode: "off", project: "pzzzzzzzzzz" }, "no_such_project", 404]] as const) {
      const r = await c.post("/api/skills/mode", body);
      expect([JSON.stringify(body), r.status, r.j.code]).toEqual([JSON.stringify(body), status, code]);
    }
    expect((await c.get("/api/skills/mode")).status).toBe(405);
  }, 40000);

  test("(Stage 11.1k, D558 revised) the server account's ~/.pi/agent/skills is not read (not piayn's); ~/.agents/skills still is", async () => {
    const hostHome = join(home, "test-host-home");
    const pi = join(hostHome, ".pi", "agent", "skills", "piag", "SKILL.md"), ag = join(hostHome, ".agents", "skills", "agsk", "SKILL.md");
    put(pi, "---\ndescription: From pi's folder\n---\nPIAG");
    put(ag, "---\ndescription: From .agents\n---\nAGSK");
    try {
      const rows = (await c.get(`/api/skills?project=${pa}`)).j.skills.map((x: any) => `${x.name}:${x.source}`);
      expect([rows.includes("agsk:agents"), rows.some((r: string) => r.startsWith("piag:"))]).toEqual([true, false]);
      expect((await c.get("/api/skills")).j.skills.some((x: any) => x.name === "piag")).toBe(false);
      const cmds = (await c.get(`/api/sessions/${sa}/commands`)).j.commands.map((x: any) => x.name);
      expect([cmds.includes("skill:agsk"), cmds.includes("skill:piag")]).toEqual([true, false]);
      const section = await say(sa, "STUB_SKILLS");
      expect([section.includes("<name>agsk</name>"), section.includes("piag")]).toEqual([true, false]);
    } finally { for (const f of [pi, ag]) rmSync(dirname(f), { recursive: true, force: true }); }
  }, 30000);
});
