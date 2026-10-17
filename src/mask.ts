// maskSecrets copied from /workspace/archive/pi-pocket-wiki/wiki.ts (Secrets section), plus exact-value masking of
// secrets this server knows about (the CLIProxyAPI key, header env values, the login token).
//
// Two levels:
// - maskExec (execution path: tool-call arguments, user input given to the agent, tool results incl. read, every
//   message the model sees and pi-durable persists): ONLY exact secret values this server knows (API key, header env
//   values, registered secrets, the login token). No patterns and no heuristics: code and fixtures such as
//   `sk-folding-cube`, the jwt.io sample JWT, a test PEM key or `AKIAIOSFODNN7EXAMPLE` stay byte-identical, so
//   write/read/edit/bash round-trips work.
// - maskAll (display: UI/SSE view, logs, titles): exact values + vendor patterns (SECRET_PATTERNS) + the
//   assignment/Bearer/URL heuristics.
// Display level only. "(?<=\\[nrt])": also match right after a JSON/C escape such as "\n" (where \b fails), e.g. a
// file's content shown inside a JSON-encoded tool call.
export const SECRET_PATTERNS: RegExp[] = [
    /(?:\b|(?<=\\[nrt]))sk-ant-[A-Za-z0-9_-]{16,}/g,
    /(?:\b|(?<=\\[nrt]))sk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{20,}/g,
    /(?:\b|(?<=\\[nrt]))gh[pousr]_[A-Za-z0-9]{30,}/g,
    /(?:\b|(?<=\\[nrt]))github_pat_[A-Za-z0-9_]{30,}/g,
    /(?:\b|(?<=\\[nrt]))xox[abprs]-[A-Za-z0-9-]{10,}/g,
    /(?:\b|(?<=\\[nrt]))AKIA[0-9A-Z]{16}\b/g,
    /(?:\b|(?<=\\[nrt]))AIza[0-9A-Za-z_-]{30,}/g,
    /(?:\b|(?<=\\[nrt]))glpat-[A-Za-z0-9_-]{20,}/g,
    // A JWT only at the start of a base64url run: "\b" let every "eyJ" inside a long run (e.g. "eyJ-eyJ-…") rescan
    // the run to its end, O(n^2) (1 MiB took ~70 s).
    /(?:(?<![A-Za-z0-9_-])|(?<=\\[nrt]))eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
];
// PEM private-key blocks are masked by maskPem (a linear scan), not a regex: "BEGIN[\s\S]*?END" rescanned the rest
// of the text from every BEGIN when no END follows, O(n^2). Headers: `-----BEGIN … PRIVATE KEY-----` and PGP's
// `… PRIVATE KEY BLOCK-----`, any case. Certificates, public keys and PuTTY .ppk files are not matched.
const PEM_HDR = "-----%s [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----";
const PEM_BEGIN = new RegExp(PEM_HDR.replace("%s", "BEGIN"), "gi");
const PEM_END = new RegExp(PEM_HDR.replace("%s", "END"), "gi");
const IS_PEM_BODY = new Uint8Array(128); // base64 body characters (plus = padding)
for (const c of "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=") IS_PEM_BODY[c.charCodeAt(0)] = 1;
// PEM line model, shared by the downward scan (BEGIN with no END) and the upward scan (END with no BEGIN). Lines end
// in a real newline (optional \r), a JSON/C-escaped "\n" (optional "\r") or, for a key flattened onto one line, a
// space. Every line of a block carries the header line's prefix: indentation, a diff "+", or "+" then indentation.
type PemSep = "nl" | "esc" | "sp";
const PEM_META = /^(?:Proc-Type|DEK-Info|Version|Comment|Hash|Charset): [^\n\\]*/i; // RFC 1421/4880 armor headers
const PEM_FLAT_MIN = 40; // a space-separated flattened body: its first line must be at least this long (never prose)
/** The line starting at `s` is `pre` + base64 only: its content range and where the next line starts (-1: text end). */
function pemBodyLine(text: string, s: number, pre: string, sep: PemSep): { cs: number; ce: number; next: number } | undefined {
    if (pre && !text.startsWith(pre, s)) return undefined;
    const cs = s + pre.length;
    let k = cs;
    while (IS_PEM_BODY[text.charCodeAt(k)]) k++;
    if (k === cs) return undefined;
    if (k === text.length) return { cs, ce: k, next: -1 };
    const n = pemSepAt(text, k, sep);
    return n < 0 ? undefined : { cs, ce: k, next: n };
}
/** Index after a line separator starting at `k`, or -1. */
function pemSepAt(text: string, k: number, sep: PemSep): number {
    if (sep === "nl") return text[k] === "\n" ? k + 1 : text[k] === "\r" && text[k + 1] === "\n" ? k + 2 : -1;
    if (sep === "esc") return text.startsWith("\\n", k) ? k + 2 : text.startsWith("\\r\\n", k) ? k + 4 : -1;
    return text[k] === " " ? k + 1 : -1;
}
/** True when a line starts at `i` (text start, after a separator; for "esc" also right after the opening quote). */
function pemLineStart(text: string, i: number, sep: PemSep): boolean {
    if (i === 0) return true;
    if (sep === "nl") return text[i - 1] === "\n";
    if (sep === "esc") return (text[i - 1] === "n" && text[i - 2] === "\\") || text[i - 1] === '"';
    return text[i - 1] === " ";
}
/** The header line's prefix (indentation / diff "+") and separator style, or undefined when the header is mid-line. */
function pemHeaderLine(text: string, at: number, seps: PemSep[]): { pre: string; sep: PemSep } | undefined {
    let ws = at;
    while (ws > 0 && (text[ws - 1] === " " || text[ws - 1] === "\t")) ws--;
    const starts = ws > 0 && text[ws - 1] === "+" ? [ws - 1, ws] : [ws]; // with a diff "+" first
    for (const sep of seps) for (const l of starts) if (pemLineStart(text, l, sep)) return { pre: text.slice(l, at), sep };
    return undefined;
}
/**
 * End of an unclosed private-key block whose header ends at `he`: the header, armor lines (Proc-Type, DEK-Info, …), one
 * blank line, then consecutive base64 lines of one width (the last may be shorter). text.length when the block runs to
 * the end of the text (a truncated key: everything after the header may be key material).
 */
