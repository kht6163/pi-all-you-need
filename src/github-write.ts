/**
 * GitHub writes through the host's signed-in `gh` (Stage 3.5a, D115; the feature on it is Stage 3.5b's PR comment): ONE
 * write argv, a comment on a pull request the owner approved, run by its own runner. docs/sandbox-security.md §4c.
 * Stage 9.9f (D477): a SECOND write argv, a pull request the owner approved (`ghWriteArgs.pullCreate`: `gh api --method
 * POST repos/<o>/<n>/pulls --input -`, github.com only; src/pr-create.ts), on the same runner, budget and checks; the
 * runner checks each argv kind's payload (`ghWriteKind`: a comment's `{body}`, a pull request's five keys, pullPayload).
 *
 * - One argv (`ghWriteArgs.issueComment`): `gh api --method POST repos/<o>/<n>/issues/<N>/comments --input -`, the body
 *   as JSON on stdin (never in the argv, `ps` or a log). github.com only: a reference with a host is refused, no
 *   `--hostname` is ever built. The runner takes exactly what that builder makes (`allowedGhWriteArgs`: six words,
 *   rebuilt and compared); the read allowlist (src/github.ts allowedGhArgs) takes none of it and this one takes no
 *   read argv (tests/github-write.test.ts).
 * - The runner (`createGhWriteRunner`) is the read runner's twin, apart from it: its own budget (GH_WRITES_PER_HOUR),
 *   one at a time, 60 s then SIGKILL, stdout 1 MiB (over: killed, never parsed cut), stderr's end, the read runner's
 *   environment (`ghEnv`: GH_HOST github.com, GH_TOKEN / GITHUB_TOKEN only) and working folder ($PIAYN_HOME/data/run/gh,
 *   never through a link). The checks (gh's pinned file, gh's config: src/github.ts createGhChecks; the unsafe-project
 *   guard went in Stage 6.5j, D354) are the SERVER'S instance when given (`checks`): run before the budget, and again
 *   once the call has its slot.
 * - No signal: a closed browser never kills a post halfway (a kill leaves "posted or not?").
 * - What a failure means (GhWriteError.sent): "no" = no comment, sure (refused before gh ran, or gh said GitHub answered
 *   4xx, or gh's exit code 4: no login, nothing sent); "maybe" = anything else after gh started (a timeout, an answer too
 *   large, 5xx, a network error, gh saying nothing). A caller that gets "maybe" must never post again by itself.
 * - `checkCommentBody`: what a comment may say (refusals only, nothing rewritten but line ends): see there.
 * Nothing here imports src/agent.ts or src/server.ts.
 */
import { chmodSync, lstatSync, mkdirSync } from "node:fs";
import { drain, ghEnv, GhError, ghErrorKind, isPrNumber, isRepo, PIPE_GRACE_MS, refHost, said, STDERR_MAX, ghChecksFor, type GhErrorKind, type GhRunnerOptions, type RepoRef } from "./github.ts";
import { isPushBranch } from "./git-host.ts";
import { checkSecrets, errLine, maskAll, maskClip, registerSecret } from "./mask.ts";
import { INVISIBLE_CHARS } from "./memory.ts";
import { RollingWindow } from "./rate.ts";

/** Comments posted an hour, server-wide (GitHub's own content limits are 80 a minute, 500 an hour). */
export const GH_WRITES_PER_HOUR = 20;
/** A post's time, then SIGKILL (the outcome is then unknown: "maybe"). */
export const GH_WRITE_TIMEOUT_MS = 60_000;
/** The most of gh's answer read (a comment's JSON is a few KiB). */
export const GH_WRITE_OUT_MAX = 1024 * 1024;
/** The most of the JSON sent on stdin, in UTF-8 bytes. */
export const GH_WRITE_IN_MAX = 64 * 1024;

/**
 * A write that failed: `sent` "no" = surely no comment, "maybe" = there may be one (never post it again by itself).
 * `http`: gh said GitHub answered 4xx (anywhere in what it said): GitHub refused THIS comment. Every refusal before gh
 * ran (the allowlist, the checks, the payload, the working folder, a spawn error) is false: the cause is the server's.
 */
export class GhWriteError extends GhError {
  constructor(kind: GhErrorKind, message: string, readonly sent: "no" | "maybe", readonly http = false) { super(kind, message); }
}
/** Runs gh with the argv ghWriteArgs built and `payload` on stdin; resolves to its stdout (RAW), rejects with a GhWriteError. */
export type GhWrite = (args: readonly string[], payload: string) => Promise<string>;

