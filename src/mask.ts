// maskSecrets adapted from pi-pocket (MIT; its wiki's Secrets section, notice in THIRD_PARTY_NOTICES.md), plus exact-value masking of
// secrets this server knows about (the CLIProxyAPI key, header env values, the login token).
//
// Two levels:
// - maskExec (execution path: tool-call arguments, user input given to the agent, tool results incl. read, every
//   message the model sees and pi-durable persists): ONLY exact secret values this server knows (API key, header env
//   values, registered secrets, the login token). No patterns and no heuristics: code and fixtures such as
//   `sk-folding-cube`, the jwt.io sample JWT, a test PEM key or `AKIAIOSFODNN7EXAMPLE` stay byte-identical, so
//   write/read/edit/bash round-trips work.
// - maskAll (display: UI/SSE view, logs, titles): exact values + vendor patterns (SECRET_PATTERNS) + Bearer/Basic
//   credentials and secrets in URLs (userinfo password, token/key query parameters). No name-based guessing: text
//   like `credentials: "same-origin"` or `password = value` is shown as is.
// (Stage 13.0g, D669) All of it is behind one switch, Settings > Extensions "secret-masking", off by default
// (src/mask-switch.ts registers it, src/server.ts follows it; setMasking below). Off, this module's functions change no text, hold no
// stream back, drop nothing at a cut and find no secret (so nothing is refused for one); they still cut to their
// lengths (maskClip, errLine, maskAll's 1 MiB; no surrogate pair split). maskSecrets, the shapes alone, does not read
// the switch: the checks of what is saved in a settings file use it (src/mcp/config.ts, src/mcp/import.ts,
// src/models-config.ts); a display or a refusal that follows the switch uses maskShapes or asks maskingOn().
// Display level only. "(?<=\\[nrt])": also match right after a JSON/C escape such as "\n" (where \b fails), e.g. a
// file's content shown inside a JSON-encoded tool call.
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** A continuous [A-Za-z0-9]{20,} run that contains both a letter and a digit (random key material, not words). */
const randomRun = (m: string) => (m.match(/[A-Za-z0-9]{20,}/g) ?? []).some((r) => /\d/.test(r) && /[A-Za-z]/.test(r));
/** Key-like: such a run, or (base64url payloads whose runs are split by - / _) 40+ characters mixing upper, lower and digits. */
const keyLike = (m: string) => randomRun(m) || (m.length >= 40 && /[A-Z]/.test(m) && /[a-z]/.test(m) && /\d/.test(m));
/**
 * Extra checks per SECRET_PATTERNS index: a candidate that fails is left visible. Each runs only on the (bounded,
 * non-overlapping) matches, so masking stays linear.
 */
