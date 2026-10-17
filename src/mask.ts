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
const ASSIGNMENT = /\b([A-Za-z][A-Za-z0-9_.-]*)(["']?\s*[:=]\s*["']?)([^\s"'`,;()[\]{}<>=:$][^\s"'`,;()[\]{}<>]{5,})/g;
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
const URL_USERINFO = /(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)[^\s@/]+@/gi;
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

// The login token is never held in plaintext by the server (only its sha256). Token-shaped candidates (exactly 43
// base64url characters, not part of a longer run) are hashed and compared, so a token that leaks into tool output is
// masked/refused even though it was never registered. No false positives: only an exact hash match counts.
const TOKEN_CANDIDATE = /(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/g;
let tokenMatcher: ((candidate: string) => boolean) | undefined;
export function setTokenMatcher(fn: ((candidate: string) => boolean) | undefined): void {
    tokenMatcher = fn;
}
const isToken = (c: string) => { try { return !!tokenMatcher?.(c); } catch { return false; } };

const maskKnown = (text: string) => {
    let out = text;
    for (const s of known) if (out.includes(s)) out = out.split(s).join("[REDACTED]");
    if (tokenMatcher) out = out.replace(TOKEN_CANDIDATE, (c) => (isToken(c) ? "[REDACTED]" : c));
    return out;
};

/** True if the text contains an exact registered secret value (or the login token, by hash). */
export function containsKnownSecret(text: string): boolean {
    for (const s of known) if (text.includes(s)) return true;
    if (tokenMatcher) for (const m of text.matchAll(TOKEN_CANDIDATE)) if (isToken(m[0])) return true;
    return false;
}

/** Execution level: exact known secret values only (no patterns, no heuristics). */
export function maskExec(text: string): string {
    return maskKnown(text);
}

/** Display level (UI, logs): exact known secret values first, then every pattern and heuristic. */
export function maskAll(text: string): string {
    return maskSecrets(maskKnown(text)).text;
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
            if (this.pending.length > 64 * 1024) this.flush(); // no whitespace at all for 64 KB: emit masked anyway
            return;
        }
        const out = this.pending.slice(0, cut);
        this.pending = this.pending.slice(cut);
        this.emit(this.mask(out));
    }
    flush() {
        if (this.pending) { const out = this.pending; this.pending = ""; this.emit(this.mask(out)); }
    }
}
