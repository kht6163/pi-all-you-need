/**
 * Finding a session's pull request on GitHub and whether gh's account may act on it (Stage 3.5a, D115: createPrLookup,
 * shared by PR watch, src/pr-watch.ts, and PR comment, src/pr-comment.ts; moved out of src/pr-watch.ts in Stage 9.0j,
 * D440), with the refusals both give (PrWatchRefused, refusalOf) and the small readers of gh's JSON they share.
 * Reads only (gh through the runner's argv allowlist, src/github.ts ghArgs); nothing here writes to GitHub.
 * Nothing here imports src/server.ts or src/agent.ts.
 */
import { ONE_LINE } from "./fence.ts";
import { ghArgs, GhError, GITHUB, isBranch, isHost, isPrNumber, isRepo, prUrlParts, refHost, refName, sameRef, type Gh, type RepoRef } from "./github.ts";
import { maskAll, maskClip } from "./mask.ts";
import { Refusal, refuse } from "./refusal.ts";

/** A start or a stop the server refuses: {error, code, params?} with this status. */
export class PrWatchRefused extends Refusal {
  static override mask = "message" as const;
}
/**
 * Why gh is not run (src/github.ts createGhRunner's checks, Stage 3.4z): the refusal's message and a look's note, never
 * a path or what gh's config says. (Stage 6.5j, D354: no project refuses gh any more.)
 */
export const unsafeText = (e: GhError): string | undefined =>
  e.kind === "unsafe_config" ? "gh is not run while gh's config.yml or hosts.yml sets http_unix_socket (or cannot be checked): remove that setting"
  : e.kind === "changed" ? "gh is not run: gh's binary changed since the server started; check it, then restart the server"
  : undefined;
/** Why an Enterprise host's call is refused (Stage 3.4j): the refusal's message and a look's note. */
export const hostText = (host: string) => `gh is not signed in to ${host}`;
/** A GhError as a refusal a person can act on. */
export function refusalOf(e: unknown): PrWatchRefused {
  if (e instanceof PrWatchRefused) return e;
  if (e instanceof GhError) {
    if (e.kind === "missing") return refuse(PrWatchRefused, "prw_gh_missing", "gh is not installed for the server", { status: 503 });
    if (e.kind === "signed_out") return refuse(PrWatchRefused, "prw_gh_signed_out", "gh is signed out for the server process (gh auth login)", { status: 503 });
    if (e.kind === "budget" || e.kind === "rate_limited") return refuse(PrWatchRefused, "prw_gh_busy", "GitHub is busy (rate limited) or the server's gh call budget is used up: try again later", { status: 503 });
    // (the review of 3.4z: gh's config sending gh's requests to a socket, a gh replaced since the start)
    if (e.kind === "unsafe_config") return refuse(PrWatchRefused, "gh_unsafe_config", unsafeText(e)!, { status: 409 });
    if (e.kind === "changed") return refuse(PrWatchRefused, "gh_changed", unsafeText(e)!, { status: 409 });
    // (Stage 3.4j, D107: an Enterprise host gh has no stored login for. The host comes from a git remote the agent can
    // write, and isHost lets a secret-shaped label through: masked like every browser-bound text, in params too)
    if (e.kind === "host" && isHost(e.host)) { const host = maskAll(e.host); return refuse(PrWatchRefused, "prw_host_signed_out", hostText(host), { status: 403, params: { host } }); }
  }
  // (what gh said is the server log's only: createPrWatch's refusal() logs it, masked)
  return refuse(PrWatchRefused, "prw_gh_failed", "GitHub could not be asked (see the server log)", { status: 502 });
}

export const str = (x: unknown): string => (typeof x === "string" ? x : "");
export const arr = (x: unknown): any[] => (Array.isArray(x) ? x : []);
/**
 * A value from GitHub as one line of at most `max` characters: masked BEFORE it is cut (a cut must not leave half a
 * secret). Stage 5.9m (D327): masked whole by maskClip, which cuts a long text first only where that masks the same; the
 * raw cut at 5 max before the patterns (headSafe) showed the start of a URL password, a JWT or a credential with dots
 * across it when masking shrank what came before below `max`.
 */
export const safeLine = (text: string, max: number): string => maskClip(text, max, ONE_LINE);