const bad = (what: string): never => { throw new GhWriteError("failed", `refused: ${what}`, "no"); };
/** The repository of a reference on github.com (a reference with a host: refused). */
const githubRepo = (r: string | RepoRef): string => {
  const ref = typeof r === "string" ? { repo: r } : r;
  if (refHost(ref) !== undefined) bad("GitHub writes go to github.com only");
  return isRepo(ref.repo) ? ref.repo : bad("not a repository");
};
/** Every write argv piayn ever gives gh (values validated, refused rather than escaped); the runner refuses any other. */
export const ghWriteArgs = {
  /** One comment on issue or pull request `n` of `r` (github.com), its JSON `{"body": …}` on stdin. */
  issueComment: (r: string | RepoRef, n: number): string[] =>
    ["api", "--method", "POST", `repos/${githubRepo(r)}/issues/${isPrNumber(n) ? n : bad("not a pull request number")}/comments`, "--input", "-"],
  /** (Stage 9.9f, D477) One pull request on `r` (github.com), its JSON `{title, head, base, body, draft}` on stdin. */
  pullCreate: (r: string | RepoRef): string[] => ["api", "--method", "POST", `repos/${githubRepo(r)}/pulls`, "--input", "-"],
};
export type GhWriteKind = "issueComment" | "pullCreate";
/**
 * Which argv ghWriteArgs builds `args` is exactly (rebuilt by that builder and compared), else false: the write runner's
 * own check (nothing else ever runs) and which payload check applies.
 */
export function ghWriteKind(args: readonly string[]): GhWriteKind | false {
  if (!Array.isArray(args) || args.length !== 6 || args.some((a) => typeof a !== "string" || a.length > 300 || a.includes("\0"))) return false;
  let kind: GhWriteKind, built: string[];
  try {
    let m = /^repos\/([^/]+\/[^/]+)\/issues\/(\d{1,9})\/comments$/.exec(args[3]!);
    if (m) { kind = "issueComment"; built = ghWriteArgs.issueComment(m[1]!, Number(m[2])); }
    else if ((m = /^repos\/([^/]+\/[^/]+)\/pulls$/.exec(args[3]!))) { kind = "pullCreate"; built = ghWriteArgs.pullCreate(m[1]!); }
    else return false;
  } catch { return false; }
  return built.every((x, i) => x === args[i]) ? kind : false;
}
/** Whether `args` is exactly an argv ghWriteArgs builds (the write runner's own check; nothing else ever runs). */
export function allowedGhWriteArgs(args: readonly string[]): boolean {
  return ghWriteKind(args) !== false;
}

/**
 * Whether a payload is what a comment's POST sends: a JSON object whose only key is `body`, a string that passes
 * checkCommentBody as it is (the runner is the one way to a host write: a caller that skipped the checks, or sent a
 * body they would change, is refused here too). Its value: what gh gets on stdin — the object checked, as JSON.stringify
 * writes it (Stage 9.9s, the security review SR2 S1: never the text as sent, whose key written twice another parser could
 * read as its first value), else undefined.
 */
function commentPayload(payload: unknown): string | undefined {
  if (typeof payload !== "string" || !payload.isWellFormed() || Buffer.byteLength(payload, "utf8") > GH_WRITE_IN_MAX) return undefined;
  try {
    const j = JSON.parse(payload);
    if (!j || typeof j !== "object" || Array.isArray(j) || Object.keys(j).length !== 1 || typeof j.body !== "string") return undefined;
    const c = checkCommentBody(j.body);
    return c.ok && c.body === j.body ? JSON.stringify({ body: c.body }) : undefined;
  } catch { return undefined; }
}

/**
 * (Stage 9.9f, D477) Whether a payload is what a pull request's POST sends: a JSON object with exactly the keys title,
 * head, base, body, draft; head and base branch names push takes (src/git-host.ts isPushBranch: no `owner:`, no `refs/`:
 * a branch of the same repository), not the same; draft a boolean; a title and a body that pass checkPrTitle and
 * checkPrBody as they are (as a comment's: a caller that skipped the checks, or sent text they would change, is refused).
 * Its value: the object checked as JSON.stringify writes it (title, head, base, body, draft; SR2 S1), else undefined.
 */
function pullPayload(payload: unknown): string | undefined {
  if (typeof payload !== "string" || !payload.isWellFormed() || Buffer.byteLength(payload, "utf8") > GH_WRITE_IN_MAX) return undefined;
  try {
    const j = JSON.parse(payload);
    if (!j || typeof j !== "object" || Array.isArray(j)) return undefined;
    const keys = Object.keys(j).sort();
    if (keys.join(",") !== "base,body,draft,head,title") return undefined;
    if (!isPushBranch(j.head) || !isPushBranch(j.base) || j.head === j.base || typeof j.draft !== "boolean") return undefined;
    const t = checkPrTitle(j.title), b = checkPrBody(j.body);
    if (!(t.ok && t.title === j.title && b.ok && b.body === j.body)) return undefined;
    return JSON.stringify({ title: t.title, head: j.head as string, base: j.base as string, body: b.body, draft: j.draft as boolean });
  } catch { return undefined; }
}

/**
 * The write runner (the server makes one, Stage 3.5b): the allowlist, the checks, gh present, the payload, the budget,
 * one at a time, the checks again, the working folder, the limits. Never a signal.
 */
