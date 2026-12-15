// A project's worktree settings (Stage 10.3a, D484; design .wt/notes/10.3/design/02-settings-api.md §1): what a new
// session of the project starts in (env: its folder, a new worktree, or ask) and how a new worktree is made (its base,
// a fetch first, the source's changes carried, ignored files copied, a setup command, the branch name's prefix).
// Stored in projects.json's project entry as `worktree`, compact (a field at its default is not stored; an entry
// without it is all defaults). Checked when written (POST /api/projects/:id/worktree: ProjectError 400
// bad_worktree_settings {field}); on read a broken field is dropped and logged, the rest kept (as readDefaultModel).
// The setup command's text is only ever written here (never from POST /api/sessions, a fork or PiP: 03-security §2);
// copy, setup and branchPrefix act from Stage 10.3b.
import { ProjectError } from "./fs-browse.ts";
import { checkSecrets } from "./mask.ts";
import { MAX_SHELL_COMMAND } from "./shell.ts";
import { refuse } from "./refusal.ts";

export type WorktreeEnv = "here" | "worktree" | "ask";
export type WorktreeBase = { kind: "head" } | { kind: "default" } | { kind: "ref"; ref: string };
export type WorktreeCopy = { use: "auto" | "custom" | "off"; patterns?: string[] };
export type WorktreeSetup = { command: string; timeoutS?: number };
/** As stored: every field optional (absent = its default). */
export type WorktreeSettings = { env?: WorktreeEnv; base?: WorktreeBase; fetch?: boolean; carry?: boolean; copy?: WorktreeCopy; setup?: WorktreeSetup; branchPrefix?: string };
/** As answered (GET): every field there. */
export type FullWorktreeSettings = { env: WorktreeEnv; base: WorktreeBase; fetch: boolean; carry: boolean; copy: { use: WorktreeCopy["use"]; patterns: string[] }; setup: { command: string; timeoutS: number } | null; branchPrefix: string };

/** The defaults (the owner's answer 3, 2026-12-07: copying ignored files is off unless a project turns it on). */
export const WORKTREE_DEFAULTS: FullWorktreeSettings = { env: "here", base: { kind: "head" }, fetch: false, carry: true, copy: { use: "off", patterns: [] }, setup: null, branchPrefix: "piayn/" };
export const SETUP_TIMEOUT_S = 600;
/** (Stage 10.3s, SR3 O7) as !cmd's: the setup command runs the way a !cmd does. */
export const MAX_SETUP_COMMAND = MAX_SHELL_COMMAND;
export const MAX_COPY_PATTERNS = 20;
export const MAX_PATTERN = 200;
export const MAX_BRANCH_PREFIX = 40;
export const MAX_BASE_REF = 200;
const ENVS: readonly string[] = ["here", "worktree", "ask"];
const COPY_USES: readonly string[] = ["auto", "custom", "off"];
const FIELDS = ["env", "base", "fetch", "carry", "copy", "setup", "branchPrefix"] as const;

/**
 * A ref name git takes (git check-ref-format's rules, without running git): no control characters, space, ~ ^ : ? * [
 * \ or "@{", no "..", no component starting with "." or ending ".lock", no empty component, not ending "/" or ".", not
 * "@" alone.
 */
