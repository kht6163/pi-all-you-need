/**
 * Skills the npx skills CLI installs (Stage 11.1g, D562; design 11.1 §4.4, §6, §7): the preview and install the routes of
 * src/features/skills-npx.ts call, and the manager src/features/skills-npx.ts registers (src/skills/managers.ts) under
 * its kind, so src/features/skills-install.ts's check, update and remove routes reach it. Every CLI run is
 * src/skills/npx-run.ts runNpx's; the caller holds the skill job (src/skills/job.ts) and checks the switch (remove too:
 * it runs the CLI — this manager refuses it with the switch off, 409 skills_install_off). Every refusal is a SkillError
 * (the install routes answer those; an NpxError is turned into one).
 * - preview(source): the source parsed (src/skills/npx-source.ts), `add <src> -l` run -> {previewId, source (what the
 *   CLI gets), skill? (named after @), skills: [{name, description}], raw? (the output's tail when no list could be
 *   read: the person types the names)}. A preview lives 10 minutes (8 at most).
 * - install(previewId, pick[], replace?): each picked name — one the preview listed (or any skill name when it listed
 *   none) — whose folder is in $PIAYN_HOME/skills already: 409 skill_exists {name, by: npx | git | local} unless
 *   `replace` (the folder moved to data/skills/backup/ first, and back when the add did not write that name — AU2 #4;
 *   another manager's skill: its record let go through its forget once the add wrote that name, Stage 11.5d). Then
 *   `add <src> … -s <names>`; after it each picked skill the CLI's lock holds is checked against the git install's
 *   limits (src/skills/extract.ts SKILL_LIMITS: 500 files, 20 MiB, 5 MiB a file, no links) — over: removed again with
 *   the CLI, 413 skill_too_large {name, what} — and its folder's hash kept in data/skills/npx.json (600).
 * - The run's result (judge): a run over the size cap -> 413 skill_too_large {what: "run"} (its picks removed again);
 *   timed out -> 504 skill_cli_failed {timeout: true, tail}; output over the cap or an exit code other than 0 (check: 0
 *   or 1) -> 502 skill_cli_failed {tail, capped?, code?}. What it wrote outside its picks (strays) is logged.
 * - The manager: list (the CLI's lock read, no run: each skill's source, ref, commit, `modified` — its files' hashes now
 *   against npx.json's — and the last check's `update`), check (`check -g`, its "↑ <name> has an update" lines matched to
 *   the lock's names; none installed: no run), update (a changed folder: 409 skill_modified {name, files} unless force,
 *   then the folder copied to a backup; `update -g -y --bypass-audit <name>`, held to the same limits as an add — over:
 *   removed with the CLI, 413 —, the hash kept again), remove (`remove -g
 *   -a pi -y -s <name>`, npx.json's entry dropped). No roll back (the CLI has none; user decision 2, 2026-12-10): the
 *   manager has no `rollback`, so the route answers 409 skill_no_rollback and the list's rows say rollback: false.
 *   A name the CLI's lock does not hold: 404 no_such_skill (before anything runs).
 * (Stage 11.1j, SR16 F1) The CLI writes a skill to the folder sanitizeName(its name) (cliFolder below: lower case,
 * [a-z0-9._] kept, the rest "-", no leading or trailing . or -) and picks `-s` names in any case: a listed name whose
 * folder is not the name itself, or two listed names of one folder, would land on another folder than piayn checks and
 * keeps (a hand-placed or git skill replaced without the 409 and its backup). The preview marks them refused: "folder";
 * an install of one (a raw preview's typed names too) is 400 bad_skill_pick {name, reason: "folder"} before anything.
 * (Stage 11.1j, SR16 F5) The CLI's update and check fetch each lock entry's source again: an entry whose sourceType is
 * not github / gitlab or whose sourceUrl (else source) src/skills/npx-source.ts does not take (or names the other host)
 * is not run — update 409 skills_npx_lock {why: "source", name}; check asks the CLI of the other names only (`check -g
 * <names>`; the CLI's filter is any case, so a name of the same letters is left out too) and says that entry's error.
 */
