// Push (Stage 3.5e, D116; src/push.ts, src/features/push.ts): what POST /api/sessions/<id>/push answers, read safely
// (a preview at its target check or ready, a push's result); the warnings grouped by kind (one acknowledgement each);
// the compare page's address only on github.com; "/push"'s argument; a refusal's params made flat for its text (paths,
// places, kinds; the request error codes push_*, bad_push and PR watch's gh_* read their err.<code> texts, Stage 5.8l).
// The dialog: public/app.d/push.js.
import type { LibRoot } from "./core";
import { registerCommand, requestErrorText } from "./core";
import { registerExtensionGroup } from "./extensions";
let root = (typeof window !== "undefined" ? window : globalThis) as unknown as LibRoot;
const I18N = () => root.PiaynI18n;
const t = (key: any, params?: any) => (I18N() ? I18N().t(key, params) : key);
const REPO = /^[A-Za-z0-9_.][A-Za-z0-9_.-]{0,99}\/[A-Za-z0-9_.][A-Za-z0-9_.-]{0,99}$/;
const BRANCH = /^[A-Za-z0-9._/-]{1,100}$/;
const HEX40 = /^[0-9a-f]{40}$/;
const SHA7 = /^[0-9a-f]{7}$/;
const TOKEN = /^[A-Za-z0-9_-]{16,64}$/;
/** The kinds of warning the owner acknowledges, one check each (in this order). */
const ACK_KINDS = ["secret_like", "ci_config", "large_change"];
/** The compare page the server builds: https://github.com/<o>/<n>/compare/<base>...<branch> (each part URI-encoded). */
const COMPARE_URL = /^https:\/\/github\.com\/[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}\/compare\/[A-Za-z0-9._~%/-]{1,400}\.\.\.[A-Za-z0-9._~%/-]{1,400}$/;
const s0 = (x: any, max: any) => (typeof x === "string" ? x.slice(0, max) : "");
const n0 = (x: any) => (Number.isSafeInteger(x) && x >= 0 ? x : 0);
const repo0 = (x: any) => (typeof x === "string" && REPO.test(x) && !x.split("/").some((p) => p === "." || p === "..") ? x : "");
/** A compare page's address as a link may take it ("" for anything else). */
export function pushCompareUrl(u: any) { return typeof u === "string" && COMPARE_URL.test(u) ? u : ""; }
/**
 * A preview of the answer ({preview}), read safely: {stage: "target" | "ready", token, repo, private, target, previousRepo,
 * needs {retype: "repo" | "branch" | "", acks}, expiresAt} and, when ready, {remote, remotes, defaultBranch, branch, sha,
 * newBranch, ahead, commits [{sha7, subject, author, authorEmail, committer, committerEmail}], more, diffstat {files,
 * added, removed}, warnings [{kind, sha7, path}]}; null when it is not one.
 */
export function pushPreview(r: any) {
  const p = r && typeof r === "object" ? r.preview : null;
  if (!p || typeof p !== "object" || (p.stage !== "target" && p.stage !== "ready") || typeof p.token !== "string" || !TOKEN.test(p.token)) return null;
  const repo = repo0(p.repo);
  if (!repo) return null;
  const n = p.needs && typeof p.needs === "object" ? p.needs : {};
  const out = {
    stage: p.stage, token: p.token, repo, private: p.private === true, target: ["same", "first", "changed"].includes(p.target) ? p.target : "first",
    previousRepo: repo0(p.previousRepo),
    needs: { retype: n.retype === "repo" || n.retype === "branch" ? n.retype : "", acks: Array.isArray(n.acks) ? ACK_KINDS.filter((k) => n.acks.includes(k)) : [] },
    expiresAt: Number.isFinite(p.expiresAt) ? p.expiresAt : 0,
  };
  if (p.stage === "target") return out;
  if (typeof p.branch !== "string" || !BRANCH.test(p.branch) || typeof p.sha !== "string" || !HEX40.test(p.sha) || !Number.isSafeInteger(p.ahead) || p.ahead < 1) return null;
  const commits = (Array.isArray(p.commits) ? p.commits : []).filter((c: any) => c && typeof c === "object" && typeof c.sha7 === "string" && SHA7.test(c.sha7)).slice(0, 20)
    .map((c: any) => ({ sha7: c.sha7, subject: s0(c.subject, 200), author: s0(c.author, 80), authorEmail: s0(c.authorEmail, 80), committer: s0(c.committer, 80), committerEmail: s0(c.committerEmail, 80) }));
  const ds = p.diffstat && typeof p.diffstat === "object" ? p.diffstat : {};
  const warnings = (Array.isArray(p.warnings) ? p.warnings : []).filter((w: any) => w && ACK_KINDS.includes(w.kind)).slice(0, 50)
    .map((w: any) => ({ kind: w.kind, sha7: typeof w.sha7 === "string" && SHA7.test(w.sha7) ? w.sha7 : "", path: s0(w.path, 300) }));
  const remotes = Array.isArray(p.remotes) ? ["origin", "upstream"].filter((x) => p.remotes.includes(x)) : [];
  return Object.assign(out, {
    remote: p.remote === "upstream" ? "upstream" : "origin", remotes, defaultBranch: typeof p.defaultBranch === "string" && BRANCH.test(p.defaultBranch) ? p.defaultBranch : "",
    branch: p.branch, sha: p.sha, newBranch: p.newBranch === true, ahead: p.ahead, commits, more: n0(p.more),
    diffstat: { files: n0(ds.files), added: n0(ds.added), removed: n0(ds.removed) }, warnings,
  });
}
/** A push's result ({ok, pushed}), read safely: {repo, branch, sha, sha7, newBranch, compareUrl}; null when it is not one. */
export function pushResult(r: any) {
  const p = r && typeof r === "object" && r.ok === true ? r.pushed : null;
  if (!p || typeof p !== "object" || !repo0(p.repo) || typeof p.branch !== "string" || !BRANCH.test(p.branch) || typeof p.sha !== "string" || !HEX40.test(p.sha)) return null;
  return { repo: p.repo, branch: p.branch, sha: p.sha, sha7: p.sha.slice(0, 7), newBranch: p.newBranch === true, compareUrl: pushCompareUrl(p.compareUrl) };
}
/**
 * The preview's warnings by kind, in ACK_KINDS' order: [{kind, places: ["a1b2c3d src/x.ts", …], more}] — one
 * acknowledgement each (review B7: one check never covers every warning). At most 10 places a kind.
 */
