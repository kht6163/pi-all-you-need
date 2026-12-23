// models.json's rules (Stage 10.6as, out of src/models.ts): its parse, the "cliproxyapi" entry's shape, the apiKey
// reference and the header values. No pi-ai here: bin/piayn.ts checks a serve's models.json with these before the
// dependency check and the server's modules (src/models.ts re-exports all of it).
import { existsSync, readFileSync } from "node:fs";
import { modelsJsonPath, providerKeyPath } from "./home.ts";
import { maskSecrets, registerSecret } from "./mask.ts";

export const PROVIDER_ID = "cliproxyapi";
/**
 * models.json apiKey value meaning "the key the provider page stored in $PIAYN_HOME/data/provider-key". Not a "$VAR"
 * (ENV_REF never matches it) and not a "!command" (Pi would run that); it carries no path, so no other file can be named.
 */
export const STORED_KEY_REF = "@piayn/stored-key";

export type RawProvider = { name?: string; baseUrl: string; api: string; apiKey?: string; headers?: Record<string, string>; models: Array<Record<string, any>>; piaynGenerated?: { at: number; source: string } };

function parseProvider(file: string): RawProvider {
  const text = readFileSync(file, "utf8");
  let raw: any;
  // (Stage 13.0h) the parser's message can repeat an unquoted value, a key written in the file: none is shown or logged
  try { raw = JSON.parse(text); } catch { throw new Error(`cannot parse ${file}: not valid JSON`); }
  const p = raw?.providers?.[PROVIDER_ID];
  if (!p) throw new Error(`provider "${PROVIDER_ID}" not found in ${file}`);
  if (!Array.isArray(p.models)) throw new Error(`provider "${PROVIDER_ID}" in ${file} has no "models" list`);
  return p;
}
export function readProvider(): RawProvider {
  const file = modelsJsonPath();
  if (!existsSync(file)) throw new Error(`${file} not found: open the web UI's provider page, or run \`piayn init --import-pi\` (or create it with a "cliproxyapi" provider)`);
  return parseProvider(file);
}
/** models.json's provider, or undefined when the file does not exist (parse and shape errors still throw). */
export function readProviderIfPresent(file = modelsJsonPath()): RawProvider | undefined {
  return existsSync(file) ? parseProvider(file) : undefined;
}

const ENV_REF = /^\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?$/;
/** The env var name of a "$VAR" / "${VAR}" reference, else undefined. */
export const envRefName = (v: unknown) => (typeof v === "string" ? ENV_REF.exec(v)?.[1] : undefined);

/** Words that make a models.json header NAME credential-like (`X-Auth-Token`, `X-Api-Key`, `Client-Secret`). */
const SECRET_HEADER_WORDS = new Set(["apikey", "secret", "token", "password", "passwd", "pwd", "authorization", "credential", "credentials"]);
const SECRET_HEADER_PAIRS = new Set(["api key", "access key", "private key", "secret key", "auth key"]);
/** Header name split into words at `_`, `.`, `-` and camelCase; true if a word (or word pair) names a credential. */
function secretHeaderName(name: string): boolean {
  const words = name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase().split(/[_.-]+/).filter((w) => w !== "");
  return words.some((w, i) => SECRET_HEADER_WORDS.has(w) || (i > 0 && SECRET_HEADER_PAIRS.has(`${words[i - 1]} ${w}`)));
}
/**
 * A models.json header whose name or literal value looks like a credential (config time only: such a literal is
 * refused / not imported; this is not display masking).
 */
export function headerLooksSecret(name: string, value: string): boolean {
  return secretHeaderName(name) || /^(authorization|proxy-authorization|cookie|x-api-key|api-key)$/i.test(name)
    || maskSecrets(value).text !== value;
}

/**
 * Header values: a "$VAR" reference is resolved from the environment (and registered for masking). A literal value is
 * refused when the header name looks secret (authorization, x-api-key, *token*, ...) or the value looks like a secret.
 */
export function resolveHeaders(headers: Record<string, unknown> | undefined, where: string): Record<string, string> | undefined {
  if (!headers) return undefined;
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (typeof value !== "string") throw new Error(`models.json ${where} header ${name} must be a string`);
    const ref = ENV_REF.exec(value);
    if (ref) {
      const v = process.env[ref[1]];
      if (!v) throw new Error(`models.json ${where} header ${name} refers to env var ${ref[1]}, which is not set`);
      registerSecret(v, `${where} header ${name} ($${ref[1]})`);
      out[name] = v;
      continue;
    }
    if (headerLooksSecret(name, value)) throw new Error(`models.json ${where} header ${name} looks secret: use an env reference like "$MY_HEADER_VALUE" (literal secrets are refused)`);
    out[name] = value;
  }
  return out;
}