import { randomBytes } from "node:crypto";
import { closeSync, constants, cpSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Refusal, refuse } from "../refusal.ts";
import type { RunMark } from "../run-mark.ts";
import { findSkillsCli } from "./cli-pin.ts";
import { asidePath, backupPath, SKILL_LIMITS } from "./extract.ts";
import { changedFiles, folderHash, hashFolder, type FileHashes } from "./hash.ts";
import { SkillError } from "./job.ts";
import { managedBy, skillManager, type CheckFinding, type ManagedSkill, type SkillManager, type UpdateDone } from "./managers.ts";
import { readNpxLock, type NpxLockEntry } from "./npx-lock.ts";
import { findGit, NPX_NAMES_MAX, npxPaths, parseCheck, parsePreview, runNpx, type NpxCommand, type NpxLimits, type NpxRun } from "./npx-run.ts";
import { parseNpxSource, type NpxSource } from "./npx-source.ts";

export const NPX_PREVIEW_MS = 10 * 60_000;
export const NPX_PREVIEWS_MAX = 8;
/** data/skills/npx.json: at most this much is read. */
export const NPX_RECORD_MAX = 1 << 20;
const NAME_RE = /^[A-Za-z0-9_][\w.-]{0,63}$/;
const RESERVED = new Set(["__proto__", "constructor", "prototype"]);
const there = (path: string): boolean => { try { lstatSync(path); return true; } catch { return false; } };

/** The CLI's state as GET /api/skills shows it (`cli`). */
export type NpxCliState =
  | { state: "off" }
  | { state: "ready"; version: string }
  | { state: "missing" | "changed" | "no_git" };

export type NpxPreviewAnswer = { previewId: string; source: string; skill?: string; skills: { name: string; description: string; refused?: "folder" }[]; raw?: string };
export type NpxInstallAnswer = { installed: { id: string; name: string; path: string }[]; failed?: string[]; strays?: string[] };

/** One skill's record in data/skills/npx.json: its folder's hashes right after piayn's add or update, the last check. */
type NpxRecord = { hash?: string; files?: FileHashes; at?: number; update?: { at: number } };

export type NpxSkillsOptions = {
  /** $PIAYN_HOME */
  home: string;
  /** The server's environment (PATH for git; PIAYN_STUB and PIAYN_SKILLS_CLI for tests) — none of it reaches the CLI. */
  env: Readonly<Record<string, string | undefined>>;
  /** The server's run marker (PIAYN_RUN; Stage 12.1k, D616: given as each CLI run starts). */
  mark: RunMark;
  /** The manager's kind (its ids "<kind>:<name>"). */
  kind: string;
  /** The switch "skills-install". */
  on: () => boolean;
  log?: (line: string) => void;
  /** Tests: shorter limits. */
  limits?: Partial<NpxLimits>;
};

/** An NpxError (or any refusal) as the SkillError the install routes answer. */
const asSkill = (e: unknown): unknown => (e instanceof Refusal && !(e instanceof SkillError) ? refuse(SkillError, e.code, e.message, { status: e.status, params: e.params }) : e);

/** (Stage 11.1j, SR16 F1) skills 1.10.1 sanitizeName: the folder the CLI writes a skill of that name to. */
export const cliFolder = (name: string): string => name.toLowerCase().replace(/[^a-z0-9._]+/g, "-").replace(/^[.\-]+|[.\-]+$/g, "");
/** The names of `names` the CLI would not write to a folder of that name alone (see the head of this file). */
export function folderRefused(names: string[]): Set<string> {
  const bad = new Set<string>();
  const byFolder = new Map<string, string[]>();
  for (const n of names) {
    if (cliFolder(n) !== n) bad.add(n);
    byFolder.set(cliFolder(n), [...(byFolder.get(cliFolder(n)) ?? []), n]);
  }
  for (const same of byFolder.values()) if (same.length > 1) for (const n of same) bad.add(n);
  return bad;
}
/** (Stage 11.1j, SR16 F5) A lock entry whose source the CLI may fetch again: github / gitlab, its URL taken by piayn's parser. */
export function lockSourceOk(e: NpxLockEntry): boolean {
  if (e.sourceType !== "github" && e.sourceType !== "gitlab") return false;
  try { return parseNpxSource(e.sourceUrl || e.source).host === `${e.sourceType}.com`; } catch { return false; }
}
/** The lower-cased names of the lock's entries whose source is not taken (the CLI's name filter is any case). */
const unsafeNames = (lock: Record<string, NpxLockEntry>): Set<string> => new Set(Object.keys(lock).filter((n) => !lockSourceOk(lock[n]!)).map((n) => n.toLowerCase()));

