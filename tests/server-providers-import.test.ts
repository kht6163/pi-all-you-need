// piayn import-pi-auth (Stage 3.0q: split out of server-providers.test.ts): built-in entries only, no values
// printed, OAuth only with --include-oauth, --force, Pi key references skipped, refused while the server runs. Run:
//   bun test tests/server-providers-import.test.ts
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { piaynCli, startServer } from "./helpers/server.ts";

// Environment independence (as the unit-*.test.ts files): piayn settings exported in the caller's shell never leak in.
cleanEnv();

const tmp = tmpHome("piayn-prov-imp-");
const mode = (p: string) => (statSync(p).mode & 0o777).toString(8);
// HOME is a fresh directory (no ~/.aws, gcloud ADC or ~/.pi of the developer); a test may still pass its own HOME.
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
const cli = (args: string[], env: Record<string, string | undefined> = {}) => piaynCli(args, { HOME: testHome, ...env }, tmp);
const SERVER_ENV = { HOME: testHome, PIAYN_STUB_PROVIDERS: "1" };

describe("piayn import-pi-auth", () => {
  test("copies built-in entries only (no values printed), OAuth only with --include-oauth, keeps existing unless --force, refuses while the server runs", async () => {
    const fakeHome = join(tmp, "fake-user");
    mkdirSync(join(fakeHome, ".pi", "agent"), { recursive: true });
    const k1 = `sk-test-${crypto.randomUUID().replace(/-/g, "")}`, k2 = `gsk-test-${crypto.randomUUID().replace(/-/g, "")}`;
    const access = `acc-${crypto.randomUUID()}`, refresh = `ref-${crypto.randomUUID()}`;
    writeFileSync(join(fakeHome, ".pi", "agent", "auth.json"), JSON.stringify({
      anthropic: { type: "api_key", key: k1 },
      groq: { type: "api_key", key: k2 },
      openai: { type: "oauth", access, refresh, expires: Date.now() + 3600_000 },
      cliproxyapi: { type: "api_key", key: "zzz-not-copied-0123456789" },
      "made-up": { type: "api_key", key: "zzz-not-copied-0123456789" },
      mistral: { type: "weird" },
    }));
    const h = join(tmp, "imp");
    const env = { HOME: fakeHome };
    const r1 = cli(["import-pi-auth", "--home", h], env);
    expect(r1.code).toBe(0);
    expect(r1.out).toContain("imported: anthropic (api_key), groq (api_key)");
    expect(r1.out).toContain("openai (oauth: needs --include-oauth)");
    expect(r1.out).toContain("cliproxyapi (not a built-in provider)");
    expect(r1.out).toContain("made-up (not a built-in provider)");
    expect(r1.out).toContain("mistral (unknown type)");
    const file = join(h, "data", "credentials.json");
    expect(mode(file)).toBe("600");
    expect(Object.keys(JSON.parse(readFileSync(file, "utf8"))).sort()).toEqual(["anthropic", "groq"]);
    const r2 = cli(["import-pi-auth", "--home", h, "--include-oauth", "--providers", "openai,anthropic"], env);
    expect(r2.code).toBe(0);
    expect(r2.out).toContain("imported: openai (oauth)");
    expect(r2.out).toContain("anthropic (already stored; --force replaces it)");
    expect(r2.out).toContain("share their refresh token with Pi");
    const r3 = cli(["import-pi-auth", "--home", h, "--force", "--providers", "anthropic"], env);
    expect(r3.out).toContain("imported: anthropic (api_key)");
    for (const out of [r1.out, r2.out, r3.out]) for (const v of [k1, k2, access, refresh]) expect(out.includes(v)).toBe(false);
    const saved = JSON.parse(readFileSync(file, "utf8"));
    expect([saved.anthropic.key, saved.openai.refresh]).toEqual([k1, refresh]);
    // the server holds the lock: exit 3, nothing written
    const s = await startServer({ home: h, seedProject: true, env: SERVER_ENV });
    try {
      const before = readFileSync(file, "utf8");
      const r4 = cli(["import-pi-auth", "--home", h, "--force"], env);
      expect(r4.code).toBe(3);
      expect(readFileSync(file, "utf8")).toBe(before);
      // the imported providers show as stored sign-ins; nothing secret in the rows
      const rows = await (await fetch(`${s.base}/api/providers`)).text();
      const j = JSON.parse(rows);
      expect(j.providers.find((r: any) => r.id === "anthropic")).toMatchObject({ configured: true, source: "stored", authType: "api_key" });
      for (const v of [k1, k2, access, refresh]) expect(rows.includes(v)).toBe(false);
    } finally { await s.stop(); }
    expect(existsSync(join(fakeHome, ".pi", "agent", "auth.json"))).toBe(true); // never touched
  }, 90000);
  test("Pi key references ($VAR, ${VAR}, $$ escapes, !command) are skipped with the reason, never stored, run or expanded", () => {
    const fakeHome = join(tmp, "fake-user-refs");
    mkdirSync(join(fakeHome, ".pi", "agent"), { recursive: true });
    const marker = join(tmp, "cmd-ran");
    writeFileSync(join(fakeHome, ".pi", "agent", "auth.json"), JSON.stringify({
      anthropic: { type: "api_key", key: "$ANTHROPIC_API_KEY" },
      openai: { type: "api_key", key: "${OPENAI_API_KEY}" },
      groq: { type: "api_key", key: `!touch-${marker}` },
      mistral: { type: "api_key", key: "!op read op://vault/mistral" },
      xai: { type: "api_key", key: "abc$$def0123456789" },
    }));
    const h = join(tmp, "imp-refs");
    const r = cli(["import-pi-auth", "--home", h], { HOME: fakeHome, ANTHROPIC_API_KEY: "real-env-value-0123456789", OPENAI_API_KEY: "real-env-value-9876543210" });
    expect(r.code).toBe(0);
    expect(r.out).toContain("imported: (none)");
    for (const x of ["anthropic (env_reference)", "openai (env_reference)", "groq (command_reference)", "mistral (command_reference)", "xai (env_reference)"]) expect(r.out).toContain(x);
    expect(r.out).toContain("Pi resolves those keys from a command or an environment variable");
    expect(r.out.includes("real-env-value")).toBe(false);
    expect(existsSync(marker)).toBe(false);
    const file = join(h, "data", "credentials.json");
    expect(existsSync(file) ? Object.keys(JSON.parse(readFileSync(file, "utf8") || "{}")) : []).toEqual([]);
  });
});
