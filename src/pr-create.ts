/**
 * PR create (Stage 9.9f, D477-D478; design 9.8/06b §6.2): the owner opens a pull request from the Changes view for a
 * branch piayn pushed (src/push.ts, D116), into the repository's default branch, with the host's signed-in gh through the
 * SECOND write argv (src/github-write.ts ghWriteArgs.pullCreate: `gh api --method POST repos/<o>/<n>/pulls --input -`,
 * github.com only, the JSON on stdin; the one write runner, budget and checks PR comment uses). The flow, without routes
 * (src/features/pr-create.ts gives the session, its folder's git, the push record and the runners):
 * - GET-like `info`: the switch, the folder's branch and HEAD, the push record of that branch, ahead (HEAD is not the
 *   pushed commit). No gh.
 * - preview: the switch ("pr-create", off by default: 409 pr_off, nothing run); the session (a subagent's: pr_subagent;
 *   an SSH host's: pr_remote_unsupported, push refuses it too); the branch (detached: pr_detached); the push record
 *   (none: pr_not_pushed; HEAD moved past it: pr_push_first — push first); the folder's origin / upstream naming the
 *   pushed repository on github.com (an Enterprise host: pr_host; none: pr_moved / pr_no_remote); GitHub's view (gh
 *   `api repos/R`: the name as recorded, else pr_moved; the default branch is the base and never the head:
 *   pr_default_branch; archived; push access); an open PR of that head in that repository -> {existing} (nothing made);
 *   GitHub's tip of the branch is the pushed commit (gh `api repos/R/git/ref/heads/<b>`: else pr_head_moved, gone
 *   pr_not_pushed — Stage 9.9s, SR2 S2);
 *   the title (given, else the session's, else the pushed commit's subject; checkPrTitle) and the body (checkPrBody: PR
 *   comment's rules, user decision 4): 422 pr_title_* / pr_body_*. Then a token (32 hex, in memory, one per session, 10
 *   minutes) and hash = sha256 of the repository's id, name, visibility, base, head, commit, title, body and draft.
 * - create: only with that token and its hash (pr_expired / pr_changed); one at a time per session (429 pr_busy); the
 *   text checked again, the push record again, GitHub's view again (another id, visibility or name: pr_moved {what}), an
 *   open PR meanwhile -> {existing}, the branch's tip again right before the write (pr_head_moved: the token kept); the
 *   token spent before the write. The write's outcome: made (its answer checked: the
 *   number, `https://github.com/<repo>/pull/<n>`, the head and base sent, a boolean draft, the head's sha — another one
 *   than pushed: headMoved); GitHub's 4xx: 409 pr_refused; refused before GitHub was asked (budget, gh missing or signed
 *   out, gh's checks): the token back, try again; anything else (`sent: "maybe"`, an odd answer): 502 pr_unknown
 *   {compareUrl}, never made again by itself.
 * - A made PR: the project's first repositories (data/pr-create.json, by the route), the transcript note
 *   piayn.pr-create (the agent learns the number), one log line with the peer. The title and body are never logged.
 * Nothing here imports src/agent.ts or src/server.ts.
 */
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createHash, randomBytes } from "node:crypto";
import { registerExtension } from "./features/extensions.ts";
import { isPushBranch } from "./git-host.ts";
import { ghArgs, GhError, isPrNumber, isRepo, parseRemote, prUrlParts, refHost, sameRepo, type Gh, type RepoRef } from "./github.ts";
import { checkPrBody, checkPrTitle, ghWriteArgs, GhWriteError, type GhWrite } from "./github-write.ts";
import { errLine, maskAll, maskClip, maskExec } from "./mask.ts";
import { Refusal, refuse } from "./refusal.ts";

/** The switch (Settings > Extensions; orders: pr-watch 36, push 37, pr-comment 38, pr-create 34). Off until turned on. */
export const PR_CREATE_EXTENSION = "pr-create";
registerExtension(PR_CREATE_EXTENSION, { order: 34, default: false });