/** The session folder's remotes (`host`: an Enterprise host, Stage 3.4j; absent: github.com) and branch. */
export type SessionRemotes = { remotes: { name: string; repo: string; host?: string }[]; branch?: string };
/** gh's answer as JSON (a GhError "failed" when it is not JSON). */
export const ghJson = async (gh: Gh, args: string[], signal?: AbortSignal): Promise<any> => {
  const out = await gh(args, signal);
  try { return JSON.parse(out); } catch { throw new GhError("failed", "gh did not answer JSON"); }
};
/** A pull request createPrLookup found: its base as GitHub spells it, its head (undefined: gh named it oddly), gh's JSON. */
export type PrFound = { base: RepoRef; head: RepoRef | undefined; pr: any; number: number };
/** Who may act on a found PR: `ok` (the rule of D100.1), and whether gh's account can push to its base and its head. */
export type PrAccess = { ok: boolean; basePush: boolean; headPush: boolean };
/**
 * The PR of a session's remotes and whether gh's account may act on it (Stage 3.5a, D115: out of createPrWatch, so PR
 * watch and PR comment share one rule, no copy). Refusals are PrWatchRefused `prw_*` (a caller maps them to its own
 * codes); gh's errors are thrown as they are. `find` checks no state: PR watch asks find -> open -> access (as before),
 * PR comment find -> access -> open (C5: no oracle of a PR it may not act on).
 */