const SECRET_CHECKS: Record<number, (m: string) => boolean> = {
    1: keyLike, // sk-: not sk-slider-component-for-react
    3: keyLike, // github_pat_<22>_<59>: not github_pat_token_expiry_warning_message
    4: (m) => /\d{6,}/.test(m) || randomRun(m), // xox?-<team digits>-…: not xoxb-my-slack-bot-name
};
export const SECRET_PATTERNS: RegExp[] = [
    // Anthropic: the real shape "sk-ant-<kind><2 digits>-<payload>" (api03, admin01, oat01, sid01, …).
    /(?:\b|(?<=\\[nrt]))sk-ant-[a-z]{2,8}\d{2}-[A-Za-z0-9_-]{20,}/g,
    // Any other sk- key (legacy sk-<48>, sk-proj-, sk-svcacct-, sk-admin-, …): a candidate is masked only when it holds
    // a continuous [A-Za-z0-9]{20,} run with both letters and digits, or is 40+ characters mixing upper/lower case and
    // digits (SECRET_CHECKS), so package names and hyphen-joined words (sk-slider-component-for-react,
    // sk-learn-utils) stay visible.
    /(?:\b|(?<=\\[nrt]))sk-[A-Za-z0-9_-]{20,}/g,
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
const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{12,}/g;
/** `scheme://user:password@host`: the password part. */
const URL_USERINFO = /(\b[a-z][a-z0-9+.-]{0,31}:\/\/[^\s:/@]+:)[^\s@/]+@/gi;
const URL_SECRET = /([?&](?:token|key|api_key|apikey|access_token|secret|password)=)[^&\s#"']+/gi;
/** Every display-level regex by name (regression benchmarks: each must stay linear on worst-case input). */
export const DISPLAY_REGEXES: Record<string, RegExp> = {
    ...Object.fromEntries(SECRET_PATTERNS.map((r, i) => [["sk-ant", "sk", "gh", "github_pat", "xox", "AKIA", "AIza", "glpat", "JWT"][i] ?? `pattern${i}`, r])),
    BEARER, URL_USERINFO, URL_SECRET,
};

/** The text with anything that looks like a key, token, or password replaced by [REDACTED]. */
export function maskSecrets(text: string): { text: string; count: number } {
    let count = 0;
    let out = text;

    SECRET_PATTERNS.forEach((pattern, i) => {
        const check = SECRET_CHECKS[i];
        out = out.replace(pattern, (m: string) => {
            if (check && !check(m)) return m;
            count++;
            return "[REDACTED]";
        });
    });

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
    return { text: out, count };
}

/** Whether masking is on (setMasking). */
let on = false;
/** Every value registered since the start, whatever the switch says: turned on, all of them are masked at once. */
const registered = new Set<string>();
/** The values in effect: `registered` while masking is on, else none. */
const NONE: Set<string> = new Set();
let known: ReadonlySet<string> = NONE;
/** Turns masking on or off for this process (the "secret-masking" switch; src/server.ts at the start and as it changes). */
export function setMasking(v: boolean): void {
    on = v;
    known = v ? registered : NONE;
}
/** The switch's id (src/mask-switch.ts registers it). */
export const MASKING_EXTENSION = "secret-masking";
/**
 * The saved choice, read before the server has its settings (the start's first log lines, the dependency install's
 * output; no module of the settings loaded): true only when data/extensions.json turns the switch on (src/features/extensions.ts extensionSettings).
 */
export function savedMasking(dataDir: string): boolean {
    try { return JSON.parse(readFileSync(join(dataDir, "extensions.json"), "utf8"))?.on?.[MASKING_EXTENSION] === true; } catch { return false; }
}
/** Whether masking is on. */
export const maskingOn = (): boolean => on;
/** maskSecrets' text while masking is on, else the text as it is. */
export const maskShapes = (text: string): string => (on ? maskSecrets(text).text : text);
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
    registered.add(value);
    return true;
}
/** How many exact values are known (it only grows; -1 with masking off): a cache of masked text (context-files.ts) is redone when it changed. */
export function knownSecretCount(): number { return on ? known.size : -1; }
/** Whether a key is too short to be masked while masking is on (the page's warning after one is saved). */
export const tooShortToMask = (v: string): boolean => on && v.length < MIN_SECRET_LENGTH;
/** Labels (never values) of registered secrets that were too short to be masked; cleared when read. */
export function takeShortSecretWarnings(): string[] {
    return shortLabels.splice(0);
}

/** True if any string anywhere inside a JSON-like value contains an exact registered secret (no JSON escaping issues). */
export function containsKnownSecretDeep(value: unknown): boolean {
    if (!on) return false;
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
let scanBudget = TOKEN_SCAN_BUDGET;
/**
 * (Stage 10.6ay, wave 10.6 SW W4) Tests only: a smaller hash budget per call, so the budget's edge is reached with
 * kilobytes instead of megabytes (the server never calls it). It can only lower the budget — a call runs out sooner and
 * fails closed sooner ([UNSCANNED], tool calls refused, input rejected), never later: n outside 1..TOKEN_SCAN_BUDGET
 * (or undefined) is TOKEN_SCAN_BUDGET again. A new budget starts the exhaustion notices afresh (their one-a-second
 * throttle). Returns the budget in effect.
 */
export function setTokenScanBudget(n: number | undefined): number {
    scanBudget = n !== undefined && Number.isSafeInteger(n) && n >= 1 && n <= TOKEN_SCAN_BUDGET ? n : TOKEN_SCAN_BUDGET;
    lastExhaustLog = 0;
    suppressed = 0;
    return scanBudget;
}
/** Where budget-exhaustion notices go (server.log). Lengths only, never content; at most one line per second. */
export function setMaskLog(fn: ((line: string) => void) | undefined): void {
    maskLog = fn;
}
function logExhausted(textLength: number, unscannedFrom: number) {
    const now = Date.now();
    if (now - lastExhaustLog < 1000) { suppressed++; return; }
    lastExhaustLog = now;
    maskLog?.(`token scan budget (${scanBudget} hashes) exhausted on a ${textLength}-char text at offset ${unscannedFrom}; the rest is treated as unscanned (fail closed)${suppressed ? `; ${suppressed} more since the last notice` : ""}`);
    suppressed = 0;
}
const sameBytes = (a: Uint8Array, b: Uint8Array) => {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
};
/** Result of one bounded scan: token ranges, and where scanning stopped (-1: the whole text was scanned). */
export type TokenScan = { found: Array<[number, number]>; unscannedFrom: number };
/** Sliding sha256 window over every base64url run of 43+ characters, bounded by TOKEN_SCAN_BUDGET hashes (setTokenScanBudget). */
export function scanLoginTokens(text: string): TokenScan {
    if (!on || text.length < TOKEN_LENGTH) return { found: [], unscannedFrom: -1 }; // before touching the hash source
    let h: Uint8Array | undefined;
    try { h = tokenHash?.(); } catch { h = undefined; }
    if (!h) return { found: [], unscannedFrom: -1 };
    const found: Array<[number, number]> = [];
    let budget = scanBudget;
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

/**
 * The exact known values as one regular expression (Stage 5.0c, D223 supplement; after pi-pocket (MIT) 944f5e2c, which
 * indexes its stream cut instead): escaped, the longest first, remade when the set grew (it only grows: registerSecret,
 * a login token found by the scan). One pass over the text instead of one per value: with 1000 values (OAuth tokens
 * accumulate over weeks of rotation, MCP's derived forms too) a 100 KB text took 4.5 ms by the loop, 0.6 ms so. At
 * each place the longest value that starts there is replaced (the loop's result depended on the values' order: a value
 * found inside or across a longer one masked only its own part and left the rest of the longer one). Expressions of at
 * most EXACT_SOURCE_MAX characters each (one is "too large" past about 1 MB, and a big one takes long to compile), used
 * in turn, the longest values first (a group no expression can hold, one huge value: the loop).
 */
const EXACT_SOURCE_MAX = 64 * 1024;
type ExactGroup = { vals: string[]; any?: RegExp; all?: RegExp };
let exact: { size: number; groups: ExactGroup[]; longest: number } = { size: -1, groups: [], longest: 0 };
const exactGroup = (vals: string[], src: string[]): ExactGroup => {
    try { return { vals, any: new RegExp(src.join("|")), all: new RegExp(src.join("|"), "g") }; } catch { return { vals }; }
};
const exactValues = () => {
    if (exact.size !== known.size) {
        const vals = [...known].sort((a, b) => b.length - a.length);
        const groups: ExactGroup[] = [];
        let cur: string[] = [], src: string[] = [], len = 0;
        for (const v of vals) {
            const e = v.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&");
            if (cur.length && len + e.length + 1 > EXACT_SOURCE_MAX) { groups.push(exactGroup(cur, src)); cur = []; src = []; len = 0; }
            cur.push(v);
            src.push(e);
            len += e.length + 1;
        }
        if (cur.length) groups.push(exactGroup(cur, src));
        exact = { size: known.size, groups, longest: vals[0]?.length ?? 0 };
    }
    return exact;
};
/** Whether `text` holds an exact known value. */
const hasExact = (text: string): boolean => exactValues().groups.some((g) => (g.any ? g.any.test(text) : g.vals.some((v) => text.includes(v))));

const maskKnown = (text: string) => {
    if (!on) return text;
    let out = text;
    for (const g of exactValues().groups) {
        if (g.all) out = out.replace(g.all, "[REDACTED]");
        else for (const v of g.vals) if (out.includes(v)) out = out.split(v).join("[REDACTED]");
    }
    if (!tokenHash || out.length < TOKEN_LENGTH) return out;
    const { found, unscannedFrom } = scanLoginTokens(out);
    for (const [a, b] of found) registered.add(out.slice(a, b)); // memory only: from now on an exact known value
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
    if (hasExact(text)) return true;
    if (!tokenHash || text.length < TOKEN_LENGTH) return false;
    const { found, unscannedFrom } = scanLoginTokens(text);
    if (unscannedFrom >= 0) { logExhausted(text.length, unscannedFrom); return true; } // fail closed: refuse
    return found.length > 0;
}

/**
 * One-pass check of large input (uploads, up to 10 MiB): "unscannable" when the token scan budget runs out, "secret"
 * when an exact registered value or the login token is in it, else "ok". scanExhausted() followed by
 * containsKnownSecret() would run the bounded sha256 scan twice over the same text (up to 2 x TOKEN_SCAN_BUDGET hashes,
 * all synchronous on the server's single event loop); this runs it once. Unscannable wins (as scanExhausted first did).
 */
export function checkSecrets(text: string): "ok" | "secret" | "unscannable" {
    const { found, unscannedFrom } = scanLoginTokens(text);
    if (unscannedFrom >= 0) { logExhausted(text.length, unscannedFrom); return "unscannable"; }
    if (found.length > 0) return "secret";
    if (hasExact(text)) return "secret";
    return "ok";
}

/** Longest registered exact value (streaming hold-back must keep at least that much minus one). */
export function longestKnownSecret(): number {
    return exactValues().longest;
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
        return `${maskShapes(maskKnown(text.slice(0, cut)))}\n[... ${text.length - cut} more characters not shown]`;
    }
    return maskShapes(maskKnown(text));
}

/**
 * maskAll for a text shown in full on request (GET /entry/<id>, a tool's whole output): over DISPLAY_MAX_CHARS it is
 * cut the same safe way, without maskAll's English "more characters" line (the UI says it in its language: truncated).
 */
export function maskAllClipped(text: string): { text: string; truncated: boolean } {
    if (text.length <= DISPLAY_MAX_CHARS) return { text: maskAll(text), truncated: false };
    return { text: maskShapes(maskKnown(text.slice(0, safeSplit(text, DISPLAY_MAX_CHARS)))), truncated: true };
}

/**
 * (Stage 5.3b) maskAll of `text`'s start, at most `max` characters before masking: for a label or a log line that
 * keeps only the start. Cutting first and masking after would show the start of a known secret the cut splits; here the
 * cut is moved back so it splits neither a known secret nor a base64url run (safeSplit). When that leaves nothing (one
 * base64url run past `max`) it cuts at `max` and masks the run's last characters as a read tool's cut does (maskCutTail).
 */
export function maskHead(text: string, max: number): string {
    if (text.length <= max) return maskAll(text);
    const cut = safeSplit(text, max);
    return cut > 0 ? maskAll(text.slice(0, cut)) : maskCutTail(maskAll(text.slice(0, max)));
}

/**
 * A cut point at or before `cut` that splits neither a base64url run (a possible token) nor an occurrence of a known
 * secret (which may contain `.`, `/`, `+`, … and so not be inside one run). Repeats until both hold. Masking off: only no
 * surrogate pair split.
 */
function safeSplit(text: string, cut: number): number {
    if (!on) return headAt(text, cut);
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
    if (!on) return { text, removed: "" };
    let i = text.length;
    while (i > 0 && IS_B64[text.charCodeAt(i - 1)]) i--;
    let from = text.length;
    if (text.length - i > 0) from = i + Math.max(0, text.length - i - (TOKEN_LENGTH - 1)); // a full token was already checked
    for (const sec of known) {
        const k = knownPrefixAt(text, sec, text.length - from);
        if (k) from = text.length - k;
    }
    if (from === text.length) return { text, removed: "" };
    return { text: `${text.slice(0, from)}[CUT-REDACTED]`, removed: text.slice(from) };
}

/**
 * (Stage 5.6p) cutTail's mirror, for exec-masked text whose start was cut off in the raw text (a ring buffer that keeps
 * the end): the fragment the cut left is replaced by [CUT-REDACTED]. That is its first word, whitespace before it
 * included, whole (cutTail's 42 characters of a base64url run would leave the rest of a long key, whose start a pattern
 * needed, visible; goals.ts checkTail drops the whole run too); also the next word when the first may hold the scheme
 * "Bearer" or "Basic" (it ends with one, "[REDACTED]Bearer" too, or is the end of one: the credential after it is no
 * longer masked without its scheme); and a head equal to the end of a known secret (any characters, whitespace too),
 * whichever reaches further.
 */
export function cutHead(text: string): { text: string; removed: string } {
    if (!on) return { text, removed: "" };
    const first = /^\s*\S*/.exec(text)![0];
    let to = first.length;
    const word = first.trim();
    if (word && (/(?:Bearer|Basic)$/.test(word) || "Bearer".endsWith(word) || "Basic".endsWith(word))) to += /^\s*\S*/.exec(text.slice(to))![0].length;
    to = knownEndAt(text, to);
    if (to === 0) return { text, removed: "" };
    return { text: `[CUT-REDACTED]${text.slice(to)}`, removed: text.slice(0, to) };
}

/**
 * (Stage 5.9r, D327; cutHead's rule) How many characters at the start of `text` are the end of a known secret whose start
 * a raw cut took (any characters: whitespace and line breaks too), the longest; `from` if none is longer. Exec-masked text
 * (whole known secrets already replaced).
 */
export function knownEndAt(text: string, from = 0): number {
    let to = from;
    if (!text) return to;
    for (const sec of known) {
        // (Stage 6.2o, D345) only where the value holds the text's first character: k from the longest, as before
        const first = text[0]!, jMax = sec.length - to - 1;
        for (let j = sec.indexOf(first, Math.max(1, sec.length - text.length)); j !== -1 && j <= jMax; j = sec.indexOf(first, j + 1)) {
            if (text.startsWith(sec.slice(j))) { to = sec.length - j; break; }
        }
    }
    return to;
}

/**
 * (Stage 6.2o, D345) The longest k over `over` (and below the value's length, at most the text's) with `text` ending in
 * `sec`'s first k characters, 0: none. cutTail's and cutLastWord's rule; it tries only the places in `sec` where the
 * text's last character is (it tried every k: values times their length, slow with thousands of long known values).
 */
function knownPrefixAt(text: string, sec: string, over: number): number {
    if (!text) return 0;
    const last = text[text.length - 1]!;
    for (let p = sec.lastIndexOf(last, Math.min(sec.length - 1, text.length) - 1); p >= 0 && p + 1 > over; p = p > 0 ? sec.lastIndexOf(last, p - 1) : -1) {
        if (text.endsWith(sec.slice(0, p + 1))) return p + 1;
    }
    return 0;
}

/** The known values that hold a line break (remade when the set grew). */
let multiLine: { size: number; vals: string[] } = { size: -1, vals: [] };
const multiLineKnown = (): string[] => {
    if (multiLine.size !== known.size) multiLine = { size: known.size, vals: [...known].filter((v) => v.includes("\n")) };
    return multiLine.vals;
};
/** A side of a text that is whole lines of a longer one, cut off there at a line break. */
export type LineSide = "start" | "end" | "both";
/**
 * A known value's parts that a cut at a line break can leave (lineCutAt): its end from just after each of its line
 * breaks, its start up to each one (the break, or a "\r" before it, kept or not); each also as exec masking shows it
 * (another known value inside it masked: the text lineCutAt sees is exec-masked). Remade when the set grew.
 */
let lineParts: { size: number; parts: { ends: string[]; starts: string[] }[] } = { size: -1, parts: [] };
const linePartsOf = () => {
    if (lineParts.size !== known.size) {
        const size = known.size;
        const parts = multiLineKnown().map((v) => {
            const ends = new Set<string>(), starts = new Set<string>();
            // (the masked forms only for a value that holds another known value or a token: each is a masking)
            const inner = containsKnownSecret(v.slice(1)) || containsKnownSecret(v.slice(0, -1));
            const add = (set: Set<string>, part: string) => { set.add(part); if (inner) set.add(maskExec(part)); };
            for (let i = v.indexOf("\n"); i !== -1; i = v.indexOf("\n", i + 1)) {
                const rest = v.slice(i + 1);
                if (rest) add(ends, rest);
                // (a start shorter than the value: one with its last line break is the whole value, masked whole)
                for (const p of [v.slice(0, i), v.slice(0, i + 1), v[i - 1] === "\r" ? v.slice(0, i - 1) : ""]) if (p && p.length < v.length) add(starts, p);
            }
            return { ends: [...ends], starts: [...starts] };
        });
        lineParts = { size, parts };
    }
    return lineParts.parts;
};
/** Letters and digits a part needs to count, outside markers (a JSON credential's "}" or "{" line is no secret, and
 * common in code; a part another value's masking made "[REDACTED]" holds nothing of the value). */
const LINE_PART_MIN = 8;
const meaningful = (s: string): boolean => {
    let n = 0;
    for (const c of s.replace(/\[(?:CUT-)?REDACTED\]|\[UNSCANNED\]/g, "")) if (/[\p{L}\p{N}]/u.test(c) && ++n >= LINE_PART_MIN) return true;
    return false;
};
/**
 * (Stage 6.2h, D345) For exec-masked text that is whole lines of a longer raw text cut off at a line break before it
 * (`side` "start"), after it ("end") or both: how many characters at its start and at its end are part of a known value
 * holding a line break (a PEM in a secret env value) that such a cut split, which no exact match recognizes any more.
 * At the start: the value's end from just after one of its line breaks (also when the text ends where that end does,
 * before the value's own last line break: a trimmed text); at the end: its start up to one of them; `whole`: the text
 * lies inside one (both sides, from after a break to one). Each also as exec masking shows it. A value without a line
 * break is never split at a line break. A part with fewer than 8 letters or digits counts as none.
 */
export function lineCutAt(text: string, side: LineSide): { head: number; tail: number; whole: boolean } {
    let head = 0, tail = 0;
    if (!text || !multiLineKnown().length) return { head, tail, whole: false };
    const atStart = side !== "end", atEnd = side !== "start";
    const whole = { head: text.length, tail: 0, whole: true };
    for (const { ends, starts } of linePartsOf()) {
        if (atStart) {
            for (const r of ends) {
                if (r.length > head && text.startsWith(r) && meaningful(r)) head = r.length;
                if (r.length > text.length && r.startsWith(text)) {
                    const after = r.slice(text.length);
                    // inside it (both sides cut at its line breaks), or its whole end without its last line break
                    if (((atEnd && (text.endsWith("\n") || /^\r?\n/.test(after))) || /^\r?\n$/.test(after)) && meaningful(text)) return whole;
                }
            }
        }
        if (atEnd) for (const p of starts) if (p.length > tail && text.endsWith(p) && meaningful(p)) tail = p.length;
    }
    return head + tail >= text.length && (head || tail) ? whole : { head, tail, whole: false };
}
/**
 * (Stage 6.2h, D345) lineCutAt's parts replaced by [CUT-REDACTED] (the whole text by one when it lies inside a value).
 * Exec-masked text; without a known value that holds a line break, the text as it is.
 */
export function lineCut(text: string, side: LineSide): string {
    const { head, tail } = lineCutAt(text, side);
    if (head >= text.length && head > 0) return "[CUT-REDACTED]";
    if (!head && !tail) return text;
    return `${head ? "[CUT-REDACTED]" : ""}${text.slice(head, text.length - tail)}${tail ? "[CUT-REDACTED]" : ""}`;
}

/**
 * (Stage 6.2g, D345) How many of the first characters of `text`, whose start a raw cut took (a window that keeps the end
 * of a longer output), may be the rest of a known value or of a login token the cut split: no exact match or hash
 * recognizes them without their start. The end of a known value (knownEndAt: any characters, line breaks too) or the
 * base64url run the text starts with, up to the 42 characters a token's end may hold, whichever reaches further; 0:
 * nothing. Raw or exec-masked text alike (only its start is judged). The exec level's cut start (cutHead, the display
 * marks', drops the first word whole).
 */
export function rawCutStart(text: string): number {
    if (!on) return 0;
    let run = 0;
    while (run < TOKEN_LENGTH - 1 && run < text.length && IS_B64[text.charCodeAt(run)]) run++;
    return Math.max(knownEndAt(text), run);
}

/**
 * cutTail for the display level (maskClip's cut "end" without exec): the last word whole when the text does not end in
 * whitespace (cutTail's 42 characters would leave the start of a long key or a Bearer credential too short for its
 * pattern, visible), or a tail equal to the start of a known secret, whichever reaches further. Exec-masked text.
 */
function cutLastWord(text: string): { text: string; removed: string } {
    if (!on) return { text, removed: "" };
    let to = /\S*$/.exec(text)![0].length;
    for (const sec of known) {
        const k = knownPrefixAt(text, sec, to);
        if (k) to = k;
    }
    if (to === 0) return { text, removed: "" };
    return { text: `${text.slice(0, text.length - to)}[CUT-REDACTED]`, removed: text.slice(text.length - to) };
}

/** maskClip's options. */
export type ClipOptions = {
    /** maskExec's level (the model's and the stored path): exact known values only. Default: maskAll (display, logs). */
    exec?: boolean;
    /** Keep the end (the last `max` characters) instead of the start. */
    end?: boolean;
    /** Applied after masking and before the cut (whitespace folded, controls replaced, trimmed). It must not change a
     * marker ([REDACTED]): the cut must see them. */
    tidy?: (s: string) => string;
    /** (Stage 5.9o, D327) Applied to the cut text, `more` included: a rule that changes a marker (subagents.ts
     * whyUnanswered's `]` to `)`, a report's head ends at one; stall.ts waitingOn's). It must not lengthen the text. */
    after?: (s: string) => string;
    /** The raw text was already cut on that side (a ring buffer kept its end: "start"; a capped output its start, or a
     * stream read while it is written: "end"; both): the fragment there is replaced by [CUT-REDACTED] when it is in what
     * is kept: cutHead; at the end cutTail with exec, else the last word (cutLastWord). */
    cut?: "start" | "end" | "both";
    /** (Stage 6.2h, D345) The raw text is whole lines of a longer one, cut off at a line break on that side (a source
     * line, a stderr line): the part of a known value with line breaks such a cut split is replaced by [CUT-REDACTED]
     * (lineCut, on exec-masked text before the display patterns). */
    lines?: LineSide;
    /** Put where the text was cut ("…", " [...]"), the result still at most `max` characters. */
    more?: string;
};
const MARKERS = ["[REDACTED]", "[CUT-REDACTED]", UNSCANNED];
const isHigh = (c: number) => c >= 0xd800 && c <= 0xdbff;
const isLow = (c: number) => c >= 0xdc00 && c <= 0xdfff;
/** A cut point at or before `at` (keeping the start) that splits no marker and no surrogate pair. */
function headAt(s: string, at: number): number {
    let c = Math.max(0, at);
    if (c >= s.length) return s.length;
    for (const m of MARKERS) {
        const lo = Math.max(0, c - m.length + 1);
        const i = s.slice(lo, c + m.length - 1).indexOf(m);
        if (i >= 0 && lo + i < c) c = lo + i;
    }
    if (c > 0 && isHigh(s.charCodeAt(c - 1)) && isLow(s.charCodeAt(c))) c--;
    return c;
}
/** The start of a kept end of at most `n` characters that splits no marker and no surrogate pair. */
function tailAt(s: string, n: number): number {
    let c = s.length - Math.max(0, n);
    if (c <= 0) return 0;
    for (const m of MARKERS) {
        const lo = Math.max(0, c - m.length + 1);
        const i = s.slice(lo, c + m.length - 1).indexOf(m);
        if (i >= 0 && lo + i < c) c = lo + i + m.length;
    }
    if (c < s.length && isLow(s.charCodeAt(c)) && isHigh(s.charCodeAt(c - 1))) c++;
    return c;
}
const WS = /\s/;
/** A known secret occurrence across `c` (starts before it, ends after it): its [start, end). */
function knownAcross(text: string, c: number): [number, number] | undefined {
    for (const sec of known) {
        const lo = Math.max(0, c - sec.length + 1);
        const i = text.slice(lo, c + sec.length - 1).indexOf(sec); // (only the window: a known set may hold thousands)
        if (i >= 0 && lo + i < c) return [lo + i, lo + i + sec.length];
    }
    return undefined;
}
/**
 * Where a long text may be cut before masking so that masking its start gives the start of masking it whole: the start
 * of a whitespace run (no pattern, token or base64url run holds whitespace; Bearer's needs its scheme before the space,
 * which the start keeps), not inside a known secret (one may hold whitespace). The latest such point in (lo, hi]; -1:
 * none.
 */
function headPrecut(text: string, lo: number, hi: number): number {
    let c = Math.min(hi, text.length - 1);
    for (;;) {
        while (c > lo && !(WS.test(text[c]!) && !WS.test(text[c - 1]!))) c--;
        if (c <= lo) return -1;
        const k = knownAcross(text, c);
        if (!k) return c;
        c = k[0];
    }
}
/**
 * The mirror for a kept end: the start of a whitespace run (so the kept part starts with whitespace, as masking the
 * whole sees it), not right after "Bearer" or "Basic" (the credential after the space would lose its scheme; whatever is
 * before them: masking makes "<known>Bearer" "[REDACTED]Bearer", a scheme), not inside a known secret. The earliest such
 * point in [lo, hi); -1: none.
 */
function tailPrecut(text: string, lo: number, hi: number): number {
    let c = Math.max(1, lo);
    for (;;) {
        while (c < hi && !(WS.test(text[c]!) && !WS.test(text[c - 1]!) && !/(?:Bearer|Basic)$/.test(text.slice(Math.max(0, c - 6), c)))) c++;
        if (c >= hi) return -1;
        const k = knownAcross(text, c);
        if (!k) return c;
        c = k[1];
    }
}
/** How much longer than `max` a cut-first result must be for its cut to be the whole text's (the longest marker, a pair). */
const PRECUT_SLACK = 16;

/**
 * (Stage 5.6p) Masked text cut to at most `max` characters: masked first (a cut never shows part of a secret), then
 * `tidy`, then cut where it splits no marker ([REDACTED], [CUT-REDACTED], [UNSCANNED]) and no surrogate pair: the start
 * kept, or with `end` the end. A text longer than max(4 max, max + 4096) is first cut where masking its kept part gives
 * the same characters as masking it whole (the start of a whitespace run, not inside a known secret; see headPrecut and
 * tailPrecut), so a long text is not masked whole for a short line; when there is no such place, or masking shrank that
 * part below what is kept, the whole is masked (maskAll's own 1 MiB cut for a kept end: the end's last 1 MiB, its cut
 * start marked by cutHead). So the result is `mask(text)` then tidy, cut, as `maskAll(x).slice(0, N)` was, except that
 * a marker or a surrogate pair at the cut is left out whole. `cut` marks a raw text that was already cut on that side.
 */
export function maskClip(text: string, max: number, o: ClipOptions = {}): string {
    const tidy = o.tidy ?? ((s: string) => s);
    const n = clipLength(max);
    const finish = o.after ? (s: string) => o.after!(clipMasked(s, n, o)) : (s: string) => clipMasked(s, n, o);
    const cutStart = o.cut === "start" || o.cut === "both", cutEnd = o.cut === "end" || o.cut === "both";
    const lineStart = o.lines === "start" || o.lines === "both", lineEnd = o.lines === "end" || o.lines === "both";
    // masked, the raw cut's fragment marked on each side the result still holds (`start`, `end`: that side is the text's
    // own; `from`: a cut made here): on exec-masked text, as cutTail expects (a pattern inside a cut known secret would
    // hide that it is one), then the display patterns
    const masked = (raw: string, start: boolean, end: boolean, from = false) => {
        const head = from || (start && cutStart), tail = end && cutEnd;
        const ls = start && lineStart, le = end && lineEnd;
        if (!head && !tail && !ls && !le) return tidy(o.exec ? maskExec(raw) : maskAll(raw));
        let m = maskExec(raw);
        if (ls || le) m = lineCut(m, ls && le ? "both" : ls ? "start" : "end");
        if (head) m = cutHead(m).text;
        if (tail) m = (o.exec ? cutTail(m) : cutLastWord(m)).text;
        return tidy(o.exec ? m : maskAll(m));
    };
    const limit = Math.max(4 * n, n + 4096);
    if (text.length > limit) {
        // a cut made first leaves whole what the marks would hide (judged on the raw text: its first word, its end)
        const lines = o.lines ? lineCutAt(text, o.lines) : { head: 0, tail: 0 };
        const headPart = Math.max(cutStart ? cutHead(text).removed.length : 0, lines.head);
        const tailPart = Math.max(cutEnd ? (o.exec ? cutTail(text) : cutLastWord(text)).removed.length : 0, lines.tail);
        const c = o.end
            ? tailPrecut(text, Math.max(text.length - limit, headPart), text.length - Math.max(n, tailPart))
            : headPrecut(text, Math.max(n, headPart), Math.min(limit, text.length - tailPart - 1));
        if (c > 0) {
            const m = o.end ? masked(text.slice(c), false, true) : masked(text.slice(0, c), true, false);
            if (m.length >= n + PRECUT_SLACK) return finish(m);
        }
        if (o.end && !o.exec && text.length > DISPLAY_MAX_CHARS) {
            // maskAll would cut the end off: its last 1 MiB, from a whitespace run if there is one, else a cut start
            const from = Math.max(text.length - DISPLAY_MAX_CHARS, headPart);
            const w = tailPrecut(text, from, text.length - tailPart);
            return finish(w > 0 ? masked(text.slice(w), false, true) : masked(text.slice(from), false, true, true));
        }
    }
    return finish(masked(text, true, true));
}

function clipLength(max: number): number {
    return max >= 0 ? (max === Infinity ? max : Math.floor(max)) : 0; // (NaN: 0)
}
/**
 * (Stage 5.9n, D327) maskClip's cut alone, for text that is masked whole already: maskDeep's or a MaskMemo's result
 * (src/transcript.ts: the state's items are masked once, through the memo, then cut), or maskAll / maskExec of the whole
 * text kept in a variable for more than the cut. At most `max` characters, the start kept (with `end` the end), cut where
 * it splits no marker and no surrogate pair, `more` where it cut. It masks nothing: a raw text goes to maskClip.
 */
export function clipMasked(masked: string, max: number, o: { end?: boolean; more?: string } = {}): string {
    const n = clipLength(max), more = o.more ?? "";
    if (masked.length <= n) return masked;
    const keep = n - more.length;
    if (keep <= 0) return o.end ? more.slice(more.length - n) : more.slice(0, n);
    return o.end ? `${more}${masked.slice(tailAt(masked, keep))}` : `${masked.slice(0, headAt(masked, keep))}${more}`;
}

/**
 * (Stage 10.9h, D543; after pi-pocket (MIT) 0.33.1 #524 CE-05) A masked text over `max` characters as its first `head`
 * and its last `max - head` characters (a report's conclusion is at its end), `gap(n)` between them (`n`: how many were
 * left out), each end cut as clipMasked cuts (no marker or surrogate pair split). At most `max`: the text as it is.
 */
export function clipEnds(masked: string, max: number, head: number, gap: (left: number) => string): string {
    if (masked.length <= max) return masked;
    const start = clipMasked(masked, head), end = clipMasked(masked, max - head, { end: true });
    return `${start}${gap(masked.length - start.length - end.length)}${end}`;
}
/** "1 character", "5 characters". */
export const charCount = (n: number): string => `${n} character${n === 1 ? "" : "s"}`;

/**
 * (Stage 5.6r) An error's message for a log line, a refusal or a tool's answer: `String(e?.message ?? e)` masked whole
 * (display level; exec for what the model reads or is stored) and cut to `max` as maskClip cuts.
 */
export function errLine(e: unknown, max = 200, o: { exec?: boolean } = {}): string {
    return maskClip(String((e as any)?.message ?? e), max, o.exec ? { exec: true } : {});
}

const deep = (fn: (s: string) => string) => function walk<T>(value: T): T {
    if (typeof value === "string") return fn(value) as T;
    if (value instanceof Uint8Array) return value;
    if (Array.isArray(value)) return value.map((v) => walk(v)) as T;
    if (value && typeof value === "object") {
        // fromEntries defines each key as an own data property: an own "__proto__" (JSON.parse of a server's data makes
        // one) stays a plain key and never becomes the copy's prototype, as `out[k] = ...` on a {} would (Stage 3.7j)
        return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walk(v)])) as T;
    }
    return value;
};
/** Deep display-level masking of every string inside a JSON-like value. */
export const maskDeep: <T>(value: T) => T = deep(maskAll);
/** Deep execution-level masking. */
export const maskExecDeep: <T>(value: T) => T = deep(maskExec);

