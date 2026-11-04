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
export function tokenScanWorst(): [string, string][] {
  const ten = 10 * 1024 * 1024;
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
