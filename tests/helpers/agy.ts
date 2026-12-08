// The fake Antigravity CLI for tests (Stage 9.5i, D451; design .wt/notes/9.5/design-agy.md §8): a test server never
// runs a real agy. serverEnv (tests/helpers/server.ts) gives every server NO_AGY (PIAYN_AGY a path that does not
// exist: src/agy.ts agyBinary takes PIAYN_AGY over the owner's path and PATH, so no real agy on PATH is ever found);
// a test that wants agy passes agyEnv() in its env. The fake (tests/fixtures/fake-agy) keeps its log and reads its
// controls under <host home>/.fake-agy (the server's commands get a HOME of their own: hostHomeEnv's test-host-home).
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const FAKE_AGY = join(import.meta.dir, "..", "fixtures", "fake-agy");
export const NO_AGY = { PIAYN_AGY: "/nonexistent/piayn-test-agy" } as const;
/** A server's env with the fake agy. */
export const agyEnv = () => ({ PIAYN_AGY: FAKE_AGY });
/** The fake's control folder under the commands' HOME (made: the fake logs only when it exists). */
export function fakeAgyDir(hostHome: string): string {
  const d = join(hostHome, ".fake-agy");
  mkdirSync(d, { recursive: true });
  return d;
}
/** The fake's calls so far: {argv, cwd, env (names only), home}. */
export function fakeAgyCalls(hostHome: string): { argv: string[]; cwd: string; env: string[]; home: string }[] {
  try { return readFileSync(join(hostHome, ".fake-agy", "log.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; }
}
/** (Stage 9.5k) The fake's runs so far (not its lookups: models, agents, --version). */
export const fakeAgyRuns = (hostHome: string) => fakeAgyCalls(hostHome).filter((x) => x.argv.includes("-p"));
/** How the lookups behave: "slow", "fail", "huge", "hold" (until fakeAgyRelease), or "" (as they should). */
export function fakeAgyQuery(hostHome: string, how: "" | "slow" | "fail" | "huge" | "hold"): void {
  rmSync(join(fakeAgyDir(hostHome), "release"), { force: true });
  writeFileSync(join(fakeAgyDir(hostHome), "query"), how);
}
/** (Stage 10.6x) Lets the held lookups (fakeAgyQuery "hold") answer. */
export function fakeAgyRelease(hostHome: string): void {
  writeFileSync(join(fakeAgyDir(hostHome), "release"), "");
}