/** What masking a string depends on besides the string: the switch, the known secrets (the set only grows) and the login token's hash. */
export function maskEpoch(): string {
    let h: Uint8Array | undefined;
    try { h = tokenHash?.(); } catch { h = undefined; }
    if (!on) return "off";
    return `${known.size}:${h ? Buffer.from(h).toString("hex") : ""}`;
}
/** Shortest string a MaskMemo keeps (shorter ones are masked again: cheaper than the lookup). */
export const MASK_MEMO_MIN = 64;
/** maskDeep that remembers what it masked (createMaskMemo). */
export type MaskMemo = { deep<T>(value: T): T; readonly size: number };
/**
 * maskDeep with a memo (Stage 4.7k, D223): a session stream's state is summarized again on every change of its view
 * (80 ms ticks while an answer streams), and display-masking the same tool outputs, texts and thinking every tick was
 * most of that cost. maskAll of a string depends only on the string, the known secrets and the login token's hash, so
 * a result is reused while both are what they were (any change empties the memo: the set only grows; a new token).
 * Each call keeps only the strings it used (a string no longer shown drops out at the next call). A result the token
 * scan could not finish stays fail closed ([UNSCANNED]) when reused.
 */
export function createMaskMemo(): MaskMemo {
    let cur = new Map<string, string>(), prev = new Map<string, string>(), epoch = "";
    const one = (s: string) => {
        if (!on || s.length < MASK_MEMO_MIN) return maskAll(s); // (off: a length check)
        let m = cur.get(s);
        if (m !== undefined) return m;
        m = prev.get(s);
        if (m === undefined) m = maskAll(s);
        cur.set(s, m);
        return m;
    };
    const walk = deep(one);
    return {
        deep<T>(value: T): T {
            const now = maskEpoch();
            prev = now === epoch ? cur : new Map();
            epoch = now;
            cur = new Map();
            const out = walk(value);
            prev = new Map();
            // masking may have learned a login token (maskKnown adds it to the known set): the next call starts over
            if (maskEpoch() !== epoch) { epoch = ""; cur = new Map(); }
            return out;
        },
        get size() { return cur.size; },
    };
}

