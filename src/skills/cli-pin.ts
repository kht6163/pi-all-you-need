/**
 * The npm `skills` CLI piayn runs (Stage 11.1d, D562): a piayn dependency pinned exactly (package.json "skills":
 * SKILLS_CLI_VERSION) with every package of it — the CLI and its eight — pinned by bun.lock's sha512 integrity
 * (SKILLS_CLI_INTEGRITY is the CLI's own), so a checkout's `bun install --frozen-lockfile` (src/deps.ts, D454) puts
 * exactly those in node_modules and no skills job ever touches a registry. Found by node's lookup from piayn's folder
 * (src/install-kind.ts findPackage: a checkout's node_modules, or a bun global install's, where bun hoists it).
 * Before every run (findSkillsCli) its version and the sha256 of every module under bin/ and dist/ against CLI_FILES:
 * one changed, missing or added: skills_cli_changed (nothing runs). Raising the version is a piayn release's change:
 * package.json, bun.lock and these constants together, after the design's §4.1 is checked again on the new version.
 * Tests: PIAYN_SKILLS_CLI=<an absolute file> runs that file instead (a fake CLI, no sha check) — only with PIAYN_STUB=1;
 * "off": no CLI at all (skills_cli_missing).
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";
import { findPackage } from "../install-kind.ts";

export const SKILLS_CLI_VERSION = "1.10.1";
/** bun.lock's integrity of skills@SKILLS_CLI_VERSION (npm's dist.integrity). */
export const SKILLS_CLI_INTEGRITY = "sha512-1MeCSbmkj2h67upAOckv0Wvo22hjnghhJGp7NeBWkmWe0+1Pmmat5apbNd+RfmzpJZHMyD00Ztk+YojglGS6bQ==";
/** sha256 of every module of the package the CLI can load (its .mjs and .js under bin/ and dist/). */
export const CLI_FILES: Readonly<Record<string, string>> = {
  "bin/cli.mjs": "cda9a4dd5cd209c6f1dc551feacbaef503cefb5d8986d3c4cab9a95e1bbc47e6",
  "dist/_chunks/libs/@clack/core.mjs": "da0ecbf3580d605456914a94f725854ddb58e2b6cd399b75039261e80373768b",
  "dist/_chunks/libs/@clack/prompts.mjs": "0b807fb67242461afb77558fcff663c3696a3afadb0737f6b4de5b4ca5218595",
  "dist/_chunks/libs/@kwsites/file-exists.mjs": "6443cff52219e41ca00949dfb524acac9f26d0ff433586e90465343d5b7e9e81",
  "dist/_chunks/libs/@kwsites/promise-deferred.mjs": "ca58bb3e2815051dcc2dde123833cad5df756024bd2c396a1b32e3771412bb0e",
  "dist/_chunks/libs/@simple-git/args-pathspec.mjs": "1b104626fa59e39336ebc559009fa48ae5d3c0d919db26db39a78e28300213ad",
  "dist/_chunks/libs/@simple-git/argv-parser.mjs": "94d0dadaf8688c08a1a7facb5cd220efc6222b040dfd8d1b4a5a5b33474c20e5",
  "dist/_chunks/libs/@vercel/detect-agent.mjs": "8d08327cd909eb995a4d573f0b4922d78350c484766d16ca4e9d1b0b5afd2e22",
  "dist/_chunks/libs/picocolors.mjs": "56602755499ea39a12614a2ed23797c71f2723b409f91f1a3adb38f9df2af118",
  "dist/_chunks/libs/simple-git.mjs": "4f5d4577bd15107648115a9674f91c28015a82f7387f9123f62b2e7de6954a9d",
  "dist/_chunks/libs/xdg-basedir.mjs": "e934c017b98700f3627c13315ed6daf5b4c31d8888439d7245f6cfb5e8c47720",
  "dist/_chunks/list-state.mjs": "87b95bbdfe98e7c41352ee6523edd4705faf88c1379e89e9f3cbc067758a86e2",
  "dist/_chunks/rolldown-runtime.mjs": "1ace6b0ccd61fe7522141e5c73525e076ace0ba5438b54e3e2ab132004c4b2cb",
  "dist/cli.mjs": "0499a3b8060710d26235b7067c7cae0a46c1a3cc5d513e9ae14024468e9f7c2d",
  "dist/index.mjs": "5d0ee20fe4081db53b804928700ff6ff7e364bcf30c67e47decfd09da4233a86",
};

