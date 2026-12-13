/**
 * Skills from a git repository (Stage 11.1c, D560; design 11.1 §5): preview, then install the picked ones into
 * $PIAYN_HOME/skills/<name> — always there (the owner's decision 2026-12-10: piayn's own folder; ~/.agents/skills and
 * ~/.pi/agent/skills are read, never written). The git is src/skills/git.ts's, the files src/skills/extract.ts's; the
 * record src/skills/lock.ts's. The caller holds the skill job (src/skills/job.ts) and checks the switch.
 * - preview({source, ref?, path?}): the source checked (src/skills/source.ts: https, a public address), the source's
 *   bare repository made, the ref resolved (ls-remote), its commit fetched (depth 1) and kept, the tree listed, the
 *   skills found and their SKILL.md read -> {previewId, url, ref?, refKind, commit, skills: [{path, name, description,
 *   files, bytes, executables, links, submodules, body, refused?}]}. A preview lives 10 minutes (8 at most). (Stage
 *   11.1j, SR16 F2) More than SKILLS_MAX (200) skills, or their SKILL.md files over SKILL_MDS_MAX (8 MiB) together:
 *   413 skill_too_large {what: "skills" | "skill_md"}, before any is read.
 * - install(previewId, pick[], replace?): the picked skills' files from the kept commit (no network), each written
 *   (writeSkillFolder) and locked. A folder of that name there already: 409 skill_exists {name, by: git | npx | local}
 *   unless `replace` (the old folder moved to data/skills/backup/; an npx one copied there, then removed through its
 *   manager — its CLI's remove takes the folder —, AU2 #1).
 * (AU2 #7) A source's bare repository is removed once no locked skill and no live preview uses it: a preview that
 * failed or expired, a removed skill; one already over repoMax is made again before a fetch (src/skills/git.ts repo).
 * (c2, D561; design §6) The git manager (src/skills/managers.ts): list (each skill's `modified`: its files' hashes now
 * against the written ones), check (a branch or HEAD: ls-remote, a moved one fetched and the skill's files compared;
 * a tag: a newer release-like tag named only; a commit: nothing), update (the ref's newest commit; the same files:
 * nothing written; a changed folder: 409 skill_modified {name, files} unless force, then kept as a backup), rollback (a
 * commit of the history — 5, newest first —, from the bare repository when its objects are there: no network; else
 * fetched by its id, the address checked again), remove (the folder renamed then removed, the record, the kept refs).
 * Commits kept under refs/piayn/keep/<id> while the lock names them; one that falls out is let go.
 */