export const HOLD_BACK = 128;
/**
 * The part of a growing text that is safe to show while it streams: everything up to the last whitespace at least
 * max(HOLD_BACK, longest known secret - 1) characters before the end and outside every known-secret occurrence (see
 * safeCut), masked.
 */
export function maskedStreamingPrefix(text: string, mask: (s: string) => string = maskExec): string {
    return new StreamingPrefix(mask).get(text);
}

/**
 * maskedStreamingPrefix for one growing text (a streamed text/thinking block), incremental: the part already released
 * is cached and only the newly safe part is masked. Cuts are at whitespace and never inside a known secret (even one
 * containing whitespace), so masking piece by piece gives the same result. If the text does not extend the released
 * part, or the safe point moves back (a longer secret was registered meanwhile), it starts over.
 *
 * (Stage 12.1m) Linear over a stream when the caller says what each text added (`get(text, added)`; models.ts: the
 * delta of a text_delta/thinking_delta event). The text itself is then not read: a streamed block's text is a rope
 * (pi-ai's `block.text += delta`), and reading even one character of a rope copies all of it, so comparing or
 * scanning the text at every event made a stream quadratic (1 MiB in 64-character steps: 620 ms). It keeps its own
 * copy instead: the text from `off` on (all a cut can still read) and the part before it in pieces. The output is
 * maskedStreamingPrefix of that copy, so the copy must be the caller's text: `added` is trusted on pi-ai's contract
 * (events in order, each delta appended to its block once, `block.text += delta`, before its event is pushed), and
 * only when nothing in the copy is still to be told (`ahead`, below). A reader behind the writer (events queued: the
 * text of event k already has later deltas) gets a text longer than the copy plus this delta: the text is then read
 * whole, and the deltas it already holds are counted off as their events come, never appended again (appending one
 * twice made a copy with a secret's start but not its end, released unmasked: the 12.1m review). A wrong `added` (a
 * caller off that contract) would show a copy that is not its text; models.ts gives it only for delta events.
 * Without `added`, or while `ahead` is unknown, the text is compared with the released part as before 12.1m (the same
 * string as last time is not read again).
 */
