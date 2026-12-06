// The Changes view's commit (Stage 9.9e, D474-D476; src/commit.ts, src/features/commit.ts): which rows of the list can
// go into a commit (a listed git change: not masked, not a conflict, not a folder — a nested repository), which are
// picked (every pickable row but the ones the owner unchecked), the band's line and a refusal's text (its own
// commit.err.<code> words, the lazy part of the dictionary; any other code: the request error's). The UI:
// web/features/commit.
import type { LibRoot } from "./core";
import { requestErrorText } from "./core-errors";
let root = (typeof window !== "undefined" ? window : globalThis) as unknown as LibRoot;
const I18N = () => root.PiaynI18n;
const t = (key: any, params?: any) => (I18N() ? I18N().t(key, params) : key);
const has = (key: string) => !!(I18N() && I18N().has(key));

/** A row of the Changes list as the commit reads it. */
export type CommitRow = { path: string; from?: string; status?: string; noChange?: boolean; masked?: boolean; conflict?: boolean };

/** A row's key while it is listed (its path, and where it was renamed from). */
export function commitKey(r: CommitRow): string { return `${r.from ?? ""}\u0000${r.path}`; }

/**
 * Whether row `r` can go into a commit: "" yes; "none" it is no git change (an agent's file without a change: no box);
 * "masked" | "conflict" | "folder" a box that cannot be checked (the server refuses those, design 06a §6.1b).
 */
export function commitPickable(r: CommitRow | null | undefined): "" | "none" | "masked" | "conflict" | "folder" {
  if (!r || typeof r.path !== "string" || !r.path || r.noChange || !r.status) return "none";
  if (r.masked) return "masked";
  if (r.conflict) return "conflict";
  if (r.path.endsWith("/")) return "folder";
  return "";
}

/** The picked paths of a list's files (a new row is picked; `unpicked`: the keys the owner unchecked), as the server takes them. */
export function commitPicked(files: CommitRow[] | null | undefined, unpicked: ReadonlySet<string>): { path: string; from?: string }[] {
  const out: { path: string; from?: string }[] = [];
  for (const r of Array.isArray(files) ? files : []) {
    if (commitPickable(r) || unpicked.has(commitKey(r))) continue;
    out.push(r.from ? { path: r.path, from: r.from } : { path: r.path });
  }
  return out;
}

/** The unchecked keys still listed (a row that left the list forgets its uncheck: it comes back picked). */
export function commitKeptUnpicked(files: CommitRow[] | null | undefined, unpicked: ReadonlySet<string>): Set<string> {
  const listed = new Set((Array.isArray(files) ? files : []).map(commitKey));
  return new Set([...unpicked].filter((k) => listed.has(k)));
}

/** The band's line: "{branch} into {base}: n files picked" (no base: on the branch; no branch: the count). */
export function commitPickedText(count: number, branch?: unknown, base?: unknown): string {
  const b = typeof branch === "string" ? branch.slice(0, 200) : "", o = typeof base === "string" ? base.slice(0, 200) : "";
  if (b && o) return t("commit.picked", { branch: b, base: o, count });
  if (b) return t("commit.pickedOn", { branch: b, count });
  return t("commit.pickedPlain", { count });
}

const list = (x: unknown, max: number) => (Array.isArray(x) ? x.filter((v): v is string => typeof v === "string").slice(0, max).map((v) => v.slice(0, 300)) : []);

/** A refusal of the commit route as text (code, message, params of the api error). */
export function commitErrorText(code: any, message?: any, params?: any): string {
  const p = params && typeof params === "object" && !Array.isArray(params) ? params : {};
  if (typeof code !== "string" || !/^[a-z_]{1,40}$/.test(code) || !has(`commit.err.${code}`)) return requestErrorText(code, message, params);
  const flat: Record<string, unknown> = {};
  const reason = typeof p.reason === "string" && /^[a-z_]{1,40}$/.test(p.reason) && has(`commit.reason.${p.reason}`) ? t(`commit.reason.${p.reason}`) : "";
  flat.reason = reason || (typeof p.reason === "string" ? p.reason.slice(0, 40) : "");
  flat.path = typeof p.path === "string" ? p.path.slice(0, 300) : "";
  flat.paths = list(p.paths, 10).join(", ");
  flat.kinds = list(p.kinds, 5).map((k) => (has(`commit.warn.${k}`) ? t(`commit.warn.${k}`) : k)).join(", ");
  return t(`commit.err.${code}`, flat);
}

export function install(r: any): void {
  root = r;
  const api = root.PiaynLib;
  Object.assign(api, { commitKey, commitPickable, commitPicked, commitKeptUnpicked, commitPickedText, commitErrorText });
}
