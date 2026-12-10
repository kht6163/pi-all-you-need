/**
 * Skills from a git repository (Stage 11.1c, D560; design 11.1 §5): preview, then install the picked ones into
 * $PIAYN_HOME/skills/<name> — always there (the owner's decision 2026-12-10: piayn's own folder; ~/.agents/skills and
 * ~/.pi/agent/skills are read, never written). The git is src/skills/git.ts's, the files src/skills/extract.ts's; the
 * record src/skills/lock.ts's. The caller holds the skill job (src/skills/job.ts) and checks the switch.
 * - preview({source, ref?, path?}): the source checked (src/skills/source.ts: https, a public address), the source's
 *   bare repository made, the ref resolved (ls-remote), its commit fetched (depth 1) and kept, the tree listed, the
 *   skills found and their SKILL.md read -> {previewId, url, ref?, refKind, commit, skills: [{path, name, description,
 *   files, bytes, executables, links, submodules, body, refused?}]}. A preview lives 10 minutes (8 at most).
 * - install(previewId, pick[], replace?): the picked skills' files from the kept commit (no network), each written
 *   (writeSkillFolder) and locked. A folder of that name there already: 409 skill_exists {name, by: git | npx | local}
 *   unless `replace` (the old folder moved to data/skills/backup/; an npx one removed through its manager first).
 */
import { randomBytes } from "node:crypto";
import { lstatSync } from "node:fs";
import { join } from "node:path";
import type { LookupFn } from "../addresses.ts";
import { backupPath, findSkills, parseLsTree, readSkillMd, writeSkillFolder, type FoundSkill } from "./extract.ts";
import { createSkillGit, type SkillGitLimits } from "./git.ts";
import { folderHash, hashFiles } from "./hash.ts";
import { skillError } from "./job.ts";
import { createSkillLock, HISTORY_MAX, type LockedSkill } from "./lock.ts";
import { managedBy, skillManager } from "./managers.ts";
import { checkSourceAddress, parseGitSource, type GitSource } from "./source.ts";

export const PREVIEW_MS = 10 * 60_000;
export const PREVIEWS_MAX = 8;
/** A SKILL.md read for the preview: at most this much. */
export const SKILL_MD_MAX = 256 * 1024;
/** The preview's SKILL.md body: at most this many characters. */
export const PREVIEW_BODY_MAX = 16 * 1024;

export type PreviewSkill = { path: string; name: string; description: string; files: number; bytes: number; executables: string[]; links: string[]; submodules: string[]; body: string; refused?: string };
export type PreviewAnswer = { previewId: string; url: string; ref?: string; refKind: LockedSkill["refKind"]; commit: string; skills: PreviewSkill[] };