export function createPrLookup(o: { gh: Gh; login: (host?: string) => Promise<string> }) {
  const json = (args: string[]): Promise<any> => ghJson(o.gh, args);
  /** A remote on a host gh has no login for (Stage 3.4j review): skipped while another remote may answer. */
  const hostRefused = (e: unknown): e is GhError => e instanceof GhError && e.kind === "host";
  /**
   * The PR GitHub knows by number in one of the remotes: [its repository, its JSON]; undefined when none has it. A remote
   * on a host gh has no login for is skipped (an agent's `upstream` on such a host must not block origin's PR); when no
   * remote has it and one was skipped so, that refusal is thrown (prw_host_signed_out).
   */
  const viewIn = async (refs: RepoRef[], n: number): Promise<[RepoRef, any] | undefined> => {
    let skipped: GhError | undefined;
    for (const r of refs) {
      try { return [r, await json(ghArgs.prView(r, n))]; } catch (e) {
        if (hostRefused(e)) { skipped ??= e; continue; }
        if (!(e instanceof GhError && e.kind === "not_found")) throw e;
      }
    }
    if (skipped) throw skipped;
    return undefined;
  };
  /** Whether gh's account can push to repository `ref` (false when it cannot see it). */
  const pushable = async (ref: RepoRef): Promise<boolean> => {
    try { const j = await json(ghArgs.repo(ref)); return j?.permissions?.push === true || j?.permissions?.admin === true; }
    catch (e) { if (e instanceof GhError && e.kind === "not_found") return false; throw e; }
  };
  /**
   * The session's GitHub repositories (Stage 3.5s: begin's, out of it): upstream first (a fork's PR is the upstream's);
   * one entry per repository on its host (Stage 3.4j: the same `o/n` on github.com and on an Enterprise host are two).
   */
  const refsOf = (found: SessionRemotes): RepoRef[] => {
    const refs: RepoRef[] = [];
    for (const r of found.remotes.filter((x) => isRepo(x.repo) && (x.host === undefined || isHost(x.host))).sort((a, b) => (a.name === "upstream" ? 0 : 1) - (b.name === "upstream" ? 0 : 1))) {
      const ref: RepoRef = r.host ? { host: r.host, repo: r.repo } : { repo: r.repo };
      if (!refs.some((x) => refName(x).toLowerCase() === refName(ref).toLowerCase())) refs.push(ref);
    }
    return refs;
  };
  /**
   * The open PR of the session's branch (Stage 3.5s: begin's, out of it): [its repository, its number]. Refused when
   * the folder is on no branch, when no PR or more than one has it; a remote on a host gh has no login for is skipped,
   * and when no other has one that refusal is thrown.
   */
  const branchPr = async (found: SessionRemotes, refs: RepoRef[]): Promise<[RepoRef, number]> => {
    if (!isBranch(found.branch)) throw refuse(PrWatchRefused, "prw_no_pr", "this session's folder is on no branch: say which PR (/watch 12)", { status: 404 });
    // the owners of the session's repositories, per host: a PR whose head is one of them is the branch's
    const owners = new Set(refs.map((r) => `${refHost(r) ?? GITHUB} ${r.repo.split("/")[0]!}`.toLowerCase()));
    const hits = new Map<string, [RepoRef, number]>();
    let skipped: GhError | undefined;
    for (const r of refs) {
      let listed: unknown;
      try { listed = await json(ghArgs.prByBranch(r, found.branch!)); } catch (e) { if (hostRefused(e)) { skipped ??= e; continue; } throw e; }
      for (const x of arr(listed)) {
        // (gh's own address of the PR: on the host and repository asked, the number it says)
        const u = prUrlParts(str(x?.url));
        if (!u || !sameRef(u, r) || u.number !== Number(x?.number) || !owners.has(`${refHost(r) ?? GITHUB} ${str(x?.headRepositoryOwner?.login)}`.toLowerCase())) continue;
        const hit: RepoRef = refHost(r) ? { host: refHost(r)!, repo: u.repo } : { repo: u.repo };
        hits.set(`${refName(hit).toLowerCase()}#${u.number}`, [hit, u.number]);
      }
    }
    if (hits.size === 0 && skipped) throw skipped;
    if (hits.size === 0) throw refuse(PrWatchRefused, "prw_no_pr", "this branch has no open PR yet: open one first, or say which (/watch 12)", { status: 404 });
    if (hits.size > 1) throw refuse(PrWatchRefused, "prw_ambiguous", "this branch has more than one open PR: say which (/watch 12)", { status: 409 });
    return [...hits.values()][0]!;
  };
  /**
   * The PR session remotes `found` name (Stage 3.5a: begin's, out of it): `parsed` a number (in one of the remotes),
   * a number in a repository (that one, which must be a remote), or none (the open PR of the folder's branch). Refused:
   * prw_no_remote, prw_not_session_repo, prw_no_pr, prw_ambiguous, prw_gh_failed (gh answered about another PR).
   */
  const find = async (found: SessionRemotes, parsed?: { host?: string; repo?: string; number: number }): Promise<PrFound> => {
    const refs = refsOf(found);
    if (!refs.length) throw refuse(PrWatchRefused, "prw_no_remote", "this session's folder has no GitHub remote (origin or upstream) on github.com or on a host the server's gh is signed in to", { status: 404 });
    let base: RepoRef = refs[0]!, pr: any;
    if (parsed?.repo) {
      const asked: RepoRef = parsed.host ? { host: parsed.host, repo: parsed.repo } : { repo: parsed.repo };
      if (!refs.some((r) => sameRef(r, asked))) throw refuse(PrWatchRefused, "prw_not_session_repo", "that PR is not in this session's repository", { status: 400 });
      const got = await viewIn([asked], parsed.number);
      if (!got) throw refuse(PrWatchRefused, "prw_no_pr", `there is no PR #${parsed.number} in ${refName(asked)}`, { status: 404 });
      [base, pr] = got!;
    } else if (parsed) {
      const got = await viewIn(refs, parsed.number);
      if (!got) throw refuse(PrWatchRefused, "prw_no_pr", `there is no PR #${parsed.number} in this session's repository`, { status: 404 });
      [base, pr] = got!;
    } else {
      const [r, n] = await branchPr(found, refs);
      const got = await viewIn([r], n);
      if (!got) throw refuse(PrWatchRefused, "prw_no_pr", `there is no PR #${n} in ${refName(r)}`, { status: 404 });
      [base, pr] = got!;
    }
    const n = Number(pr?.number);
    const u = prUrlParts(str(pr?.url));
    // gh's address of the PR names the host and repository asked about (Stage 3.4j: prUrlParts + sameRef)
    if (!isPrNumber(n) || !u || !sameRef(u, base) || u.number !== n) throw refuse(PrWatchRefused, "prw_gh_failed", "gh answered about another pull request", { status: 502 });
    const host = refHost(base);
    base = host ? { host, repo: u!.repo } : { repo: u!.repo }; // as GitHub spells it
    // the head repository: on the same host (a PR never crosses hosts); a name that will not do is refused by access
    // (after a caller's state check, as before Stage 3.5a)
    let head: RepoRef | undefined = base;
    if (pr.isCrossRepository === true) {
      const h = `${str(pr.headRepositoryOwner?.login)}/${str(pr.headRepository?.name)}`;
      head = !isRepo(h) ? undefined : host ? { host, repo: h } : { repo: h };
    }
    return { base, head, pr, number: n };
  };
  /**
   * Whether gh's account may act on a found PR (D100.1): it can push to the base, or it opened the PR itself from a
   * head it can push to (a fork's PR to an upstream: a stranger's PR in the stranger's repository, from a head gh's
   * account can push to, is not one). Refused prw_gh_failed when gh named the head oddly.
   */
  const access = async (base: RepoRef, head: RepoRef | undefined, pr: any): Promise<PrAccess> => {
    if (!head) throw refuse(PrWatchRefused, "prw_gh_failed", "gh named the PR's head repository oddly", { status: 502 });
    const basePush = await pushable(base);
    const headPush = sameRef(head, base) ? basePush : await pushable(head!);
    const me = !basePush && headPush ? await o.login(refHost(base)) : "";
    const author = str(pr?.author?.login);
    return { ok: basePush || (headPush && !!me && !!author && author.toLowerCase() === me.toLowerCase()), basePush, headPush };
  };
  return { refsOf, branchPr, find, access };
}
export type PrLookup = ReturnType<typeof createPrLookup>;