/** A made PR's transcript entry (a note; its model message tells the agent). */
export const PR_CREATE_ENTRY_KIND = "piayn.pr-create";
/** How long a preview may be created. */
export const PR_PREVIEW_MS = 10 * 60_000;
/** Previews kept in all (one per session; the oldest goes). */
export const PR_PREVIEWS_MAX = 16;
/** The most a POST body may be (a 16 000-character description, escaped). */
export const PR_CREATE_BODY_MAX = 128 * 1024;
const OID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const TOKEN = /^[0-9a-f]{32}$/, HASH = /^[0-9a-f]{64}$/;

export class PrCreateRefused extends Refusal {}

/** The session as the flow needs it (src/features/pr-create.ts makes it; throws its own coded errors, e.g. PiP's). */
export type PrSession = {
  pid: string;
  /** It works for another session (meta.parent). */
  sub: boolean;
  /** Its project is on an SSH host. */
  remote: boolean;
  /** Its title ("" until it has one). */
  title: string;
  /** The project's git in the session's folder (read only, no network). */
  git(args: readonly string[]): Promise<{ code: number | null; stdout: string }>;
  /** Writes the transcript note (absent: none). */
  note?(d: PrCreateNoteData): Promise<void>;
};
export type PrCreateDeps = {
  enabled(): boolean;
  /** Whether PR watch is on (the sheet offers "watch it after"). */
  watchable(): boolean;
  /** The server's read runner and its one write runner (src/features/pr-watch.ts githubRunners). */
  gh: Gh; ghWrite: GhWrite;
  session(sid: string): Promise<PrSession>;
  /** src/push.ts Push.pushed: what piayn pushed of that branch from that project. */
  pushed(pid: string, branch: string): { repo: string; sha: string; at: number } | undefined;
  /** The project's first repositories (data/pr-create.json). */
  repos: { known(pid: string, id: number): boolean; add(pid: string, repo: { id: number; name: string }): void };
  log(line: string): void;
  now?: () => number;
};
export type PrCreateNoteData = { number: number; url: string; repo: string; head: string; base: string; at: number };

// ---- the note
/** The model's note of a made PR. */
export const prCreateNoteText = (d: Omit<PrCreateNoteData, "at">): string =>
  `[note] The user opened pull request #${d.number} (${d.url}) on ${maskExec(d.repo)} from ${maskExec(d.head)} into ${maskExec(d.base)}.`;
/** A made PR's entry data as its transcript note shows it (code pr_created), or undefined when it is not one. */
export function prCreateNote(d: any): { params: { number: number; repo: string; head: string; base: string }; text: string } | undefined {
  if (!d || !isPrNumber(d.number) || typeof d.repo !== "string" || !/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(d.repo) || !isPushBranch(d.head) || !isPushBranch(d.base)) return undefined;
  const u = prUrlParts(d.url);
  if (!u || u.host !== undefined || !sameRepo(u.repo, d.repo) || u.number !== d.number) return undefined;
  const repo = maskAll(d.repo), head = maskAll(d.head), base = maskAll(d.base);
  return { params: { number: d.number, repo, head, base }, text: `Opened pull request #${d.number} on ${repo} (${head} → ${base}).` };
}
/** The transcript entry of a made PR (and the model's note). */
export async function notePrCreate(conv: any, d: PrCreateNoteData): Promise<void> {
  await conv.submit({ type: "write", entry: { kind: PR_CREATE_ENTRY_KIND, data: d, model: [{ role: "user", content: [{ type: "text", text: prCreateNoteText(d) }], timestamp: d.at }] } }, BACKGROUND_CONTEXT);
}

type Preview = {
  sid: string; token: string; hash: string; expires: number; pid: string;
  repo: string; repoId: number; private: boolean; base: string; head: string; sha: string; pushedAt: number;
  title: string; body: string; draft: boolean;
};
type RepoInfo = { id: number; name: string; private: boolean; push: boolean; archived: boolean; defaultBranch: string };
/** The hash the owner's create must send back: what the sheet showed. */
const previewHash = (p: Omit<Preview, "sid" | "token" | "hash" | "expires" | "pid" | "pushedAt">) =>
  createHash("sha256").update(JSON.stringify([p.repoId, p.repo, p.private, p.base, p.head, p.sha, p.title, p.body, p.draft])).digest("hex");