export function createGhWriteRunner(o: GhRunnerOptions & { timeoutMs?: number }): GhWrite {
  const env = o.env ?? ghEnv();
  // (as the read runner: registered here too, whichever runner the server makes first)
  for (const k of ["GH_TOKEN", "GITHUB_TOKEN"]) if (env[k]) registerSecret(env[k], `${k} (gh)`);
  const { check } = ghChecksFor(o, env);
  const perHour = o.perHour ?? GH_WRITES_PER_HOUR, timeoutMs = o.timeoutMs ?? GH_WRITE_TIMEOUT_MS, now = o.now ?? Date.now;
  const calls = new RollingWindow(perHour, 3_600_000);
  let running = false;
  const waiting: (() => void)[] = [];
  /** A refusal before gh runs: surely no comment. */
  const no = (e: unknown): GhWriteError =>
    e instanceof GhWriteError ? e : e instanceof GhError ? new GhWriteError(e.kind, e.message, "no") : new GhWriteError("failed", String((e as any)?.message ?? e), "no");

  return async (args, payload) => {
    const kind = ghWriteKind(args);
    if (!kind) throw new GhWriteError("failed", "refused: not an allowed gh call", "no");
    // before the budget and any spawn: gh's file and config (the server's checks)
    try { check(); } catch (e) { throw no(e); }
    if (!o.path) throw new GhWriteError("missing", "gh is not installed for the server (or PIAYN_GH is not an executable file)", "no");
    // (SR2 S1) gh gets the object checked, written again — never the text as sent
    const input = kind === "issueComment" ? commentPayload(payload) : pullPayload(payload);
    if (input === undefined && kind === "issueComment") throw new GhWriteError("failed", `refused: the payload must be {"body": text}, at most ${GH_WRITE_IN_MAX} bytes, a body that passes the comment checks`, "no");
    if (input === undefined) throw new GhWriteError("failed", `refused: the payload must be {title, head, base, body, draft}, at most ${GH_WRITE_IN_MAX} bytes, a title and a body that pass the pull request checks`, "no");
    const t = now();
    if (calls.full(t)) throw new GhWriteError("budget", `waiting: at most ${perHour} GitHub writes an hour`, "no");
    calls.add(t);
    /** This call's place in the budget given back (a refusal before gh ran). */
    const giveBack = () => calls.giveBack(t);
    while (running) await new Promise<void>((resolve) => waiting.push(resolve));
    running = true;
    try {
      let p: ReturnType<typeof Bun.spawn>;
      try {
        // again now that it has its slot: gh's config or file may have changed while it waited
        check();
        try { mkdirSync(o.cwd, { recursive: true, mode: 0o700 }); } catch {}
        // never through a link (a chmod or a cwd that follows one into somebody's folder)
        let own = false;
        try { own = lstatSync(o.cwd).isDirectory(); } catch {}
        if (!own) throw new GhWriteError("failed", "refused: gh's working folder is not a folder of the server's own", "no");
        try { chmodSync(o.cwd, 0o700); } catch {}
        try { p = Bun.spawn([o.path, ...args], { cwd: o.cwd, env, stdin: new Blob([input]), stdout: "pipe", stderr: "pipe" }); }
        catch (e: any) { throw new GhWriteError(e?.code === "ENOENT" ? "missing" : "failed", e?.code === "ENOENT" ? "gh is not installed for the server" : `gh could not start: ${errLine(e)}`, "no"); }
      } catch (e) { giveBack(); throw no(e); }
      // gh runs from here: a failure is "maybe" unless gh says GitHub answered 4xx (or it had no login)
      let killed = "" as "" | "timeout" | "large"; // (set in a callback: tsc must not narrow it to "")
      const kill = (why: typeof killed) => { if (!killed) killed = why; try { p.kill("SIGKILL"); } catch {} };
      const timer = setTimeout(() => kill("timeout"), timeoutMs);
      try {
        const cut = p.exited.then(() => Bun.sleep(PIPE_GRACE_MS));
        const [out, err, code] = await Promise.all([
          drain(p.stdout as ReadableStream<Uint8Array>, GH_WRITE_OUT_MAX, false, cut, () => kill("large")),
          drain(p.stderr as ReadableStream<Uint8Array>, STDERR_MAX, true, cut),
          p.exited,
        ]);
        if (killed === "timeout") throw new GhWriteError("failed", "gh took too long (the comment may have been posted)", "maybe");
        if (killed === "large") throw new GhWriteError("failed", "gh's answer was too large (the comment may have been posted)", "maybe");
        if (code !== 0) {
          const why = said(err.text) || `gh exited ${code}`;
          // the whole of what gh said (its end), not only the last line: a status on an earlier line counts too
          const http = /\bHTTP 4\d\d\b/.test(err.text), refused = http || code === 4;
          throw new GhWriteError(code === 4 ? "signed_out" : ghErrorKind(why), why, refused ? "no" : "maybe", http);
        }
        return out.text;
      } finally { clearTimeout(timer); }
    } finally {
      running = false;
      waiting.shift()?.();
    }
  };
}

// ---- what a comment may say (Stage 3.5a, D115; the security review's C1-C3, user decision 2 of 2026-10-23)
/** A comment's code points at most. */
export const PRC_MAX_CHARS = 4000;
/** A comment's lines at most (so the owner's card shows all of it, no inner scroll). */
export const PRC_MAX_LINES = 100;
/** Blank lines in a row at most. */
export const PRC_MAX_BLANK = 2;
/** Spaces and tabs in a row at most. */
export const PRC_MAX_SPACES = 80;
/** UTF-16 units read at most (refused before any scan). */
const PRC_MAX_UNITS = 16_000;
/** Links and mentions listed at most (their count is the whole), each this long at most. */
const LISTED = 10, LISTED_CHARS = 200;