const PIAYN_ROOT = join(import.meta.dir, "..", "..");
const MODULE = /\.(?:mjs|cjs|js)$/;

/** Why the CLI is not run: its codes and their sentences (npx-run.ts refuses with them, 409). */
export const CLI_ERRORS = {
  skills_cli_missing: "the npx skills CLI is not installed",
  skills_cli_changed: "the npx skills CLI's files are not the pinned ones",
} as const;
export type CliFound =
  | { ok: true; cli: string; version: string }
  | { ok: false; code: keyof typeof CLI_ERRORS; detail: string };

/** Every module file under dir's bin/ and dist/, relative, sorted (links not followed). */
function modulesOf(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    let names: string[];
    try { names = readdirSync(d); } catch { return; }
    for (const e of names) {
      const p = join(d, e);
      let st;
      try { st = statSync(p); } catch { continue; }
      if (st.isDirectory()) walk(p);
      else if (MODULE.test(e)) out.push(relative(dir, p));
    }
  };
  for (const top of ["bin", "dist"]) walk(join(dir, top));
  return out.sort();
}

/**
 * The CLI to run: a stub's fake (PIAYN_STUB=1 and PIAYN_SKILLS_CLI an absolute file), else node_modules/skills found
 * from `root` with its version and every module's sha256 checked (each run: a file changed since the server started is
 * found before it runs).
 */
export function findSkillsCli(env: Readonly<Record<string, string | undefined>>, root: string = PIAYN_ROOT): CliFound {
  const stub = env.PIAYN_STUB === "1" ? env.PIAYN_SKILLS_CLI : undefined;
  if (stub === "off") return { ok: false, code: "skills_cli_missing", detail: "PIAYN_SKILLS_CLI=off" };
  if (stub !== undefined) {
    if (!isAbsolute(stub) || !existsSync(stub)) return { ok: false, code: "skills_cli_missing", detail: "PIAYN_SKILLS_CLI is not an absolute file" };
    return { ok: true, cli: stub, version: "stub" };
  }
  const found = findPackage("skills", root);
  if (!found) return { ok: false, code: "skills_cli_missing", detail: `no skills package from ${root}` };
  let dir: string, version: unknown;
  try {
    dir = realpathSync(found);
    version = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"))?.version;
  } catch { return { ok: false, code: "skills_cli_missing", detail: "the skills package cannot be read" }; }
  if (version !== SKILLS_CLI_VERSION) return { ok: false, code: "skills_cli_changed", detail: `version ${String(version).slice(0, 40)}, pinned ${SKILLS_CLI_VERSION}` };
  for (const [rel, sha] of Object.entries(CLI_FILES)) {
    let body: Buffer;
    try { body = readFileSync(join(dir, rel)); } catch { return { ok: false, code: "skills_cli_changed", detail: `${rel} is missing` }; }
    if (createHash("sha256").update(body).digest("hex") !== sha) return { ok: false, code: "skills_cli_changed", detail: `${rel} differs` };
  }
  const extra = modulesOf(dir).find((rel) => !Object.hasOwn(CLI_FILES, rel));
  if (extra) return { ok: false, code: "skills_cli_changed", detail: `${extra} is not pinned` };
  return { ok: true, cli: join(dir, "bin", "cli.mjs"), version: SKILLS_CLI_VERSION };
}
