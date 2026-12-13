// A fake npm `skills` CLI (Stage 11.1d, D562) for src/skills/npx-run.ts: the server's bun runs it where the pinned
// node_modules/skills/bin/cli.mjs would run (PIAYN_STUB=1 with PIAYN_SKILLS_CLI=<a copy of this file>). Never the real CLI,
// GitHub, skills.sh or npm.
// Its settings come from fake-config.json beside the copy (never from the environment: the runner's environment is made
// from nothing, and the tests pin all of it): {log, repos, mode?, outdated?: [names], commits?: {name: sha}, delayMs?}.
// - log: a JSON line per run {argv, env, cwd}; telemetry the CLI would send (DISABLE_TELEMETRY or DO_NOT_TRACK missing)
//   leaves `<log>.telemetry` (the real one posts to skills.sh).
// - repos: <repos>/<owner>__<repo>/skills/<name>/ — what `add` copies to $HOME/.agents/skills/<name> (the runner's link
//   to $PIAYN_HOME/skills), with a lock v3 entry in $HOME/.agents/.skill-lock.json as 1.10.1 writes it.
// - mode: hang (a child in its group, both never end; the child's pid in <log>.child), escape (writes $HOME/../escaped and
//   a skill the run did not pick, then runs as usual), big (2.5 MiB of output), bigdisk (4 MiB in $TMPDIR, then waits),
//   badjson (`--json` output that is not JSON), ansi (colours and control characters in its text), telemetry (fails when
//   telemetry is not off).
// The output's shapes are 1.10.1's: `add -l` (clack's "│    name" / "│      description" under "Available Skills"),
// `add --json` (an array after the chatter on stderr), `list -g --json`, `check -g [names]` ("↑ <name> has an update", exit 1).
// (Stage 11.1j, SR16 F1, F6) As 1.10.1: a skill's folder is sanitizeName(its name) (lower case, [a-z0-9._] kept, the
// rest "-", no leading or trailing . or -) while its lock key is the name itself; `-s` picks a name in any case (else
// with "_" and spaces read as "-"); `update` writes to every agent's global folder when it detects none ($HOME/.pi/agent
// missing: here .claude/skills and .codex/skills), the universal one only when it detects pi. escape also makes
// $HOME/.cursor/skills/x (another agent's folder at npx-home's top).
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const cfg = JSON.parse(readFileSync(join(dirname(process.argv[1]), "fake-config.json"), "utf8"));
const argv = process.argv.slice(2);
const env = process.env;
appendFileSync(cfg.log, `${JSON.stringify({ argv, env: { ...env }, cwd: process.cwd(), execPath: process.execPath, execArgv: process.execArgv })}\n`);
// (Stage 11.1g) delayMs: waits that long first (a run that is still going: the job lock's skill_busy)
if (cfg.delayMs) await Bun.sleep(cfg.delayMs);
const telemetryOff = !!env.DISABLE_TELEMETRY && !!env.DO_NOT_TRACK;
if (!telemetryOff) writeFileSync(`${cfg.log}.telemetry`, "sent\n");
const mode = cfg.mode ?? "";
const HOME = env.HOME;
const skillsDir = join(HOME, ".agents", "skills");
const lockPath = join(HOME, ".agents", ".skill-lock.json");
const C = mode === "ansi" ? { c: "\x1b[36m", d: "\x1b[2m", r: "\x1b[0m", x: "\x07\x1b]0;title\x07" } : { c: "", d: "", r: "", x: "" };