const seg = (b: string) => b.split("/").map(encodeURIComponent).join("/");
const compareUrl = (p: Preview) => `https://github.com/${p.repo}/compare/${seg(p.base)}...${seg(p.head)}`;
const why = (e: unknown) => maskClip(errLine(e), 300);

/** gh's failures as this flow answers them (gh's own words: the server log's only). */
function ghRefusal(e: unknown): PrCreateRefused {
  if (e instanceof PrCreateRefused) return e;
  if (e instanceof GhError) {
    if (e.kind === "missing") return refuse(PrCreateRefused, "pr_gh_missing", "gh is not installed for the server", { status: 503 });
    if (e.kind === "signed_out") return refuse(PrCreateRefused, "pr_gh_signed_out", "gh is signed out for the server process (gh auth login)", { status: 503 });
    if (e.kind === "budget" || e.kind === "rate_limited") return refuse(PrCreateRefused, "pr_gh_busy", "GitHub is busy or the server's gh budget is used up: try again later", { status: 429, params: { retryAfter: 60 } });
    if (e.kind === "unsafe_config") return refuse(PrCreateRefused, "gh_unsafe_config", "gh is not run while gh's config.yml or hosts.yml sets http_unix_socket (or cannot be checked)", { status: 409 });
    if (e.kind === "changed") return refuse(PrCreateRefused, "gh_changed", "gh is not run: gh's binary changed since the server started; check it, then restart the server", { status: 409 });
    if (e.kind === "not_found") return refuse(PrCreateRefused, "pr_no_access", "gh's account cannot see this repository", { status: 403 });
  }
  return refuse(PrCreateRefused, "pr_gh_failed", "GitHub could not be asked (see the server log)", { status: 502 });
}