function pemOpenEnd(text: string, hs: number, he: number): number {
    if (he === text.length) return he;
    let sep: PemSep;
    let s = pemSepAt(text, he, "nl");
    if (s >= 0) sep = "nl";
    else if ((s = pemSepAt(text, he, "esc")) >= 0) sep = "esc";
    else if (text[he] === " ") {
        let k = he + 1;
        while (IS_PEM_BODY[text.charCodeAt(k)]) k++;
        if (k - he - 1 < PEM_FLAT_MIN && k !== text.length) return he; // prose after the header, not a flattened key
        sep = "sp"; s = he + 1;
    } else return he; // `-----BEGIN … PRIVATE KEY-----` mentioned in prose: only the header
    const pre = sep === "sp" ? "" : pemHeaderLine(text, hs, [sep])?.pre ?? "";
    let end = he;
    if (sep !== "sp") {
        for (;;) { // armor header lines
            if (s >= text.length || (s + pre.length >= text.length && pre.startsWith(text.slice(s)))) return text.length;
            const m = text.startsWith(pre, s) ? PEM_META.exec(text.slice(s + pre.length, s + pre.length + 200)) : null;
            if (!m) break;
            const e = s + pre.length + m[0].length;
            if (e === text.length) return text.length;
            const n = pemSepAt(text, e, sep);
            if (n < 0) break;
            end = e; s = n;
        }
        const blank = pemSepAt(text, s, sep); // one empty line (PGP, or after DEK-Info)
        if (blank >= 0) s = blank;
    }
    let width: number | undefined;
    for (;;) {
        if (s >= text.length || (s + pre.length >= text.length && pre.startsWith(text.slice(s)))) return text.length;
        const l = pemBodyLine(text, s, pre, sep);
        if (!l) return end;
        if (l.next < 0) return text.length; // the body runs to the end: a truncated key
        const len = l.ce - l.cs;
        if (width === undefined) width = len;
        else if (len > width) return end;
        end = l.ce;
        if (len < width) return end; // the shorter last line
        s = l.next;
    }
}
/**
 * Start of the masked range for an END with no BEGIN at `at`: the base64 lines directly above it (same prefix, one
 * width; the bottom one may be shorter), never before `min` (text already emitted). `at` itself when there are none.
 */