export class StreamingPrefix {
    private head: string[] = []; // the text before `off`, in pieces (joined only to start over)
    private tail = ""; // the text from `off` on
    private off = 0;
    private rel = 0; // the text before `rel` is masked and released: `out`
    private out = "";
    private given: string | undefined; // the text as the last call got it
    // Characters at the copy's end that deltas not told yet will tell (the reader is behind); undefined: not known (the
    // block's first text was not empty, a text shrank or a delta was not in its text), and `added` is not used.
    private ahead: number | undefined;
    // The last cut computed (cutAgain): the known set's size then (it only grows), its limit, and the indexes of the
    // whitespace at or after that limit (those then and those added since).
    private doneSize = -1;
    private doneLimit = 0;
    private ws: number[] = [];
    /** Characters of the last text not released yet. */
    get held(): number { return this.off + this.tail.length - this.rel; }
    constructor(private mask: (s: string) => string = maskExec) {}
    /**
     * The masked safe prefix of `text` (maskedStreamingPrefix). `added`: what `text` added to the last call's text,
     * when the caller knows it (a delta event's delta, the event's text possibly holding later deltas too); used (and
     * `text` not read) only when nothing is ahead and the lengths agree.
     */
    get(text: string, added?: string): string {
        if (!on) { this.given = undefined; return text; } // (the text not read; turned on meanwhile: the next text starts over)
        const len = this.off + this.tail.length, ahead = this.ahead;
        if (this.given === undefined) { this.rel = 0; this.out = ""; this.take(text); this.ahead = text.length === 0 ? 0 : undefined; }
        else if (added !== undefined && ahead !== undefined) {
            const told = len - ahead + added.length; // the text's length through this delta
            if (ahead === 0 && text.length === told) this.append(added);
            else if (text === this.given) this.ahead = ahead >= added.length ? ahead - added.length : undefined; // told before
            else { this.take(text); this.ahead = text.length >= Math.max(told, len) ? text.length - told : undefined; }
        } else if (text !== this.given) {
            this.take(text);
            // Another event's (another block's, a start or end): it grew by deltas still to be told, if it grew.
            this.ahead = ahead !== undefined && added === undefined && text.length >= len ? ahead + text.length - len : undefined;
        }
        this.given = text;
        return this.cutAgain();
    }
    private append(added: string) {
        const at = this.off + this.tail.length;
        this.tail += added;
        for (let i = 0; i < added.length; i++) if (isWsCode(added.charCodeAt(i))) this.ws.push(at + i);
    }
    /** A text given whole: the released part is kept if the text starts with it (full comparison), else start over. */
    private take(text: string) {
        if (this.rel && !this.extendsReleased(text)) { this.rel = 0; this.out = ""; }
        this.head = [];
        this.off = 0;
        this.tail = text;
        this.doneSize = -1; // it may differ anywhere from the last text: the last cut says nothing
    }
    /** Whether `text` starts with the released part (compared piece by piece: off <= rel always). */
    private extendsReleased(text: string): boolean {
        let at = 0;
        for (const p of this.head) { if (!text.startsWith(p, at)) return false; at += p.length; }
        return text.startsWith(this.tail.slice(0, this.rel - this.off), at);
    }
    /** The whole text as one string (the window becomes all of it). */
    private whole(): string {
        if (this.head.length) { this.tail = this.head.join("") + this.tail; this.head = []; this.off = 0; }
        return this.tail;
    }
    private cutAgain(): string {
        const total = this.off + this.tail.length, size = known.size, longest = longestKnownSecret();
        const limit = total - Math.max(HOLD_BACK, longest - 1);
        // The same known set, and the text only grew with no whitespace in [doneLimit, limit]: safeCut's first point (the
        // last whitespace at or before the limit) is the one it found then, before doneLimit; every window its secret
        // search reads from there ends by doneLimit + longest - 1, inside the text of then. So it reads the same
        // characters and gives the same cut, which is `rel` (every call leaves rel = safeCut of its text).
        if (size === this.doneSize && this.doneLimit > 0 && !(this.ws.length && this.ws[0] <= limit)) return this.out;
        // safeCutAt reads from rel - max(1, longest - 1) on: a secret longer than when the window was trimmed needs
        // the whole text.
        const reach = Math.max(1, longest - 1);
        if (this.off > 0 && this.off > this.rel - reach) this.whole();
        let cut = safeCutAt(this.tail, this.off, this.rel);
        if (cut < this.rel) { this.rel = 0; this.out = ""; cut = safeCutAt(this.whole(), 0, 0); }
        if (cut > this.rel) {
            this.out += this.mask(this.tail.slice(this.rel - this.off, cut - this.off));
            this.rel = cut;
        }
        this.doneSize = size;
        this.doneLimit = limit;
        this.ws = [];
        if (limit > 0) for (let i = Math.max(limit, this.off); i < total; i++) if (isWsCode(this.tail.charCodeAt(i - this.off))) this.ws.push(i);
        // Drop from the window what the next cut does not read (at least TRIM_MIN at a time: each trim copies the rest).
        const keep = this.rel - reach;
        if (keep - this.off >= TRIM_MIN) {
            this.head.push(this.tail.slice(0, keep - this.off));
            this.tail = this.tail.slice(keep - this.off);
            this.off = keep;
        }
        return this.out;
    }
}
const TRIM_MIN = 1024;