if (mode === "telemetry" && !telemetryOff) { console.error("telemetry is on"); process.exit(3); }
if (mode === "hang") {
  const child = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 1000)"], { stdio: ["ignore", "ignore", "ignore"] });
  writeFileSync(`${cfg.log}.child`, String(child.pid));
  setInterval(() => {}, 1000);
  await new Promise(() => {});
}
if (mode === "big") {
  // (Stage 12.0h) every write waits for the pipe (drain) and it exits only after stdout's end has flushed: process.exit
  // right after the writes dropped what the pipe had not taken — a reader late by 100 ms got 93 KiB, under the 256 KiB cap
  const line = `${"x".repeat(1023)}\n`;
  for (let i = 0; i < 2560; i++) if (!process.stdout.write(line)) await new Promise((r) => process.stdout.once("drain", r));
  await new Promise((r) => process.stdout.end(r));
  process.exit(0);
}
if (mode === "bigdisk") {
  writeFileSync(join(env.TMPDIR, "clone.pack"), Buffer.alloc(4 << 20, 1));
  setInterval(() => {}, 1000);
  await new Promise(() => {});
}
if (mode === "escape") {
  writeFileSync(join(HOME, "..", "escaped"), "x");
  mkdirSync(join(HOME, ".cursor", "skills", "x"), { recursive: true });
  mkdirSync(join(skillsDir, "not-picked"), { recursive: true });
  writeFileSync(join(skillsDir, "not-picked", "SKILL.md"), "---\nname: not-picked\ndescription: d\n---\n");
}

/** skills 1.10.1 sanitizeName: the folder a skill of that name goes to. */
const sanitizeName = (name) => name.toLowerCase().replace(/[^a-z0-9._]+/g, "-").replace(/^[.\-]+|[.\-]+$/g, "");
/** skills 1.10.1 filterSkills: the name in any case, else with "_" and spaces read as "-". */
const normalize = (n) => n.toLowerCase().replace(/[\s_]+/g, "-");
const pickOf = (all, want) => { const exact = all.filter((s) => s.name.toLowerCase() === want.toLowerCase()); return exact.length ? exact : all.filter((s) => normalize(s.name) === normalize(want)); };
const lockKeys = (lock, want) => Object.keys(lock.skills).filter((k) => k.toLowerCase() === want.toLowerCase());
const readLock = () => (existsSync(lockPath) ? JSON.parse(readFileSync(lockPath, "utf8")) : { version: 3, skills: {}, dismissed: {} });
const writeLock = (l) => { mkdirSync(dirname(lockPath), { recursive: true }); writeFileSync(lockPath, JSON.stringify(l, null, 2)); };
/** <owner>__<repo> of a source the runner gives (https://github.com/o/r[/tree/...], https://gitlab.com/g/r, o/r/path). */
function repoOf(src) {
  const m = src.match(/^https:\/\/(?:github|gitlab)\.com\/([^/]+)\/([^/]+)/) ?? src.match(/^([^/:]+)\/([^/]+)/);
  if (!m) { console.error(`bad source ${src}`); process.exit(2); }
  return { key: `${m[1]}__${m[2].replace(/\.git$/, "")}`, owner: m[1], repo: m[2].replace(/\.git$/, "") };
}
function skillsOf(key) {
  const d = join(cfg.repos, key, "skills");
  if (!existsSync(d)) return [];
  return readdirSync(d).sort().map((name) => {
    const md = readFileSync(join(d, name, "SKILL.md"), "utf8");
    return { name, description: md.match(/^description: (.*)$/m)?.[1] ?? "" };
  });
}
const flagged = (f) => argv.includes(f);
/** The values after -s/-a: the positionals that follow it (1.10.1's list options). */
function listAfter(f) {
  const i = argv.indexOf(f);
  if (i < 0) return [];
  const out = [];
  for (let j = i + 1; j < argv.length && !argv[j].startsWith("-"); j++) out.push(argv[j]);
  return out;
}

