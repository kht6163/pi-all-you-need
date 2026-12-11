/**
 * A skill out of a fetched commit, without a checkout (Stage 11.1c, D560; design 11.1 §5): git lists the tree
 * (ls-tree -r -z --long) and gives the blobs (cat-file --batch); piayn writes the files itself. No work tree, so no hook,
 * filter, LFS smudge or submodule can run; a link (120000) and a submodule (160000) are never written (the preview names
 * them); an executable (100755) is written 755 and named in the preview; everything else 644.
 * - Skills found: a folder holding a SKILL.md blob — the asked folder itself, else every one at most 3 folders below it
 *   (skills/<x>, .agents/skills/<x>, .claude/skills/<x>, ...); one inside another is part of the outer one.
 * - A path refused (the whole skill is then refused, reason "path"): empty, "." or ".." segments, absolute, a ".git"
 *   segment in any case, NUL or control characters or "\\", a segment over 255 bytes or a path over 1024; two paths
 *   equal once NFC-normalized and lower-cased ("collision": the same file on a case-insensitive disk).
 * - Limits a skill: 500 files, 20 MiB together, 5 MiB a file (reason "files" / "bytes" / "file"); a SKILL.md without a
 *   description or a name piayn takes (src/prompts.ts NAME_RE): reason "name" / "description".
 * - Writing (writeSkillFolder): a new ".piayn-tmp-<nonce>" folder beside the skill's, every file opened O_EXCL (wx) in
 *   folders made there; then the old folder renamed to ".piayn-old-<name>-<nonce>", the new one renamed into place, the
 *   old one removed (or moved to a backup). A server that died between leaves the old one: tidySkillsFolder (each
 *   start) puts it back when the skill's folder is missing, else removes it, and removes every ".piayn-tmp-*" (and
 *   ".piayn-gone-*": a removal renames the folder so before removing it).
 */
import { randomBytes } from "node:crypto";
import { closeSync, lstatSync, mkdirSync, openSync, readdirSync, renameSync, rmSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseFrontmatter } from "../prompts.ts";
import { refuse } from "../refusal.ts";
import { SkillError } from "./job.ts";

export const SKILL_LIMITS = { files: 500, bytes: 20 * 1024 * 1024, file: 5 * 1024 * 1024, depth: 3, pathMax: 1024, segMax: 255 };
/** (Stage 11.1j, SR16 F2) A tree's skills at most (more: 413 skill_too_large {what: "skills"}). */
export const SKILLS_MAX = 200;
const NAME_RE = /^[A-Za-z0-9_][\w.-]{0,63}$/;
export const DESCRIPTION_MAX = 1024;

export type TreeEntry = { mode: string; type: string; id: string; size: number; path: string };

/** ls-tree -r -z --long's output -> its entries (a line of another shape: thrown). */
export function parseLsTree(out: Buffer | string): TreeEntry[] {
  const text = typeof out === "string" ? out : out.toString("utf8");
  const list: TreeEntry[] = [];
  for (const rec of text.split("\0")) {
    if (!rec) continue;
    const m = /^(\d{6}) (blob|tree|commit) ([0-9a-f]{40}|[0-9a-f]{64}) +(-|\d+)\t([\s\S]+)$/.exec(rec);
    if (!m) throw refuse(SkillError, "skill_git_failed", "git ls-tree answered something else than a tree", { status: 502, params: { step: "ls-tree" } });
    list.push({ mode: m[1]!, type: m[2]!, id: m[3]!, size: m[4] === "-" ? 0 : Number(m[4]), path: m[5]! });
  }
  return list;
}

/** Why a path in a skill is refused (undefined: taken). */
export function pathRefusal(p: string): string | undefined {
  if (!p || p.length > SKILL_LIMITS.pathMax || p.startsWith("/") || /[\x00-\x1f\x7f\\]/.test(p)) return "path";
  for (const s of p.split("/")) {
    if (!s || s === "." || s === ".." || s.toLowerCase() === ".git" || Buffer.byteLength(s) > SKILL_LIMITS.segMax) return "path";
  }
  return undefined;
}

export type SkillFile = { rel: string; id: string; size: number; exec: boolean };
export type FoundSkill = {
  /** Its folder in the repository ("" the root). */
  dir: string;
  /** The folder name it gets ($PIAYN_HOME/skills/<name>; known once SKILL.md is read). */
  name?: string;
  description?: string;
  files: SkillFile[];
  bytes: number;
  executables: string[];
  links: string[];
  submodules: string[];
  skillMd?: { id: string; size: number };
  refused?: string;
};