function pemOrphanStart(text: string, at: number, min: number): number {
    const h = pemHeaderLine(text, at, ["nl", "esc"]);
    if (!h) return at; // END mid-line: only the header
    const { pre, sep } = h;
    let from = at, cur = at - pre.length; // start of the current line (prefix included)
    let bottom: number | undefined, width: number | undefined;
    for (;;) {
        // the separator before `cur`, and the content end of the line above it
        let end: number;
        if (sep === "nl") { if (cur < 1 || text[cur - 1] !== "\n") break; end = cur - 1; if (text[end - 1] === "\r") end--; }
        else { if (cur < 2 || !text.startsWith("\\n", cur - 2)) break; end = cur - 2; if (text.startsWith("\\r", end - 2)) end -= 2; }
        let k = end;
        while (k > min && IS_PEM_BODY[text.charCodeAt(k - 1)]) k--;
        if (k === end) break; // an empty or non-base64 line ends the body
        // the run may include a diff "+" prefix or the "n" of an escaped "\n": find the real line start
        let ls = -1;
        for (const l of [k - pre.length, k, k + 1]) {
            if (l >= min && l + pre.length < end && text.startsWith(pre, l) && pemLineStart(text, l, sep)) { ls = l; break; }
        }
        if (ls < 0) break; // other characters before the base64 on that line
        // PEM bodies are fixed-width lines (usually 64) and only the last one is shorter: lines above the bottom one
        // must all have one width, at least the bottom line's (so `intro` above is not taken)
        const len = end - ls - pre.length;
        if (bottom === undefined) bottom = len;
        else if (width === undefined) { if (len < bottom) break; width = len; }
        else if (len !== width) break;
        from = ls + pre.length;
        cur = ls;
    }
    return from;
}
/**
 * Private-key material replaced by `rep` (display level). Linear. A BEGIN with its END: the whole block. A BEGIN with
 * no END after it: the header, armor lines and the consecutive base64 lines below it (pemOpenEnd); to the end of the
 * text only when the body runs to the end (a cut key). An END with no BEGIN before it: the END and the base64 lines
 * right above it (pemOrphanStart). Lines may be indented, diff "+"-prefixed or JSON-escaped ("\n").
 */