export type GitSkillsOptions = {
  /** $PIAYN_HOME */
  home: string;
  env: Readonly<Record<string, string | undefined>>;
  nonce?: string;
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
  const git = createSkillGit({ dataDir, env: o.env, nonce: o.nonce, log, limits: o.limits, onSpawn: o.onSpawn });
  const lock = createSkillLock(dataDir, log);
  const previews = new Map<string, Preview>();
  const prune = () => {
    const now = Date.now();
    for (const [k, p] of previews) if (now - p.at > PREVIEW_MS) previews.delete(k);
    while (previews.size >= PREVIEWS_MAX) previews.delete(previews.keys().next().value!);
  };
  const repoName = (url: string) => (url.split("/").filter(Boolean).at(-1) ?? "skill").replace(/\.git$/, "");

  /** The commit's skills below `path`, their SKILL.md read. */
  async function skillsAt(repo: string, commit: string, path: string, url: string): Promise<{ skills: FoundSkill[]; bodies: Map<FoundSkill, string> }> {
    const entries = parseLsTree(await git.lsTree(repo, commit));
    const skills = findSkills(entries, path);
    const mds = skills.filter((s) => s.skillMd && s.skillMd.size <= SKILL_MD_MAX);
    const blobs = await git.blobs(repo, mds.map((s) => s.skillMd!.id), mds.reduce((n, s) => n + s.skillMd!.size, 0));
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
    const src = parseGitSource(input, o.env);
    const { pin } = await checkSourceAddress(src, o.env, { lookup: o.lookup });
    const repo = await git.repo(src.url);
    const r = await git.resolve(repo, src, pin);
    const commit = await git.fetchCommit(repo, src, pin, r.want);
    if (r.kind === "commit" && commit !== r.sha) throw skillError("skill_ref_missing", 404, "the fetched commit is not the one asked for", { ref: src.ref });
    const { skills, bodies } = await skillsAt(repo, commit, src.path, src.url);
    if (!skills.length) throw skillError("skill_none", 404, "no SKILL.md in that repository or folder");
    prune();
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
  async function place(repo: string, commit: string, s: FoundSkill, meta: Pick<LockedSkill, "url" | "ref" | "refKind" | "path">, replace: boolean): Promise<LockedSkill> {
    const name = s.name!;
    const blobs = await git.blobs(repo, s.files.map((f) => f.id), s.bytes);
    const files = s.files.map((f) => ({ rel: f.rel, exec: f.exec, data: blobs.get(f.id)! }));
    for (const f of files) if (f.data.byteLength !== s.files.find((x) => x.rel === f.rel)!.size) throw skillError("skill_git_failed", 502, "a file's content is not its listed size", { step: "cat-file" });
    const by = holder(name);
    if (by && !replace) throw skillError("skill_exists", 409, "a skill of that name is there already", { name, by });
    // (another manager's skill: removed through it first, so its own record lets it go too)
    if (by && by !== "git" && by !== "local") { try { await skillManager(by)?.remove(name); } catch (e: any) { log(`skills: the ${by} skill ${name} could not be removed first: ${e?.message ?? e}`); } }
    writeSkillFolder(skillsDir, name, files, by ? { kind: "backup", to: backupPath(dataDir, name) } : { kind: "refuse" });
    const fh = hashFiles(files);
    const now = Date.now();
    return lock.change((l) => {
      const was = l.skills[name];
      const history = was && was.url === meta.url && was.commit !== commit ? [{ commit: was.commit, at: was.updatedAt }, ...was.history.filter((h) => h.commit !== commit)].slice(0, HISTORY_MAX) : (was?.url === meta.url ? was.history : []);
      const e: LockedSkill = { name, url: meta.url, ...(meta.ref ? { ref: meta.ref } : {}), refKind: meta.refKind, path: meta.path, commit, hash: folderHash(fh), files: fh, installedAt: was?.url === meta.url ? was.installedAt : now, updatedAt: now, history };
      l.skills[name] = e;
      return e;
    });
  }

  async function install(previewId: unknown, pick: unknown, replace: boolean): Promise<{ installed: { id: string; name: string; path: string }[] }> {
    prune();
    const p = typeof previewId === "string" ? previews.get(previewId) : undefined;
    if (!p) throw skillError("skill_preview_gone", 404, "that preview is gone: look again");
    if (!Array.isArray(pick) || !pick.length || pick.length > 50 || pick.some((n) => typeof n !== "string")) throw skillError("bad_skill_pick", 400, "pick is a list of skill names from the preview");
    const chosen = [...new Set(pick as string[])].map((n) => {
      const s = p.skills.find((x) => x.name === n);
      if (!s || s.refused) throw skillError("bad_skill_pick", 400, "that skill is not one the preview can install", { name: n });
      return s;
    });
    if (!replace) for (const s of chosen) { const by = holder(s.name!); if (by) throw skillError("skill_exists", 409, "a skill of that name is there already", { name: s.name, by }); }
    const installed: { id: string; name: string; path: string }[] = [];
    for (const s of chosen) {
      await place(p.repo, p.commit, s, { url: p.src.url, ref: p.src.ref, refKind: p.refKind, path: s.dir }, replace);
      installed.push({ id: `git:${s.name}`, name: s.name!, path: join(skillsDir, s.name!) });
      log(`skills: installed ${s.name} from ${p.src.url} at ${p.commit.slice(0, 12)}`);
    }
    previews.delete(previewId as string);
    return { installed };
  }

  return { preview, install, holder, place, skillsAt, git, lock, skillsDir, dataDir };
}
export type GitSkills = ReturnType<typeof createGitSkills>;
