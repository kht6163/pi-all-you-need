// A project's worktree settings and branches as the server answers them (Stage 10.3d, D484; the server's Stage 10.3a:
// src/features/worktree-settings.ts, design .wt/notes/10.3/design/02-settings-api.md §1–2). All local git on the
// server, never the network (D89): the settings with every default filled in, whether the project can have a
// worktree, its HEAD, origin's default branch, its remotes; the local and remote-tracking branches (a masked name
// cannot be picked).
import { api } from "../../core/api.ts";

export type WtEnv = "here" | "worktree" | "ask";
export type WtBase = { kind: "head" } | { kind: "default" } | { kind: "ref"; ref: string };
export type WtSettings = {
  env: WtEnv; base: WtBase; fetch: boolean; carry: boolean;
  copy: { use: "auto" | "custom" | "off"; patterns: string[] };
  setup: { command: string; timeoutS?: number } | null;
  branchPrefix: string;
};
export type WtLook = {
  settings: WtSettings; support: { ok: boolean; reason?: string };
  head?: { branch?: string; detached?: string }; defaultBranch?: string; remotes?: string[]; include?: boolean;
  /** (Stage 10.4a, D490) what a copy would take now (the server's src/worktrees.ts previewCopy); null: not known */
  copyPreview?: WtCopyPreview | null;
};
export type WtCopyPreview = { use: "auto" | "custom"; count: number; bytes: number; more?: boolean; over?: boolean; files: { path: string; size: number }[] };
/** (Stage 10.8d) at: its last commit's time (ms), subject: that commit's subject; elsewhere: a local branch checked out
 *  in another worktree (a session's: its id when the folder is one of piayn's), as src/branches.ts projectBranches says. */
export type WtBranch = { name: string; ref: string; masked?: boolean; at?: number; subject?: string; elsewhere?: { where: string; sessionId?: string } };
export type WtBranches = { head?: string; local: WtBranch[]; remote: WtBranch[]; more?: boolean };

const at = (pid: string, what: string) => `/api/projects/${encodeURIComponent(pid)}/${what}`;
/** GET /api/projects/:id/worktree. */
export const loadLook = (pid: string): Promise<WtLook> => api(at(pid, "worktree")) as Promise<WtLook>;
/** GET /api/projects/:id/branches[?q=] (q: the names that hold it, Stage 10.4a's search when the list was cut). */
export const loadBranches = (pid: string, q = ""): Promise<WtBranches> => api(at(pid, q ? `branches?q=${encodeURIComponent(q)}` : "branches")) as Promise<WtBranches>;
/** (Stage 11.1n, D565) POST /api/projects/:id/branches/fetch: the server's git fetch of the project's remotes (the network). */
export const fetchBranches = (pid: string): Promise<{ ok: true; remotes: string[] }> => api(at(pid, "branches/fetch"), { method: "POST", body: "{}" }) as Promise<{ ok: true; remotes: string[] }>;
/** POST /api/projects/:id/worktree {a field or more; null = its default} -> the settings now. */
export const saveSettings = (pid: string, patch: Record<string, unknown>): Promise<{ settings: WtSettings }> =>
  api(at(pid, "worktree"), { method: "POST", body: JSON.stringify(patch) }) as Promise<{ settings: WtSettings }>;

/** A base as the group's select names it: "head", "default" or "ref:<full ref>". */
export const baseValue = (b: WtBase): string => (b.kind === "ref" ? `ref:${b.ref}` : b.kind);
export const baseOf = (v: string): WtBase => (v.startsWith("ref:") ? { kind: "ref", ref: v.slice(4) } : v === "default" ? { kind: "default" } : { kind: "head" });
/** A remote-tracking base (one a fetch can bring): origin's default branch or refs/remotes/... */
export const remoteBase = (b: WtBase): boolean => b.kind === "default" || (b.kind === "ref" && b.ref.startsWith("refs/remotes/"));
/** A full ref's short name (refs/heads/x -> x, refs/remotes/o/x -> o/x). */
export const shortRef = (ref: string): string => ref.replace(/^refs\/(heads|remotes)\//, "");