const under = (dir: string, p: string) => (dir === "" ? p : p.startsWith(`${dir}/`) ? p.slice(dir.length + 1) : undefined);
/** The folders a path is in ("a/b/c" -> "a", "a/b"; the root not named). */
const folders = (p: string): string[] => { const out: string[] = []; for (let i = p.indexOf("/"); i >= 0; i = p.indexOf("/", i + 1)) out.push(p.slice(0, i)); return out; };

/**
 * The skills of a tree below `base` ("" the root), each with its files checked (see the head of this file). (Stage
 * 11.1j, SR16 F2) More than SKILLS_MAX: 413 skill_too_large {what: "skills", count} before their files are sorted; the
 * work is linear in the tree (each folder's and file's enclosing folders looked up, no pair of skills compared).
 */
export function findSkills(entries: TreeEntry[], base: string): FoundSkill[] {
  const skillMds = entries.filter((e) => e.type === "blob" && (e.mode === "100644" || e.mode === "100755") && (e.path === "SKILL.md" || e.path.endsWith("/SKILL.md")));
  const dirOf = (p: string) => (p === "SKILL.md" ? "" : p.slice(0, -"/SKILL.md".length));
  let dirs: string[];
  const own = skillMds.find((e) => dirOf(e.path) === base);
  if (own) dirs = [base];
  else {
    const all = new Set(skillMds.map((e) => dirOf(e.path)).filter((d) => { const r = under(base, d); return r !== undefined && r !== "" && r.split("/").length <= SKILL_LIMITS.depth; }));
    // (one inside another is part of the outer one)
    dirs = [...all].filter((d) => !folders(d).some((o) => all.has(o))).sort();
  }
  if (dirs.length > SKILLS_MAX) throw refuse(SkillError, "skill_too_large", "the repository holds more skills than a preview takes", { status: 413, params: { what: "skills", count: dirs.length } });
  const skills = new Map(dirs.map((dir): [string, FoundSkill] => [dir, { dir, files: [], bytes: 0, executables: [], links: [], submodules: [] }]));
  const seen = new Map(dirs.map((dir) => [dir, new Set<string>()]));
  // (no skill is inside another: an entry is in one skill's folder at most)
  const ownerOf = (p: string): string | undefined => (skills.has("") ? "" : folders(p).find((d) => skills.has(d)));
  for (const e of entries) {
    const dir = ownerOf(e.path);
    if (dir === undefined) continue;
    const s = skills.get(dir)!, met = seen.get(dir)!;
    const rel = under(dir, e.path);
    if (rel === undefined || rel === "") continue;
    if (pathRefusal(rel) || pathRefusal(e.path)) { s.refused ??= "path"; continue; }
    const key = rel.normalize("NFC").toLowerCase();
    if (met.has(key)) { s.refused ??= "collision"; continue; }
    met.add(key);
    if (e.type === "commit") { s.submodules.push(rel); continue; }
    if (e.type !== "blob") continue;
    if (e.mode === "120000") { s.links.push(rel); continue; }
    if (e.mode !== "100644" && e.mode !== "100755") { s.links.push(rel); continue; }
    const exec = e.mode === "100755";
    s.files.push({ rel, id: e.id, size: e.size, exec });
    if (exec) s.executables.push(rel);
    s.bytes += e.size;
    if (e.size > SKILL_LIMITS.file) s.refused ??= "file";
    if (rel === "SKILL.md") s.skillMd = { id: e.id, size: e.size };
  }
  for (const s of skills.values()) {
    if (s.files.length > SKILL_LIMITS.files) s.refused ??= "files";
    if (s.bytes > SKILL_LIMITS.bytes) s.refused ??= "bytes";
  }
  return dirs.map((d) => skills.get(d)!);
}

/** The skill's name and description from its SKILL.md (src/prompts.ts skillFrom's rules); `repoName`: the root's fallback. */
export function readSkillMd(s: FoundSkill, text: string, repoName: string): { body: string } {
  const p = parseFrontmatter(text);
  const description = typeof p.frontmatter.description === "string" ? p.frontmatter.description.trim() : "";
  const fm = typeof p.frontmatter.name === "string" ? p.frontmatter.name.trim() : "";
  const name = fm || (s.dir ? s.dir.slice(s.dir.lastIndexOf("/") + 1) : repoName);
  s.name = name;
  s.description = description.slice(0, DESCRIPTION_MAX);
  if (!NAME_RE.test(name)) s.refused ??= "name";
  else if (!description) s.refused ??= "description";
  return { body: p.body };
}

/** The skill folder's backup place: data/skills/backup/<name>-<time>-<nonce>. */
export function backupPath(dataDir: string, name: string): string {
  const t = new Date().toISOString().replace(/[-:]/g, "").replace(/\..*$/, "");
  return join(dataDir, "skills", "backup", `${name}-${t}-${randomBytes(3).toString("hex")}`);
}