const isWsCode = (c: number) => c === 32 || c === 10 || c === 9;
/**
 * Length of the prefix that can be masked and released now: up to the last whitespace at least
 * max(HOLD_BACK, longest known secret - 1) characters before the end, and never inside an occurrence of a known secret
 * (which may itself contain whitespace: a `Bearer …` header value, a passphrase).
 * Why that is enough: with that hold-back, any secret starting before the cut is already complete in `text`, so a
 * straddling occurrence is found by search and the cut moves before it; nothing released can end in a secret's prefix.
 */
function safeCut(text: string): number {
    return safeCutAt(text, 0, 0);
}
/**
 * (Stage 12.1m) safeCut of a text S of which `text` is the part from `off` on, for a caller that needs only a result
 * of at least `floor`: safeCut(S) when that is >= floor, else some number below floor. It reads S only from floor - 1
 * and from floor - (longest known secret - 1) on, so `off` must be 0 or at most both. Below floor it stops: the cut
 * only moves back (each step goes to the whitespace before an occurrence that starts before the cut).
 */
function safeCutAt(text: string, off: number, floor: number): number {
    const total = off + text.length;
    const limit = total - Math.max(HOLD_BACK, longestKnownSecret() - 1);
    if (limit <= 0) return 0;
    const lo = Math.max(0, floor - 1);
    // The last space, \n or \t at or before i, plus one; 0 if none (before 12.1m the largest of three lastIndexOf, which
    // take a position past the end as the last character). Nothing below lo is read: the answer would be below floor.
    // (Stage 12.3l) Before position 0 there is none: lastIndexOf takes a negative position as 0, so an occurrence at 0
    // of a secret that starts with whitespace cut after that whitespace, and the rest of the secret, masked on its
    // own, did not match and streamed out (a block or held bash output starting with such a secret).
    const wsBefore = (i: number) => {
        if (i < 0) return 0;
        for (let j = Math.min(i, total - 1); j >= lo; j--) if (isWsCode(text.charCodeAt(j - off))) return j + 1;
        return 0;
    };
    let cut = wsBefore(limit);
    for (let prev = -1; cut > 0 && cut !== prev;) {
        if (cut < floor) return cut;
        prev = cut;
        for (const sec of known) { // an occurrence straddling the cut lies within sec.length - 1 of it (bounded search)
            const from = Math.max(0, cut - sec.length + 1);
            const i = text.slice(from - off, cut + sec.length - 1 - off).indexOf(sec);
            if (i >= 0) cut = wsBefore(from + i - 1); // back to whitespace before the secret
            if (cut < floor) return cut;
        }
    }
    return Math.max(0, cut);
}