export function pushWarningGroups(p: any) {
  const out = [];
  const ws = p && Array.isArray(p.warnings) ? p.warnings : [];
  for (const kind of ACK_KINDS) {
    const mine = ws.filter((w: any) => w.kind === kind);
    if (!mine.length && !(p && p.needs && p.needs.acks.includes(kind))) continue;
    const places = mine.map((w: any) => [w.sha7, w.path].filter(Boolean).join(" ")).filter(Boolean);
    out.push({ kind, places: places.slice(0, 10), more: Math.max(0, places.length - 10) });
  }
  return out;
}
/** Whether the typed text confirms: the repository (any case), or the branch (exactly). */
export function pushRetypeOk(p: any, typed: any) {
  const v = typeof typed === "string" ? typed.trim() : "";
  if (!p || !v) return false;
  return p.stage === "target" ? v.toLowerCase() === p.repo.toLowerCase() : v === p.branch;
}
/** "/push" (nothing: the folder's origin, else upstream), "/push origin", "/push upstream": {remote?} or {usage: true}. */
export function pushArg(arg: any) {
  const a = String(arg ?? "").trim().toLowerCase();
  if (!a) return {};
  if (a === "origin" || a === "upstream") return { remote: a };
  return { usage: true };
}
/** A refusal's text: its params made flat first (paths, places and kinds are lists; push_rejected's reason a word). */
export function pushErrorText(code: any, message?: any, params?: any) {
  const p = params && typeof params === "object" && !Array.isArray(params) ? params : {};
  const flat: any = {};
  for (const [k, v] of Object.entries(p)) if (/^[a-z][A-Za-z0-9]{0,19}$/.test(k) && (typeof v === "string" || Number.isSafeInteger(v)) && k !== "reason") flat[k] = typeof v === "string" ? v.slice(0, 300) : v;
  if (code === "push_ci_files") flat.paths = (Array.isArray(p.paths) ? p.paths : []).filter((x: any) => typeof x === "string").slice(0, 10).map((x: any) => x.slice(0, 300)).join(", ");
  if (code === "push_secret" || code === "push_lfs") flat.places = (Array.isArray(p.where) ? p.where : []).filter((w: any) => w && typeof w.sha7 === "string" && SHA7.test(w.sha7)).slice(0, 10).map((w: any) => [w.sha7, s0(w.path, 300)].filter(Boolean).join(" ")).join(", ");
  if (code === "push_ack") flat.kinds = (Array.isArray(p.acks) ? p.acks : []).filter((k: any) => ACK_KINDS.includes(k)).map((k: any) => t(`push.warn.${k}`)).join(", ");
  if (code === "push_rejected") flat.why = t(`push.rejected.${["non-fast-forward", "stale", "protected"].includes(p.reason) ? p.reason : "other"}`);
  if (code === "project_unavailable" && typeof p.reason === "string") flat.reason = p.reason;
  if (code === "push_lfs" && flat.places) return t("err.push_lfsAt", flat); // (where the LFS pointer is; GitHub's own refusal names none)
  if (code === "push_ci_files" && p.stale === 1) return t("err.push_ci_stale", flat); // (Stage 3.7x: the branch predates the default branch's workflows, the commits do not change them)
  return requestErrorText(code, message, flat);
}

let registered = false;
/** (Stage 8.8v, D433) What this module registers in core's registries (once per module copy): install calls it, and the page
 * (web/core/lib-setup.ts) without the export object. */
export function register(): void {
  if (registered) return;
  registered = true;
  registerCommand({ name: "push", args: "[origin|upstream]", session: true });
  registerExtensionGroup("github", "push"); // its switch on Settings > Extensions' GitHub card (Stage 5.6k, D294)
}

export function install(r: any): void {
  root = r;
  const api = root.PiaynLib;
  register();
  Object.assign(api, { pushPreview, pushResult, pushWarningGroups, pushRetypeOk, pushArg, pushErrorText, pushCompareUrl });
}
