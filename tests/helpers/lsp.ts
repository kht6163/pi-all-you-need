// The LSP tests' fixture (Stage 3.9p, D176): a folder laid out like piayn's shipped language servers
// (src/lsp/bundle.ts LSP_PACKAGES under PIAYN_LSP_DIR) whose servers are the fake one (tests/fixtures/fake-lsp.mjs):
// typescript-language-server/lib/cli.mjs and basedpyright/langserver.index.js run it; typescript/lib holds an empty
// tsserver.js (the shipped typescript's place). A test server takes lspEnv(dir) over the default NO_LSP.
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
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