/** Most a stream holds without whitespace before StreamMasker.forcedFlush releases all but a safe tail. */
export const STREAM_HOLD_MAX = 64 * 1024;
/**
 * Masks streamed chunks (masking off: each goes out as it comes): holds back the unsafe tail (see safeCut) until more text arrives or flush() is called. With no
 * whitespace for STREAM_HOLD_MAX characters a safe part is released anyway (forcedFlush), so memory stays at most
 * STREAM_HOLD_MAX plus one chunk (`held`) and output keeps flowing. O(n) over a stream: a chunk without whitespace
 * while nothing held has any is only appended (no rescans of the held text).
 */
export class StreamMasker {
    private pending = "";
    private hasWs = false; // pending contains whitespace
    constructor(private emit: (text: string) => void, private mask: (s: string) => string = maskExec) {}
    /** Characters held now. */
    get held(): number { return this.pending.length; }
    push(chunk: string) {
        this.pending += chunk;
        if (!on) { this.flush(); return; }
        if (!this.hasWs) for (let i = 0; i < chunk.length; i++) if (isWsCode(chunk.charCodeAt(i))) { this.hasWs = true; break; }
        if (!this.hasWs && this.pending.length <= STREAM_HOLD_MAX) return; // safeCut would find no cut point
        const cut = this.hasWs ? safeCut(this.pending) : 0;
        if (cut > 0) this.release(cut);
        else if (this.pending.length > STREAM_HOLD_MAX) this.forcedFlush(); // no usable whitespace for 64 KB: release a safe part
    }
    flush() {
        if (this.pending) { const out = this.pending; this.pending = ""; this.hasWs = false; this.emit(this.mask(out)); }
    }
    /**
     * (Stage 6.2f, D345) Drops what is held, unmasked and never emitted, and returns it: output that will never be shown
     * (src/bash-tool.ts: what came before an SSH host's window skip is outside the window for good).
     */
    discard(): string {
        const out = this.pending;
        this.pending = "";
        this.hasWs = false;
        return out;
    }
    private release(cut: number) {
        const out = this.pending.slice(0, cut);
        this.pending = this.pending.slice(cut);
        this.hasWs = /[ \n\t]/.test(this.pending);
        this.emit(this.mask(out));
    }
    /** 64 KB without a cut point: release everything except a tail that could still be the start of a secret (forcedCut). */
    private forcedFlush() {
        const cut = forcedCut(this.pending);
        if (cut <= 0) return;
        this.release(cut);
    }
}

