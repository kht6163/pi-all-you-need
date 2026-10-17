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
    /(?:\b|(?<=\\[nrt]))eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
    /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
];
// key = value / key: value / "key": "value". Which names count is up to secretName: whole words only.
// The value never includes brackets, parentheses, colons, "=" or "$", so code punctuation is never swallowed.
// The name is capped at 128 characters: an unbounded name made this quadratic on long separator-free runs
// (every word boundary inside the run rescanned it to the end).
const ASSIGNMENT = /\b([A-Za-z][A-Za-z0-9_.-]{0,127})(["']?\s*[:=]\s*["']?)([^\s"'`,;()[\]{}<>=:$][^\s"'`,;()[\]{}<>]{5,})/g;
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
    out = out.replace(ASSIGNMENT, (whole, name: string, glue: string, value: string, offset: number, all: string) => {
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
        return `${name}${glue}[REDACTED]`;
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
        let cut = DISPLAY_MAX_CHARS;
        while (cut > 0 && IS_B64[text.charCodeAt(cut - 1)] && IS_B64[text.charCodeAt(cut)]) cut--;
        return `${maskSecrets(maskKnown(text.slice(0, cut))).text}\n[... ${text.length - cut} more characters not shown]`;
    }
    return maskSecrets(maskKnown(text)).text;
}

/**
 * For a text cut at a size limit (the read tool's truncation): a base64url run ending exactly at the cut may be the
 * prefix of a token whose rest was cut off, which no hash can recognize. Its last (up to) 42 characters are masked.
 */
export function maskCutTail(text: string): string {
    let i = text.length;
    while (i > 0 && IS_B64[text.charCodeAt(i - 1)]) i--;
    const run = text.length - i;
    if (run === 0) return text;
    const keep = Math.max(0, run - (TOKEN_LENGTH - 1)); // a full token in the run was already checked by the scan
    return `${text.slice(0, i + keep)}[CUT-REDACTED]`;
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
 * HOLD_BACK characters before the end (secrets do not contain whitespace, so no secret straddles the cut), masked.
 */
export function maskedStreamingPrefix(text: string, mask: (s: string) => string = maskExec): string {
    const cut = safeCut(text);
    return cut <= 0 ? "" : mask(text.slice(0, cut));
}

/**
 * Length of the prefix that can be masked and released now: up to the last whitespace at least HOLD_BACK characters
 * before the end, and never past the start of an unterminated PEM private-key block (which spans lines).
 */
function safeCut(text: string): number {
    const limit = text.length - HOLD_BACK;
    if (limit <= 0) return 0;
    let cut = Math.max(text.lastIndexOf(" ", limit), text.lastIndexOf("\n", limit), text.lastIndexOf("\t", limit)) + 1;
    const begin = text.lastIndexOf("-----BEGIN", cut);
    if (begin >= 0 && !/-----END [A-Z ]*PRIVATE KEY-----/.test(text.slice(begin))) cut = Math.min(cut, begin);
    return cut;
}

/** Masks streamed chunks: holds back the unsafe tail until more text arrives or flush() is called. */
export class StreamMasker {
    private pending = "";
    constructor(private emit: (text: string) => void, private mask: (s: string) => string = maskExec) {}
    push(chunk: string) {
        this.pending += chunk;
        const cut = safeCut(this.pending);
        if (cut <= 0) {
            if (this.pending.length > 64 * 1024) this.forcedFlush(); // no whitespace for 64 KB: release a safe part
            return;
        }
        const out = this.pending.slice(0, cut);
        this.pending = this.pending.slice(cut);
        this.emit(this.mask(out));
    }
    flush() {
        if (this.pending) { const out = this.pending; this.pending = ""; this.emit(this.mask(out)); }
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
        for (const [a, b] of findLoginTokens(p)) if (a < cut && b > cut) cut = a;
        for (const sec of known) {
            for (let i = p.indexOf(sec, Math.max(0, cut - sec.length + 1)); i >= 0 && i < cut; i = p.indexOf(sec, i + 1)) {
                if (i + sec.length > cut) { cut = i; break; }
            }
        }
        if (cut <= 0) return;
        this.pending = p.slice(cut);
        this.emit(this.mask(p.slice(0, cut)));
    }
}
