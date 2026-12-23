// The masking switch in tests (Stage 13.0g, D669): off by default as in a new install, so most tests run the path most
// installs do. A test of the masking turns it on with maskingOn(), the one way:
// - maskingOn() in a test: this process's masking (src/mask.ts) is on until that test ends; at a file's top level: for
//   the whole file.
// - await maskingOn(server) in a test: the running server's switch (POST /api/extensions) and this process's, both back
//   when the test ends.
// - maskingOn(home) before a server starts in `home`: its data/extensions.json has "secret-masking" on (other choices in
//   the file stay), as if the owner had turned it on. Returns `home`.
import { onTestFinished } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MASKING_EXTENSION, setMasking } from "../../src/mask.ts";

/** Turns a running server's masking on or off (`headers`: a token server's sign-in). */
export async function switchMasking(srv: { base: string }, on: boolean, headers: Record<string, string> = {}): Promise<void> {
  const r = await fetch(`${srv.base}/api/extensions`, { method: "POST", headers: { "content-type": "application/json", origin: srv.base, ...headers }, body: JSON.stringify({ id: MASKING_EXTENSION, on }) });
  if (r.status !== 200) throw new Error(`the masking switch: ${r.status} ${await r.text()}`);
}

export function maskingOn(home?: string): string;
export function maskingOn(srv: { base: string }, headers?: Record<string, string>): Promise<void>;
export function maskingOn(at?: string | { base: string }, headers?: Record<string, string>): string | Promise<void> {
  if (typeof at === "string") {
    const dir = join(at, "data"), file = join(dir, "extensions.json");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const was = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
    writeFileSync(file, JSON.stringify({ version: 1, on: { ...was.on, [MASKING_EXTENSION]: true } }), { mode: 0o600 });
    return at;
  }
  setMasking(true);
  try { onTestFinished(() => setMasking(false)); } catch {} // (outside a test it throws: the file's)
  if (!at) return "";
  // (a server the test stopped has nothing to turn back)
  onTestFinished(async () => { await switchMasking(at, false, headers).catch(() => {}); });
  return switchMasking(at, true, headers);
}