export function maskPem(text: string, rep: () => string = () => "[REDACTED]"): string {
    if (!/-----(?:BEGIN|END) /i.test(text)) return text;
    let out = "", pos = 0;
    // next match at or after `pos` for each regex, cached until passed (no rescans: linear even with many headers)
    let nb: RegExpExecArray | null | undefined, ne: RegExpExecArray | null | undefined;
    const next = (re: RegExp, cur: RegExpExecArray | null | undefined) => {
        if (cur === null || (cur && cur.index >= pos)) return cur;
        re.lastIndex = pos;
        return re.exec(text);
    };
    for (;;) {
        nb = next(PEM_BEGIN, nb);
        ne = next(PEM_END, ne);
        if (ne && (!nb || ne.index < nb.index)) {
            out += text.slice(pos, pemOrphanStart(text, ne.index, pos)) + rep();
            pos = ne.index + ne[0].length;
            continue;
        }
        if (!nb) break;
        if (ne === null) { // no END anywhere after: an unclosed block
            const end = pemOpenEnd(text, nb.index, nb.index + nb[0].length);
            out += text.slice(pos, nb.index) + rep();
            pos = end;
            if (pos >= text.length) break;
            continue;
        }
        PEM_END.lastIndex = nb.index + nb[0].length;
        const e = PEM_END.exec(text);
        out += text.slice(pos, nb.index) + rep();
        if (!e) { // no END after this BEGIN (the cached END was before it): unclosed
            pos = pemOpenEnd(text, nb.index, nb.index + nb[0].length);
            ne = null;
            if (pos >= text.length) break;
            continue;
        }
        pos = e.index + e[0].length;
        ne = e; // consumed; the next lookup starts past it
    }
    return pos === 0 && out === "" ? text : out + text.slice(pos);
}
// key = value / key: value / "key": "value". Which names count is up to secretName: whole words only.
// The value never includes brackets, parentheses, colons, "=" or "$", so code punctuation is never swallowed.
// Linear: a match starts only at the start of a name run (lookbehind), so no position inside a long run rescans it.
// Leading non-letters of the run (`--password=`, `9x_token:`) are kept as a prefix group and never part of the name.
const ASSIGNMENT = /(?<![A-Za-z0-9_.-])([0-9_.-]*)([A-Za-z][A-Za-z0-9_.-]*)(["']?\s*[:=]\s*["']?)([^\s"'`,;()[\]{}<>=:$][^\s"'`,;()[\]{}<>]{5,})/g;
/** A code expression rather than a literal: a (dotted) identifier without digits, e.g. `default_password`, `form.password.value`. */
const IDENTIFIER_EXPR = /^[A-Za-z_][A-Za-z_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/;
/** Words that make a name a secret on their own (`GITHUB_TOKEN`, `client_secret`, `authorization`). */
const SECRET_WORDS = new Set(["apikey", "secret", "token", "password", "passwd", "pwd", "authorization", "credential", "credentials"]);
/** Pairs of words that do (`api_key`, `apiKey`, `access-key`, `private_key`). */
const SECRET_PAIRS = new Set(["api key", "access key", "private key", "secret key", "auth key"]);

/**
 * True when a name says it holds a secret, by whole words split at `_`, `.`, `-`, and camelCase: `OPENAI_API_KEY`,
 * `auth_token`, `apiKey`. Not `author`, `max_tokens`, `contextTokens`, or `oauth_provider`.
 */
export function secretName(name: string): boolean {
    const words = name
        .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
        .toLowerCase()
        .split(/[_.-]+/)
        .filter((w) => w !== "");

    return words.some((w, i) => SECRET_WORDS.has(w) || (i > 0 && SECRET_PAIRS.has(`${words[i - 1] as string} ${w}`)));
}
const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{12,}/g;
/** `scheme://user:password@host`: the password part. */
const URL_USERINFO = /(\b[a-z][a-z0-9+.-]{0,31}:\/\/[^\s:/@]+:)[^\s@/]+@/gi;
const URL_SECRET = /([?&](?:token|key|api_key|apikey|access_token|secret|password)=)[^&\s#"']+/gi;
/** Every display-level regex by name (regression benchmarks: each must stay linear on worst-case input). */
export const DISPLAY_REGEXES: Record<string, RegExp> = {
    ...Object.fromEntries(SECRET_PATTERNS.map((r, i) => [["sk-ant", "sk", "gh", "github_pat", "xox", "AKIA", "AIza", "glpat", "JWT"][i] ?? `pattern${i}`, r])),
    BEARER, URL_USERINFO, URL_SECRET, ASSIGNMENT,
};

/** The text with anything that looks like a key, token, or password replaced by [REDACTED]. */
export function maskSecrets(text: string): { text: string; count: number } {
    let count = 0;
    let out = text;

    for (const pattern of SECRET_PATTERNS) {
        out = out.replace(pattern, () => {
            count++;
            return "[REDACTED]";
        });
    }
    out = maskPem(out, () => { count++; return "[REDACTED]"; });

    out = out.replace(BEARER, (_m, kind: string) => {
        count++;
        return `${kind} [REDACTED]`;
    });
    out = out.replace(URL_USERINFO, (_m, head: string) => {
        count++;
        return `${head}[REDACTED]@`;
    });
    out = out.replace(URL_SECRET, (_m, head: string) => {
        count++;
        return `${head}[REDACTED]`;
    });
    out = out.replace(ASSIGNMENT, (whole, lead: string, name: string, glue: string, value: string, offset: number, all: string) => {
        const next = all[offset + whole.length] ?? "";
        if (
            !secretName(name) ||
            next === "(" || next === "." || // a call or member access: `loadKey()`, `obj.method`
            IDENTIFIER_EXPR.test(value) ||
            /^(OLD)?PWD$/.test(name) || // the shell's working-directory variables, not passwords
            value.startsWith("[REDACTED]") ||
            /^(Bearer|Basic)$/i.test(value) ||
            /^\$\{?[A-Za-z0-9_]+\}?$/.test(value) ||
            /^[\d_.,]+$/.test(value) ||
            /^[a-z][a-z0-9+.-]*:\/\//i.test(value)
        ) {
            return whole;
        }

        count++;
        return `${lead}${name}${glue}[REDACTED]`;
    });

    return { text: out, count };
}

const known = new Set<string>();
/** Shorter values are not masked or refused (too many accidental matches in ordinary text); startup warns instead. */
export const MIN_SECRET_LENGTH = 16;
const shortLabels: string[] = [];
/**
 * Register an exact secret value (never logged) so it is masked/refused wherever it appears. Returns false for a
 * value shorter than MIN_SECRET_LENGTH; its label (never the value) is kept for takeShortSecretWarnings().
 */
export function registerSecret(value: string | undefined, label = "a secret value"): boolean {
    if (!value) return false;
    if (value.length < MIN_SECRET_LENGTH) { if (!shortLabels.includes(label)) shortLabels.push(label); return false; }
    known.add(value);
    return true;
}
/** Labels (never values) of registered secrets that were too short to be masked; cleared when read. */
export function takeShortSecretWarnings(): string[] {
    return shortLabels.splice(0);
}

/** True if any string anywhere inside a JSON-like value contains an exact registered secret (no JSON escaping issues). */
export function containsKnownSecretDeep(value: unknown): boolean {
    if (typeof value === "string") return containsKnownSecret(value);
    if (Array.isArray(value)) return value.some((v) => containsKnownSecretDeep(v));
    if (value && typeof value === "object" && !(value instanceof Uint8Array)) return Object.values(value).some((v) => containsKnownSecretDeep(v));
    return false;
}

// The login token is never held in plaintext by the server (only its sha256 in auth.json). Every base64url run of at
// least 43 characters is scanned with a 43-character sliding window and each window is sha256-compared with the stored
// hash, so the token is found even when glued to other base64url characters ("abc<token>def"). Only an exact hash
// match masks: no false positives are possible. A token found this way is then also kept as an exact known value (in
// memory only, like a token seen in a login), so later occurrences are masked by exact match, at any length.
// Cost bound: the token is 32 random bytes = 256 bits in 43 characters (258 bits), so its last character carries 4 bits
// and its two low bits are 0: only 16 of the 64 characters can end a token (A E I M Q U Y c g k o s w 0 4 8); other
// windows are skipped without hashing. At most TOKEN_SCAN_BUDGET windows are hashed per call (runs of any length are
// scanned). FAIL CLOSED: when the budget runs out, every base64url run of 43+ characters from the run where it ran out
// onward is replaced by "[UNSCANNED]" (display and storage alike), containsKnownSecret() answers true (tool calls are
// refused), and user input that cannot be fully scanned is rejected (scanExhausted(); agent.ts). Exhaustion is logged
// with lengths only.
export const TOKEN_LENGTH = 43;
export const TOKEN_SCAN_BUDGET = 1_500_000;
export const UNSCANNED = "[UNSCANNED]";
const B64_RUN = /[A-Za-z0-9_-]{43,}/g;
const B64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const IS_B64 = new Uint8Array(128);
for (let i = 0; i < 64; i++) IS_B64[B64_ALPHABET.charCodeAt(i)] = 1;
const CAN_END = new Uint8Array(128);
for (let i = 0; i < 64; i += 4) CAN_END[B64_ALPHABET.charCodeAt(i)] = 1;
let tokenHash: (() => Uint8Array | undefined) | undefined;
/** Source of the current login-token sha256 (consulted once per masking call; auth.ts rate-limits its file check). */
export function setTokenHashSource(fn: (() => Uint8Array | undefined) | undefined): void {
    tokenHash = fn;
}
let maskLog: ((line: string) => void) | undefined;
let lastExhaustLog = 0, suppressed = 0;
/** Where budget-exhaustion notices go (server.log). Lengths only, never content; at most one line per second. */
export function setMaskLog(fn: ((line: string) => void) | undefined): void {
    maskLog = fn;
}
function logExhausted(textLength: number, unscannedFrom: number) {
    const now = Date.now();
    if (now - lastExhaustLog < 1000) { suppressed++; return; }
    lastExhaustLog = now;
    maskLog?.(`token scan budget (${TOKEN_SCAN_BUDGET} hashes) exhausted on a ${textLength}-char text at offset ${unscannedFrom}; the rest is treated as unscanned (fail closed)${suppressed ? `; ${suppressed} more since the last notice` : ""}`);
    suppressed = 0;
}
const sameBytes = (a: Uint8Array, b: Uint8Array) => {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
};
/** Result of one bounded scan: token ranges, and where scanning stopped (-1: the whole text was scanned). */
export type TokenScan = { found: Array<[number, number]>; unscannedFrom: number };
/** Sliding sha256 window over every base64url run of 43+ characters, bounded by TOKEN_SCAN_BUDGET hashes. */
export function scanLoginTokens(text: string): TokenScan {
    if (text.length < TOKEN_LENGTH) return { found: [], unscannedFrom: -1 }; // before touching the hash source
    let h: Uint8Array | undefined;
    try { h = tokenHash?.(); } catch { h = undefined; }
    if (!h) return { found: [], unscannedFrom: -1 };
    const found: Array<[number, number]> = [];
    let budget = TOKEN_SCAN_BUDGET;
    for (const m of text.matchAll(B64_RUN)) {
        const run = m[0];
        for (let k = 0; k + TOKEN_LENGTH <= run.length;) {
            if (CAN_END[run.charCodeAt(k + TOKEN_LENGTH - 1)]) {
                if (budget-- <= 0) return { found, unscannedFrom: m.index! + k };
                if (sameBytes(Bun.SHA256.hash(run.slice(k, k + TOKEN_LENGTH)) as Uint8Array, h)) {
                    found.push([m.index! + k, m.index! + k + TOKEN_LENGTH]);
                    k += TOKEN_LENGTH;
                    continue;
                }
            }
            k++;
        }
    }
    return { found, unscannedFrom: -1 };
}
/** Token ranges only (tests, callers that do their own fail-closed handling). */
export function findLoginTokens(text: string): Array<[number, number]> {
    return scanLoginTokens(text).found;
}
/** True when the token scan cannot cover this whole text within the budget (callers reject such input). */
export function scanExhausted(text: string): boolean {
    return scanLoginTokens(text).unscannedFrom >= 0;
}

const maskKnown = (text: string) => {
    let out = text;
    for (const s of known) if (out.includes(s)) out = out.split(s).join("[REDACTED]");
    if (!tokenHash || out.length < TOKEN_LENGTH) return out;
    const { found, unscannedFrom } = scanLoginTokens(out);
    for (const [a, b] of found) known.add(out.slice(a, b)); // memory only: from now on an exact known value
    let tail = "";
    let ranges = found;
    if (unscannedFrom >= 0) {
        logExhausted(out.length, unscannedFrom);
        // the run where the budget ran out, and every later run of 43+ base64url characters, is not shown/stored
        let from = unscannedFrom;
        while (from > 0 && IS_B64[out.charCodeAt(from - 1)]) from--;
        tail = out.slice(from).replace(B64_RUN, UNSCANNED);
        out = out.slice(0, from);
        ranges = found.filter(([, b]) => b <= from);
    }
    for (let i = ranges.length - 1; i >= 0; i--) {
        const [a, b] = ranges[i]!;
        out = out.slice(0, a) + "[REDACTED]" + out.slice(b);
    }
    return out + tail;
};

/** True if the text contains an exact registered secret value or the login token (by hash); true if not scannable. */
export function containsKnownSecret(text: string): boolean {
    for (const s of known) if (text.includes(s)) return true;
    if (!tokenHash || text.length < TOKEN_LENGTH) return false;
    const { found, unscannedFrom } = scanLoginTokens(text);
    if (unscannedFrom >= 0) { logExhausted(text.length, unscannedFrom); return true; } // fail closed: refuse
    return found.length > 0;
}

/** Longest registered exact value (streaming hold-back must keep at least that much minus one). */
export function longestKnownSecret(): number {
    let n = 0;
    for (const s of known) if (s.length > n) n = s.length;
    return n;
}

/** Execution level: exact known secret values only (no patterns, no heuristics). */
export function maskExec(text: string): string {
    return maskKnown(text);
}

/** Display masking processes at most this many characters of one string; the rest is cut (shown as a note). */
export const DISPLAY_MAX_CHARS = 1024 * 1024;
/**
 * Display level (UI, logs): exact known secret values first, then every pattern and heuristic. Strings longer than
 * DISPLAY_MAX_CHARS are cut first (pattern masking of 10 MiB took ~3 s of blocking CPU); the cut point is moved back
 * to before a base64url run it would split, so no token prefix is shown.
 */
export function maskAll(text: string): string {
    if (text.length > DISPLAY_MAX_CHARS) {
        const cut = safeSplit(text, DISPLAY_MAX_CHARS);
        return `${maskSecrets(maskKnown(text.slice(0, cut))).text}\n[... ${text.length - cut} more characters not shown]`;
    }
    return maskSecrets(maskKnown(text)).text;
}

/**
 * A cut point at or before `cut` that splits neither a base64url run (a possible token) nor an occurrence of a known
 * secret (which may contain `.`, `/`, `+`, … and so not be inside one run). Repeats until both hold.
 */
function safeSplit(text: string, cut: number): number {
    for (let prev = -1; cut !== prev && cut > 0;) {
        prev = cut;
        while (cut > 0 && IS_B64[text.charCodeAt(cut - 1)] && IS_B64[text.charCodeAt(cut)]) cut--;
        for (const sec of known) {
            for (let i = text.indexOf(sec, Math.max(0, cut - sec.length + 1)); i >= 0 && i < cut; i = text.indexOf(sec, i + 1)) {
                if (i + sec.length > cut) { cut = i; break; }
            }
        }
    }
    return Math.max(0, cut);
}

/**
 * For a text cut at a size limit (the read tool's truncation): a base64url run ending exactly at the cut may be the
 * prefix of a token whose rest was cut off, which no hash can recognize. Its last (up to) 42 characters are masked.
 */
export function maskCutTail(text: string): string {
    return cutTail(text).text;
}
/**
 * maskCutTail, also reporting how many characters at the end were replaced. Besides the token rule (the trailing
 * base64url run keeps all but its last 42 characters), a tail that equals the start of a known secret (any characters)
 * is replaced too; whichever reaches further back wins. Expects exec-masked text (whole known secrets already
 * replaced), as agent.ts passes it.
 */
export function cutTail(text: string): { text: string; removed: string } {
    let i = text.length;
    while (i > 0 && IS_B64[text.charCodeAt(i - 1)]) i--;
    let from = text.length;
    if (text.length - i > 0) from = i + Math.max(0, text.length - i - (TOKEN_LENGTH - 1)); // a full token was already checked
    for (const sec of known) {
        for (let k = Math.min(sec.length - 1, text.length); k > 0 && text.length - k < from; k--) {
            if (text.endsWith(sec.slice(0, k))) { from = text.length - k; break; }
        }
    }
    if (from === text.length) return { text, removed: "" };
    return { text: `${text.slice(0, from)}[CUT-REDACTED]`, removed: text.slice(from) };
}

const deep = (fn: (s: string) => string) => function walk<T>(value: T): T {
    if (typeof value === "string") return fn(value) as T;
    if (value instanceof Uint8Array) return value;
    if (Array.isArray(value)) return value.map((v) => walk(v)) as T;
    if (value && typeof value === "object") {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(value)) out[k] = walk(v);
        return out as T;
    }
    return value;
};
/** Deep display-level masking of every string inside a JSON-like value. */
export const maskDeep: <T>(value: T) => T = deep(maskAll);
/** Deep execution-level masking. */
export const maskExecDeep: <T>(value: T) => T = deep(maskExec);

export const HOLD_BACK = 128;
/**
 * The part of a growing text that is safe to show while it streams: everything up to the last whitespace at least
 * max(HOLD_BACK, longest known secret - 1) characters before the end and outside every known-secret occurrence (see
 * safeCut), masked.
 */
export function maskedStreamingPrefix(text: string, mask: (s: string) => string = maskExec): string {
    const cut = safeCut(text, new PemHold());
    return cut <= 0 ? "" : mask(text.slice(0, cut));
}

/**
 * maskedStreamingPrefix for one growing text (a streamed text/thinking block), incremental: the part already released
 * is cached and only the newly safe part is masked, so a long stream costs O(n) masking instead of O(n^2). Cuts are at
 * whitespace, never inside a known secret (even one containing whitespace) or an open PEM block, so masking piece by
 * piece gives the same result. If the text does not extend the cached prefix, it starts over.
 */
export class StreamingPrefix {
    private src = ""; // the raw prefix already masked (ends at a safe cut)
    private out = "";
    private pem = new PemHold();
    constructor(private mask: (s: string) => string = maskExec) {}
    get(text: string): string {
        // Streamed blocks only grow; if this text does not extend the cached prefix (full comparison), start over.
        if (this.src && !text.startsWith(this.src)) this.reset();
        let cut = safeCut(text, this.pem);
        if (cut < this.src.length) { this.reset(); cut = safeCut(text, this.pem); } // the safe point moved back: recompute
        if (cut > this.src.length) {
            this.out += this.mask(text.slice(this.src.length, cut));
            this.src = text.slice(0, cut);
        }
        return this.out;
    }
    private reset() { this.src = ""; this.out = ""; this.pem = new PemHold(); }
}

/**
 * Incremental open-PEM search for one growing text (safeCut): only text not searched before is searched again (plus a
 * short overlap for a header that was still arriving), so holding back an open block costs O(n) over a whole stream,
 * not O(n) per chunk (a 66 KB stream in 16-byte chunks took 324 ms). `open` is the first private-key BEGIN (any case)
 * after the last END: the start of a block that is still open.
 */
export class PemHold {
    lastEnd = 0;   // end of the last END header found (0: none)
    endTo = 0;     // END searched up to here
    open = -1;     // first BEGIN after lastEnd, -1: none
    beginTo = 0;   // BEGIN searched (from lastEnd) up to here
    /** The text lost its first n characters (StreamMasker released them). */
    shift(n: number) {
        this.lastEnd = Math.max(0, this.lastEnd - n);
        this.endTo = Math.max(0, this.endTo - n);
        this.beginTo = Math.max(0, this.beginTo - n);
        if (this.open >= 0) { this.open -= n; if (this.open < 0) { this.open = -1; this.beginTo = 0; } }
    }
    /** Start of the open block in `text`, or -1. */
    find(text: string): number {
        const OVER = 256; // a header still arriving at the end of the last search is found next time
        PEM_END.lastIndex = Math.max(this.lastEnd, this.endTo - OVER);
        for (let m; (m = PEM_END.exec(text));) {
            const e = m.index + m[0].length;
            if (e > this.lastEnd) { this.lastEnd = e; this.open = -1; this.beginTo = e; }
        }
        this.endTo = text.length;
        if (this.open < 0) {
            PEM_BEGIN.lastIndex = Math.max(this.lastEnd, this.beginTo - OVER);
            const m = PEM_BEGIN.exec(text);
            if (m) this.open = m.index;
            this.beginTo = text.length;
        }
        return this.open;
    }
}

/**
 * Length of the prefix that can be masked and released now: up to the last whitespace at least
 * max(HOLD_BACK, longest known secret - 1) characters before the end, never inside an occurrence of a known secret
 * (which may itself contain whitespace: a `Bearer …` header value, a passphrase), and never past the start of an
 * unterminated PEM private-key block (which spans lines).
 * Why that is enough: with that hold-back, any secret starting before the cut is already complete in `text`, so a
 * straddling occurrence is found by search and the cut moves before it; nothing released can end in a secret's prefix.
 */
function safeCut(text: string, pem: PemHold): number {
    const limit = text.length - Math.max(HOLD_BACK, longestKnownSecret() - 1);
    if (limit <= 0) return 0;
    const wsBefore = (i: number) => Math.max(text.lastIndexOf(" ", i), text.lastIndexOf("\n", i), text.lastIndexOf("\t", i)) + 1;
    let cut = wsBefore(limit);
    for (let prev = -1; cut > 0 && cut !== prev;) {
        prev = cut;
        for (const sec of known) {
            for (let i = text.indexOf(sec, Math.max(0, cut - sec.length + 1)); i >= 0 && i < cut; i = text.indexOf(sec, i + 1)) {
                if (i + sec.length > cut) { cut = wsBefore(i - 1); break; } // back to whitespace before the secret
            }
        }
    }
    if (cut <= 0) return 0;
    const open = pem.find(text); // a private-key block with no END yet (any case): never released past its start
    if (open >= 0 && open < cut) cut = open;
    return cut;
}

/** Masks streamed chunks: holds back the unsafe tail until more text arrives or flush() is called. */
export class StreamMasker {
    private pending = "";
    private pem = new PemHold();
    constructor(private emit: (text: string) => void, private mask: (s: string) => string = maskExec) {}
    push(chunk: string) {
        this.pending += chunk;
        const cut = safeCut(this.pending, this.pem);
        if (cut <= 0) {
            if (this.pending.length > 64 * 1024) this.forcedFlush(); // no whitespace for 64 KB: release a safe part
            return;
        }
        this.release(cut);
    }
    flush() {
        if (this.pending) { const out = this.pending; this.pending = ""; this.pem = new PemHold(); this.emit(this.mask(out)); }
    }
    private release(cut: number) {
        const out = this.pending.slice(0, cut);
        this.pending = this.pending.slice(cut);
        this.pem.shift(cut);
        this.emit(this.mask(out));
    }
    /**
     * 64 KB without whitespace: release everything except a tail that could still be the start of a secret. The tail
     * kept is at least max(42, longest known secret - 1) characters; the cut prefers the start of a trailing base64url
     * run (kept whole when it is not longer than 1 KB) and is moved back before any token or known secret that would
     * straddle it, so nothing emitted can be a secret prefix.
     */
    private forcedFlush() {
        const p = this.pending;
        const hold = Math.max(TOKEN_LENGTH - 1, longestKnownSecret() - 1);
        let cut = p.length - hold;
        let runStart = p.length;
        while (runStart > 0 && IS_B64[p.charCodeAt(runStart - 1)]) runStart--;
        if (runStart <= cut && cut - runStart <= 1024) cut = runStart;
        // Moving the cut back for one secret can make another one straddle it: repeat until stable. A token straddling
        // the cut lies within TOKEN_LENGTH - 1 characters on either side of it, so only that window is scanned here
        // (scanning all of `p` hashed the whole text twice: here and again in mask() below, the scan that masks).
        for (let prev = -1; cut !== prev && cut > 0;) {
            prev = cut;
            const lo = Math.max(0, cut - TOKEN_LENGTH + 1);
            for (const [a, b] of findLoginTokens(p.slice(lo, cut + TOKEN_LENGTH - 1))) if (lo + a < cut && lo + b > cut) { cut = lo + a; break; }
            for (const sec of known) {
                for (let i = p.indexOf(sec, Math.max(0, cut - sec.length + 1)); i >= 0 && i < cut; i = p.indexOf(sec, i + 1)) {
                    if (i + sec.length > cut) { cut = i; break; }
                }
            }
        }
        if (cut <= 0) return;
        this.release(cut);
    }
}