import { randomBytes } from "node:crypto";
import { cpSync, lstatSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import type { LookupFn } from "../addresses.ts";
import { asidePath, backupPath, findSkills, parseLsTree, readSkillMd, removeSkillFolder, writeSkillFolder, type FoundSkill } from "./extract.ts";
import { bareDirOf, createSkillGit, skillGitArgs, type SkillGitLimits } from "./git.ts";
import { changedFiles, folderHash, hashFiles, hashFolder } from "./hash.ts";
import { SkillError } from "./job.ts";
import { createSkillLock, HISTORY_MAX, type LockedSkill } from "./lock.ts";
import { managedBy, skillManager, type CheckFinding, type ManagedSkill, type SkillManager, type UpdateDone } from "./managers.ts";
import { checkSourceAddress, parseGitSource, type GitSource } from "./source.ts";
import { refuse } from "../refusal.ts";
import type { RunMark } from "../run-mark.ts";

export const PREVIEW_MS = 10 * 60_000;
export const PREVIEWS_MAX = 8;
/** A SKILL.md read for the preview: at most this much. */
export const SKILL_MD_MAX = 256 * 1024;
/** (Stage 11.1j, SR16 F2) The SKILL.md files a preview reads, together at most (more: 413 skill_too_large {what: "skill_md"}). */
export const SKILL_MDS_MAX = 8 * 1024 * 1024;
/** The preview's SKILL.md body: at most this many characters. */
export const PREVIEW_BODY_MAX = 16 * 1024;

export type PreviewSkill = { path: string; name: string; description: string; files: number; bytes: number; executables: string[]; links: string[]; submodules: string[]; body: string; refused?: string };
export type PreviewAnswer = { previewId: string; url: string; ref?: string; refKind: LockedSkill["refKind"]; commit: string; skills: PreviewSkill[] };

export type GitSkillsOptions = {
  /** $PIAYN_HOME */
  home: string;
  env: Readonly<Record<string, string | undefined>>;
  /** The server's run marker (PIAYN_RUN of every git, src/run-mark.ts). */
  mark?: RunMark;
  log?: (line: string) => void;
  lookup?: LookupFn;
  limits?: Partial<SkillGitLimits>;
  onSpawn?: (pid: number, args: string[]) => void;
};

type Preview = { src: GitSource; pin?: string; repo: string; refKind: LockedSkill["refKind"]; commit: string; skills: FoundSkill[]; at: number };

export function createGitSkills(o: GitSkillsOptions) {
  const dataDir = join(o.home, "data");
  const skillsDir = join(o.home, "skills");
  const log = o.log ?? (() => {});
  const git = createSkillGit({ dataDir, env: o.env, ...(o.mark ? { mark: o.mark } : {}), log, limits: o.limits, onSpawn: o.onSpawn });
  const lock = createSkillLock(dataDir, log);
  const previews = new Map<string, Preview>();
  /** (AU2 #7) The bare repository of `url` removed once no locked skill and no live preview uses it. */
  const letGo = (url: string) => {
    if (Object.values(lock.read().skills).some((e) => e.url === url) || [...previews.values()].some((p) => p.src.url === url)) return;
    rmSync(bareDirOf(dataDir, url), { recursive: true, force: true });
  };
  const prune = () => {
    const now = Date.now();
    const gone: string[] = [];
    for (const [k, p] of previews) if (now - p.at > PREVIEW_MS) { previews.delete(k); gone.push(p.src.url); }
    while (previews.size >= PREVIEWS_MAX) { const k = previews.keys().next().value!; gone.push(previews.get(k)!.src.url); previews.delete(k); }
    for (const u of gone) letGo(u);
  };
  const repoName = (url: string) => (url.split("/").filter(Boolean).at(-1) ?? "skill").replace(/\.git$/, "");

  /** The commit's skills below `path`, their SKILL.md read. */
  async function skillsAt(repo: string, commit: string, path: string, url: string): Promise<{ skills: FoundSkill[]; bodies: Map<FoundSkill, string> }> {
    const entries = parseLsTree(await git.lsTree(repo, commit));
    const skills = findSkills(entries, path);
    const mds = skills.filter((s) => s.skillMd && s.skillMd.size <= SKILL_MD_MAX);
    const mdBytes = mds.reduce((n, s) => n + s.skillMd!.size, 0);
    // (Stage 11.1j, SR16 F2) what cat-file would hold in memory, bounded before it runs (findSkills: SKILLS_MAX skills)
    if (mdBytes > SKILL_MDS_MAX) throw refuse(SkillError, "skill_too_large", "the skills' SKILL.md files are larger together than a preview takes", { status: 413, params: { what: "skill_md" } });
    const blobs = await git.blobs(repo, mds.map((s) => s.skillMd!.id), mdBytes);
    const bodies = new Map<FoundSkill, string>();
    for (const s of skills) {
      if (!s.skillMd || s.skillMd.size > SKILL_MD_MAX) { s.name ??= s.dir.split("/").at(-1) || repoName(url); s.refused ??= "file"; continue; }
      bodies.set(s, readSkillMd(s, blobs.get(s.skillMd.id)!.toString("utf8"), repoName(url)).body);
    }
    // (two skills of one name in a commit: neither can be picked by it)
    const names = new Map<string, number>();
    for (const s of skills) if (s.name) names.set(s.name, (names.get(s.name) ?? 0) + 1);
    for (const s of skills) if (s.name && names.get(s.name)! > 1) s.refused ??= "duplicate";
    return { skills, bodies };
  }

  async function preview(input: { source?: unknown; ref?: unknown; path?: unknown }): Promise<PreviewAnswer> {
    prune();
    const src = parseGitSource(input, o.env);
    try { return await look(src); } catch (e) { letGo(src.url); throw e; }
  }
  async function look(src: GitSource): Promise<PreviewAnswer> {
    const { pin } = await checkSourceAddress(src, o.env, { lookup: o.lookup });
    const repo = await git.repo(src.url);
    const r = await git.resolve(repo, src, pin);
    const commit = await git.fetchCommit(repo, src, pin, r.want);
    if (r.kind === "commit" && commit !== r.sha) throw refuse(SkillError, "skill_ref_missing", "the fetched commit is not the one asked for", { status: 404, params: { ref: src.ref } });
    const { skills, bodies } = await skillsAt(repo, commit, src.path, src.url);
    if (!skills.length) throw refuse(SkillError, "skill_none", "no SKILL.md in that repository or folder", { status: 404 });
    const previewId = randomBytes(16).toString("hex");
    previews.set(previewId, { src, pin, repo, refKind: r.kind, commit, skills, at: Date.now() });
    log(`skills: preview of ${src.url}${src.ref ? ` (${src.ref})` : ""} at ${commit.slice(0, 12)}: ${skills.length} skill(s)`);
    return {
      previewId, url: src.url, ...(src.ref ? { ref: src.ref } : {}), refKind: r.kind, commit,
      skills: skills.map((s) => ({
        path: s.dir, name: s.name ?? "", description: s.description ?? "", files: s.files.length, bytes: s.bytes,
        executables: s.executables.slice(0, 50), links: s.links.slice(0, 50), submodules: s.submodules.slice(0, 50),
        body: (bodies.get(s) ?? "").slice(0, PREVIEW_BODY_MAX), ...(s.refused ? { refused: s.refused } : {}),
      })),
    };
  }

  /** Who has the folder `name` in $PIAYN_HOME/skills (undefined: none there). */
  /** ("git": this one's lock; another manager's kind — the npx CLI's, Stage 11.1d; "local": a hand-placed folder) */
  function holder(name: string): string | undefined {
    try { lstatSync(join(skillsDir, name)); } catch { return undefined; }
    if (lock.read().skills[name]) return "git";
    const by = managedBy(name);
    return by && by !== "git" ? by : "local";
  }

  /** Writes one skill from the commit `commit` of `repo` and locks it; `replace`: a folder there goes to a backup. */
  async function place(repo: string, commit: string, s: FoundSkill, meta: Pick<LockedSkill, "url" | "ref" | "refKind" | "path">, replace: boolean, own: "backup" | "remove" = "backup"): Promise<LockedSkill> {
    const name = s.name!;
    const blobs = await git.blobs(repo, s.files.map((f) => f.id), s.bytes);
    const files = s.files.map((f) => ({ rel: f.rel, exec: f.exec, data: blobs.get(f.id)! }));
    for (const f of files) if (f.data.byteLength !== s.files.find((x) => x.rel === f.rel)!.size) throw refuse(SkillError, "skill_git_failed", "a file's content is not its listed size", { status: 502, params: { step: "cat-file" } });
    const by = holder(name);
    if (by && !replace) throw refuse(SkillError, "skill_exists", "a skill of that name is there already", { status: 409, params: { name, by } });
    // (another manager's skill: copied to a backup, then removed through it — its CLI's remove takes the folder, AU2 #1 —,
    // so its own record lets it go too; not moved first: that CLI might not let go of a name whose folder is gone; the copy
    // beside it, RV2 #4: a server that stops before the new folder is written gets it back at its next start)
    let kept: string | undefined;
    if (by && by !== "git" && by !== "local") {
      kept = asidePath(skillsDir, name);
      cpSync(join(skillsDir, name), kept, { recursive: true, verbatimSymlinks: true });
      try { await skillManager(by)?.remove(name); } catch (e: any) { log(`skills: the ${by} skill ${name} could not be removed first: ${e?.message ?? e}`); }
    }
    try {
      writeSkillFolder(skillsDir, name, files, kept || (by === "git" && own === "remove") ? { kind: "remove" } : !by ? { kind: "refuse" } : { kind: "backup", to: backupPath(dataDir, name) });
    } catch (e) {
      // (the folder its manager took: back from the backup)
      if (kept && holder(name) === undefined) { try { renameSync(kept, join(skillsDir, name)); } catch {} }
      if (kept && holder(name) !== undefined) rmSync(kept, { recursive: true, force: true });
      throw e;
    }
    if (kept) {
      const to = backupPath(dataDir, name);
      try { mkdirSync(dirname(to), { recursive: true, mode: 0o700 }); renameSync(kept, to); } catch (e: any) { log(`skills: ${name}'s old folder could not be kept in ${to}: ${e?.message ?? e}`); }
    }
    const fh = hashFiles(files);
    const now = Date.now();
    let dropped: string[] = [];
    const entry = lock.change((l) => {
      const was = l.skills[name];
      const all = was && was.url === meta.url && was.commit !== commit ? [{ commit: was.commit, at: was.updatedAt }, ...was.history.filter((h) => h.commit !== commit)] : (was?.url === meta.url ? was.history : []);
      const history = all.slice(0, HISTORY_MAX);
      dropped = all.slice(HISTORY_MAX).map((h) => h.commit);
      const e: LockedSkill = { name, url: meta.url, ...(meta.ref ? { ref: meta.ref } : {}), refKind: meta.refKind, path: meta.path, commit, hash: folderHash(fh), files: fh, installedAt: was?.url === meta.url ? was.installedAt : now, updatedAt: now, history };
      l.skills[name] = e;
      return e;
    });
    // (a commit that fell out of the history: its objects need not stay, unless another skill of that repository uses it)
    for (const c of dropped) if (!used(meta.url, c)) await git.drop(repo, c).catch(() => {});
    return entry;
  }
  /** A commit some locked skill of `url` is at or can go back to. */
  const used = (url: string, c: string) => Object.values(lock.read().skills).some((e) => e.url === url && (e.commit === c || e.history.some((h) => h.commit === c)));

  async function install(previewId: unknown, pick: unknown, replace: boolean): Promise<{ installed: { id: string; name: string; path: string }[] }> {
    prune();
    const p = typeof previewId === "string" ? previews.get(previewId) : undefined;
    if (!p) throw refuse(SkillError, "skill_preview_gone", "that preview is gone: look again", { status: 404 });
    if (!Array.isArray(pick) || !pick.length || pick.length > 50 || pick.some((n) => typeof n !== "string")) throw refuse(SkillError, "bad_skill_pick", "pick is a list of skill names from the preview", { status: 400 });
    const chosen = [...new Set(pick as string[])].map((n) => {
      const s = p.skills.find((x) => x.name === n);
      if (!s || s.refused) throw refuse(SkillError, "bad_skill_pick", "that skill is not one the preview can install", { status: 400, params: { name: n } });
      return s;
    });
    if (!replace) for (const s of chosen) { const by = holder(s.name!); if (by) throw refuse(SkillError, "skill_exists", "a skill of that name is there already", { status: 409, params: { name: s.name, by } }); }
    const installed: { id: string; name: string; path: string }[] = [];
    for (const s of chosen) {
      await place(p.repo, p.commit, s, { url: p.src.url, ref: p.src.ref, refKind: p.refKind, path: s.dir }, replace);
      installed.push({ id: `git:${s.name}`, name: s.name!, path: join(skillsDir, s.name!) });
      log(`skills: installed ${s.name} from ${p.src.url} at ${p.commit.slice(0, 12)}`);
    }
    previews.delete(previewId as string);
    return { installed };
  }

  // ---- (Stage 11.1c c2, D561) the list, the check, update, roll back, remove

  const entryOf = (name: string): LockedSkill => {
    const e = lock.read().skills[name];
    if (!e) throw refuse(SkillError, "no_such_skill", "no such skill installed from git", { status: 404 });
    return e;
  };
  /** The files changed in the folder since piayn wrote it ([] none; undefined: no folder). */
  const changes = (e: LockedSkill): string[] | undefined => { const now = hashFolder(join(skillsDir, e.name)); return now ? changedFiles(e.files, now) : undefined; };

  function list(): ManagedSkill[] {
    return Object.values(lock.read().skills).sort((a, b) => a.name.localeCompare(b.name)).map((e) => {
      const ch = changes(e);
      return {
        kind: "git", id: `git:${e.name}`, name: e.name, source: e.url, ...(e.ref ? { ref: e.ref } : {}), commit: e.commit, short: e.commit.slice(0, 12),
        modified: ch === undefined || ch.length > 0, history: e.history, installedAt: e.installedAt, updatedAt: e.updatedAt,
        ...(e.check && (e.check.commit || e.check.newerTag) ? { update: { ...(e.check.commit ? { commit: e.check.commit } : {}), ...(e.check.newerTag ? { newerTag: e.check.newerTag } : {}), at: e.check.at } } : {}),
      };
    });
  }

  /** A source for the entry's URL and ref, its address checked again (each network use). */
  async function sourceOf(e: LockedSkill): Promise<{ src: GitSource; pin?: string; repo: string }> {
    const src = parseGitSource({ source: e.url, ref: e.ref, path: e.path }, o.env);
    const { pin } = await checkSourceAddress(src, o.env, { lookup: o.lookup });
    return { src, pin, repo: await git.repo(src.url) };
  }
  /** The skill folder `path` of `commit` (its files with their blob ids), as an install would take it. */
  async function skillIn(repo: string, commit: string, e: LockedSkill): Promise<FoundSkill> {
    const { skills } = await skillsAt(repo, commit, e.path, e.url);
    const s = skills.find((x) => x.dir === e.path);
    if (!s) throw refuse(SkillError, "skill_update_refused", "the skill's folder is not in that commit", { status: 409, params: { reason: "gone" } });
    if (s.refused) throw refuse(SkillError, "skill_update_refused", "that commit's skill is not one piayn installs", { status: 409, params: { reason: s.refused } });
    if (s.name !== e.name) throw refuse(SkillError, "skill_update_refused", "that commit's skill has another name", { status: 409, params: { reason: "renamed", to: s.name } });
    return s;
  }
  const sameFiles = (a: FoundSkill, b: FoundSkill) => a.files.length === b.files.length && a.files.every((f) => b.files.some((g) => g.rel === f.rel && g.id === f.id && g.exec === f.exec));

  /** Newer release-like tags than `tag` on the remote (ls-remote --tags; a list over the cap: none said). */
  async function newerTag(repo: string, src: GitSource, pin: string | undefined, tag: string): Promise<string | undefined> {
    const num = (t: string) => (/^v?(\d+(?:\.\d+){0,3})$/.exec(t)?.[1]?.split(".").map(Number));
    const cur = num(tag);
    if (!cur) return undefined;
    const r = await git.run(skillGitArgs.lsRemote(repo, src, pin, ["refs/tags/*"]), git.limits.lsRemoteMs, git.limits.outMax);
    if (r.code !== 0 || r.over || r.timedOut) return undefined;
    let best: { t: string; n: number[] } | undefined;
    const gt = (a: number[], b: number[]) => { for (let i = 0; i < Math.max(a.length, b.length); i++) { const d = (a[i] ?? 0) - (b[i] ?? 0); if (d) return d > 0; } return false; };
    for (const l of r.out.toString("utf8").split("\n")) {
      const m = /^[0-9a-f]{40,64}\trefs\/tags\/([A-Za-z0-9._-]{1,100})$/.exec(l);
      const n = m ? num(m[1]!) : undefined;
      if (m && n && gt(n, best?.n ?? cur)) best = { t: m[1]!, n };
    }
    return best?.t;
  }

  /**
   * Looks for updates (design §6): a branch or HEAD — ls-remote; moved: fetched, and the skill's files compared (the
   * same files: up to date); a tag — a newer release-like tag is only named; a commit — nothing. Each skill's finding is
   * kept in the lock (`check`); a failure is that skill's `error`.
   */
  async function check(): Promise<CheckFinding[]> {
    const out: CheckFinding[] = [];
    for (const e of Object.values(lock.read().skills)) {
      const id = `git:${e.name}`;
      let found: { commit?: string; newerTag?: string } = {};
      try {
        if (e.refKind === "commit") found = {};
        else {
          const { src, pin, repo } = await sourceOf(e);
          if (e.refKind === "tag") { const t = await newerTag(repo, src, pin, e.ref!); found = t ? { newerTag: t } : {}; }
          else {
            const r = await git.resolve(repo, src, pin);
            if (r.sha !== e.commit) {
              const c = await git.fetchCommit(repo, src, pin, r.want);
              const now = await skillIn(repo, c, e).catch(() => undefined);
              const was = await skillIn(repo, e.commit, e).catch(() => undefined);
              found = now && was && sameFiles(now, was) ? {} : { commit: c };
              if (!found.commit) await git.drop(repo, c).catch(() => {});
            }
          }
        }
        lock.change((l) => { if (l.skills[e.name]) l.skills[e.name]!.check = { ...found, at: Date.now() }; });
        out.push({ id, ...(found.commit || found.newerTag ? { update: found } : {}) });
      } catch (err: any) {
        const code = err instanceof SkillError ? err.code : "skill_check_failed";
        lock.change((l) => { if (l.skills[e.name]) l.skills[e.name]!.check = { at: Date.now(), error: code }; });
        out.push({ id, error: code });
      }
    }
    return out;
  }

  /** The folder's own changes refuse a move unless `force` (then the folder goes to a backup). */
  function guard(e: LockedSkill, force: boolean): "backup" | "remove" {
    const ch = changes(e);
    if (ch === undefined) return "remove";
    if (ch.length && !force) throw refuse(SkillError, "skill_modified", "the skill's files were changed since it was installed", { status: 409, params: { name: e.name, files: ch } });
    return ch.length ? "backup" : "remove";
  }

  /** Updates one to its ref's newest commit (a tag or a commit: fetched again, the same). */
  async function update(name: string, opt: { force?: boolean }): Promise<UpdateDone> {
    const e = entryOf(name);
    const id = `git:${name}`;
    const { src, pin, repo } = await sourceOf(e);
    const r = await git.resolve(repo, src, pin);
    if (r.sha === e.commit) return { id, from: e.commit, to: e.commit, changed: false }; // (up to date: nothing fetched or written)
    const c = await git.fetchCommit(repo, src, pin, r.want);
    const s = await skillIn(repo, c, e);
    // (the ref moved, the skill's files did not: nothing to write, the lock stays — as the check said)
    const was = await skillIn(repo, e.commit, e).catch(() => undefined);
    if (was && sameFiles(s, was)) { if (!used(e.url, c)) await git.drop(repo, c).catch(() => {}); return { id, from: e.commit, to: e.commit, changed: false }; }
    const own = guard(e, opt.force === true);
    await place(repo, c, s, { url: e.url, ref: e.ref, refKind: e.refKind, path: e.path }, true, own);
    lock.change((l) => { if (l.skills[name]) delete l.skills[name]!.check; });
    log(`skills: updated ${name} from ${e.commit.slice(0, 12)} to ${c.slice(0, 12)}${own === "backup" ? " (its changed files kept in a backup)" : ""}`);
    return { id, from: e.commit, to: c, changed: c !== e.commit };
  }

  /** Back to a commit of its history: from the bare repository when its objects are there (no network), else fetched. */
  async function rollback(name: string, commit: string, opt: { force?: boolean }): Promise<UpdateDone> {
    const e = entryOf(name);
    if (typeof commit !== "string" || !e.history.some((h) => h.commit === commit)) throw refuse(SkillError, "bad_skill_commit", "that commit is not one this skill can go back to", { status: 400 });
    let repo = bareDirOf(dataDir, e.url);
    let net = false;
    if (!(await git.hasCommit(repo, commit))) {
      const s = await sourceOf({ ...e, ref: commit });
      repo = s.repo;
      await git.fetchCommit(repo, s.src, s.pin, commit);
      net = true;
    }
    await git.keep(repo, commit);
    const s = await skillIn(repo, commit, e);
    const own = guard(e, opt.force === true);
    await place(repo, commit, s, { url: e.url, ref: e.ref, refKind: e.refKind, path: e.path }, true, own);
    lock.change((l) => { if (l.skills[name]) delete l.skills[name]!.check; });
    log(`skills: rolled ${name} back from ${e.commit.slice(0, 12)} to ${commit.slice(0, 12)}${net ? " (fetched)" : " (from the cache)"}`);
    return { id: `git:${name}`, from: e.commit, to: commit, changed: true };
  }

  /** Removes one piayn's git installed: its folder (renamed, then removed) and its record; its kept commits let go. */
  async function remove(name: string): Promise<void> {
    const { url } = entryOf(name);
    removeSkillFolder(skillsDir, name);
    await forget(name);
    log(`skills: removed ${name} (installed from ${url})`);
  }
  /** Lets go of one's record (its kept commits, its bare repository when nothing else uses it); the folder left. */
  async function forget(name: string): Promise<void> {
    const e = entryOf(name);
    lock.change((l) => { delete l.skills[name]; });
    const repo = bareDirOf(dataDir, e.url);
    for (const c of [e.commit, ...e.history.map((h) => h.commit)]) if (!used(e.url, c)) await git.drop(repo, c).catch(() => {});
    letGo(e.url);
  }

  const manager: SkillManager = { list, check, update, remove, forget, rollback };
  return { preview, install, holder, place, skillsAt, git, lock, skillsDir, dataDir, manager, list, check, update, rollback, remove };
}
export type GitSkills = ReturnType<typeof createGitSkills>;