export function createPrCreate(d: PrCreateDeps) {
  const now = d.now ?? Date.now;
  const previews = new Map<string, Preview>();
  /** Sessions whose create is under way (taken before its first await after the token's check). */
  const inflight = new Set<string>();

  const sessionOf = async (sid: string): Promise<PrSession> => {
    const s = await d.session(sid);
    if (s.sub) throw refuse(PrCreateRefused, "pr_subagent", "this session works for another one: open the pull request from that session", { status: 409 });
    if (s.remote) throw refuse(PrCreateRefused, "pr_remote_unsupported", "pull requests are not made for a project on an SSH host (push is not available there)", { status: 409 });
    return s;
  };
  const line = async (s: PrSession, args: string[]): Promise<{ code: number | null; out: string }> => {
    const r = await s.git(args);
    return { code: r.code, out: (r.stdout.split("\n")[0] ?? "").trim() };
  };
  /** The folder's branch (whole name), or why there is none. */
  const branchOf = async (s: PrSession): Promise<{ branch: string } | { why: "detached" | "not_git" }> => {
    const r = await line(s, ["symbolic-ref", "--quiet", "HEAD"]);
    if (r.code === 0 && r.out.startsWith("refs/heads/")) return { branch: r.out.slice("refs/heads/".length) };
    return { why: r.code === 1 || r.code === 0 ? "detached" : "not_git" };
  };
  const headOf = async (s: PrSession): Promise<string> => {
    const r = await line(s, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]);
    return r.code === 0 && OID.test(r.out) ? r.out : "";
  };
  /** The folder's origin / upstream remotes (src/github.ts parseRemote: github.com or an Enterprise host). */
  const remotesOf = async (s: PrSession): Promise<RepoRef[]> => {
    const out: RepoRef[] = [];
    for (const name of ["origin", "upstream"]) {
      const r = await line(s, ["remote", "get-url", name]);
      const ref = r.code === 0 ? parseRemote(r.out) : undefined;
      if (ref) out.push(ref);
    }
    return out;
  };
  const repoInfo = async (repo: string): Promise<RepoInfo> => {
    let j: any;
    try { j = JSON.parse(await d.gh(ghArgs.repo(repo))); } catch (e) { if (e instanceof GhError) throw e; throw new GhError("failed", "gh did not answer JSON"); }
    const id = Number(j?.id), name = typeof j?.full_name === "string" ? j.full_name : "";
    if (!Number.isSafeInteger(id) || id < 1 || !isRepo(name) || typeof j?.private !== "boolean") throw new GhError("failed", "gh's answer about the repository has no id, name or visibility");
    return { id, name, private: j.private, push: j?.permissions?.push === true || j?.permissions?.admin === true, archived: j?.archived === true, defaultBranch: typeof j?.default_branch === "string" ? j.default_branch : "" };
  };
  /** An open PR of `head` in `repo` from that repository itself (a fork's PR with the same branch name is not one). */
  const openPr = async (repo: string, head: string): Promise<{ number: number; url: string } | undefined> => {
    let list: any;
    try { list = JSON.parse(await d.gh(ghArgs.prByBranch(repo, head))); } catch (e) { if (e instanceof GhError) throw e; throw new GhError("failed", "gh did not answer JSON"); }
    const owner = repo.split("/")[0]!.toLowerCase();
    for (const x of Array.isArray(list) ? list : []) {
      const u = prUrlParts(x?.url);
      if (!u || u.host !== undefined || !sameRepo(u.repo, repo) || u.number !== Number(x?.number)) continue;
      if (String(x?.headRepositoryOwner?.login ?? "").toLowerCase() !== owner) continue;
      return { number: u.number, url: x.url };
    }
    return undefined;
  };
  /**
   * (Stage 9.9s, the security review SR2 S2) GitHub's tip of `head` is the commit piayn pushed (and the owner saw): else
   * 409 pr_head_moved {branch, sha7} (another push meanwhile, by someone or something else: a PR would open on commits
   * nobody looked at and push's checks never saw), the branch gone 409 pr_not_pushed. One read (the read runner, its
   * budget); an odd answer is gh's failure.
   */
  const tipIs = async (repo: string, head: string, sha: string): Promise<void> => {
    let j: any;
    try { j = JSON.parse(await d.gh(ghArgs.branchHead(repo, head))); }
    catch (e) {
      if (e instanceof GhError && e.kind === "not_found") throw refuse(PrCreateRefused, "pr_not_pushed", "the branch is not on GitHub (deleted?): push it again", { status: 409, params: { branch: maskAll(head) } });
      if (e instanceof GhError) throw e;
      throw new GhError("failed", "gh did not answer JSON");
    }
    const tip = typeof j?.object?.sha === "string" ? j.object.sha : "";
    if (j?.ref !== `refs/heads/${head}` || !OID.test(tip)) throw new GhError("failed", "gh's answer about the branch names no commit of it");
    if (tip !== sha) throw refuse(PrCreateRefused, "pr_head_moved", "GitHub's branch has commits piayn did not push: push again, then look again", { status: 409, params: { branch: maskAll(head), sha7: tip.slice(0, 7) } });
  };
  /** GitHub's view of the base repository, checked as a preview needs it. */
  const viewOf = async (repo: string, head: string): Promise<RepoInfo> => {
    const info = await repoInfo(repo);
    if (!sameRepo(info.name, repo)) throw refuse(PrCreateRefused, "pr_moved", "GitHub names the pushed repository differently now (renamed or moved)", { status: 409, params: { what: "name" } });
    if (info.defaultBranch.toLowerCase() === head.toLowerCase()) throw refuse(PrCreateRefused, "pr_default_branch", "a pull request is never made from the default branch: use another branch", { status: 409, params: { branch: info.defaultBranch } });
    if (info.archived) throw refuse(PrCreateRefused, "pr_archived", "the repository is archived", { status: 409 });
    if (!info.push) throw refuse(PrCreateRefused, "pr_no_access", "gh's account cannot push to this repository", { status: 403 });
    if (!isPushBranch(info.defaultBranch)) { d.log(`pull request: ${repo}'s default branch is not one a pull request is made into`); throw refuse(PrCreateRefused, "pr_gh_failed", "GitHub's default branch could not be used", { status: 502 }); }
    return info;
  };
  const textRefusal = (c: { code: string; message: string; params?: Record<string, unknown> }) => refuse(PrCreateRefused, c.code, c.message, { status: 422, params: c.params });

  const info = async (sid: string): Promise<Record<string, unknown>> => {
    if (!d.enabled()) return { ok: true, enabled: false };
    const s = await d.session(sid);
    if (s.sub) return { ok: true, enabled: true, unavailable: "subagent" };
    if (s.remote) return { ok: true, enabled: true, unavailable: "remote" };
    const b = await branchOf(s);
    if ("why" in b) return { ok: true, enabled: true, unavailable: b.why };
    const head = await headOf(s);
    const rec = d.pushed(s.pid, b.branch);
    return { ok: true, enabled: true, branch: b.branch, ...(head ? { head } : {}), ...(rec ? { pushed: rec } : {}), ahead: !!rec && head !== rec.sha };
  };

  const preview = async (sid: string, body: Record<string, any>): Promise<Record<string, unknown>> => {
    if (!d.enabled()) throw refuse(PrCreateRefused, "pr_off", "PR create is turned off (Settings > Extensions)", { status: 409 });
    if ((body.title !== undefined && typeof body.title !== "string") || (body.body !== undefined && typeof body.body !== "string") || (body.draft !== undefined && typeof body.draft !== "boolean")) {
      throw refuse(PrCreateRefused, "bad_pr", "send {action: \"preview\", title?, body?, draft?} (text, text, true or false)", { status: 400 });
    }
    const s = await sessionOf(sid);
    const b = await branchOf(s);
    if ("why" in b) throw refuse(PrCreateRefused, b.why === "detached" ? "pr_detached" : "pr_not_git", b.why === "detached" ? "the folder is not on a branch" : "the folder is not a git repository", { status: 409 });
    const branch = (b as { branch: string }).branch;
    const rec = d.pushed(s.pid, branch);
    if (!rec) throw refuse(PrCreateRefused, "pr_not_pushed", "piayn has not pushed this branch: push it first", { status: 409, params: { branch: maskAll(branch) } });
    const sha = await headOf(s);
    if (sha !== rec!.sha) throw refuse(PrCreateRefused, "pr_push_first", "the folder has commits after the push: push them first", { status: 409, params: { sha7: rec!.sha.slice(0, 7) } });
    const remotes = await remotesOf(s);
    if (!remotes.length) throw refuse(PrCreateRefused, "pr_no_remote", "the folder has no GitHub remote (origin or upstream)", { status: 404 });
    const hit = remotes.find((r) => sameRepo(r.repo, rec!.repo)) ?? remotes.find((r) => refHost(r) !== undefined);
    if (hit && refHost(hit) !== undefined) throw refuse(PrCreateRefused, "pr_host", "pull requests are made on github.com only", { status: 409, params: { host: maskAll(refHost(hit)!) } });
    if (!hit) throw refuse(PrCreateRefused, "pr_moved", "the folder's remotes no longer name the pushed repository", { status: 409, params: { what: "remote" } });
    let view: RepoInfo, existing: { number: number; url: string } | undefined;
    try {
      view = await viewOf(rec!.repo, branch);
      existing = await openPr(view.name, branch);
      if (!existing) await tipIs(view.name, branch, sha);
    } catch (e) {
      const r = ghRefusal(e);
      if (r.code === "pr_gh_failed" && !(e instanceof PrCreateRefused)) d.log(`session ${sid}: pull request preview: ${why(e)}`);
      throw r;
    }
    if (existing) return { existing };
    let title = body.title as string | undefined;
    if (title === undefined) {
      title = s.title.replace(/\s+/g, " ").trim();
      // (SR2 O4) never a signature check: log.showSignature would start the repository's gpg.program
      if (!title) title = (await line(s, ["log", "-1", "--no-show-signature", "--format=%s", sha])).out;
    }
    const t = checkPrTitle(title);
    if (!t.ok) throw textRefusal(t);
    const c = checkPrBody(body.body);
    if (!c.ok) throw textRefusal(c);
    const base = { repo: view!.name, repoId: view!.id, private: view!.private, base: view!.defaultBranch, head: branch, sha, title: t.title, body: c.body, draft: body.draft === true };
    const p: Preview = { ...base, sid, token: randomBytes(16).toString("hex"), hash: previewHash(base), expires: now() + PR_PREVIEW_MS, pid: s.pid, pushedAt: rec!.at };
    previews.delete(sid);
    while (previews.size >= PR_PREVIEWS_MAX) previews.delete(previews.keys().next().value!);
    previews.set(sid, p);
    return {
      preview: {
        token: p.token, hash: p.hash, repo: p.repo, private: p.private, base: p.base, head: p.head, sha: p.sha, pushedAt: p.pushedAt, title: p.title, body: p.body, draft: p.draft,
        warnings: { links: c.warnings.links }, firstRepo: !d.repos.known(s.pid, p.repoId), watchable: d.watchable(),
      },
    };
  };

  const create = async (sid: string, body: Record<string, any>, ctx: { peer?: string } = {}): Promise<Record<string, unknown>> => {
    if (!d.enabled()) throw refuse(PrCreateRefused, "pr_off", "PR create is turned off (Settings > Extensions)", { status: 409 });
    if (typeof body.token !== "string" || !TOKEN.test(body.token) || typeof body.expect !== "string" || !HASH.test(body.expect)) throw refuse(PrCreateRefused, "bad_pr", "send {action: \"create\", token, expect} (the preview's token and hash)", { status: 400 });
    const peer = String(ctx.peer || "?").slice(0, 64);
    const s = await sessionOf(sid);
    // (no await from here to inflight.add: a second create of this session sees it)
    if (inflight.has(sid)) throw refuse(PrCreateRefused, "pr_busy", "a pull request is being made for this session", { status: 429 });
    const p = previews.get(sid);
    if (p && now() > p.expires) previews.delete(sid);
    if (!p || p.token !== body.token || now() > p.expires) throw refuse(PrCreateRefused, "pr_expired", "the preview is gone: look again", { status: 409 });
    if (body.expect !== p!.hash) { d.log(`session ${sid}: pull request refused (pr_changed; peer ${peer})`); throw refuse(PrCreateRefused, "pr_changed", "this is not the pull request you looked at: look again", { status: 409 }); }
    inflight.add(sid);
    const at = `${p!.repo} (${p!.head} → ${p!.base}`;
    try {
      // the text again (a secret registered since), the push record again
      const t = checkPrTitle(p!.title), c = checkPrBody(p!.body);
      if (!t.ok) throw textRefusal(t);
      if (!c.ok) throw textRefusal(c);
      const rec = d.pushed(p!.pid, p!.head);
      if (!rec || rec.sha !== p!.sha || !sameRepo(rec.repo, p!.repo)) throw refuse(PrCreateRefused, "pr_changed", "the branch was pushed again since you looked: look again", { status: 409 });
      // GitHub's view again (the read runner): the repository approved, no open PR of that head meanwhile
      let existing: { number: number; url: string } | undefined;
      try {
        const info = await viewOf(p!.repo, p!.head);
        if (info.id !== p!.repoId) throw refuse(PrCreateRefused, "pr_moved", "the repository is not the one you approved (it was replaced)", { status: 409, params: { what: "id" } });
        if (info.private !== p!.private) throw refuse(PrCreateRefused, "pr_moved", `the repository became ${info.private ? "private" : "public"} since you looked`, { status: 409, params: { what: "visibility" } });
        if (info.defaultBranch !== p!.base) throw refuse(PrCreateRefused, "pr_changed", "the repository's default branch changed since you looked: look again", { status: 409 });
        existing = await openPr(p!.repo, p!.head);
        // (SR2 S2) the last read before the write: GitHub's branch is still the commit approved
        if (!existing) await tipIs(p!.repo, p!.head, p!.sha);
      } catch (e) {
        const r = ghRefusal(e);
        d.log(`session ${sid}: pull request on ${at}) not made (${r.code}${r.code === "pr_gh_failed" && !(e instanceof PrCreateRefused) ? `: ${why(e)}` : ""}; peer ${peer})`);
        throw r;
      }
      if (existing) {
        if (previews.get(sid) === p) previews.delete(sid);
        return { existing };
      }
      // the write: the token spent first (a second create with it is refused); no signal
      if (previews.get(sid) === p) previews.delete(sid);
      d.log(`session ${sid}: pull request on ${at}) approved, creating (peer ${peer})`);
      let out: string;
      try {
        out = await d.ghWrite(ghWriteArgs.pullCreate(p!.repo), JSON.stringify({ title: p!.title, head: p!.head, base: p!.base, body: p!.body, draft: p!.draft }));
      } catch (e) {
        if (e instanceof GhWriteError && e.sent === "no") {
          if (e.http) {
            d.log(`session ${sid}: pull request on ${at}) refused by GitHub (${why(e)}; peer ${peer})`);
            throw refuse(PrCreateRefused, "pr_refused", "GitHub refused the pull request (it may exist already, or the branches have nothing to merge)", { status: 409 });
          }
          // not sent, GitHub not asked: the preview back (the owner may try again)
          if (!previews.has(sid)) {
            // (SR2 O5) as a new one: PR_PREVIEWS_MAX in all, the oldest goes
            while (previews.size >= PR_PREVIEWS_MAX) previews.delete(previews.keys().next().value!);
            previews.set(sid, p!);
          }
          const r = ghRefusal(e);
          d.log(`session ${sid}: pull request on ${at}) not made (${r.code}${r.code === "pr_gh_failed" ? `: ${why(e)}` : ""}; peer ${peer})`);
          throw r;
        }
        return unknown(sid, p!, peer, e);
      }
      // the answer: the PR on this repository, from the head and into the base sent
      let j: any;
      try { j = JSON.parse(out); } catch { return unknown(sid, p!, peer, "gh's answer is not JSON"); }
      const u = prUrlParts(j?.html_url), n = Number(j?.number), headSha = typeof j?.head?.sha === "string" ? j.head.sha : "";
      if (!isPrNumber(n) || !u || u.host !== undefined || !sameRepo(u.repo, p!.repo) || u.number !== n || j?.head?.ref !== p!.head || j?.base?.ref !== p!.base || typeof j?.draft !== "boolean" || !OID.test(headSha)) {
        return unknown(sid, p!, peer, "gh's answer names no pull request of this head and base");
      }
      const moved = headSha !== p!.sha;
      try { d.repos.add(p!.pid, { id: p!.repoId, name: p!.repo }); } catch (e) { d.log(`session ${sid}: data/pr-create.json could not be written: ${why(e)}`); }
      await s.note?.({ number: n, url: j.html_url, repo: p!.repo, head: p!.head, base: p!.base, at: now() })?.catch((e) => d.log(`session ${sid}: the pull request's note could not be written: ${why(e)}`));
      d.log(`session ${sid}: pull request #${n} created on ${at}${moved ? "; the head moved" : ""}; peer ${peer})`);
      return { ok: true, pr: { number: n, url: j.html_url, draft: j.draft, headSha }, ...(moved ? { headMoved: true } : {}) };
    } finally { inflight.delete(sid); }
  };
  /** It may have been made: never again by itself; the owner looks on GitHub. */
  const unknown = (sid: string, p: Preview, peer: string, e: unknown): never => {
    d.log(`session ${sid}: pull request on ${p.repo} (${p.head} → ${p.base}) unknown (pr_unknown: ${typeof e === "string" ? e : why(e)}; peer ${peer})`);
    throw refuse(PrCreateRefused, "pr_unknown", "the pull request may have been made: check GitHub (it will not be made again)", { status: 502, params: { compareUrl: compareUrl(p) } });
  };

  return { info, preview, create };
}
export type PrCreateApi = ReturnType<typeof createPrCreate>;
