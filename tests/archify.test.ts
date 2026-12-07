// The built-in Archify skill (Stage 3.8n, src/archify.ts): the vendored package as adapted for piayn, the skill in the
// command finder (switch, mount paths, order), the read-only mount (the file tools' name only, Stage 6.4e), the file tools
// reading it, one real `finalize` (with Chrome's browser-check when the host has Chrome) and visual-check's browser closed
// with nothing left in its TMPDIR (Stage 5.9j). Explicit only (Stage 3.9h,
// D170): the skill is a /skill:archify command, never in the system prompt's skill list.
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ARCHIFY_ID, ARCHIFY_MOUNT, archifyDir, archifyReal, archifySkills } from "../src/archify.ts";
import { createArchifyTool } from "../src/archify-tool.ts";
import { extensions } from "../src/features/extensions.ts";
import { createCommandSources, expandCommand, formatSkills } from "../src/prompts.ts";
import { builtinPath, createConfinedEnv } from "../src/confined-env.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { testRunner } from "./helpers/runner.ts";

cleanEnv();
const tmp = tmpHome("piayn-archify-");
const pkg = archifyDir();
const read = (p: string) => readFileSync(join(pkg, p), "utf8");
const CHROME = existsSync("/opt/google/chrome/chrome");

describe("vendor/archify", () => {
  test("the skill package, adapted: bun at the mount, no update awareness, no rendered examples; PIAYN.md says so", () => {
    const skill = read("SKILL.md");
    expect(skill).toStartWith("---\nname: archify\ndisable-model-invocation: true\n"); // (Stage 3.9h: /skill:archify only)
    expect(skill).toContain(`bun ${ARCHIFY_MOUNT}/bin/archify.mjs finalize <type>`);
    // (Stage 6.5e, D353) the mount is the file tools' name only (nothing is there on this computer): bash, in a local
    // project, runs the package from the folder the skill's first line names; bash reaches the artifacts now too
    expect(skill).toContain(`your file tools read the package at \`${ARCHIFY_MOUNT}\` (read-only). Nothing is there for bash: in a local project, bash runs the package from the folder the \`References are relative to\` line names for bash, so put that folder in place of \`${ARCHIFY_MOUNT}\` in a command you run with bash (an SSH project's bash cannot run them). Every command below runs with \`bun\`, not \`node\`.`);
    expect(skill).not.toContain("bash cannot reach");
    // (6.5f) the archify tool's own description said the same of the folder
    const tool = createArchifyTool({ jail: async () => undefined, invoked: async () => true }) as any;
    expect([tool.description.includes("Use it instead of running finalize with bash."), /not reachable|cannot reach/.test(tool.description)]).toEqual([true, false]);
    expect(skill).not.toContain("Do not run the commands below with bash");
    expect(skill).toContain("Never run `finalize` with bash: its commands below show what the tool runs.");
    for (const f of ["SKILL.md", "references/delivery-contract.md", "references/explainer-authoring.md", "references/brand-marks.md"]) {
      expect(read(f)).not.toMatch(/\bnode (archify\/)?(bin|scripts|renderers)\//);
      expect(read(f)).not.toContain("Update awareness");
    }
    expect(skill).toContain("to the project's `AGENTS.md`");
    // artifacts: the session's folder on the server through the archify tool (Stage 3.8p, 3.8r: no prompt section;
    // 3.9m: never in the project), not .archify/ and no .piayn/archify/manual/ fallback
    expect(skill).toContain("In piayn, the `archify` tool keeps every artifact in this session's Archify folder on the piayn server");
    expect(skill).not.toContain("archify_output");
    expect(skill).not.toContain("`.archify/");
    expect(skill).not.toContain(".piayn/");
    // finalize through piayn's archify tool, a repair with the corrected candidate (Stage 3.8q, 3.9m)
    expect(skill).toContain("run `finalize` through piayn's `archify` tool (type, name, the complete candidate as `candidate`");
    expect(skill).toContain("call it again with the same type and name and the corrected complete candidate");
    expect(skill).not.toContain("edit the candidate file the tool named");
    expect(existsSync(join(pkg, "references", "update-awareness.md"))).toBe(false);
    expect(existsSync(join(pkg, "examples", "agent-tool-call.workflow.json"))).toBe(true);
    expect(existsSync(join(pkg, "examples", "workflow-agent-tool-call-rendered.html"))).toBe(false);
    expect(existsSync(join(pkg, "LICENSE"))).toBe(true);
    expect(read("PIAYN.md")).toContain("scripts/vendor-archify.ts");
  });
});

describe("the skill in the command finder", () => {
  const root = join(tmp, "proj");
  mkdirSync(root, { recursive: true });
  const on = (yes: boolean) => () => archifySkills((id) => id === ARCHIFY_ID && yes);

  test("switch archify registered on by default; on: listed after the project's skills, before the global ones, named at the mount; a command only", () => {
    expect(extensions.get(ARCHIFY_ID)).toEqual({ id: ARCHIFY_ID, order: 48, default: true }); // (Linux only in Stage 10.5c; everywhere since 10.5h, D521: no browser of the server's)
    const home = join(tmp, "home1");
    mkdirSync(join(home, "skills", "g"), { recursive: true });
    writeFileSync(join(home, "skills", "g", "SKILL.md"), "---\ndescription: global\n---\nG");
    mkdirSync(join(root, ".pi", "skills", "p"), { recursive: true });
    writeFileSync(join(root, ".pi", "skills", "p", "SKILL.md"), "---\ndescription: project\n---\nP");
    const set = createCommandSources(home, on(true)).find(root, root);
    expect(set.skills.map((s) => `${s.name}:${s.source}`)).toEqual(["p:project", "archify:builtin", "g:global"]);
    const a = set.skills[1];
    expect(a.path).toBe(`${ARCHIFY_MOUNT}/SKILL.md`);
    expect(a.baseDir).toBe(ARCHIFY_MOUNT);
    expect(a.hidden).toBe(true);
    // not in the system prompt's skill list (Stage 3.9h, D170): the model never picks it by itself
    const section = formatSkills(set.skills)!;
    expect(section).toContain(`<name>p</name>`);
    expect(section).not.toContain("<name>archify</name>");
    expect(section).not.toContain(ARCHIFY_MOUNT);
    const x = expandCommand("/skill:archify draw the login flow", set)!;
    // (Stage 6.5e) and where a local project's bash finds it on this computer (the package's real folder)
    expect(x.text).toStartWith(`<skill name="archify" location="${ARCHIFY_MOUNT}/SKILL.md">\nReferences are relative to ${ARCHIFY_MOUNT} (for bash in a local project: ${archifyReal()}).\n\n# Archify`);
    expect(x.text).toEndWith("</skill>\n\ndraw the login flow");
    expect(createCommandSources(home, on(false)).find(root, root).skills.map((s) => s.name)).toEqual(["p", "g"]);
  });

  test("a project skill named archify wins over the built-in one", () => {
    const r2 = join(tmp, "proj2");
    mkdirSync(join(r2, ".agents", "skills", "archify"), { recursive: true });
    writeFileSync(join(r2, ".agents", "skills", "archify", "SKILL.md"), "---\ndescription: mine\n---\nMINE");
    const set = createCommandSources(undefined, on(true)).find(r2, r2);
    expect(set.skills.map((s) => `${s.name}:${s.source}:${s.description}`)).toEqual(["archify:project:mine"]);
  });
});

// (Stage 5.9j) visual-check's browser on the host (where finalize runs since Stage 6.3g; until then a host-mode
// project's did, a sandbox's private /tmp going with it): closed, it leaves nothing in its TMPDIR - upstream's SIGTERM
// to Chrome's main process left Chrome's singleton folder (.com.google.Chrome.*) at every browser-check
// (scripts/vendor-archify.ts patch 5). Its own TMPDIR (the profile is made in os.tmpdir() of this process, the
// singleton folder in Chrome's) and HOME.
describe.skipIf(!CHROME)("visual-check's browser, closed (Stage 5.9j)", () => {
  test("nothing left in its TMPDIR then or 500 ms later, and no process names it (Browser.close before the signals)", async () => {
    const { ChromeVisualBrowser } = await import(join(pkg, "bin", "visual-check.mjs"));
    const dir = join(tmp, "visual-check"), tdir = join(dir, "tmp"), hdir = join(dir, "home");
    for (const d of [tdir, hdir]) mkdirSync(d, { recursive: true });
    const was = process.env.TMPDIR;
    process.env.TMPDIR = tdir;
    let b: any;
    try { b = new ChromeVisualBrowser("/opt/google/chrome/chrome", { env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: hdir, TMPDIR: tdir } }); } finally {
      if (was === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = was;
    }
    expect(String(b.profileRoot).startsWith(`${tdir}/archify-visual-check-profile-`)).toBe(true);
    await b.sessionPromise;
    await b.close();
    const named = () => Bun.spawnSync(["pgrep", "-f", tdir]).stdout.toString().trim();
    expect([readdirSync(tdir), named()]).toEqual([[], ""]);
    await Bun.sleep(500); // (a negative check: a Chrome process still running would write its profile or folder again)
    expect([readdirSync(tdir), named()]).toEqual([[], ""]);
  }, 30_000);
});

describe("the file tools (Stage 6.4e: the commands no longer see the package at the mount; the archify tool runs it)", async () => {
  const { ws, sh, fsPool, shell } = await testRunner(tmp);

  test("the file tools read the package at the mount (paths named there), never write it; other paths stay confined", async () => {
    const env: any = createConfinedEnv(ws, sh, { fs: fsPool });
    const ctx = { abortSignal: new AbortController().signal };
    const t = await env.readTextFile(`${ARCHIFY_MOUNT}/SKILL.md`, ctx);
    expect(t.ok).toBe(true);
    expect(t.value).toStartWith("---\nname: archify\n");
    const info = await env.fileInfo(`${ARCHIFY_MOUNT}/references`, ctx);
    expect(info.ok).toBe(true);
    expect(JSON.stringify(info.value)).not.toContain(pkg);
    const list = await env.listDir(ARCHIFY_MOUNT, ctx);
    expect(list.ok).toBe(true);
    expect(JSON.stringify(list.value)).toContain("SKILL.md");
    expect(JSON.stringify(list.value)).not.toContain(pkg);
    const missing = await env.readTextFile(`${ARCHIFY_MOUNT}/nope.md`, ctx);
    expect(missing.ok).toBe(false);
    expect(String(missing.error.message)).not.toContain(pkg);
    expect((await env.exists(`${ARCHIFY_MOUNT}/SKILL.md`, ctx)).value).toBe(true);
    expect((await env.writeFile(`${ARCHIFY_MOUNT}/x.md`, "x", ctx)).ok).toBe(false);
    expect((await env.remove(`${ARCHIFY_MOUNT}/SKILL.md`, {}, ctx)).ok).toBe(false);
    expect((await env.readTextFile(`${ARCHIFY_MOUNT}/../../../etc/passwd`, ctx)).ok).toBe(false); // normalized: /etc/passwd
    expect(builtinPath(`${ARCHIFY_MOUNT}/../home/x`, ws)).toBeUndefined();
    expect(builtinPath(`${ARCHIFY_MOUNT}x/SKILL.md`, ws)).toBeUndefined();
    expect(builtinPath(`${ARCHIFY_MOUNT}/SKILL.md`, ws)).toEqual({ host: join(pkg, "SKILL.md"), pkg, mount: ARCHIFY_MOUNT });
  });

  // (Stage 6.5e, D353) a command of the skill (guide, doctor, brands...) run with bash in a local project: at the mount it
  // is not found (nothing is there since 6.4e), from the folder the /skill:archify message names it runs
  test("bash runs a command of the skill from the folder its message names; at the mount it finds nothing", () => {
    const set = createCommandSources(undefined, () => archifySkills((id) => id === ARCHIFY_ID)).find(ws, ws);
    const msg = expandCommand("/skill:archify which diagram?", set)!.text;
    const folder = /^References are relative to \S+ \(for bash in a local project: (\/.+)\)\.$/m.exec(msg)?.[1];
    expect(folder).toBe(archifyReal());
    const guide = `bun ${ARCHIFY_MOUNT}/bin/archify.mjs guide "a login flow between a browser and a server" --json`;
    expect(shell(guide).code).not.toBe(0);
    const r = shell(guide.replace(ARCHIFY_MOUNT, folder!));
    expect([r.code, JSON.parse(r.out).ok, typeof JSON.parse(r.out).recommendation?.type]).toEqual([0, true, "string"]);
  });
});
