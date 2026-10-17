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
const PEM_END_ONE = new RegExp(PEM_HDR.replace("%s", "END"), "i");
const PEM_ANY = new RegExp(PEM_HDR.replace("%s", "(?:BEGIN|END)"), "gi");
const IS_PEM_BODY = new Uint8Array(128); // base64 body characters (plus = padding)
for (const c of "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=") IS_PEM_BODY[c.charCodeAt(0)] = 1;
// PEM block extents (fail closed). Lines end in a real newline (optional \r) or, inside a JSON/C string, an escaped
// "\n" (optional "\r"; an unescaped quote ends the string). A line may carry a short arbitrary prefix (line numbers from
// cat -n / nl / grep -n / grep -A, "> ", diff "+", "-" or " ", tabs, a file name) and trailing whitespace.
// Line kinds (pemLine): body = prefix (<= 80 chars) + a base64 run of >= 16 characters + whitespace; short = a
// line-number-like prefix + a shorter base64 run (the last body line, a PGP CRC "=XXXX"; taken when it looks random,
// or when it starts the text: a body cut at its start); armor = Proc-Type:, DEK-Info:, Version:, …; blank = empty or
// prefix-only (`     5\t`, `>`, `12-`, `+`); prose = 3+ whitespace-separated words and no long base64 run; other.
// A walk takes body, short and armor lines, crosses up to 2 blank/other lines when more body follows, and stops at
// prose (or a third gap line). Reaching the end of the text downward masks to the end (a truncated key).
type PemSep = "nl" | "esc";
const PEM_RUN_MIN = 16;
const PEM_PREFIX_MAX = 80;
const PEM_ARMOR = /^.{0,80}?(?:Proc-Type|DEK-Info|Version|Comment|Hash|Charset): /i;
const PEM_NUMLIKE = /^[\s\d:>|#+\-]*$/; // prefix-only content: line numbers, quote and diff markers, separators
const PEM_PROSE = /\S\s+\S+\s+\S/;      // at least 3 words
const looksRandom = (s: string) => /[0-9+/=]|.[A-Z]/.test(s);
const PEM_HEX = /^(?:[0-9a-f]+|[0-9A-F]+)$/;
// armor glued or flattened onto the header line (an unfolded encrypted traditional key): `Proc-Type: 4,ENCRYPTED`
// then `DEK-Info: AES-128-CBC,` (the IV that follows is taken as base64 with the body)
const PEM_ARMOR_INLINE = /(?:Proc-Type:[ \t]*\d+,[A-Za-z]+?(?=DEK-Info:|[\s\\"]|$)|DEK-Info:[ \t]*[A-Za-z0-9-]+,)[ \t]*/iy;
type PemLine = { kind: "body" | "short" | "armor" | "blank" | "prose" | "other"; rs: number; te: number; random: boolean };
/** Classify the line content [s, le). */
function pemLine(text: string, s: number, le: number, sep: PemSep): PemLine {
    let te = le;
    for (;;) { // trailing whitespace (and escaped tabs inside a JSON string)
        if (te > s && (text[te - 1] === " " || text[te - 1] === "\t")) te--;
        else if (sep === "esc" && te - 2 >= s && text[te - 1] === "t" && text[te - 2] === "\\") te -= 2;
        else if (sep === "esc" && te === text.length && te > s && text[te - 1] === "\\") te--; // an escape still arriving
        else break;
    }
    let rs = te;
    while (rs > s && IS_PEM_BODY[text.charCodeAt(rs - 1)]) rs--;
    const run = te - rs;
    const line = (kind: PemLine["kind"], random = false): PemLine => ({ kind, rs, te, random });
    // a hex-only run (sha256/sha1 lists, git object ids) is not key body: base64 key lines are never all hex
    const hex = run >= PEM_RUN_MIN && rs - s <= PEM_PREFIX_MAX && PEM_HEX.test(text.slice(rs, te));
    if (run >= PEM_RUN_MIN && rs - s <= PEM_PREFIX_MAX && !hex) return line("body");
    const content = text.slice(s, Math.min(te, s + 400));
    if (PEM_ARMOR.test(content)) return line("armor"); // DEK-Info: AES-128-CBC,<hex IV>
    if (hex) return line("other");
    if (te - s <= 400 && PEM_NUMLIKE.test(content)) return line("blank");
    if (run > 0 && rs - s <= PEM_PREFIX_MAX && PEM_NUMLIKE.test(text.slice(s, rs))) return line("short", looksRandom(text.slice(rs, te)));
    if (PEM_PROSE.test(content)) return line("prose");
    return line("other");
}
const PEM_ESC_STOP = /\\n|(?<!\\)"/g;
/** The line starting at `s`: content end and the next line's start (-1: none; `stop`: a JSON string ended there). */
function pemLineAt(text: string, s: number, sep: PemSep): { le: number; next: number; stop: boolean } {
    if (sep === "nl") {
        const i = text.indexOf("\n", s);
        if (i < 0) return { le: text.length, next: -1, stop: false };
        return { le: i > s && text[i - 1] === "\r" ? i - 1 : i, next: i + 1, stop: false };
    }
    PEM_ESC_STOP.lastIndex = s;
    const m = PEM_ESC_STOP.exec(text);
    if (!m) return { le: text.length, next: -1, stop: false };
    if (m[0] === '"') return { le: m.index, next: -1, stop: true };
    return { le: text.startsWith("\\r", m.index - 2) && m.index - 2 >= s ? m.index - 2 : m.index, next: m.index + 2, stop: false };
}
/** Separator right at `k` (after optional whitespace already skipped): the style and the next line's start. */
function pemSepAt(text: string, k: number): { sep: PemSep; next: number } | undefined {
    if (text[k] === "\n") return { sep: "nl", next: k + 1 };
    if (text[k] === "\r" && text[k + 1] === "\n") return { sep: "nl", next: k + 2 };
    if (text.startsWith("\\n", k)) return { sep: "esc", next: k + 2 };
    if (text.startsWith("\\r\\n", k)) return { sep: "esc", next: k + 4 };
    return undefined;
}
const isWs = (c: string | undefined) => c === " " || c === "\t";
/**
 * End of an unclosed private-key block whose header is [hs, he): base64 right after the header on its line (glued, or
 * flattened with spaces) and then the line walk down. text.length when the walk reaches the end of the text.
 */
function pemOpenEnd(text: string, hs: number, he: number): number {
    let k = he;
    while (isWs(text[k])) k++;
    if (k >= text.length) return text.length;
    let end = he;
    for (let m; (PEM_ARMOR_INLINE.lastIndex = k, m = PEM_ARMOR_INLINE.exec(text));) { // inline armor: masked, then the body
        k += m[0].length;
        end = k;
        if (k >= text.length) return text.length;
    }
    let s = -1, sep: PemSep = "nl";
    if (IS_PEM_BODY[text.charCodeAt(k)]) { // same-line run(s)
        for (let first = true; ;) {
            let r = k;
            while (r < text.length && IS_PEM_BODY[text.charCodeAt(r)]) r++;
            if (r === text.length) return text.length;
            let w = r;
            while (isWs(text[w])) w++;
            if (w >= text.length) return text.length;
            const sp = pemSepAt(text, w);
            // a short word: prose after the header, or after the run unless it ends the line or looks random (`QUJD`)
            if (r - k < PEM_RUN_MIN && (first || (!sp && !looksRandom(text.slice(k, r))))) break;
            end = r; first = false;
            if (sp) { s = sp.next; sep = sp.sep; break; }
            if (w === r || !IS_PEM_BODY[text.charCodeAt(w)]) break;
            k = w;
        }
        if (s < 0) return end;
    } else {
        const sp = pemSepAt(text, k);
        if (!sp) return end; // `-----BEGIN … PRIVATE KEY-----` mentioned in prose: only the header (and inline armor)
        s = sp.next; sep = sp.sep;
    }
    let gaps = 0;
    for (;;) {
        if (s >= text.length) return text.length;
        const { le, next, stop } = pemLineAt(text, s, sep);
        const l = pemLine(text, s, le, sep);
        if (l.kind === "prose") return end;
        if (l.kind === "body" || l.kind === "armor" || (l.kind === "short" && l.random)) { end = l.te; gaps = 0; }
        else if (++gaps > 2) return end;
        if (next < 0 && !stop) return text.length; // reached the end of the text still inside the block
        if (stop) return end;
        s = next;
    }
}
/**
 * Start of the masked range for an END with no BEGIN at `at`: base64 right before it on its line (glued or flattened
 * with spaces), then the line walk up (a PGP CRC line is taken; a first line that starts the text or `min` is taken as a
 * body cut at its start). Never before `min` (text already emitted).
 */
function pemOrphanStart(text: string, at: number, min: number): number {
    let from = at;
    let k = at;
    while (k > min && isWs(text[k - 1])) k--;
    // an escaped newline right before the END (a JSON/C string: `…AAAA\n-----END`): the END starts a line, so the walk
    // starts above it (the `n` of the escape is not base64 of a same-line run)
    const escBefore = k - 2 >= min && text[k - 1] === "n" && text[k - 2] === "\\" && text[k - 3] !== "\\";
    for (; !escBefore && k > min && IS_PEM_BODY[text.charCodeAt(k - 1)];) { // same-line run(s)
        let r = k;
        while (r > min && IS_PEM_BODY[text.charCodeAt(r - 1)]) r--;
        const atLineStart = r === min || r === 0 || text[r - 1] === "\n" || (text[r - 1] === "n" && text[r - 2] === "\\") || text[r - 1] === '"';
        // a short word that is neither at a line start nor random-looking (`see the -----END …`) ends the run (also
        // as the first token, symmetric with pemOpenEnd)
        if (k - r < PEM_RUN_MIN && !atLineStart && !looksRandom(text.slice(r, k))) break;
        from = r;
        let w = r;
        while (w > min && isWs(text[w - 1])) w--;
        if (w === r) break;
        k = w;
    }
    // the line holding `from`: a short prefix before it, then a separator (or the text start)
    let ls = from, sep: PemSep | undefined = escBefore ? "esc" : undefined;
    if (escBefore) ls = k;
    while (!escBefore && ls > min && from - ls <= PEM_PREFIX_MAX) {
        if (text[ls - 1] === "\n") { sep = "nl"; break; }
        if (text[ls - 1] === "n" && text[ls - 2] === "\\") { sep = "esc"; break; }
        if (text[ls - 1] === '"') break;
        ls--;
    }
    if (!sep) return from;
    let cur = ls, gaps = 0;
    for (;;) {
        let le: number;
        if (sep === "nl") { if (cur - 1 < min || text[cur - 1] !== "\n") break; le = cur - 1; if (le > min && text[le - 1] === "\r") le--; }
        else { if (cur - 2 < min || text[cur - 1] !== "n" || text[cur - 2] !== "\\") break; le = cur - 2; if (le - 2 >= min && text.startsWith("\\r", le - 2)) le -= 2; }
        let s = le, quote = false;
        if (sep === "nl") while (s > min && text[s - 1] !== "\n") s--;
        else while (s > min && !(text[s - 1] === "n" && text[s - 2] === "\\")) { if (text[s - 1] === '"' && text[s - 2] !== "\\") { quote = true; break; } s--; }
        const l = pemLine(text, s, le, sep);
        const atStart = s === min || s === 0;
        if (l.kind === "prose") break;
        if (l.kind === "body" || l.kind === "short" && (l.random || atStart)) { from = l.rs; gaps = 0; }
        else if (l.kind === "armor") { from = s; gaps = 0; }
        else if (++gaps > 2) break;
        if (quote) break;
        cur = s;
    }
    return from;
}
/**
 * Private-key material replaced by `rep` (display level). Linear. A BEGIN with its END: the whole block. A BEGIN with
 * no END after it: the header and the walk down (pemOpenEnd; to the end of the text when the walk reaches it). An END
 * with no BEGIN before it: the END and the walk up (pemOrphanStart). Fail closed: see the line kinds above.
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
const bodyLike = (l: Pick<PemLine, "kind" | "random">) => l.kind === "body" || l.kind === "armor" || (l.kind === "short" && l.random);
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
    return new StreamingPrefix(mask).get(text);
}

/**
 * maskedStreamingPrefix for one growing text (a streamed text/thinking block), incremental: the part already released
 * is cached and only the newly safe part is masked, so a long stream costs O(n) masking instead of O(n^2). Cuts are at
 * whitespace, never inside a known secret (even one containing whitespace) or an open PEM block, so masking piece by
 * piece gives the same result. If the text does not extend the cached prefix, it starts over; once redacting mode
 * dropped text (see STREAM_HOLD_MAX), a safe point that moves back never re-releases it. `held` is at most the cap plus one
 * step.
 */
export class StreamingPrefix {
    private src = ""; // the raw prefix already handled (masked and released, or dropped by redacting mode)
    private out = "";
    private pem: PemHold;
    private red: PemRedact | undefined; // redacting mode (a held block passed the cap)
    private redFrom = 0;                // text position of the redactor's position 0
    private fed = 0;                    // text fed to the redactor so far
    private redacted = false;           // some text was dropped: never start over from text before it
    private redOpen = false;            // the redacted block was an open one (tracking can be reused on resume)
    private redScanned = 0;             // text tracked when it was dropped
    private seenUntil = 0;              // text present at the last cap trip (held while over the cap)
    private last = 0;                   // length of the last text
    /** Characters of the last text not released or dropped yet (plus what redacting mode keeps). */
    get held(): number { return this.last - this.src.length + (this.red?.keptLength ?? 0); }
    constructor(private mask: (s: string) => string = maskExec, private cap = STREAM_HOLD_MAX) { this.pem = new PemHold(mask !== maskExec); }
    get(text: string): string {
        // Streamed blocks only grow; if this text does not extend the cached prefix (full comparison), start over.
        if (this.src && !text.startsWith(this.src)) this.reset();
        this.last = text.length;
        for (;;) {
            if (this.red) {
                if (text.length <= this.fed) return this.out;
                const at = this.red.feed(text.slice(this.fed));
                this.fed = text.length;
                this.src = text.slice(0, this.fed);
                if (at < 0) return this.out;
                const p = this.redFrom + at; // normal streaming resumes here (after an END, or at a line that ends the block)
                this.red = undefined;
                this.src = text.slice(0, p);
                if (this.redOpen && p <= this.redScanned) this.pem.reopen(p, text); // inside text already tracked: no rescan
                else { this.pem = new PemHold(this.mask !== maskExec); this.pem.skipTo(p); }
            }
            let cut = safeCut(text, this.pem, this.src.length);
            if (cut < this.src.length) { // the safe point moved back: recompute (never before dropped text)
                if (this.redacted) cut = this.src.length;
                else { this.reset(); cut = safeCut(text, this.pem); }
            }
            if (cut > this.src.length) {
                this.out += this.mask(text.slice(this.src.length, cut));
                this.src = text.slice(0, cut);
            }
            // A held block (open, or a body-like run) right at the cut that passed the cap: shown as one [REDACTED],
            // never released; what continues in it is dropped (PemRedact).
            const hs = this.pem.holdStart();
            if (hs < 0 || hs !== this.src.length) return this.out;
            const over = text.length - hs > this.cap;
            if (this.mask === maskExec) { // execution level: past the cap the held text is released as it is
                if (!over) return this.out;
                this.pem.giveUp();
                continue;
            }
            // display level: past the cap; or an open block whose BEGIN was in text held while over the cap (as StreamMasker)
            if (!over && !(this.pem.open === hs && hs < this.seenUntil)) return this.out;
            const hdr = this.pem.open === hs ? PEM_BEGIN_AT.exec(text.slice(hs, hs + 256)) : null;
            const pre = hdr ? 0 : runPrefix(text, hs);
            this.out += (pre ? this.mask(text.slice(hs, hs + pre)) : "") + "[REDACTED]";
            this.red = new PemRedact(!!hdr);
            this.redFrom = this.fed = hs + (hdr ? hdr[0].length : pre);
            this.redacted = true;
            this.redOpen = !!hdr;
            this.redScanned = this.seenUntil = text.length;
        }
    }
    private reset() {
        this.src = ""; this.out = ""; this.pem = new PemHold(this.mask !== maskExec);
        this.red = undefined; this.redFrom = 0; this.fed = 0; this.redacted = false; this.redOpen = false; this.redScanned = this.seenUntil = 0;
    }
}

const REDACT_KEEP = 4096;
/**
 * A body-like run held from `from` (a line start): the length of its first line's prefix (indent, line number, quote
 * marker; at most 80 characters, before the base64 run) that display masking keeps in front of [REDACTED]; 0 when that
 * line is not complete yet or has none.
 */
function runPrefix(text: string, from: number): number {
    const nl = text.indexOf("\n", from);
    if (nl < 0) return 0;
    const l = pemLine(text, from, nl > from && text[nl - 1] === "\r" ? nl - 1 : nl, "nl");
    return l.kind === "body" || l.kind === "short" ? l.rs - from : 0;
}
const PEM_BEGIN_AT = new RegExp(`^${PEM_HDR.replace("%s", "BEGIN")}`, "i");
/**
 * Redacting mode of a stream whose held block passed the hold cap (display level; see STREAM_HOLD_MAX). Text is fed piece by piece and
 * dropped, except from the position where normal streaming resumes, which feed() returns: right after an END header
 * (the END itself is dropped), at the start of a prose line, or at the first of three gap lines in a row (the block
 * ended before them; gap lines right before a prose line are kept too). Body, armor and random short lines are dropped,
 * and so are gap lines followed by more body. A line longer than REDACT_KEEP is dropped as body when it has a 16+
 * base64 run, else counted as a gap (and not kept). The same line rules as the display walk (pemOpenEnd), so the
 * stream ends the block where display masking does. Memory: at most REDACT_KEEP characters (gap lines and the current
 * line) plus a 300-character tail for an END header split across pieces.
 */
export class PemRedact {
    private pos = 0;        // characters fed
    private base = 0;       // position of the last piece fed
    private kept = "";      // text from keptFrom on that may still be released
    private keptFrom = 0;   // -1: the current line is too long to keep
    private lineStart = 0;
    private gapFrom = 0;    // where a resume starts: the newline after the last body line, else the first gap line
                            // after it (0: the start, e.g. right after the header); -1: lost (too long to keep)
    private gaps: number;
    private lineRun = 0;
    private lineLong = false; // the current line has a 16+ base64 run
    private tail = "";      // the end of the current line (an END header split across pieces)
    /** afterHeader: fed from right after a BEGIN header; a blank rest of that line is not a gap. */
    constructor(afterHeader = false) { this.gaps = afterHeader ? -1 : 0; }
    get keptLength(): number { return this.kept.length + this.tail.length; }
    /** Feed the next piece. Returns the position (counted over everything fed) where normal streaming resumes, or -1. */
    feed(piece: string): number {
        const base = this.base = this.pos;
        this.pos += piece.length;
        for (let i = 0; ;) {
            const nl = piece.indexOf("\n", i);
            const le = nl < 0 ? piece.length : nl;
            // an END header on this line (one never spans lines; it may have started in the last piece: `tail`)
            const pre = i === 0 ? this.tail : "";
            const m = PEM_END_ONE.exec(pre + piece.slice(i, le));
            if (m) return base + i - pre.length + m.index + m[0].length;
            this.add(piece.slice(i, nl < 0 ? piece.length : nl + 1));
            if (nl < 0) { this.tail = (pre + piece.slice(i)).slice(-300); return -1; }
            this.tail = "";
            const r = this.endLine(base + nl + 1);
            if (r >= 0) return r;
            i = nl + 1;
        }
    }
    /** The fed text from position `at` (returned by feed) to the end of `piece` (the last piece fed). */
    textFrom(at: number, piece: string): string {
        if (at >= this.base) return piece.slice(at - this.base);
        return this.kept.slice(at - this.keptFrom, this.base - this.keptFrom) + piece;
    }
    private add(seg: string) {
        for (let k = 0; k < seg.length && !this.lineLong; k++) {
            if (IS_PEM_BODY[seg.charCodeAt(k)]) { if (++this.lineRun >= PEM_RUN_MIN) this.lineLong = true; } else this.lineRun = 0;
        }
        if (this.keptFrom < 0) return;
        this.kept += seg;
        if (this.kept.length <= REDACT_KEEP) return;
        const cur = this.lineStart - this.keptFrom;
        if (cur > 0 && this.kept.length - cur <= REDACT_KEEP) { // drop the gap lines kept so far (masked), keep this line
            this.kept = this.kept.slice(cur);
            this.keptFrom = this.lineStart;
            if (this.gapFrom >= 0) this.gapFrom = this.lineStart;
        } else { this.kept = ""; this.keptFrom = -1; this.gapFrom = -1; }
    }
    private endLine(next: number): number {
        const start = this.lineStart;
        let l: Pick<PemLine, "kind" | "random">;
        if (this.keptFrom >= 0) {
            const t = this.kept.slice(start - this.keptFrom).replace(/\r?\n$/, "");
            l = t.length ? pemLine(t, 0, t.length, "nl") : { kind: "blank", random: false };
        } else l = { kind: this.lineLong ? "body" : "other", random: false };
        const long = this.keptFrom < 0;
        this.lineStart = next; this.lineRun = 0; this.lineLong = false;
        if (bodyLike(l as PemLine)) { // dropped; a resume starts at this line's newline (display keeps it after [REDACTED])
            const term = !long && this.kept.endsWith("\r\n") ? "\r\n" : "\n";
            this.gaps = 0; this.kept = term; this.keptFrom = this.gapFrom = next - term.length;
            return -1;
        }
        if (l.kind === "prose") return this.gapFrom >= 0 ? this.gapFrom : start;
        if (!long && this.gapFrom < 0) this.gapFrom = start;
        if (++this.gaps > 2) return this.gapFrom >= 0 ? this.gapFrom : next;
        if (long) { this.kept = ""; this.keptFrom = next; }
        return -1;
    }
}

/**
 * Incremental private-key block tracking for one growing text (safeCut, StreamMasker): every block present (BEGIN to
 * its END, an orphan END with the body lines above it, or a BEGIN with no END yet: from it onwards), so a cut is never
 * placed inside one. A cut inside a block left body lines with no header in a later piece, which display masking
 * cannot recognize. Only text not searched before is searched again (plus a short overlap for a header still
 * arriving), so tracking costs O(n) over a whole stream, not O(n) per chunk (a 66 KB open block in 16-byte chunks
 * took 324 ms). Pairing follows maskPem: a BEGIN takes the next END; an END with no open BEGIN is an orphan.
 */
export class PemHold {
    starts: number[] = []; // closed blocks, sorted and disjoint: [starts[i], ends[i])
    ends: number[] = [];
    open = -1;             // start of a BEGIN with no END yet, -1: none
    private done = 0;      // end of the last header consumed (searches never restart before it)
    private scanned = 0;   // searched up to here
    // Body-like runs (only with bodyHold): consecutive body/short/armor lines (crossing up to 2 gap lines) that an END
    // arriving later would turn into an orphan block, and an incomplete last line that already has a 16+ base64 run.
    private lineFrom = 0;  // start of the first line not classified yet
    private run = -1;      // start of the current body-like run, -1: none
    private hasBody = false;
    private gaps = 0;
    private tailScan = 0;
    private tailRun = 0;
    private tailLong = false;
    private floor = 0;     // nothing before this position is tracked (skipTo)
    private openHe = 0;    // end of the open BEGIN header
    private openDecided = true;
    /** bodyHold: also hold body-like runs (for masks that mask PEM blocks piece by piece; see StreamMasker). */
    constructor(readonly bodyHold = false) {}
    /** The text lost its first n characters (StreamMasker released them; never inside a block or a held run). */
    shift(n: number) {
        let k = 0;
        while (k < this.ends.length && this.ends[k]! <= n) k++;
        this.starts = this.starts.slice(k).map((x) => Math.max(0, x - n));
        this.ends = this.ends.slice(k).map((x) => x - n);
        if (this.open >= 0) this.open = Math.max(0, this.open - n);
        this.done = Math.max(0, this.done - n);
        this.scanned = Math.max(0, this.scanned - n);
        this.lineFrom = Math.max(0, this.lineFrom - n);
        if (this.run >= 0) this.run = Math.max(0, this.run - n);
        this.tailScan = Math.max(0, this.tailScan - n);
        this.openHe = Math.max(0, this.openHe - n);
    }
    /** Track only text from position n on (the text before it was released or dropped). */
    skipTo(n: number) { this.done = this.scanned = this.lineFrom = this.tailScan = this.floor = n; }
    /**
     * Redacting mode dropped the open block and resumed at p, inside the text already tracked (which therefore holds no
     * END after that block): headers from p on are searched again (one regex pass; a mention closes at once, see
     * decide), body-like run state stays valid (a resume is at a line that ended any run, by the same line rules).
     */
    reopen(p: number, text: string) {
        this.open = -1;
        this.done = this.scanned = this.floor = Math.max(this.floor, p);
        this.find(text);
    }
    /** Start of what is held: an open block or a body-like run (the earlier), or -1. */
    holdStart(): number {
        const h = this.holdPoint();
        return this.open >= 0 ? (h >= 0 ? Math.min(h, this.open) : this.open) : h;
    }
    /** Start of the body-like run that must not be released yet, or -1. */
    /** holdPoint is only the last, unfinished line (a 16+ base64 run in it, no body-like line above). */
    get tailOnly(): boolean { return this.bodyHold && this.tailLong && this.run < 0; }
    holdPoint(): number {
        if (!this.bodyHold) return -1;
        if (this.tailLong) return this.run >= 0 ? this.run : this.lineFrom;
        return this.run >= 0 && this.hasBody ? this.run : -1;
    }
    private trackBody(text: string) {
        for (let i = text.indexOf("\n", this.lineFrom); i >= 0; i = text.indexOf("\n", this.lineFrom)) {
            const ls = this.lineFrom;
            const l = pemLine(text, ls, i > ls && text[i - 1] === "\r" ? i - 1 : i, "nl");
            if (l.kind === "body" || l.kind === "armor" || (l.kind === "short" && l.random)) {
                if (this.run < 0) this.run = ls;
                if (l.kind === "body") this.hasBody = true;
                this.gaps = 0;
            } else if (l.kind === "prose" || (this.run >= 0 && ++this.gaps > 2)) { this.run = -1; this.hasBody = false; this.gaps = 0; }
            this.lineFrom = i + 1;
        }
        if (this.tailScan < this.lineFrom) { this.tailScan = this.lineFrom; this.tailRun = 0; this.tailLong = false; }
        for (let i = this.tailScan; i < text.length; i++) {
            if (IS_PEM_BODY[text.charCodeAt(i)]) { if (++this.tailRun >= PEM_RUN_MIN) this.tailLong = true; } else this.tailRun = 0;
        }
        this.tailScan = text.length;
    }
    /** Record the headers in `text` not seen yet; an orphan END's body is searched no further back than `min`. */
    find(text: string, min = 0): void {
        const OVER = 256; // a header still arriving at the end of the last search is found next time
        PEM_ANY.lastIndex = Math.max(this.done, this.scanned - OVER);
        for (let m; (m = PEM_ANY.exec(text));) {
            const e = m.index + m[0].length;
            const isEnd = m[0][5] === "E" || m[0][5] === "e";
            if (this.open >= 0 && !this.openDecided) this.decide(text, m.index);
            if (this.open >= 0) { if (isEnd) { this.starts.push(this.open); this.ends.push(e); this.open = -1; } }
            else if (isEnd) { this.starts.push(pemOrphanStart(text, m.index, Math.max(min, this.done))); this.ends.push(e); }
            else { this.open = m.index; this.openHe = e; this.openDecided = false; }
            this.done = e;
        }
        this.scanned = text.length;
        if (this.open >= 0 && !this.openDecided) this.decide(text, text.length);
        if (this.bodyHold) this.trackBody(text);
    }
    /**
     * Whether a BEGIN with no END yet is an open block (held) or already ended: the walk down (pemOpenEnd) over at most
     * the first 400 characters after the header. A header mentioned in prose (`grep` output, docs) or followed by prose
     * ends right there: a closed block [BEGIN, end), so nothing after it is held. Undecided (held) while the text after
     * the header is still shorter than that and the walk reaches its end. `limit`: the next header (not walked past).
     */
    private decide(text: string, limit: number) {
        const lim = Math.min(limit, this.openHe + 400);
        let end = pemOpenEnd(lim < text.length ? text.slice(0, lim) : text, this.open, this.openHe);
        // the walk stopped at the last line, still arriving (inline armor, a word, a header being completed: `-----END
        // PRIV`): only blanks between the block's end and that line: undecided until it ends
        if (end < lim && lim === text.length) {
            const tail = text.slice(end, lim);
            if (!tail.includes('"')) {
                const esc = tail.lastIndexOf("\\n");
                const nl = Math.max(tail.lastIndexOf("\n"), esc < 0 ? -1 : esc + 1);
                if (nl < 0 || /^(?:\s|\\[nrt])*$/.test(tail.slice(0, nl + 1))) return;
            }
        }
        if (end < lim) {
            // the block's end leaves the blanks after it (a cut there masks the same as display masking of the whole)
            while (end > this.openHe && (text[end - 1] === " " || text[end - 1] === "\t")) end--;
            this.starts.push(this.open); this.ends.push(end); this.open = -1;
        }
        else if (lim < limit || lim === this.openHe + 400) this.openDecided = true; // body-like content follows: open
    }
    /**
     * Stop holding what is held now (an open block, a body-like run): the stream passed the hold cap and releases it as
     * it is (StreamMasker/StreamingPrefix with an execution-level mask; display masking of the whole text masks it).
     */
    giveUp() {
        this.open = -1;
        this.run = -1; this.hasBody = false; this.gaps = 0;
        this.tailLong = false; this.tailRun = 0;
    }
    /**
     * `cut`, moved to the start of the block it would fall inside (if any), before an open block or a held body-like
     * run, and never inside a header still arriving at the end of `text` (`…-----END RSA PRIVATE `).
     */
    outside(cut: number, text: string): number {
        if (this.open >= 0 && this.open < cut) cut = this.open;
        const h = this.holdPoint();
        if (h >= 0 && h < cut) cut = h;
        const w = Math.max(this.floor, text.length - 300); // only a header still arriving at the end (bounded search)
        const j = cut > w ? text.slice(w, cut).lastIndexOf("-----") : -1;
        if (j >= 0 && /^-----(?:BEGIN|END) [A-Za-z0-9 ]*-{0,4}$/i.test(text.slice(w + j))) cut = w + j;
        let lo = 0, hi = this.starts.length - 1, i = -1; // last block starting before the cut
        while (lo <= hi) { const mid = (lo + hi) >> 1; if (this.starts[mid]! < cut) { i = mid; lo = mid + 1; } else hi = mid - 1; }
        if (i < 0) return cut;
        const e = this.ends[i]!;
        if (cut < e) return this.starts[i]!;
        // not right after a block and blanks: masked alone, a block ending a piece takes the blanks after it
        return cut > e && /^[ \t]+$/.test(text.slice(e, cut)) ? e : cut;
    }
}

/**
 * Length of the prefix that can be masked and released now: up to the last whitespace at least
 * max(HOLD_BACK, longest known secret - 1) characters before the end, never inside an occurrence of a known secret
 * (which may itself contain whitespace: a `Bearer …` header value, a passphrase), and never inside a PEM private-key
 * block (BEGIN to END; from an unterminated BEGIN onwards; an orphan END with its body lines): see PemHold.
 * Why that is enough: with that hold-back, any secret starting before the cut is already complete in `text`, so a
 * straddling occurrence is found by search and the cut moves before it; nothing released can end in a secret's prefix.
 */
function safeCut(text: string, pem: PemHold, min = 0): number {
    const limit = text.length - Math.max(HOLD_BACK, longestKnownSecret() - 1);
    if (limit <= 0) return 0;
    const wsBefore = (i: number) => Math.max(text.lastIndexOf(" ", i), text.lastIndexOf("\n", i), text.lastIndexOf("\t", i)) + 1;
    let cut = wsBefore(limit);
    pem.find(text, min);
    for (let prev = -1; cut > 0 && cut !== prev;) {
        prev = cut;
        for (const sec of known) { // an occurrence straddling the cut lies within sec.length - 1 of it (bounded search)
            const from = Math.max(0, cut - sec.length + 1);
            const i = text.slice(from, cut + sec.length - 1).indexOf(sec);
            if (i >= 0) cut = wsBefore(from + i - 1); // back to whitespace before the secret
        }
        cut = pem.outside(cut, text); // never inside a private-key block: before its start (it is released whole later)
    }
    return Math.max(0, cut);
}

/**
 * Most a stream holds: the no-whitespace forced release (StreamMasker.forcedFlush) and the hold cap of a private-key
 * block (an open BEGIN, or with a PEM-masking mask a body-like run). Past the cap an execution-level stream (maskExec:
 * the bash tool's output, which is also the model's tool result and the stored copy) releases the held text as it is
 * and stops holding that block: masking it is left to the display stage (maskAll of the whole text; for a live text,
 * liveVisible). A display-level stream (a PEM-masking mask, nothing after it) instead drops it as one [REDACTED] and
 * what continues in the block (PemRedact).
 */
export const STREAM_HOLD_MAX = 64 * 1024;
const PARK_MIN = 4096;
/**
 * Masks streamed chunks: holds back the unsafe tail until more text arrives or flush() is called. A held private-key
 * block is held up to the cap (see STREAM_HOLD_MAX); memory stays at most the cap plus one chunk (`held`).
 */
export class StreamMasker {
    private pending = "";
    private pem: PemHold;
    private red: PemRedact | undefined;
    // Parked: a hold at the start of `pending` (an open block, a held body-like run) longer than PARK_MIN: new chunks are
    // only collected and checked for what ends the hold (an END header; for a run, a line that is not body-like) or the
    // cap, with no rescans of the growing text: O(n) for the whole stream.
    private parked: string[] | undefined;
    private parkedLen = 0;
    private parkedWhy: "open" | "body" = "open";
    private parkedTail = "";
    private parkedLine = "";
    private readonly display: boolean;
    constructor(private emit: (text: string) => void, private mask: (s: string) => string = maskExec, private cap = STREAM_HOLD_MAX) {
        this.display = mask !== maskExec;
        this.pem = new PemHold(this.display);
    }
    /** Characters held now (pending and parked text, or what redacting mode keeps). */
    get held(): number { return this.pending.length + this.parkedLen + (this.red?.keptLength ?? 0); }
    push(chunk: string) {
        if (this.red) {
            const at = this.red.feed(chunk);
            if (at < 0) return;
            this.pending = this.red.textFrom(at, chunk);
            this.red = undefined;
            this.pem = new PemHold(this.display);
        } else if (this.parked) {
            this.parked.push(chunk);
            this.parkedLen += chunk.length;
            this.parkedTail = (this.parkedTail + chunk).slice(-512);
            let release = PEM_END_ONE.test(this.parkedTail);
            if (!release && this.parkedWhy === "body") {
                this.parkedLine += chunk;
                // only a chunk with a newline completes a line (no rescans of a long line)
                if (chunk.includes("\n")) for (let i; !release && (i = this.parkedLine.indexOf("\n")) >= 0;) {
                    const line = this.parkedLine.slice(0, i).replace(/\r$/, "");
                    this.parkedLine = this.parkedLine.slice(i + 1);
                    const k = pemLine(line, 0, line.length, "nl").kind;
                    if (k === "prose" || k === "other") release = true; // the run may end here: back to the full check
                }
                if (this.parkedLine.length > 4096) this.parkedLine = this.parkedLine.slice(-4096);
            }
            if (!release && this.pending.length + this.parkedLen <= this.cap) return;
            this.pending += this.parked.join("");
            this.parked = undefined;
            this.parkedLen = 0;
        } else this.pending += chunk;
        this.process();
    }
    private process() {
        // `seen` (display level): the start of `pending` that was held while over the cap; a BEGIN in it is over the cap
        // too (redacted right away, not held up to the cap again: linear for a stream of many BEGIN + prose lines)
        for (let seen = 0; ;) {
            const before = this.pending.length;
            const cut = safeCut(this.pending, this.pem);
            if (cut > 0) this.release(cut);
            else if (this.pending.length > STREAM_HOLD_MAX) this.forcedFlush(); // no whitespace for 64 KB: release a safe part
            seen = Math.max(0, seen - (before - this.pending.length));
            if (this.pem.holdStart() !== 0) return;
            const over = this.pending.length > this.cap;
            if (!this.display) { // execution level: past the cap, release the held text as it is (display masks it)
                if (!over) { if (this.pending.length > PARK_MIN) this.park(); return; }
                this.pem.giveUp();
                continue;
            }
            if (!over && !(this.pem.open === 0 && seen > 0)) { if (this.pending.length > PARK_MIN) this.park(); return; }
            const hdr = this.pem.open === 0 ? PEM_BEGIN_AT.exec(this.pending.slice(0, 256)) : null;
            const pre = hdr ? 0 : runPrefix(this.pending, 0);
            if (pre) this.emit(this.mask(this.pending.slice(0, pre)));
            this.emit("[REDACTED]"); // display level: the held block passed the cap and is never released
            const red = new PemRedact(!!hdr);
            const off = hdr ? hdr[0].length : pre;
            const at = red.feed(this.pending.slice(off));
            if (at < 0) { this.red = red; this.pending = ""; this.pem = new PemHold(this.display); return; }
            this.pending = this.pending.slice(off + at);
            seen = this.pending.length;
            if (hdr) { this.pem.shift(off + at); this.pem.reopen(0, this.pending); }
            else this.pem = new PemHold(this.display);
        }
    }
    private park() {
        this.parked = [];
        this.parkedLen = 0;
        this.parkedWhy = this.pem.open === 0 ? "open" : "body";
        this.parkedTail = this.pending.slice(-512);
        this.parkedLine = this.pending.slice(this.pending.lastIndexOf("\n") + 1).slice(-4096);
    }
    flush() {
        if (this.red) { // display level: the stream ended inside a dropped block; its last line ends here (prose after it is kept)
            const red = this.red;
            this.red = undefined;
            const at = red.feed("\n");
            this.pending = at < 0 ? "" : red.textFrom(at, "\n").slice(0, -1);
            this.pem = new PemHold(this.display);
            if (this.pending) { this.process(); if (this.red) { this.red = undefined; this.pending = ""; } }
        }
        if (this.parked) { this.pending += this.parked.join(""); this.parked = undefined; this.parkedLen = 0; }
        if (this.pending) { const out = this.pending; this.pending = ""; this.pem = new PemHold(this.display); this.emit(this.mask(out)); }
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
        this.pem.find(p);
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
            cut = this.pem.outside(cut, p); // never inside a private-key block (one with no END yet is held whole)
        }
        if (cut <= 0) return;
        this.release(cut);
    }
}

/**
 * A live (still growing) text as the browser may see it, before display masking (agent.ts summarize: maskDeep, i.e.
 * maskAll): the answer still streaming, a running tool's output. Those come from execution-level streams, which do not
 * hold body-like runs (maskExec masks no PEM; past the cap they release open blocks too), and display masking of a
 * growing text cannot know yet whether body lines will be followed by an END (an orphan block: `tail -n +2 key.pem`,
 * a retained tail). So, fail closed, the trailing body-like run (body, armor and random short lines crossing up to 2
 * gap lines, or a last line with a 16+ base64 run; see PemHold.trackBody) is replaced by [REDACTED] (its first line's
 * prefix kept), unless it is the body of a block whose header is not a private key's (a certificate, a public key).
 * A header still arriving at the end is left out. An open BEGIN at the end is masked by maskAll itself (the walk down
 * reaches the end of the text). The finished text is shown with maskAll alone: an END that arrives masks the run there
 * too; a run that ends without one (base64 that is not a key) is shown then.
 */
export function liveVisible(text: string): string {
    const pem = new PemHold(true);
    pem.find(text);
    let h = pem.holdPoint();
    if (h >= 0 && pem.tailOnly) h = bodyTail(text, h);
    if (h >= 0 && publicBody(text, h)) h = -1;
    let cut = h >= 0 ? h + runPrefix(text, h) : text.length;
    const w = Math.max(0, text.length - 300);
    const j = text.slice(w).lastIndexOf("-----");
    if (j >= 0 && w + j < cut && /^-----(?:BEGIN|END) [A-Za-z0-9 ]*-{0,4}$/i.test(text.slice(w + j))) cut = w + j; // header arriving
    return h >= 0 ? `${text.slice(0, cut)}[REDACTED]` : text.slice(0, cut);
}
/**
 * The unfinished last line (from `ls`): only its trailing part that can still turn out to be key body before an END
 * on this line (base64 tokens, blanks, escaped newlines of a JSON/C string; see pemOrphanStart) matters. Its start
 * when that part has a 16+ base64 run, else -1 (a long minified line is shown; a data URI at its end is not, yet).
 */
function bodyTail(text: string, ls: number): number {
    let d = text.length, run = 0, long = false;
    while (d > ls) {
        const c = text.charCodeAt(d - 1);
        if (IS_PEM_BODY[c]) { if (++run >= PEM_RUN_MIN) long = true; d--; continue; }
        run = 0;
        if (c === 32 || c === 9) { d--; continue; }
        if (c === 92 && (d === text.length || text[d] === "n" || text[d] === "r")) { d--; continue; } // the backslash of an escaped newline
        break;
    }
    return long ? d : -1;
}
/** The run starting at `h` follows (over blank and armor lines) a BEGIN header that is not a private key's. */
function publicBody(text: string, h: number): boolean {
    let e = h - 1; // the newline ending the line above
    for (let n = 0; n < 6 && e > 0; n++) {
        const s = text.lastIndexOf("\n", e - 1) + 1;
        const line = text.slice(s, e).trim();
        if (/^-----BEGIN [A-Z0-9 ]+-----$/i.test(line)) return !/PRIVATE KEY/i.test(line);
        if (line && !PEM_ARMOR.test(line)) return false;
        e = s - 1;
    }
    return false;
}