/**
 * Where a text held too long without a cut point may be cut, the rest carried on to what comes next (StreamMasker's
 * forced flush; Stage 5.3b: also src/mcp/install.ts's long output lines); 0: nowhere. The tail kept is at least
 * max(42, longest known secret - 1) characters; the cut prefers the start of a trailing base64url run (kept whole when
 * it is not longer than 1 KB) and is moved back before any token or known secret that would straddle it, so the part
 * before it never ends in a secret's prefix and the rest never starts with a secret's end.
 */
export function forcedCut(p: string): number {
    if (!on) return p.length - (isHigh(p.charCodeAt(p.length - 1)) ? 1 : 0);
    const hold = Math.max(TOKEN_LENGTH - 1, longestKnownSecret() - 1);
    let cut = p.length - hold;
    let runStart = p.length;
    while (runStart > 0 && IS_B64[p.charCodeAt(runStart - 1)]) runStart--;
    if (runStart <= cut && cut - runStart <= 1024) cut = runStart;
    // Moving the cut back for one secret can make another one straddle it: repeat until stable. A token straddling
    // the cut lies within TOKEN_LENGTH - 1 characters on either side of it, so only that window is scanned here
    // (scanning all of `p` hashed the whole text twice: here and again in the mask that follows, the scan that masks).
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
    return Math.max(0, cut);
}
