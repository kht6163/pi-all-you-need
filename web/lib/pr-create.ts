// PR create (Stage 9.9f, D477-D478; src/pr-create.ts, src/features/pr-create.ts): what GET/POST /api/sessions/<id>/pr
// answer, read safely (the folder's state, a preview, a made PR, an open one already there), and a refusal's text
// (prCreate.err.<code>: lazy keys, not the first dictionary's err.*; a title's and a body's refusals one text each with
// the field's name). The sheet: web/features/pr-create.
import { I18N, t } from "./core";
import { requestErrorText } from "./core-errors";
import { pushCompareUrl } from "./push";
const REPO = /^[A-Za-z0-9_.][A-Za-z0-9_.-]{0,99}\/[A-Za-z0-9_.][A-Za-z0-9_.-]{0,99}$/;
const BRANCH = /^[A-Za-z0-9._/-]{1,255}$/;
const OID = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
const TOKEN = /^[0-9a-f]{32}$/;
const HASH = /^[0-9a-f]{16,128}$/;
const num = (v: any) => (Number.isSafeInteger(v) && v > 0 ? v : 0);
/** A pull request's address on github.com only (the server builds it; anything else is not a link). */
export function prUrl(u: any): string {
  return typeof u === "string" && /^https:\/\/github\.com\/[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}\/pull\/\d{1,9}$/.test(u) ? u : "";
}

/** GET's answer: {enabled, branch, pushed?, ahead, unavailable?}; null when not read. */
export function prInfo(r: any) {
  if (!r || typeof r !== "object" || typeof r.enabled !== "boolean") return null;
  const p = r.pushed && typeof r.pushed === "object" && REPO.test(r.pushed.repo) && OID.test(r.pushed.sha) ? { repo: r.pushed.repo, sha: r.pushed.sha, at: num(r.pushed.at) } : null;
  const un = ["subagent", "remote", "detached", "not_git"].includes(r.unavailable) ? r.unavailable : "";
  return { enabled: r.enabled, branch: BRANCH.test(r.branch) ? r.branch : "", pushed: p, ahead: r.ahead === true, unavailable: un };
}
/** The code a GET's `unavailable` stands for (a preview would refuse with it). */
export const PR_UNAVAILABLE: Record<string, string> = { subagent: "pr_subagent", remote: "pr_remote_unsupported", detached: "pr_detached", not_git: "pr_not_git" };

/** An open PR of that head already there: {number, url}. */
export function prExisting(r: any) {
  const e = r && r.existing;
  return e && num(e.number) && prUrl(e.url) ? { number: e.number, url: e.url } : null;
}
/** A preview: what the sheet shows and the token and hash the create sends back; null when not read. */
export function prPreview(r: any) {
  const p = r && r.preview;
  if (!p || !TOKEN.test(p.token) || !HASH.test(p.hash) || !REPO.test(p.repo) || !BRANCH.test(p.head) || !BRANCH.test(p.base) || !OID.test(p.sha)) return null;
  if (typeof p.title !== "string" || typeof p.body !== "string" || typeof p.draft !== "boolean") return null;
  const links = Array.isArray(p.warnings?.links) ? p.warnings.links.filter((x: any) => typeof x === "string").map((x: any) => x.slice(0, 200)) : [];
  return {
    token: p.token as string, hash: p.hash as string, repo: p.repo as string, private: p.private === true, head: p.head as string, base: p.base as string,
    sha: p.sha as string, pushedAt: num(p.pushedAt), title: p.title as string, body: p.body as string, draft: p.draft as boolean,
    links: links as string[], firstRepo: p.firstRepo === true, watchable: p.watchable === true,
  };
}
export type PrPreview = NonNullable<ReturnType<typeof prPreview>>;
/** A create's answer: {number, url, draft, headMoved}; null when not read. */
export function prMade(r: any) {
  const p = r && r.pr;
  if (!r || r.ok !== true || !p || !num(p.number) || !prUrl(p.url)) return null;
  return { number: p.number as number, url: p.url as string, draft: p.draft === true, headMoved: r.headMoved === true };
}

/**
 * (Stage 9.9f, review SR2 O3) The issues a description closes when the PR is merged: GitHub's closing keywords (close,
 * closes, closed, fix, fixes, fixed, resolve, resolves, resolved; any case, an optional colon) before `#n`,
 * `owner/repo#n` or an issue's github.com address — "#12", "other/repo#3", in order, each once (at most 20).
 */
export function prCloseRefs(body: any): string[] {
  if (typeof body !== "string" || !body) return [];
  const out: string[] = [];
  const re = /(?:^|[^\w])(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?[ \t]+(?:(#\d{1,9})|([A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100})#(\d{1,9})|https:\/\/github\.com\/([A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100})\/issues\/(\d{1,9}))(?![\w])/gi;
  for (const m of body.slice(0, 64_000).matchAll(re)) {
    const ref = m[1] ?? (m[2] ? `${m[2]}#${m[3]}` : `${m[4]}#${m[5]}`);
    if (!out.includes(ref)) out.push(ref);
    if (out.length >= 20) break;
  }
  return out;
}

/** The tail of a title's or body's refusal (pr_title_<x> / pr_body_<x>) and which field it is about. */
export function prFieldOf(code: any): "title" | "body" | "" {
  return typeof code !== "string" ? "" : code.startsWith("pr_title_") ? "title" : code.startsWith("pr_body_") ? "body" : "";
}
/** A refusal's text: prCreate.err.<code> (a field's: prCreate.err.text_<x> with the field's name), else the shared ones. */
export function prErrorText(code: any, message?: any, params?: any) {
  const p = params && typeof params === "object" && !Array.isArray(params) ? params : {};
  const flat: any = {};
  for (const [k, v] of Object.entries(p)) if (/^[a-z][A-Za-z0-9]{0,19}$/.test(k) && (typeof v === "string" || Number.isSafeInteger(v))) flat[k] = typeof v === "string" ? v.slice(0, 300) : v;
  const field = prFieldOf(code);
  // (Stage 11.8a) a description's limits: characters (text_too_long), lines, blank lines or spaces in a row (params.what)
  const limits: Record<string, string> = { lines: "prCreate.err.body_lines", blank: "prCreate.err.body_blank", spaces: "prCreate.err.body_spaces" };
  const limit = code === "pr_body_too_long" && typeof p.what === "string" && Object.hasOwn(limits, p.what) ? limits[p.what] : "";
  if (limit) return t(limit, { ...flat, what: t("prCreate.bodyField") });
  if (field) {
    const tail = String(code).slice(field === "title" ? 9 : 8);
    const key = `prCreate.err.text_${tail}`;
    if (/^[a-z_]{1,30}$/.test(tail) && I18N() && I18N().has(key)) return t(key, { ...flat, what: t(field === "title" ? "prCreate.titleField" : "prCreate.bodyField") });
  }
  if (code === "pr_moved") flat.what = t(`prCreate.moved.${["name", "remote", "id", "visibility"].includes(p.what) ? p.what : "name"}`);
  if (typeof code === "string" && /^pr_[a-z_]{1,30}$/.test(code) && I18N() && I18N().has(`prCreate.err.${code.slice(3)}`)) return t(`prCreate.err.${code.slice(3)}`, flat);
  if (code === "bad_pr") return t("prCreate.err.bad");
  return requestErrorText(code, message, flat);
}
/** pr_unknown's compare page (github.com only), else "". */
export function prUnknownUrl(params: any): string {
  const u = params && typeof params.compareUrl === "string" ? params.compareUrl : "";
  return pushCompareUrl(u);
}
