// (Stage 10.6bb) What the TypeScript lints over src/, bin/ and tests/ share so that they do not parse the same files
// again and again (bun's --parallel runs each test file in its own process: every lint paid for its own parse of all
// src/, about 1 s on 3 cores, 2-5 s on the macOS runner — a lint once went over the 5 s test timeout there):
// - mayName: a sound cut before parsing — a file whose text holds none of the names a lint looks for holds no node
//   with those names (an identifier's text is in the file as written; only a \u escape can spell one otherwise);
// - parsed: one parse per file and text in this process (two lints of a file share it);
// - cached: a per-file result on disk under node_modules/.cache/piayn-ast (the checkout's, not TMPDIR, which every run
//   makes anew), keyed by the file's text, the computing code's own text and TypeScript's version — a changed file, a
//   changed lint or a new TypeScript computes again; written to a temporary file and renamed (parallel test files).
//   Not on CI (CI set: GitHub's runners check out anew each run, so no later run would read it — writing is all cost)
//   unless PIAYN_AST_CACHE=1 (Stage 10.9e: .github/workflows/ci.yml keeps the folder between runs with actions/cache).
// - readEntry / writeEntry: the same entries for a lint that computes many files' results at once (tests/helpers/src-names.ts).
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import ts from "typescript";
import { ROOT } from "./env.ts";

/**
 * Whether `text` may hold an identifier or property name containing one of `words` (or, for a word with a dot, that
 * text as written): it holds the word itself, or a \u escape (which may spell any identifier). False is certain: a lint
 * that only looks at such names finds nothing in the file without parsing it.
 */
export function mayName(text: string, words: readonly string[]): boolean {
  return text.includes("\\u") || words.some((w) => text.includes(w));
}

const sources = new Map<string, { text: string; sf: ts.SourceFile }>();
/** The file parsed with its parent links (the script kind from its name), once per file and text in this process. */
export function parsed(file: string, text: string): ts.SourceFile {
  const hit = sources.get(file);
  if (hit && hit.text === text) return hit.sf;
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  sources.set(file, { text, sf });
  return sf;
}

/** The cache's folder (tests point it elsewhere). */
const DEFAULT_DIR = join(ROOT, "node_modules", ".cache", "piayn-ast");
export let CACHE_DIR = DEFAULT_DIR;
export function setCacheDir(dir: string): void { CACHE_DIR = dir; }

/** The key of `file`'s result: its text, the code that computes it (`version`) and TypeScript's version. */
export function cacheKey(version: string, file: string, text: string): string {
  return createHash("sha256").update(ts.version).update("\0").update(version).update("\0").update(file).update("\0").update(text).digest("hex");
}

/**
 * PIAYN_AST_CACHE as this process started with it: tests/helpers/env.ts cleanEnv, which a test file calls in its body
 * (after its imports, so after this module loaded), drops every PIAYN_ variable from process.env (CI's first runs with
 * the cache kept read it there and wrote nothing).
 */
const ASKED = process.env.PIAYN_AST_CACHE;

/** Whether the cache is read and written: always off the CI, on the CI only with PIAYN_AST_CACHE=1 (or a test's own folder). */
export function cacheOn(env: Record<string, string | undefined> = { ...process.env, PIAYN_AST_CACHE: process.env.PIAYN_AST_CACHE ?? ASKED }): boolean {
  return !env.CI || CACHE_DIR !== DEFAULT_DIR || env.PIAYN_AST_CACHE === "1";
}

const entryPath = (kind: string, file: string) => join(CACHE_DIR, kind, `${file.replace(/[^\w.-]/g, "_")}.json`);

/** `file`'s entry under `kind` if it was written with `key` (none: not there, another key, unreadable, the cache off). */
export function readEntry<T>(kind: string, file: string, key: string): { value: T } | undefined {
  if (!cacheOn()) return undefined;
  try {
    const e = JSON.parse(readFileSync(entryPath(kind, file), "utf8")) as { key?: string; value?: T };
    if (e && e.key === key && "value" in e) return { value: e.value as T };
  } catch {}
  return undefined;
}

/** Replaces `file`'s entry under `kind`: a temporary file renamed over it (a reader sees the old entry or the new one). */
export function writeEntry<T>(kind: string, file: string, key: string, value: T): void {
  if (!cacheOn()) return;
  const path = entryPath(kind, file);
  const tmp = `${path}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(tmp, JSON.stringify({ key, value }));
    renameSync(tmp, path);
  } catch {
    rmSync(tmp, { force: true });
  }
}

/**
 * `compute()` for `file` with `text`, kept on disk as JSON under `kind` (one entry per file, replaced when its key
 * changes). `version` is the computing code's own text (a function's toString(), with what it depends on): a changed
 * lint never reads an old result. An entry that cannot be read or parsed is computed again.
 */
export function cached<T>(kind: string, version: string, file: string, text: string, compute: () => T): T {
  const key = cacheKey(version, file, text);
  const hit = readEntry<T>(kind, file, key);
  if (hit) return hit.value;
  const value = compute();
  writeEntry(kind, file, key, value);
  return value;
}
