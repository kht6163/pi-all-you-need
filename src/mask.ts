// maskSecrets copied from /workspace/archive/pi-pocket-wiki/wiki.ts (Secrets section), plus exact-value masking of
// secrets this server knows about (the CLIProxyAPI key, the login token).
export const SECRET_PATTERNS: RegExp[] = [
    /\bsk-ant-[A-Za-z0-9_-]{16,}/g,
    /\bsk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{20,}/g,
    /\bgh[pousr]_[A-Za-z0-9]{30,}/g,
    /\bgithub_pat_[A-Za-z0-9_]{30,}/g,
    /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
    /\bAKIA[0-9A-Z]{16}\b/g,
    /\bAIza[0-9A-Za-z_-]{30,}/g,
    /\bglpat-[A-Za-z0-9_-]{20,}/g,
    /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
    /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
];
// key = value / key: value / "key": "value". Which names count is up to secretName: whole words only.
const ASSIGNMENT = /\b([A-Za-z][A-Za-z0-9_.-]*)(["']?\s*[:=]\s*["']?)([^\s"'`,;]{6,})/g;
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
    out = out.replace(ASSIGNMENT, (whole, name: string, glue: string, value: string) => {
        if (
            !secretName(name) ||
            /^(OLD)?PWD$/.test(name) || // the shell's working-directory variables, not passwords
            value.startsWith("[REDACTED]") ||
            /^(Bearer|Basic)$/i.test(value) ||
            /^\$\{?[A-Z_]+\}?$/.test(value) ||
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
/** Register an exact secret value (never logged) so maskAll() replaces it wherever it appears. */
export function registerSecret(value: string | undefined): void {
    if (value && value.length >= 8) known.add(value);
}

/** Exact known secret values first (API key, $ENV-referenced values), then the patterns. */
export function maskAll(text: string): string {
    let out = text;
    for (const s of known) if (out.includes(s)) out = out.split(s).join("[REDACTED]");
    return maskSecrets(out).text;
}

/** Deep-mask every string inside a JSON-like value. */
export function maskDeep<T>(value: T): T {
    if (typeof value === "string") return maskAll(value) as T;
    if (value instanceof Uint8Array) return value;
    if (Array.isArray(value)) return value.map((v) => maskDeep(v)) as T;
    if (value && typeof value === "object") {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(value)) out[k] = maskDeep(v);
        return out as T;
    }
    return value;
}

export const HOLD_BACK = 128;
/**
 * The part of a growing text that is safe to show while it streams: everything up to the last whitespace at least
 * HOLD_BACK characters before the end (secrets do not contain whitespace, so no secret straddles the cut), masked.
 */
export function maskedStreamingPrefix(text: string): string {
    const limit = text.length - HOLD_BACK;
    if (limit <= 0) return "";
    const cut = Math.max(text.lastIndexOf(" ", limit), text.lastIndexOf("\n", limit), text.lastIndexOf("\t", limit));
    return cut <= 0 ? "" : maskAll(text.slice(0, cut + 1));
}

/** Masks streamed chunks: holds back the unsafe tail until more text arrives or flush() is called. */
export class StreamMasker {
    private pending = "";
    constructor(private emit: (text: string) => void) {}
    push(chunk: string) {
        this.pending += chunk;
        const limit = this.pending.length - HOLD_BACK;
        if (limit <= 0) return;
        const cut = Math.max(this.pending.lastIndexOf(" ", limit), this.pending.lastIndexOf("\n", limit), this.pending.lastIndexOf("\t", limit));
        if (cut <= 0) {
            if (this.pending.length > 64 * 1024) this.flush(); // no whitespace at all for 64 KB: emit masked anyway
            return;
        }
        const out = this.pending.slice(0, cut + 1);
        this.pending = this.pending.slice(cut + 1);
        this.emit(maskAll(out));
    }
    flush() {
        if (this.pending) { const out = this.pending; this.pending = ""; this.emit(maskAll(out)); }
    }
}