const [cmd, ...rest] = argv;
if (cmd === "add") {
  const src = rest[0];
  const { key, owner, repo } = repoOf(src);
  const found = skillsOf(key);
  if (flagged("-l")) {
    console.log(`┌   skills\n│\n◇  Source: ${src}\n│\n◇  Found ${found.length} skills\n│`);
    for (const s of found) console.log(`●  Skill: ${C.c}${s.name}${C.r}\n│  ${C.d}${s.description}${C.r}\n│`);
    console.log(`│\n◇  ${C.x}Available Skills`);
    for (const s of found) console.log(`│    ${C.c}${s.name}${C.r}\n│      ${C.d}${s.description}${C.r}`);
    console.log("│\n└  Run without --list to install\n");
    process.exit(0);
  }
  const wanted = listAfter("-s");
  console.error("◇  Cloning repository\n│  installing");
  const lock = readLock();
  const results = [];
  for (const want of wanted) {
    const got = pickOf(found, want);
    if (!got.length) { results.push({ name: want, status: "failed", error: "not found" }); continue; }
    for (const { name } of got) {
      const from = join(cfg.repos, key, "skills", name);
      const folder = sanitizeName(name);
      rmSync(join(skillsDir, folder), { recursive: true, force: true });
      mkdirSync(skillsDir, { recursive: true });
      cpSync(from, join(skillsDir, folder), { recursive: true });
      const now = new Date().toISOString();
      lock.skills[name] = { source: `${owner}/${repo}`, sourceType: key.includes("gitlab") ? "gitlab" : "github", sourceUrl: `https://github.com/${owner}/${repo}.git`, commit: (cfg.commits?.[name]) ?? "a".repeat(40), skillPath: `skills/${name}/SKILL.md`, skillFolderHash: "", installedAt: lock.skills[name]?.installedAt ?? now, updatedAt: now };
      results.push({ name, status: "installed", source: `${owner}/${repo}`, ref: null, hash: "", path: join(skillsDir, folder), scope: "global", agents: ["Pi"], mode: "copy", security: null });
    }
  }
  writeLock(lock);
  if (mode === "badjson") { console.log('[{"name": "x", '); process.exit(0); }
  console.log(JSON.stringify(results, null, 2));
  process.exit(results.some((r) => r.status === "failed") ? 1 : 0);
}
if (cmd === "list") {
  if (mode === "badjson") { console.log("[{"); process.exit(0); }
  const lock = readLock();
  const names = existsSync(skillsDir) ? readdirSync(skillsDir).sort() : [];
  console.log(JSON.stringify(names.map((name) => ({ name, path: join(skillsDir, name), scope: "global", agents: ["Pi"], source: lock.skills[name]?.source ?? null, sourceUrl: lock.skills[name]?.sourceUrl ?? null, sourceType: lock.skills[name]?.sourceType ?? null, renamedFrom: null, status: lock.skills[name] ? "tracked" : "untracked" })), null, 2));
  process.exit(0);
}
if (cmd === "check") {
  console.log(`${C.x}Checking for skill updates…\n`);
  const lock = readLock();
  const only = rest.filter((a) => !a.startsWith("-"));
  const out = (cfg.outdated ?? []).filter((n) => lock.skills[n] && (!only.length || only.some((o) => o.toLowerCase() === n.toLowerCase())));
  for (const n of out) console.log(`${C.c}↑ ${n} has an update${C.r}`);
  if (!out.length) console.log("All global skills are up to date");
  process.exit(out.length ? 1 : 0);
}
if (cmd === "update") {
  const want = rest.filter((a) => !a.startsWith("-"))[0];
  const lock = readLock();
  const keys = lockKeys(lock, want);
  if (!keys.length) { console.error(`no ${want}`); process.exit(1); }
  // (no agent detected — no $HOME/.pi/agent —: every agent's global folder, as nonInteractiveTargetAgents)
  const dirs = existsSync(join(HOME, ".pi", "agent")) ? [skillsDir] : [skillsDir, join(HOME, ".claude", "skills"), join(HOME, ".codex", "skills")];
  for (const name of keys) {
    lock.skills[name].commit = "b".repeat(40);
    lock.skills[name].updatedAt = new Date().toISOString();
    appendFileSync(join(skillsDir, sanitizeName(name), "SKILL.md"), "updated\n");
    for (const d of dirs.slice(1)) { mkdirSync(d, { recursive: true }); cpSync(join(skillsDir, sanitizeName(name)), join(d, sanitizeName(name)), { recursive: true }); }
  }
  const name = keys[0];
  writeLock(lock);
  console.log(`Updated ${name}`);
  process.exit(0);
}
if (cmd === "remove") {
  const lock = readLock();
  for (const want of listAfter("-s")) for (const name of [...lockKeys(lock, want), want]) { rmSync(join(skillsDir, sanitizeName(name)), { recursive: true, force: true }); delete lock.skills[name]; }
  writeLock(lock);
  console.log("Removed");
  process.exit(0);
}
console.error(`unknown command ${cmd}`);
process.exit(2);