/** The stored key is missing (or unusable): the provider page fixes this, so the server still starts. */
export class StoredKeyMissing extends Error {}
/** models.json sends the stored key to an address other than the one it was saved for. */
export class StoredKeyMismatch extends Error {}
const originOf = (u: string) => { try { return new URL(u).origin; } catch { return undefined; } };
export type StoredKey = { baseUrl: string; apiKey: string };
/** Reads data/provider-key ({v, baseUrl, apiKey}); registers the key for masking. Never logs or returns it elsewhere. */
export function readStoredKey(keyPath = providerKeyPath()): StoredKey {
  let raw: any;
  try { raw = JSON.parse(readFileSync(keyPath, "utf8")); } catch { throw new StoredKeyMissing("no stored key: open the provider page and save the CLIProxyAPI address and key"); }
  if (typeof raw?.apiKey !== "string" || !raw.apiKey || typeof raw?.baseUrl !== "string" || !originOf(raw.baseUrl)) throw new StoredKeyMissing("the stored key file is not usable: save the provider again");
  registerSecret(raw.apiKey, "provider API key");
  return { baseUrl: raw.baseUrl, apiKey: raw.apiKey };
}

/**
 * apiKey: a "$VAR" (or "${VAR}") env reference, or STORED_KEY_REF (the provider page's key file). The stored key is only
 * handed out when every address it would go to (modelBaseUrls) has the origin it was saved with, so a hand-edited
 * models.json cannot send it elsewhere. Plaintext keys and any other value are refused.
 */
export function resolveKey(value: string | undefined, modelBaseUrls: string[] = [], keyPath?: string): string {
  if (!value) throw new Error(`no apiKey for provider "${PROVIDER_ID}" in models.json`);
  const ref = ENV_REF.exec(value);
  if (ref) {
    const v = process.env[ref[1]];
    if (!v) throw new Error(`models.json apiKey refers to env var ${ref[1]}, which is not set`);
    return v;
  }
  if (value === STORED_KEY_REF) {
    const k = readStoredKey(keyPath);
    const origin = originOf(k.baseUrl);
    for (const u of modelBaseUrls) if (originOf(u) !== origin) throw new StoredKeyMismatch(`the stored key belongs to ${origin}; save the provider again`);
    return k.apiKey;
  }
  throw new Error(`models.json apiKey for "${PROVIDER_ID}" must be an env reference like "$CLIPROXYAPI_API_KEY" (plaintext keys are refused)`);
}
/** Every address a provider sends its key to: the provider's baseUrl and each model's. */
export const providerBaseUrls = (p: RawProvider) => [p.baseUrl, ...p.models.map((m) => m.baseUrl ?? p.baseUrl)].filter((u) => typeof u === "string");

/** The resolved CLIProxyAPI key, for server-side masking only. Never log or return it. */
export function resolveProviderKey(): string {
  const p = readProvider();
  return resolveKey(p.apiKey, providerBaseUrls(p));
}

/** Validates models.json (key reference, header values) and registers every resolved secret for masking. */
export function validateModelsConfig(p: RawProvider = readProvider(), keyPath?: string): void {
  registerSecret(resolveKey(p.apiKey, providerBaseUrls(p), keyPath), `apiKey (${p.apiKey})`);
  resolveHeaders(p.headers, "provider");
  for (const m of p.models) resolveHeaders(m.headers, `model ${m.id}`);
}

/**
 * What stops a start in models.json (as ProviderStore.load's `fatal`, src/provider.ts): a file that does not parse or
 * has no usable "cliproxyapi" entry, a plaintext key, an unset env reference. No file, or a stored key missing or saved
 * for another address, is not (the provider page fixes those). Stage 10.6as: bin/piayn.ts asks this before the
 * dependency check and the server's modules; serve() reads the file again.
 */
export function modelsStartProblem(file: string, keyPath: string): string | undefined {
  try {
    const raw = readProviderIfPresent(file);
    if (raw) validateModelsConfig(raw, keyPath);
    return undefined;
  } catch (e: any) {
    if (e instanceof StoredKeyMissing || e instanceof StoredKeyMismatch) return undefined;
    return e?.message ?? String(e);
  }
}