/**
 * (RV2 #4) Where a skill's old folder waits while a step that may not finish runs: beside it, where tidySkillsFolder
 * (each start) puts it back if the skill's folder is missing.
 */
export function asidePath(skillsDir: string, name: string, nonce = randomBytes(6).toString("hex")): string {
  return join(skillsDir, `.piayn-old-${name}-${nonce}`);
}

/**
 * Writes `files` as the skill folder `skillsDir/name` (see the head of this file). `old`: what happens to a folder there
 * — "backup" (moved to `backup`), "remove", or "refuse" (there must be none: thrown skill_exists {by: "local"}).
 */
export function writeSkillFolder(skillsDir: string, name: string, files: { rel: string; exec: boolean; data: Uint8Array }[], old: { kind: "backup"; to: string } | { kind: "remove" } | { kind: "refuse" }): void {
  if (!NAME_RE.test(name)) throw new Error("not a skill name");
  mkdirSync(skillsDir, { recursive: true });
  const nonce = randomBytes(6).toString("hex");
  const tmp = join(skillsDir, `.piayn-tmp-${nonce}`);
  mkdirSync(tmp, { mode: 0o755 });
  try {
    for (const f of files) {
      if (pathRefusal(f.rel)) throw new Error("not a path in a skill");
      const p = join(tmp, f.rel);
      mkdirSync(dirname(p), { recursive: true, mode: 0o755 });
      const fd = openSync(p, "wx", f.exec ? 0o755 : 0o644);
      try { let at = 0; while (at < f.data.byteLength) at += writeSync(fd, f.data, at, f.data.byteLength - at); } finally { closeSync(fd); }
    }
  } catch (e) { rmSync(tmp, { recursive: true, force: true }); throw e; }
  const target = join(skillsDir, name);
  let there = false;
  try { lstatSync(target); there = true; } catch {}
  if (there && old.kind === "refuse") { rmSync(tmp, { recursive: true, force: true }); throw refuse(SkillError, "skill_exists", "a skill of that name is there already", { status: 409, params: { name, by: "local" } }); }
  const aside = asidePath(skillsDir, name, nonce);
  if (there) renameSync(target, aside);
  try { renameSync(tmp, target); } catch (e) {
    if (there) { try { renameSync(aside, target); } catch {} }
    rmSync(tmp, { recursive: true, force: true });
    throw e;
  }
  if (there) {
    if (old.kind === "backup") { mkdirSync(dirname(old.to), { recursive: true, mode: 0o700 }); renameSync(aside, old.to); }
    else rmSync(aside, { recursive: true, force: true });
  }
}

/** Moves the skill folder `name` aside (a backup) or removes it; none there: nothing. */
export function removeSkillFolder(skillsDir: string, name: string, backupTo?: string): void {
  if (!NAME_RE.test(name)) throw new Error("not a skill name");
  const target = join(skillsDir, name);
  try { lstatSync(target); } catch { return; }
  if (backupTo) { mkdirSync(dirname(backupTo), { recursive: true, mode: 0o700 }); renameSync(target, backupTo); }
  else {
    // (renamed first: a folder half removed is never taken for the skill)
    const aside = join(skillsDir, `.piayn-gone-${name}-${randomBytes(6).toString("hex")}`);
    renameSync(target, aside);
    rmSync(aside, { recursive: true, force: true });
  }
}

const there = (p: string): boolean => { try { lstatSync(p); return true; } catch { return false; } };

/** Each start: what a write that did not finish left in the skills folder (see the head of this file). Returns what it did. */
export function tidySkillsFolder(skillsDir: string): string[] {
  const did: string[] = [];
  let names: string[];
  try { names = readdirSync(skillsDir); } catch { return did; }
  for (const n of names) {
    const p = join(skillsDir, n);
    if (/^\.piayn-tmp-[0-9a-f]{12}$/.test(n) || /^\.piayn-gone-.+-[0-9a-f]{12}$/.test(n)) { rmSync(p, { recursive: true, force: true }); did.push(`removed ${n}`); continue; }
    const m = /^\.piayn-old-(.+)-([0-9a-f]{12})$/.exec(n);
    if (!m || !NAME_RE.test(m[1]!)) continue;
    const target = join(skillsDir, m[1]!);
    if (!there(target)) { try { renameSync(p, target); did.push(`restored ${m[1]}`); continue; } catch {} }
    rmSync(p, { recursive: true, force: true });
    did.push(`removed ${n}`);
  }
  return did;
}