/**
 * Bot and ChatOps triggers a comment never carries, anywhere (code blocks too), any case: the security review's C1.
 * Changeable: a list, not a promise — a workflow that looks for its own word with `contains()` is not caught.
 */
export const PRC_BOT_TRIGGERS = {
  /** `@` names, matched as a beginning (`@claude` also catches `@claude-bot`, and an address like x@claude.ai). */
  mentions: ["@claude", "@copilot", "@codex", "@coderabbitai", "@gemini-code-assist", "@cursor", "@devin", "@sweep", "@dependabot", "@renovate", "@mergify", "@mergifyio",
    "@bors", "@github-actions", "@openhands", "@openhands-agent", "@sentry", "@greptileai", "@ellipsis-dev", "@sourcery-ai", "@korbit-ai", "@qodo-merge"],
  /**
   * Phrases (words apart by anything but a letter or digit), anywhere, inside a word too: bors, and the Jenkins GitHub
   * pull request builder, whose defaults (`.*ok\W+to\W+test.*`, ...) have no word boundary — "look to test" fires it
   * (Stage 3.7x; the false positives are the fail-closed cost, as `@claude` in an address).
   */
  phrases: ["bors r+", "bors r=", "bors try", "bors delegate", "ok to test", "test this please", "retest this please", "add to whitelist", "add to allowlist"],
  /** Words that start a line (after blanks or `>`): Terraform runners (Atlantis, Digger, Terrateam), Zuul, Prow, bors. */
  lineWords: ["atlantis", "digger", "terrateam", "recheck", "retest", "bors"],
};
const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&");
// every pattern below is linear (no nested quantifier; a negated class never crosses a line; `[ \t]`, never `\s`, at a
// line's start: any other space is refused first, PRC_INVISIBLE) and stateless (no `g` on any used with `.test()` /
// `.exec()`: they keep no lastIndex between calls; LINK's `g` is for matchAll only) — tests/timing.serial.test.ts
const MENTION_TRIGGER = new RegExp(PRC_BOT_TRIGGERS.mentions.map(escRe).join("|"), "i");
const PHRASE_TRIGGER = new RegExp(PRC_BOT_TRIGGERS.phrases.map((p) => p.split(" ").map(escRe).join("[\\W_]+")).join("|"), "i");
const LINE_TRIGGER = new RegExp(`^[ \\t>]*(?:${PRC_BOT_TRIGGERS.lineWords.map(escRe).join("|")})\\b`, "im");
/**
 * Characters nobody sees (src/memory.ts's set; `u`, no `g`), looked for once tabs and newlines are taken out, and every
 * space but U+0020 (Zs, Zl, Zp: a no-break or ideographic space looks like one in the owner's card, and a bot's
 * trim() or \s reads `\u00A0/deploy` as `/deploy`: the line-start checks below see blanks and tabs only).
 */
const PRC_INVISIBLE = new RegExp(`[${INVISIBLE_CHARS}\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000]`, "u");
/** Markup that renders as nothing: `<!--`, `<![CDATA[`, any `<!…`, `<?…`. */
const HIDDEN_MARKUP = /<[!?]/;
/**
 * The names HTML decodes with no `;` (the WHATWG list's legacy ones), decoded in text whatever follows (`&nbsp/deploy`,
 * `&shyy`): exact case, as HTML reads them.
 */
const LEGACY_NAMES = ["AElig", "AMP", "Aacute", "Acirc", "Agrave", "Aring", "Atilde", "Auml", "COPY", "Ccedil", "ETH", "Eacute", "Ecirc", "Egrave", "Euml", "GT",
  "Iacute", "Icirc", "Igrave", "Iuml", "LT", "Ntilde", "Oacute", "Ocirc", "Ograve", "Oslash", "Otilde", "Ouml", "QUOT", "REG", "THORN", "Uacute", "Ucirc", "Ugrave",
  "Uuml", "Yacute", "aacute", "acirc", "acute", "aelig", "agrave", "amp", "aring", "atilde", "auml", "brvbar", "ccedil", "cedil", "cent", "copy", "curren", "deg",
  "divide", "eacute", "ecirc", "egrave", "eth", "euml", "frac12", "frac14", "frac34", "gt", "iacute", "icirc", "iexcl", "igrave", "iquest", "iuml", "laquo", "lt",
  "macr", "micro", "middot", "nbsp", "not", "ntilde", "oacute", "ocirc", "ograve", "ordf", "ordm", "oslash", "otilde", "ouml", "para", "plusmn", "pound", "quot",
  "raquo", "reg", "sect", "shy", "sup1", "sup2", "sup3", "szlig", "thorn", "times", "uacute", "ucirc", "ugrave", "uml", "uuml", "yacute", "yen", "yuml"];
