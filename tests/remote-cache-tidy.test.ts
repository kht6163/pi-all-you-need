// Stage 11.4q (AU3 #12): an SSH host's ~/.cache/piayn keeps only the versions in use. A new helper bundle's, language
// server bundle's or binary's install removes the older ones of its kind that no process names (ps) and whose mark (the
// helper file, `.ok`) no server touched in REMOTE_UNUSED_DAYS (a check touches it); a ps that fails removes nothing.
// They stayed for ever (about 70 MB per language server update). The install and check scripts are run here by this
// computer's /bin/sh in a test home (what the host's sh runs; no ssh).
// Run:
//   bun run t tests/remote-cache-tidy.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { installCommand } from "../src/ssh/helper-client.ts";
import { checkScript, installScript } from "../src/lsp/remote.ts";
import { hostBinaryScript, hostCheckScript } from "../src/lsp/binaries.ts";
import { tmpHome } from "./helpers/env.ts";

const tmp = tmpHome("piayn-cache-tidy-");
const kids: ReturnType<typeof spawn>[] = [];
// (Stage 11.6y) the group: sh runs sleep as its child, which outlived a kill of sh alone (60 s in the run's scope)
afterAll(() => { for (const k of kids) process.kill(-k.pid!, "SIGKILL"); });
const DAY = 86_400;
const sh = (home: string, script: string, stdin: Uint8Array = new Uint8Array(), path = process.env.PATH!) =>
  spawnSync("/bin/sh", ["-c", script], { cwd: home, input: stdin, env: { HOME: home, PATH: path }, encoding: "utf8", timeout: 30_000 });
/** A file (and its folders) last touched `days` ago. */
const put = (file: string, days: number) => {
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, "x");
  const t = Date.now() / 1000 - days * DAY;
  utimesSync(file, t, t);
};
/** A process whose arguments name `path` (a server running from it), until the test ends. */
const using = async (path: string) => {
  const k = spawn("/bin/sh", ["-c", "sleep 60; :", path], { stdio: "ignore", detached: true });
  kids.push(k);
  for (let i = 0; i < 100 && !spawnSync("ps", ["-A", "-ww", "-o", "args="], { encoding: "utf8" }).stdout.includes(path); i++) await Bun.sleep(20);
};
const hex = (c: string) => c.repeat(12);

describe("(Stage 11.4q, AU3 #12) older versions in an SSH host's ~/.cache/piayn", () => {
  test("a language server bundle's install: the old unused ones go; one in use, one checked lately, one unfinished and bin/ stay", async () => {
    const home = join(tmp, "lsp"), lsp = join(home, ".cache/piayn/lsp");
    put(join(lsp, hex("a"), ".ok"), 40); // unused 40 days: goes
    put(join(lsp, hex("b"), ".ok"), 40); // a server runs from it: stays
    put(join(lsp, hex("c"), ".ok"), 5); // another piayn checked it 5 days ago: stays
    put(join(lsp, hex("d"), "pkg/x.js"), 40); // no .ok (not complete): stays
    put(join(lsp, hex("e"), ".ok"), 40); // checked now (this server): stays
    put(join(lsp, "bin/rust-analyzer-1/linux-x64/.ok"), 40); // another kind: stays
    await using(join(lsp, hex("b"), "typescript-language-server/lib/cli.mjs"));
    expect(sh(home, checkScript(hex("e"))).stdout.trim()).toBe(`ok ${home}`);
    const src = join(tmp, "pkg");
    mkdirSync(join(src, "typescript"), { recursive: true });
    writeFileSync(join(src, "typescript", "a.js"), "1");
    const tar = spawnSync("tar", ["-czf", "-", "-C", src, "."]).stdout;
    const r = sh(home, installScript(hex("f")), tar);
    expect([r.status, r.stdout.trim()]).toEqual([0, `ok ${home}`]);
    expect(readdirSync(lsp).filter((n) => !n.startsWith(".")).sort()).toEqual([hex("b"), "bin", hex("c"), hex("d"), hex("e"), hex("f")]);
  });

  test("a binary's install: its older unused versions go, another binary's stay; a ps that fails removes nothing", async () => {
    const home = join(tmp, "bin"), bin = join(home, ".cache/piayn/lsp/bin");
    put(join(bin, "rust-analyzer-2026-01-01/linux-x64/.ok"), 40);
    put(join(bin, "rust-analyzer-2026-02-01/linux-x64/.ok"), 40);
    put(join(bin, "other-ls-1/linux-x64/.ok"), 40);
    // no ps (it fails): nothing removed
    const noPs = join(tmp, "no-ps");
    mkdirSync(noPs, { recursive: true });
    writeFileSync(join(noPs, "ps"), "#!/bin/sh\nexit 1\n");
    chmodSync(join(noPs, "ps"), 0o755);
    const gz = Bun.gzipSync(new TextEncoder().encode("#!/bin/sh\n"));
    expect(sh(home, hostBinaryScript("rust-analyzer-2026-03-01/linux-x64", "rust-analyzer"), gz, `${noPs}:${process.env.PATH}`).status).toBe(0);
    expect(readdirSync(bin).sort()).toEqual(["other-ls-1", "rust-analyzer-2026-01-01", "rust-analyzer-2026-02-01", "rust-analyzer-2026-03-01"]);
    // a check touches its mark (in use); the next version's install removes the other old one (03-01: installed just now)
    expect(sh(home, hostCheckScript("rust-analyzer-2026-02-01/linux-x64")).stdout.trim()).toBe(`ok ${home}`);
    const r = sh(home, hostBinaryScript("rust-analyzer-2026-04-01/linux-x64", "rust-analyzer"), gz);
    expect([r.status, r.stdout.trim()]).toEqual([0, `ok ${home}`]);
    expect(readdirSync(bin).sort()).toEqual(["other-ls-1", "rust-analyzer-2026-02-01", "rust-analyzer-2026-03-01", "rust-analyzer-2026-04-01"]);
    expect(existsSync(join(bin, "rust-analyzer-2026-04-01/linux-x64/rust-analyzer"))).toBe(true);
  });

  test("the helper's install: its older unused bundles go; one touched lately, one running and other files stay", async () => {
    const home = join(tmp, "helper"), dir = join(home, ".cache/piayn/helper");
    put(join(dir, `${hex("1")}.mjs`), 40); // goes
    put(join(dir, `${hex("2")}.mjs`), 3); // touched 3 days ago (another server's connection): stays
    put(join(dir, `${hex("3")}.mjs`), 40); // a helper runs from it: stays
    put(join(dir, "notes.mjs"), 40); // not a bundle's name: stays
    await using(`.cache/piayn/helper/${hex("3")}.mjs`);
    const r = sh(home, installCommand(hex("4"), "0123456789abcdef"), new TextEncoder().encode("export {};\n"));
    expect(r.status).toBe(0);
    expect(readdirSync(dir).sort()).toEqual([`${hex("2")}.mjs`, `${hex("3")}.mjs`, `${hex("4")}.mjs`, "notes.mjs"]);
    expect(statSync(join(dir, `${hex("4")}.mjs`)).mode & 0o777).toBe(0o600);
  });
});
