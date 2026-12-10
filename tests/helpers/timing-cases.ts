// Inputs shared by a unit test (what they give) and tests/timing.serial.test.ts (how long they take, on CPU time and
// without other test workers; Stage 4.8g moved these bounds out of the parallel unit tests, as 4.7y did for
// highlight-cases.ts and markdown-cases.ts for the renderer). Builders: some are megabytes.
import { randomBytes } from "node:crypto";

/** 1e6-character pathological upload names (src/upload.ts slugName / displayName; tests/unit-uploads.test.ts INVARIANT 3). */
export const UPLOAD_EVIL_NAMES: readonly string[] = ["._-".repeat(333_334), "a.".repeat(500_000), "._-".repeat(333_334) + "x", "-".repeat(1e6) + ".png", "\u202e".repeat(1e6)];

/**
 * The login-token scan's 10 MiB worst cases (src/mask.ts scanLoginTokens; tests/unit-mask.test.ts): one random
 * base64url run, random 8 KB runs, and runs made only of prefilter-passing characters (every window hashed). Each
 * exceeds the hash budget, so each call stops where it ran out.
 */
export function tokenScanWorst(ten = 10 * 1024 * 1024): [string, string][] {
  // (Stage 10.6ay) `ten`: a smaller size for tests/unit-mask.test.ts, which lowers the budget to match (its labels keep "10MiB")
  const bigRun = randomBytes(Math.ceil(ten * 0.75)).toString("base64url").slice(0, ten);
  const capRuns: string[] = [];
  let n = 0;
  while (n < ten) { const r = randomBytes(6147).toString("base64url").slice(0, 8192); capRuns.push(r); n += r.length + 1; }
  const adv: string[] = [];
  n = 0;
  const alpha = "AEQgw048"; // all can end a token: every window is hashed
  while (n < ten) { let r = ""; for (let i = 0; i < 8192; i++) r += alpha[(i * 7 + (n % 13)) & 3]; adv.push(r); n += r.length + 1; }
  return [["10MiB single run", bigRun], ["10MiB random 8K runs", capRuns.join(" ")], ["10MiB adversarial 8K runs", adv.join(" ")]];
}

/** The display patterns' prefixes, and shapes near them (displayRegexWorst). */
const DISPLAY_PREFIXES = ["sk-ant-", "sk-", "sk-proj-", "ghp_", "github_pat_", "xoxb-", "AKIA", "AIza", "glpat-", "eyJ", "eyJ-", "eyJa.", "eyJaaaaaaaaaaa.", "eyJaaaaaaaaaaa.bbbbbbbbbbbb.", "\\neyJ", "\\nsk-", "-----BEGIN PRIVATE KEY-----", "-----BEGIN RSA PRIVATE KEY-----\n", "-----BEGIN ", "-----BEGIN AAAA", "-----END PRIVATE KEY-----", "Bearer ", "Basic\t", "Bearer", "a://b:", "http://", "x://", "?token=", "&key=", "token=", "a.token=", "--password=", "api-key:", "x-", "a.", "a", "-", "_", "9", "-1-1", "1-1", "---a", "-a=", "1.2_3-a.b_", "9a:x", 'a"=', "-----begin private key-----", "-----BEGIN PGP PRIVATE KEY BLOCK-----", "MIIBVAIBADAN\n-----END PRIVATE KEY-----", "-----BEGIN PRIVATE KEY-----\nMIIB", "-----BEGIN PRIVATE KEY-----\\nMIIB", "+-----END PRIVATE KEY-----", "  -----END PRIVATE KEY-----", "MIIB\\n-----END PRIVATE KEY-----", "Proc-Type: 4,ENCRYPTED\n", "-----BEGIN PRIVATE KEY----- AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", "     1\tMIIEvQIBADANBgkqhkiG9w0B", "> MIIEvQIBADANBgkqhkiG9w0B", "a b c", "=AbCd\n-----END PRIVATE KEY-----", "-----BEGIN PRIVATE KEY-----\n\n", "MIIEvQIBADANBgkqhkiG9w0B -----END PRIVATE KEY-----", "x\\nMIIEvQIBADANBgkqhkiG9w0B\\n-----END PRIVATE KEY-----", "-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0B\n"];

/**
 * The display regexes' worst cases at `n` characters (src/mask.ts DISPLAY_REGEXES and maskAll; Stage 1.6 F1, moved out
 * of tests/unit-mask-streams.test.ts in Stage 5.4e): every pattern prefix repeated (glued, spaced, line-separated), plus
 * plain runs.
 */
export function displayRegexWorst(n: number): [string, string][] {
  const out: [string, string][] = [];
  for (const p of DISPLAY_PREFIXES) for (const [sep, label] of [["", "glued"], [" ", "spaced"], ["\n", "lines"]] as const) {
    const unit = p + sep;
    out.push([`${JSON.stringify(p)} ${label}`, unit.repeat(Math.ceil(n / unit.length)).slice(0, n)]);
  }
  out.push(["'A' run", "A".repeat(n)], ["'a ' words", "a ".repeat(n / 2)]);
  return out;
}

/**
 * Display masking's 10 MiB inputs (src/mask.ts maskAll's 1 MiB cut; tests/unit-token-scan.test.ts, Stage 5.4e): prose
 * of random words with some line breaks, and one random base64url run. `mib`: another size (Stage 11.4g:
 * unit-token-scan's check of what the cut gives needs only more than the 1 MiB).
 */
export function displayTenMiB(mib = 10): { prose: string; b64: string } {
  const ten = mib * 1024 * 1024;
  const words = Array.from({ length: 2000 }, () => randomBytes(6).toString("base64url"));
  let prose = "";
  while (prose.length < ten) prose += words[(Math.random() * 2000) | 0] + (Math.random() < 0.1 ? "\n" : " ");
  return { prose, b64: randomBytes(Math.ceil(ten * 0.75)).toString("base64url").slice(0, ten) };
}