export function refNameOk(name: string): boolean {
  if (!name || name === "@" || /[\x00-\x20\x7f~^:?*[\\]/.test(name) || name.includes("..") || name.includes("@{") || name.endsWith("/") || name.endsWith(".")) return false;
  return name.split("/").every((c) => c !== "" && !c.startsWith(".") && !c.endsWith(".lock"));
}
/**
 * A base ref as stored and asked for: the full name of a local branch (refs/heads/<b>) or a remote-tracking one
 * (refs/remotes/<r>/<b>), at most MAX_BASE_REF characters, no component starting with "-" (never an option), a name
 * git takes. Whether it exists is looked at when a worktree is made (a remote ref may come later).
 */
export function refShape(ref: unknown): ref is string {
  if (typeof ref !== "string" || ref.length > MAX_BASE_REF || !refNameOk(ref) || ref.split("/").some((c) => c.startsWith("-") || c === "@")) return false; // ("@" alone: git reads it as HEAD)
  if (ref.startsWith("refs/heads/")) return ref.length > 11;
  if (ref.startsWith("refs/remotes/")) return ref.split("/").length >= 4;
  return false;
}
/** A remote's name in a ref (refs/remotes/<r>/...) as fetch takes it. */
export const REMOTE_NAME = /^(?!.*\.\.)[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$/; // (Stage 10.3s, SR3 O5: a ref component — no "." first, no "..")
/**
 * (Stage 10.3s, SR3 O6) A branch name a request or a prefix may give: never in piayn/ (the sessions' own names, piayn/<id>:
 * one asked for would take a later session's), the prefix piayn/ itself (the default) aside.
 */
export const ownNamespace = (name: string) => name.startsWith("piayn/");

const bad = (field: string) => refuse(ProjectError, "bad_worktree_settings", `the worktree setting ${field} is not valid`, { status: 400, params: { field } });
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * One field's value checked (undefined: not valid). `read`: a stored value (Stage 10.3s, SR3 O7: the setup command's
 * secret check is the write's and the run's — one that holds a secret registered since is kept, so its run says why it
 * did not run instead of the command going without a word).
 */
function checkField(k: (typeof FIELDS)[number], v: unknown, read = false): unknown {
  switch (k) {
    case "env": return typeof v === "string" && ENVS.includes(v) ? v : undefined;
    case "fetch": case "carry": return typeof v === "boolean" ? v : undefined;
    case "base": {
      if (!isObj(v)) return undefined;
      if (v.kind === "head" || v.kind === "default") return Object.keys(v).length === 1 ? { kind: v.kind } : undefined;
      return v.kind === "ref" && Object.keys(v).length === 2 && refShape(v.ref) ? { kind: "ref", ref: v.ref } : undefined;
    }
    case "copy": {
      if (!isObj(v) || typeof v.use !== "string" || !COPY_USES.includes(v.use) || Object.keys(v).some((x) => x !== "use" && x !== "patterns")) return undefined;
      if (v.patterns === undefined) return { use: v.use };
      if (!Array.isArray(v.patterns) || v.patterns.length > MAX_COPY_PATTERNS) return undefined;
      // gitignore syntax as it is (03-security §3: git looks only inside the source); no NUL, control characters or "\"
      if (v.patterns.some((p) => typeof p !== "string" || p.length > MAX_PATTERN || /[\x00-\x1f\x7f\\]/.test(p))) return undefined;
      const patterns = (v.patterns as string[]).map((p) => p.trim()).filter((p) => p && !p.startsWith("#"));
      return patterns.length ? { use: v.use, patterns } : { use: v.use };
    }
    case "setup": {
      if (!isObj(v) || typeof v.command !== "string" || Object.keys(v).some((x) => x !== "command" && x !== "timeoutS")) return undefined;
      const command = v.command.trim();
      if (!command || command.length > MAX_SETUP_COMMAND || command.includes("\0")) return undefined;
      // (as !cmd: the command is shown and recorded masked, so a known secret in it would run one thing and show another)
      if (!read && checkSecrets(command) !== "ok") return undefined;
      if (v.timeoutS !== undefined && !(Number.isInteger(v.timeoutS) && (v.timeoutS as number) >= 10 && (v.timeoutS as number) <= 3600)) return undefined;
      return v.timeoutS === undefined ? { command } : { command, timeoutS: v.timeoutS };
    }
    case "branchPrefix": {
      if (typeof v !== "string" || v.length > MAX_BRANCH_PREFIX) return undefined;
      if (v !== WORKTREE_DEFAULTS.branchPrefix && ownNamespace(v)) return undefined;
      return v === "" || (!v.startsWith("-") && refNameOk(`${v}1`)) ? v : undefined;
    }
  }
}
/**
 * A field at its default is not stored. (Stage 12.4m, D638) env is, whatever it is: a stored env is the owner's pick (this
 * folder too), none is the default (envOf).
 */
function isDefault(k: (typeof FIELDS)[number], v: unknown): boolean {
  if (k === "env") return false;
  if (k === "base") return (v as WorktreeBase).kind === "head";
  if (k === "copy") return (v as WorktreeCopy).use === "off" && !(v as WorktreeCopy).patterns;
  if (k === "setup") return false;
  return v === (WORKTREE_DEFAULTS as any)[k];
}
const compact = (s: WorktreeSettings): WorktreeSettings | undefined => {
  const out: Record<string, unknown> = {};
  for (const k of FIELDS) if (s[k] !== undefined && !isDefault(k, s[k])) out[k] = s[k];
  return Object.keys(out).length ? out as WorktreeSettings : undefined;
};

/** Stored settings read back: each field that is not valid dropped (one log line), compact; undefined when none is left. */
export function readWorktreeSettings(raw: unknown, log?: (l: string) => void): WorktreeSettings | undefined {
  if (!isObj(raw)) return undefined;
  const out: WorktreeSettings = {}, dropped: string[] = [];
  for (const [k, v] of Object.entries(raw)) {
    const f = (FIELDS as readonly string[]).includes(k) ? k as (typeof FIELDS)[number] : undefined;
    const ok = f ? checkField(f, v, true) : undefined;
    if (f && ok !== undefined) (out as any)[f] = ok; else dropped.push(k);
  }
  if (dropped.length) log?.(`worktree settings: dropped what is not valid (${dropped.join(", ")})`);
  return compact(out);
}

/**
 * `current` with `patch` over it (POST /api/projects/:id/worktree): a field given replaces it, null puts it back to its
 * default, one left out stays. Throws ProjectError 400 bad_worktree_settings {field} (the first bad one; "settings":
 * not an object). Returns the compact result (undefined: all defaults).
 */
export function mergeWorktreeSettings(current: WorktreeSettings | undefined, patch: unknown): WorktreeSettings | undefined {
  if (!isObj(patch)) throw bad("settings");
  const next: Record<string, unknown> = { ...(current ?? {}) };
  for (const [k, v] of Object.entries(patch)) {
    if (!(FIELDS as readonly string[]).includes(k)) throw bad(k);
    const f = k as (typeof FIELDS)[number];
    if (v === null) { delete next[f]; continue; }
    const ok = checkField(f, v);
    if (ok === undefined) throw bad(f);
    next[f] = ok;
  }
  return compact(next as WorktreeSettings);
}

/** The settings with every default filled in (GET's answer, newSession's plan). */
export function fullWorktreeSettings(s: WorktreeSettings | undefined): FullWorktreeSettings {
  const d = WORKTREE_DEFAULTS;
  return {
    env: s?.env ?? d.env, base: s?.base ? { ...s.base } : { ...d.base }, fetch: s?.fetch ?? d.fetch, carry: s?.carry ?? d.carry,
    copy: { use: s?.copy?.use ?? d.copy.use, patterns: [...(s?.copy?.patterns ?? [])] },
    setup: s?.setup ? { command: s.setup.command, timeoutS: s.setup.timeoutS ?? SETUP_TIMEOUT_S } : null,
    branchPrefix: s?.branchPrefix ?? d.branchPrefix,
  };
}

/**
 * (Stage 12.4m, D638; D484's default was here) What a new session of a project starts in as the web is told: the env
 * picked, or, never picked, ask where a worktree can be made (`capable`: checkWorktreeSupport passed, as last found)
 * and here elsewhere or while not known. The server itself makes a worktree unasked only for a picked "worktree"
 * (fullWorktreeSettings' env: here when none is stored).
 */
export const envOf = (s: WorktreeSettings | undefined, capable: boolean | undefined): WorktreeEnv => s?.env ?? (capable ? "ask" : "here");

/** What changed, for a log line (never the setup command's text: its length only, as !cmd's). */
export function settingsChangeText(patch: Record<string, unknown>): string {
  return Object.keys(patch).map((k) => k === "setup" && isObj(patch.setup) && typeof patch.setup.command === "string" ? `setup (${patch.setup.command.trim().length} chars)` : k).join(", ");
}