/**
 * An HTML character reference (`&#8203;`, `&#x202E;`, `&ZeroWidthSpace;`, `&#64;`): the rendered page (an HTML block
 * passes through raw, GitHub's sanitizer decodes it) turns it into a character this scan never saw (a hidden one, or
 * the `@` of a mention). Refused anywhere (code too), named or not: a numeric one with or without `;` (`&#64claude`,
 * `&#x40x`), a named one with `;`, and a legacy name with none (`&nbsp`, `&shy`, `&amp`: also `&region=` in an address
 * — fail closed, the cost the review of 3.5b accepted).
 */
const CHAR_REFERENCE = new RegExp(`&(?:#[0-9xX]|[A-Za-z][A-Za-z0-9]{1,31};|(?:${LEGACY_NAMES.join("|")}))`);
/** A line's container markers (block quote `>`, list `-` `+` `*` `1.` `1)`) and blanks, any indent (an indented code line too). */
const CONTAINER_PREFIX = /^(?:[ \t]*(?:>|[-+*]|\d{1,9}[.)])){0,10}[ \t]*/;
/** A line that starts like a command (`/deploy`, `  /x`, `> /x`), or a comment that starts `.word` / `/word`. */
const SLASH_LINE = /^[ \t>]*\/[A-Za-z]/m;
const FIRST_COMMAND = /^[ \t\n]*[./][A-Za-z]/;
/** Images in any form (camo fetches them for anyone who looks: the review's C2). */
const IMAGE_TAG = /<(?:img|picture|source|video|audio|image|object|embed|iframe|svg)\b/i;
const IMAGE_ATTR = /\b(?:src|srcset|poster|background)[ \t\n]*=/i;
/**
 * `@login` or `@org/team` as GitHub reads one, after anything but an ASCII letter or digit (an e-mail address is no
 * mention; `_@x_` renders as an emphasised `@x`, and `-@x`, `.@x`, `a/@x` are refused too: user decision 2).
 */
const MENTION = /(?:^|[^A-Za-z0-9])@([A-Za-z0-9][A-Za-z0-9-]{0,38}(?:\/[A-Za-z0-9][\w.-]{0,99})?)/;
/**
 * Links: http(s) with 0-2 slashes or backslashes (`http:evil.example/x` and `https:\\evil.example` leave github.com: a
 * special scheme other than the page's has no relative form, and a backslash is a slash there; Stage 3.7x), scheme-relative
 * `//host` or `\\host`, `www.host`, `mailto:`, `href=`. (No `\b` before the first: `see //host` has none.)
 */
