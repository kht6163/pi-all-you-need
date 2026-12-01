// The built-in Archify skill (Stage 3.8n, src/archify.ts): the vendored package as adapted for piayn, the skill in the
// command finder (switch, mount paths, order), the read-only mount and its environment in a real sandbox, the file tools
// reading it, one real `finalize` (with Chrome's browser-check when the host has Chrome) and visual-check's browser closed
// with nothing left in its TMPDIR (Stage 5.9j). Explicit only (Stage 3.9h,
// D170): the skill is a /skill:archify command, never in the system prompt's skill list.
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ARCHIFY_ID, ARCHIFY_MOUNT, archifyBinds, archifyDir, archifyEnv, archifySkills } from "../src/archify.ts";
import { extensions } from "../src/features/extensions.ts";
import { createCommandSources, expandCommand, formatSkills } from "../src/prompts.ts";
import { builtinPath, createConfinedEnv } from "../src/confined-env.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { testSandbox } from "./helpers/sandbox.ts";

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
    expect(skill).toContain(`the package is at \`${ARCHIFY_MOUNT}\` (read-only)`);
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
    expect(extensions.get(ARCHIFY_ID)).toEqual({ id: ARCHIFY_ID, order: 48, default: true });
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
    expect(x.text).toStartWith(`<skill name="archify" location="${ARCHIFY_MOUNT}/SKILL.md">\nReferences are relative to ${ARCHIFY_MOUNT}.\n\n# Archify`);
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

// (Stage 5.9j) visual-check's browser on the host (a host-mode project runs finalize there; in a project's sandbox its
// private /tmp goes with it): closed, it leaves nothing in its TMPDIR - upstream's SIGTERM to Chrome's main process left
// Chrome's singleton folder (.com.google.Chrome.*) at every browser-check (scripts/vendor-archify.ts patch 5). Its own
// TMPDIR (the profile is made in os.tmpdir() of this process, the singleton folder in Chrome's) and HOME.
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

describe("in the sandbox", async () => {
  const { ws, sh, sfs, sandbox } = await testSandbox(tmp);

  test("binds and environment: the package read-only at the mount; Chrome and its variables only when the host has it", () => {
    const binds = archifyBinds();
    expect(binds.slice(0, 3)).toEqual(["--ro-bind", pkg, ARCHIFY_MOUNT]);
    expect(binds.includes("/opt/google/chrome")).toBe(CHROME);
    expect(archifyEnv()).toEqual({ ARCHIFY_UPDATE_CHECK_DISABLED: "1", ...(CHROME ? { ARCHIFY_CHROME: "/opt/google/chrome/chrome", ARCHIFY_CHROME_NO_SANDBOX: "1" } : {}) });
    const r = sandbox(`head -3 ${ARCHIFY_MOUNT}/SKILL.md; echo $ARCHIFY_UPDATE_CHECK_DISABLED; touch ${ARCHIFY_MOUNT}/x 2>/dev/null && echo WRITABLE; echo done`);
    expect(r.out).toBe("---\nname: archify\ndisable-model-invocation: true\n1\ndone\n");
  });

  test("the file tools read the package at the mount (paths named there), never write it; other paths stay confined", async () => {
    const env: any = createConfinedEnv(ws, sh, { fs: sfs });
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

  test(`finalize renders a workflow in the sandbox with bun${CHROME ? ", Chrome's browser-check included" : " (no Chrome: browser-check skipped)"}`, () => {
    writeFileSync(join(ws, "c.json"), read("examples/agent-tool-call.workflow.json"));
    const r = sandbox(`bun ${ARCHIFY_MOUNT}/bin/archify.mjs finalize workflow c.json out.html --json`);
    const receipt = JSON.parse(r.out.slice(r.out.indexOf("{")));
    expect(receipt.gates).toEqual({ validate: "pass", deliver: "pass", check: "pass", "browser-check": CHROME ? "pass" : "skipped" });
    expect(receipt.update?.status).not.toBe("current"); // no update check (disabled)
    expect(readFileSync(join(ws, "out.html"), "utf8")).toContain("<html");
  }, 60000);
});
