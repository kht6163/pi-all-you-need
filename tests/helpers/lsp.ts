// The LSP tests' fixture (Stage 3.9p, D176): a folder laid out like piayn's shipped language servers
// (src/lsp/bundle.ts LSP_PACKAGES under PIAYN_LSP_DIR) whose servers are the fake one (tests/fixtures/fake-lsp.mjs):
// typescript-language-server/lib/cli.mjs and basedpyright/langserver.index.js run it; typescript/lib holds an empty
// tsserver.js (the shipped typescript's place). A test server takes lspEnv(dir) over the default NO_LSP.
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const FAKE = join(import.meta.dir, "..", "fixtures", "fake-lsp.mjs");

export function lspFixture(parent: string): string {
  const dir = join(parent, "lsp-packages");
  const pkg = (name: string, file: string, fake: boolean) => {
    mkdirSync(join(dir, name, file, ".."), { recursive: true });
    writeFileSync(join(dir, name, "package.json"), JSON.stringify({ name, version: "0.0.0-test" }));
    if (fake) copyFileSync(FAKE, join(dir, name, file)); else writeFileSync(join(dir, name, file), "");
  };
  pkg("typescript-language-server", "lib/cli.mjs", true);
  pkg("typescript", "lib/tsserver.js", false);
  pkg("basedpyright", "langserver.index.js", true);
  return dir;
}
export const lspEnv = (dir: string) => ({ PIAYN_LSP_DIR: dir });
/** (Stage 7.2a) The fixture for the test's own process: an LspInstance it runs on a remote backend builds its archive here (src/lsp/remote.ts lspArchive). */
export function useLspFixtureHere(dir: string): void { process.env.PIAYN_LSP_DIR = dir; }

/**
 * A rust-analyzer release served from loopback (Stage 3.9s, src/lsp/binaries.ts): the fake server as an executable
 * (a bun script), gzipped, at http://127.0.0.1:<port>/ra.gz, and a manifest naming it for every target with its
 * sha256 (PIAYN_LSP_BIN_MANIFEST). `hits`: the downloads so far. Never GitHub.
 */
export function rustRelease(parent: string, o: { badHash?: boolean } = {}) {
  const exe = new TextEncoder().encode(`#!/usr/local/bin/bun\n${readFileSync(FAKE, "utf8")}`);
  const gz = Bun.gzipSync(exe);
  let hits = 0;
  const srv = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (r) => { if (new URL(r.url).pathname !== "/ra.gz") return new Response("no", { status: 404 }); hits++; return new Response(gz); } });
  const sha256 = o.badHash ? "0".repeat(64) : createHash("sha256").update(gz).digest("hex");
  const asset = { url: `http://127.0.0.1:${srv.port}/ra.gz`, sha256 };
  const file = join(parent, o.badHash ? "lsp-bin-manifest-bad.json" : "lsp-bin-manifest.json");
  writeFileSync(file, JSON.stringify({ "rust-analyzer": { version: "test-1", assets: { "linux-x64": asset, "linux-arm64": asset, "darwin-x64": asset, "darwin-arm64": asset } } }));
  return { env: { PIAYN_LSP_BIN_MANIFEST: file }, hits: () => hits, close: () => srv.stop(true) };
}