/** Why a folder is over the git install's limits (links not followed; a link is refused), or undefined. */
export function overLimits(dir: string): string | undefined {
  let files = 0, bytes = 0;
  const walk = (d: string, depth: number): string | undefined => {
    let names: string[];
    try { names = readdirSync(d); } catch { return "unreadable"; }
    for (const n of names) {
      const p = join(d, n);
      let st;
      try { st = lstatSync(p); } catch { return "unreadable"; }
      if (st.isSymbolicLink()) return "links";
      if (st.isDirectory()) { if (depth > 32) return "depth"; const w = walk(p, depth + 1); if (w) return w; continue; }
      if (!st.isFile()) return "special";
      if (++files > SKILL_LIMITS.files) return "files";
      if (st.size > SKILL_LIMITS.file) return "file";
      if ((bytes += st.size) > SKILL_LIMITS.bytes) return "bytes";
    }
    return undefined;
  };
  return walk(dir, 0);
}

export function createNpxSkills(o: NpxSkillsOptions) {
  const p = npxPaths(o.home);
  const log = o.log ?? (() => {});
  const recordPath = join(p.base, "npx.json");
  const dataDir = join(p.home, "data");
  const previews = new Map<string, { source: NpxSource; names?: Set<string>; refused?: Set<string>; at: number }>();
  const prune = () => {
    const now = Date.now();
    for (const [k, v] of previews) if (now - v.at > NPX_PREVIEW_MS) previews.delete(k);
    while (previews.size >= NPX_PREVIEWS_MAX) previews.delete(previews.keys().next().value!);
  };

  // ---- data/skills/npx.json
  function readRecords(): Record<string, NpxRecord> {
    const out: Record<string, NpxRecord> = Object.create(null);
    let fd: number;
    try { fd = openSync(recordPath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); } catch { return out; }
    let raw: unknown;
    try {
      const st = fstatSync(fd);
      if (!st.isFile() || st.size > NPX_RECORD_MAX) return out;
      const buf = Buffer.alloc(st.size);
      let got = 0;
      for (let r; got < buf.length && (r = readSync(fd, buf, got, buf.length - got, null)) > 0;) got += r;
      raw = JSON.parse(buf.subarray(0, got).toString("utf8"));
    } catch { return out; } finally { closeSync(fd); }
    const skills = raw && typeof raw === "object" ? (raw as any).skills : undefined;
    if (!skills || typeof skills !== "object" || Array.isArray(skills)) return out;
    for (const [name, v] of Object.entries(skills as Record<string, any>)) {
      if (!NAME_RE.test(name) || RESERVED.has(name) || !v || typeof v !== "object") continue;
      const r: NpxRecord = {};
      if (typeof v.hash === "string" && /^[0-9a-f]{64}$/.test(v.hash)) r.hash = v.hash;
      if (v.files && typeof v.files === "object" && !Array.isArray(v.files)) {
        const f: FileHashes = {};
        for (const [k, h] of Object.entries(v.files)) if (typeof h === "string" && k.length <= 1024 && h.length <= 80) f[k] = h;
        r.files = f;
      }
      if (typeof v.at === "number") r.at = v.at;
      if (v.update && typeof v.update.at === "number") r.update = { at: v.update.at };
      out[name] = r;
    }
    return out;
  }
  function changeRecords(fn: (r: Record<string, NpxRecord>) => void): void {
    const r = readRecords();
    fn(r);
    mkdirSync(dirname(recordPath), { recursive: true, mode: 0o700 });
    const tmp = `${recordPath}.${randomBytes(6).toString("hex")}.tmp`;
    writeFileSync(tmp, `${JSON.stringify({ skills: r }, null, 1)}\n`, { mode: 0o600, flag: "wx" });
    renameSync(tmp, recordPath);
  }
  /** Keeps the folder's hash of each name (right after an add or update); a name with no folder: dropped. */
  const remember = (names: string[]) => changeRecords((r) => {
    for (const n of names) {
      const files = hashFolder(join(p.skills, n));
      if (files) r[n] = { hash: folderHash(files), files, at: Date.now() };
      else delete r[n];
    }
  });

  const lockSkills = (): Record<string, NpxLockEntry> => {
    const l = readNpxLock(p.npxHome);
    if (!l.ok) throw refuse(SkillError, "skills_npx_lock", "the npx skills CLI's lock cannot be read", { status: 409, params: { why: l.why } });
    return l.lock.skills;
  };
  const npxEntry = (name: unknown): NpxLockEntry => {
    const e = typeof name === "string" && NAME_RE.test(name) ? lockSkills()[name] : undefined;
    if (!e) throw refuse(SkillError, "no_such_skill", "no such skill added with npx skills", { status: 404 });
    return e;
  };
  const switchOn = () => { if (!o.on()) throw refuse(SkillError, "skills_install_off", "skill installs are off (Settings > Extensions)", { status: 409 }); };

  /** One CLI run (refusals as SkillError); the run's own result judged by the caller. */
  async function run(cmd: NpxCommand): Promise<NpxRun> {
    try { return await runNpx(cmd, { piaynHome: o.home, runNonce: o.mark.give(), env: o.env, ...(o.limits ? { limits: o.limits } : {}) }); } catch (e) { throw asSkill(e); }
  }
  /** A run's result: the size cap, the time, the output's cap, the exit code (see the head of this file). */
  function judge(r: NpxRun, what: string, okCodes: number[] = [0]): void {
    if (r.strays.length) log(`skills: the npx skills CLI's ${what} wrote outside its picks: ${r.strays.join(", ")} (left as they are)`);
    if (r.tooLarge) throw refuse(SkillError, "skill_too_large", "the npx skills CLI's run grew past the size limit", { status: 413, params: { what: "run" } });
    if (r.timedOut) throw refuse(SkillError, "skill_cli_failed", "the npx skills CLI did not finish in time", { status: 504, params: { timeout: true, tail: r.tail } });
    if (r.outputCapped) throw refuse(SkillError, "skill_cli_failed", "the npx skills CLI wrote too much output", { status: 502, params: { capped: true, tail: r.tail } });
    if (!okCodes.includes(r.code)) throw refuse(SkillError, "skill_cli_failed", "the npx skills CLI failed", { status: 502, params: { code: r.code, tail: r.tail } });
  }
  /** Removes `names` the CLI's lock holds with the CLI (after a refused add or update); failures logged. */
  async function undo(names: string[]): Promise<void> {
    let held: Record<string, NpxLockEntry>;
    try { held = lockSkills(); } catch { return; }
    for (const n of names) {
      if (!held[n]) continue;
      try { const r = await run({ op: "remove", name: n }); if (r.code !== 0) log(`skills: could not remove ${n} again (exit ${r.code})`); } catch (e: any) { log(`skills: could not remove ${n} again: ${e?.message ?? e}`); }
    }
    changeRecords((r) => { for (const n of names) delete r[n]; });
  }
  /** Each of `names` the lock holds checked against the limits; one over: all of those over removed, 413. */
  async function limitsOf(names: string[]): Promise<void> {
    const held = lockSkills();
    // (a name with no folder — an add that failed, its old folder aside: AU2 #4 — is not over anything)
    const over = names.filter((n) => held[n] && there(join(p.skills, n))).map((n) => [n, overLimits(join(p.skills, n))] as const).filter(([, w]) => w);
    if (!over.length) return;
    await undo(over.map(([n]) => n));
    const [name, what] = over[0]!;
    throw refuse(SkillError, "skill_too_large", "a skill the npx skills CLI added is over the size limits (removed again)", { status: 413, params: { name, what } });
  }

  /** Who has the folder `name` in $PIAYN_HOME/skills (undefined: none there). */
  function holder(name: string): string | undefined {
    try { lstatSync(join(p.skills, name)); } catch { return undefined; }
    try { if (lockSkills()[name]) return o.kind; } catch {}
    const by = managedBy(name);
    return by && by !== o.kind ? by : "local";
  }

  async function preview(source: unknown): Promise<NpxPreviewAnswer> {
    let src: NpxSource;
    try { src = parseNpxSource(source); } catch (e) { throw asSkill(e); }
    const r = await run({ op: "preview", source: src });
    judge(r, "preview");
    const listed = parsePreview(r.out);
    const refused = folderRefused((listed ?? []).map((s) => s.name));
    const skills: NpxPreviewAnswer["skills"] = (listed ?? []).slice(0, 200).map((s) => (refused.has(s.name) ? { ...s, refused: "folder" } : s));
    prune();
    const previewId = randomBytes(16).toString("hex");
    previews.set(previewId, { source: src, ...(listed?.length ? { names: new Set(skills.map((s) => s.name)), refused } : {}), at: Date.now() });
    log(`skills: npx preview of ${src.arg}: ${listed ? `${skills.length} skill(s)` : "no list read"}`);
    return { previewId, source: src.arg, ...(src.skill ? { skill: src.skill } : {}), skills, ...(listed?.length ? {} : { raw: r.tail }) };
  }

  async function install(previewId: unknown, pick: unknown, replace: boolean): Promise<NpxInstallAnswer> {
    prune();
    const pv = typeof previewId === "string" ? previews.get(previewId) : undefined;
    if (!pv) throw refuse(SkillError, "skill_preview_gone", "that preview is gone: look again", { status: 404 });
    if (!Array.isArray(pick) || !pick.length || pick.length > NPX_NAMES_MAX || pick.some((n) => typeof n !== "string")) throw refuse(SkillError, "bad_skill_pick", "pick is a list of skill names from the preview", { status: 400 });
    const names = [...new Set(pick as string[])];
    for (const n of names) if (!NAME_RE.test(n) || RESERVED.has(n) || (pv.names && !pv.names.has(n))) throw refuse(SkillError, "bad_skill_pick", "that skill is not one the preview listed", { status: 400, params: { name: n.slice(0, 64) } });
    // (Stage 11.1j, SR16 F1) the CLI would write it under another folder than its name
    const typed = folderRefused(names);
    for (const n of names) if (typed.has(n) || pv.refused?.has(n)) throw refuse(SkillError, "bad_skill_pick", "the npx skills CLI would write that skill under another folder name", { status: 400, params: { name: n, reason: "folder" } });
    const held = names.map((n) => [n, holder(n)] as const).filter(([, by]) => by);
    if (held.length && !replace) throw refuse(SkillError, "skill_exists", "a skill of that name is there already", { status: 409, params: { name: held[0]![0], by: held[0]![1] } });
    const aside: [string, string][] = [];
    let r: NpxRun, landed: string[];
    try {
      // (RV2 #4) moved aside in the skills folder: a server that stops during the add gets it back at its next start
      for (const [n, by] of held) {
        const to = asidePath(p.skills, n);
        renameSync(join(p.skills, n), to);
        aside.push([n, to]);
        log(`skills: ${n} (${by}) moved aside before the npx add`);
      }
      r = await run({ op: "add", source: pv.source, names });
      if (r.tooLarge) { await undo(names); judge(r, "add"); }
      await limitsOf(names);
      const lock = lockSkills();
      landed = names.filter((n) => lock[n] && hashFolder(join(p.skills, n)));
      remember(landed);
      // (Stage 11.5d) another manager's skill the add wrote: its record let go (forget: the new folder left); one the
      // add did not write keeps its record, its folder back below
      for (const [n, by] of held) {
        if (!landed.includes(n) || by === o.kind || by === "local") continue;
        try { await skillManager(by!)?.forget?.(n); log(`skills: the ${by} skill ${n} let go of (replaced)`); } catch (e: any) { log(`skills: the ${by} skill ${n} could not be let go of: ${e?.message ?? e}`); }
      }
    } finally {
      // (AU2 #4) a name the add did not write: its old folder back where it was
      for (const [n, to] of aside) {
        if (there(join(p.skills, n))) {
          const kept = backupPath(dataDir, n);
          try { mkdirSync(dirname(kept), { recursive: true, mode: 0o700 }); renameSync(to, kept); log(`skills: ${n}'s old folder kept in ${kept}`); } catch (e: any) { log(`skills: ${n}'s old folder could not be kept in ${kept}: ${e?.message ?? e}`); }
          continue;
        }
        try { renameSync(to, join(p.skills, n)); log(`skills: ${n} put back from ${to} (the npx add did not write it)`); } catch (e: any) { log(`skills: ${n} could not be put back from ${to}: ${e?.message ?? e}`); }
      }
    }
    judge(r, "add");
    previews.delete(previewId as string);
    const failed = names.filter((n) => !landed.includes(n));
    for (const n of landed) log(`skills: installed ${n} with npx skills from ${pv.source.arg}`);
    return { installed: landed.map((n) => ({ id: `${o.kind}:${n}`, name: n, path: join(p.skills, n) })), ...(failed.length ? { failed } : {}), ...(r.strays.length ? { strays: r.strays } : {}) };
  }

  // ---- the manager

  function list(): ManagedSkill[] {
    const lock = lockSkills();
    const rec = readRecords();
    return Object.keys(lock).sort().map((name) => {
      const e = lock[name]!, r = rec[name];
      const now = hashFolder(join(p.skills, name));
      const modified = !now || (r?.hash !== undefined && folderHash(now) !== r.hash);
      const at = (s?: string) => { const t = s ? Date.parse(s) : NaN; return Number.isFinite(t) ? t : undefined; };
      return {
        kind: o.kind, id: `${o.kind}:${name}`, name, source: e.source, ...(e.ref ? { ref: e.ref } : {}),
        ...(e.commit ? { commit: e.commit, short: e.commit.slice(0, 12) } : {}), modified,
        ...(r?.update ? { update: { at: r.update.at } } : {}),
        ...(at(e.installedAt) ? { installedAt: at(e.installedAt) } : {}), ...(at(e.updatedAt) ? { updatedAt: at(e.updatedAt) } : {}),
      };
    });
  }

  async function check(): Promise<CheckFinding[]> {
    const lock = lockSkills();
    const names = Object.keys(lock).sort();
    if (!names.length) return [];
    switchOn();
    // (Stage 11.1j, SR16 F5) the entries whose source piayn does not take: left out of the CLI's check
    const bad = unsafeNames(lock);
    const good = names.filter((n) => !bad.has(n.toLowerCase()));
    let outdated = new Set<string>();
    if (good.length) {
      const r = await run(good.length === names.length ? { op: "check" } : { op: "check", names: good });
      judge(r, "check", [0, 1]);
      outdated = new Set(parseCheck(r.out));
    }
    if (bad.size) log(`skills: the npx skills CLI's lock names a source piayn does not take, not checked: ${names.filter((n) => bad.has(n.toLowerCase())).join(", ")}`);
    const at = Date.now();
    changeRecords((rec) => {
      for (const n of good) {
        if (outdated.has(n)) rec[n] = { ...rec[n], update: { at } };
        else if (rec[n]) delete rec[n]!.update;
      }
    });
    return names.map((n) => ({ id: `${o.kind}:${n}`, ...(bad.has(n.toLowerCase()) ? { error: "skills_npx_lock" } : outdated.has(n) ? { update: {} } : {}) }));
  }
  /** (Stage 11.1j, SR16 F5) An update of `name` refused when the CLI would fetch an entry of that name from a source piayn does not take. */
  function sourceTaken(name: string): void {
    if (unsafeNames(lockSkills()).has(name.toLowerCase())) throw refuse(SkillError, "skills_npx_lock", "the npx skills CLI's lock names a source piayn does not take", { status: 409, params: { why: "source", name } });
  }

  async function update(name: string, opt: { force?: boolean }): Promise<UpdateDone> {
    const from = npxEntry(name).commit;
    sourceTaken(name);
    switchOn();
    const rec = readRecords()[name];
    const dir = join(p.skills, name);
    const now = hashFolder(dir);
    if (now && rec?.files) {
      const ch = changedFiles(rec.files, now);
      if (ch.length && !opt.force) throw refuse(SkillError, "skill_modified", "the skill's files were changed since it was installed", { status: 409, params: { name, files: ch } });
      if (ch.length) {
        const to = backupPath(dataDir, name);
        mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
        cpSync(dir, to, { recursive: true, verbatimSymlinks: true });
        log(`skills: ${name}'s changed files kept in ${to} before the npx update`);
      }
    }
    const r = await run({ op: "update", name });
    if (r.tooLarge) { await undo([name]); judge(r, "update"); }
    judge(r, "update");
    await limitsOf([name]);
    const to = lockSkills()[name]?.commit;
    const before = rec?.hash;
    remember([name]);
    const after = readRecords()[name]?.hash;
    log(`skills: updated ${name} with npx skills${from && to ? ` from ${from.slice(0, 12)} to ${to.slice(0, 12)}` : ""}`);
    return { id: `${o.kind}:${name}`, ...(from ? { from } : {}), ...(to ? { to } : {}), changed: from !== to || before !== after };
  }

  async function remove(name: string): Promise<void> {
    npxEntry(name);
    switchOn();
    const r = await run({ op: "remove", name });
    judge(r, "remove");
    changeRecords((rec) => { delete rec[name]; });
    log(`skills: removed ${name} with npx skills`);
  }

  /** The CLI's state (GET /api/skills `cli`): the switch, the pinned CLI's files, git on PATH. */
  function cliState(): NpxCliState {
    if (!o.on()) return { state: "off" };
    const cli = findSkillsCli(o.env);
    if (!cli.ok) return { state: cli.code === "skills_cli_changed" ? "changed" : "missing" };
    if (!findGit(o.env.PATH)) return { state: "no_git" };
    return { state: "ready", version: cli.version };
  }

  const manager: SkillManager = { list, check, update, remove };
  return { preview, install, holder, manager, cliState, paths: p, recordPath, list, check, update, remove };
}
export type NpxSkills = ReturnType<typeof createNpxSkills>;