const LINK = /(?:https?:[\\/]{0,2}|[\\/]{2})([^\s/?#<>"'`()[\]\\]{1,253})|\bwww\.([^\s/?#<>"'`()[\]\\]{1,253})|\bmailto:([^\s<>"'`()[\]\\;,]{1,200})|\bhref[ \t\n]*=[ \t\n]*["']?([^\s"'<>]{0,200})/gi;
/**
 * A Markdown backslash escape of ASCII punctuation (CommonMark: the backslash is dropped, in a link destination too:
 * `[x](http\:evil.example)` is `href="http:evil.example"`; Stage 3.7x review). commentWarnings scans the body with
 * these undone as well as as written (raw HTML keeps its backslashes). One character class: linear.
 */
const MD_ESCAPE = /\\([!-\/:-@[-`{-~])/g;
/** An href= value's host (LINK's first rule). */
const HREF_HOST = /^(?:https?:[\\/]{0,2}|[\\/]{2})([^\s/?#<>"'`()[\]\\]{1,253})/i;

/**
 * (Stage 11.8l, D590) The codes a comment's, a pull request title's or description's check answers (a value, not a
 * throw): the comment's prc_*, the title's pr_title_*, the description's pr_body_* (the comment's codes renamed).
 */
export const COMMENT_CHECK_ERRORS = {
  prc_too_long: {}, prc_empty: {}, prc_mention: {}, prc_hidden: {}, prc_secret: {}, prc_secret_like: {}, prc_bot_command: {}, prc_command: {},
  prc_image: {}, prc_mention_other: {},
  pr_title_bad: {}, pr_title_too_long: {}, pr_title_empty: {}, pr_title_hidden: {}, pr_title_secret: {}, pr_title_secret_like: {},
  pr_body_too_long: {}, pr_body_mention: {}, pr_body_hidden: {}, pr_body_secret: {}, pr_body_secret_like: {}, pr_body_bot_command: {},
  pr_body_command: {}, pr_body_image: {}, pr_body_mention_other: {},
} as const;
export type CommentCheckErrorCode = keyof typeof COMMENT_CHECK_ERRORS;
/** Why a comment cannot be posted: its code (prc_*), an English message for the model, params for the owner's page. */
export type CommentRefusal = { ok: false; code: CommentCheckErrorCode; message: string; params?: Record<string, string | number> };
export type CommentChecked = {
  ok: true;
  /** The body as it is posted (line ends made `\n`). */
  body: string;
  /** What the owner is shown before posting: the links' hosts and the mentions (at most 10 each, 200 characters, masked). */
  warnings: { links: string[]; mentions: string[] };
  /** How many there are in all (the lists are cut). */
  counts: { links: number; mentions: number };
};
const refusal = (code: CommentCheckErrorCode, message: string, params?: Record<string, string | number>): CommentRefusal => ({ ok: false, code, message, ...(params ? { params } : {}) });
const shown = (s: string, max = 60): string => maskClip(s, max, { tidy: (t) => t.replace(/[\p{Cc}\p{Cf}]/gu, "") });

/**
 * What a comment may say (Stage 3.5a, D115). Refuses, never rewrites (but `\r\n` / `\r` become `\n`). In order:
 * 1. prc_too_long {what: chars|lines|blank|spaces, max} (not text, or more than 16 000 UTF-16 units: chars, before any
 *    scan), then prc_empty (nothing but blanks: the "1-4000 code points" lower bound, a code of its own);
 * then commentBodyRefusal's 2-9; then the warnings (links, never refused).
 */
export function checkCommentBody(raw: unknown): CommentChecked | CommentRefusal {
  if (typeof raw !== "string" || raw.length > PRC_MAX_UNITS) return refusal("prc_too_long", `a comment is ${PRC_MAX_CHARS} characters at most`, { what: "chars", max: PRC_MAX_CHARS });
  const body = raw.replace(/\r\n?/g, "\n");
  if ([...body].length > PRC_MAX_CHARS) return refusal("prc_too_long", `a comment is ${PRC_MAX_CHARS} characters at most`, { what: "chars", max: PRC_MAX_CHARS });
  // (a final line end starts no line: a 100-line comment ending in "\n" is 100 lines)
  const lines = (body.endsWith("\n") ? body.slice(0, -1) : body).split("\n");
  if (lines.length > PRC_MAX_LINES) return refusal("prc_too_long", `a comment is ${PRC_MAX_LINES} lines at most`, { what: "lines", max: PRC_MAX_LINES });
  let blank = 0;
  for (const l of lines) {
    blank = /^[ \t]*$/.test(l) ? blank + 1 : 0;
    if (blank > PRC_MAX_BLANK) return refusal("prc_too_long", `a comment has at most ${PRC_MAX_BLANK} blank lines in a row`, { what: "blank", max: PRC_MAX_BLANK });
  }
  let run = 0;
  for (let i = 0; i < body.length; i++) {
    const c = body.charCodeAt(i);
    run = c === 32 || c === 9 ? run + 1 : 0;
    if (run > PRC_MAX_SPACES) return refusal("prc_too_long", `a comment has at most ${PRC_MAX_SPACES} spaces in a row`, { what: "spaces", max: PRC_MAX_SPACES });
  }
  if (!/[^ \t\n]/.test(body)) return refusal("prc_empty", "the comment is empty");
  const r = commentBodyRefusal(body);
  if (r) return r;
  return { ok: true, body, ...commentWarnings(body) };
}

/**
 * What the owner is warned about before posting (never refused): the links (http(s) with 0-2 slashes or backslashes, `//host` or `\\host`, `www.host`, `mailto:`,
 * `href=`: their hosts; in the body as Markdown renders it, its backslash escapes undone, and as written), at most 10
 * listed (once each, 200 characters, masked), all counted. Mentions are refused
 * (user decision 2), so their list stays empty. (Exported for the linearity test.)
 */
export function commentWarnings(body: string): Pick<CommentChecked, "warnings" | "counts"> {
  const links: string[] = [], seen = new Set<string>(), counted = new Set<string>(), tried = new Set<string>();
  let nLinks = 0;
  // the body as Markdown renders it (escapes undone: `http\:host`, `http:\/\/host`, `www\.host`), then as written for
  // what that loses (an HTML attribute's `\\host`): a link the second scan finds again is not counted twice
  const unescaped = body.replace(MD_ESCAPE, "$1");
  const scans = unescaped === body ? [body] : [unescaped, body];
  scans.forEach((text, i) => {
    for (const m of text.matchAll(LINK)) {
      // (an href= value that is an address: its host)
      const href = m[4] !== undefined ? HREF_HOST.exec(m[4])?.[1] : undefined;
      const what = m[1] !== undefined ? m[1].toLowerCase() : m[2] !== undefined ? `www.${m[2].toLowerCase()}` : m[3] !== undefined ? `mailto:${m[3]}` : href !== undefined ? href.toLowerCase() : `href=${m[4] ?? ""}`;
      if (i === 0) counted.add(what);
      else if (counted.has(what)) continue;
      nLinks++;
      // (each link masked once, while the list has room: a long body of one tiny link repeated costs no mask each)
      if (links.length < LISTED && !tried.has(what)) { tried.add(what); const item = shown(what, LISTED_CHARS); if (!seen.has(item)) { seen.add(item); links.push(item); } }
    }
  });
  return { warnings: { links, mentions: [] }, counts: { links: nLinks, mentions: 0 } };
}

/**
 * The scans of a comment's body (checkCommentBody's 2-9, out of it for the linearity test: no size cap here), the first
 * refusal or undefined:
 * 2. `@piayn` anywhere, any case: prc_mention (PR watch reads gh's own comments only when they name it: no loop).
 * 3. A character nobody sees (src/memory.ts INVISIBLE_CHARS, tabs and newlines aside; an unassigned one too — fail
 *    closed), or a space other than U+0020 (no-break, ideographic, line separator, …): prc_hidden {cp: "U+XXXX"}.
 * 4. Markup that does not render as written: `<!…`, `<?…`, an HTML character reference (`&#64;`, `&#64x`, `&amp;`, `&nbsp`), a link
 *    reference or footnote definition (`[//]: # (…)`, `[^1]: …`) after any quote or list marker or indent, its label
 *    on one line or more: prc_hidden.
 * 5. A secret (checkSecrets): prc_secret; anything the display mask would change: prc_secret_like.
 * 6. A bot or ChatOps trigger (PRC_BOT_TRIGGERS), anywhere, code blocks too, any case: prc_bot_command {trigger}.
 * 7. A line that starts `/word` (after blanks or `>`), or a comment that starts `.word` (after blanks and line ends): prc_command.
 * 8. An image in any form (`<img`, `<svg`, `![`, `src=`, `poster=`, …; any case): prc_image.
 * 9. A mention `@login` / `@org/team` anywhere, code too, after anything but an ASCII letter or digit (user decision 2:
 *    (B); an e-mail address is none):
 *    prc_mention_other {name}.
 */
/**
 * Whether a line holds a link reference or footnote definition (`[x]: …`, `[^1]: …`; they render as nothing, or only
 * when referenced): after any container markers and indent (a quote, a list item, its continuation; an indented code
 * line too: fail closed), a label with `]:`, or a label opened there that a later line of the paragraph ends with `]:`.
 * One pass, linear.
 */
function referenceDefinition(lines: readonly string[]): boolean {
  let open = false; // a label opened at a line's start that has not closed yet
  for (const line of lines) {
    if (!/[^ \t>]/.test(line)) { open = false; continue; }
    if (open) {
      if (line.includes("]:")) return true;
      if (line.includes("]")) open = false;
    }
    const rest = line.replace(CONTAINER_PREFIX, "");
    if (rest[0] !== "[") continue;
    // the label's end: the first `]` not escaped by `\` (a plain scan: a regex here backtracks a long line slowly)
    let end = -1;
    for (let i = 1; i < rest.length; i++) {
      const c = rest[i];
      if (c === "\\") i++;
      else if (c === "]") { end = i; break; }
    }
    if (end < 0) open = true;
    else if (rest[end + 1] === ":") return true;
  }
  return false;
}

export function commentBodyRefusal(body: string): CommentRefusal | undefined {
  if (/@piayn/i.test(body)) return refusal("prc_mention", "the comment must not mention @piayn: leave it out");
  const hidden = PRC_INVISIBLE.exec(body.replace(/[\t\n]/g, ""));
  if (hidden) {
    const cp = `U+${hidden[0].codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`;
    return refusal("prc_hidden", `the comment holds a character nobody sees or a space other than a plain one (${cp}): leave it out, or use a plain space`, { cp });
  }
  if (HIDDEN_MARKUP.test(body) || CHAR_REFERENCE.test(body) || referenceDefinition(body.split("\n"))) {
    return refusal("prc_hidden", "the comment holds markup that does not show as written (an HTML comment, <!…>, <?…?>, an HTML character reference such as &#64; or &amp;, or a link reference or footnote definition such as [x]: … or [^1]: …, in a list or quote too): leave it out; write characters as themselves and links inline as [text](address)");
  }
  const secret = checkSecrets(body);
  if (secret !== "ok") return refusal("prc_secret", "the comment holds a secret: leave it out");
  if (maskAll(body) !== body) return refusal("prc_secret_like", "the comment holds something shaped like a key or token: leave it out");
  const trigger = MENTION_TRIGGER.exec(body) ?? PHRASE_TRIGGER.exec(body) ?? LINE_TRIGGER.exec(body);
  if (trigger) {
    const t = shown(trigger[0].replace(/^[ \t>]+/, "").replace(/\s+/g, " ").toLowerCase(), 40);
    return refusal("prc_bot_command", `the comment holds "${t}", which bots or workflows act on as your command: leave it out (in code blocks too)`, { trigger: t });
  }
  if (SLASH_LINE.test(body) || FIRST_COMMAND.test(body)) return refusal("prc_command", "a line of the comment starts like a command (/word, or .word at its start): reword it");
  if (IMAGE_TAG.test(body) || body.includes("![") || IMAGE_ATTR.test(body)) return refusal("prc_image", "the comment holds an image (or an src=, poster= or background= attribute): comments are posted without images");
  const mention = MENTION.exec(body);
  if (mention) {
    const name = shown(mention[1]!);
    return refusal("prc_mention_other", `the comment mentions @${name}: write the name without @ (mentions are not posted, in code either)`, { name });
  }
  return undefined;
}

// ---- what a pull request may say (Stage 9.9f, D477; user decision 4 of 2026-12-06: the body as a PR comment)
/** A pull request's title in code points at most (one line). */
export const PR_TITLE_MAX = 256;
/** A pull request's body in code points and lines at most. */
export const PR_BODY_MAX_CHARS = 16_000;
export const PR_BODY_MAX_LINES = 400;
/** UTF-16 units read at most (refused before any scan). */
const PR_BODY_UNITS = 64_000, PR_TITLE_UNITS = 1024;

export type PrTitleChecked = { ok: true; title: string };
export type PrBodyChecked = { ok: true; body: string } & Pick<CommentChecked, "warnings" | "counts">;

/**
 * What a pull request's title may be: one line of 1-256 code points once its leading and trailing plain spaces are
 * dropped (the one change made: the payload must then be that title), no control character (a tab, a line break), no
 * character nobody sees or space other than U+0020 (pr_title_hidden {cp}), no secret or anything the display mask would
 * change. Codes pr_title_empty / pr_title_too_long {max} / pr_title_bad / pr_title_hidden {cp} / pr_title_secret /
 * pr_title_secret_like. (The title is the owner's, typed in the sheet; its first value may be the agent's commit subject.)
 */
export function checkPrTitle(raw: unknown): PrTitleChecked | CommentRefusal {
  if (typeof raw !== "string") return refusal("pr_title_bad", "the title must be text");
  if (raw.length > PR_TITLE_UNITS) return refusal("pr_title_too_long", `a pull request's title is ${PR_TITLE_MAX} characters at most`, { max: PR_TITLE_MAX });
  const title = raw.replace(/^ +| +$/g, "");
  if (!title) return refusal("pr_title_empty", "the title is empty");
  if (/\p{Cc}/u.test(title)) return refusal("pr_title_bad", "the title is one line without control characters (a tab, a line break)");
  const hidden = PRC_INVISIBLE.exec(title);
  if (hidden) {
    const cp = `U+${hidden[0].codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`;
    return refusal("pr_title_hidden", `the title holds a character nobody sees or a space other than a plain one (${cp})`, { cp });
  }
  if ([...title].length > PR_TITLE_MAX) return refusal("pr_title_too_long", `a pull request's title is ${PR_TITLE_MAX} characters at most`, { max: PR_TITLE_MAX });
  if (checkSecrets(title) !== "ok") return refusal("pr_title_secret", "the title holds a secret: leave it out");
  if (maskAll(title) !== title) return refusal("pr_title_secret_like", "the title holds something shaped like a key or token: leave it out");
  return { ok: true, title };
}

/**
 * What a pull request's body may say: empty (nothing but blanks reads as empty), or at most 16 000 code points and 400
 * lines with PR comment's rules for the rest (checkCommentBody's blank-line and space runs, then commentBodyRefusal: no
 * @piayn or other mention, no hidden character or markup, no secret, no bot trigger or slash line, no image), its codes
 * prc_<x> as pr_body_<x> with the same params. Line ends become `\n` (the one change). The links are warned.
 */
export function checkPrBody(raw: unknown): PrBodyChecked | CommentRefusal {
  const empty: PrBodyChecked = { ok: true, body: "", warnings: { links: [], mentions: [] }, counts: { links: 0, mentions: 0 } };
  if (raw === undefined) return empty;
  if (typeof raw !== "string" || raw.length > PR_BODY_UNITS) return refusal("pr_body_too_long", `a pull request's description is ${PR_BODY_MAX_CHARS} characters at most`, { what: "chars", max: PR_BODY_MAX_CHARS });
  const body = raw.replace(/\r\n?/g, "\n");
  if (!/[^ \t\n]/.test(body)) return empty;
  if ([...body].length > PR_BODY_MAX_CHARS) return refusal("pr_body_too_long", `a pull request's description is ${PR_BODY_MAX_CHARS} characters at most`, { what: "chars", max: PR_BODY_MAX_CHARS });
  const lines = (body.endsWith("\n") ? body.slice(0, -1) : body).split("\n");
  if (lines.length > PR_BODY_MAX_LINES) return refusal("pr_body_too_long", `a pull request's description is ${PR_BODY_MAX_LINES} lines at most`, { what: "lines", max: PR_BODY_MAX_LINES });
  let blank = 0;
  for (const l of lines) {
    blank = /^[ \t]*$/.test(l) ? blank + 1 : 0;
    if (blank > PRC_MAX_BLANK) return refusal("pr_body_too_long", `a pull request's description has at most ${PRC_MAX_BLANK} blank lines in a row`, { what: "blank", max: PRC_MAX_BLANK });
  }
  let run = 0;
  for (let i = 0; i < body.length; i++) {
    const c = body.charCodeAt(i);
    run = c === 32 || c === 9 ? run + 1 : 0;
    if (run > PRC_MAX_SPACES) return refusal("pr_body_too_long", `a pull request's description has at most ${PRC_MAX_SPACES} spaces in a row`, { what: "spaces", max: PRC_MAX_SPACES });
  }
  const r = commentBodyRefusal(body);
  if (r) return refusal(r.code.replace(/^prc_/, "pr_body_") as CommentCheckErrorCode, r.message.replace(/\bthe comment\b/g, "the description").replace(/\bcomments are posted\b/g, "pull requests are made"), r.params);
  return { ok: true, body, ...commentWarnings(body) };
}
