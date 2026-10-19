// Project context files for the system prompt (src/context-files.ts): AGENTS.md / CLAUDE.md from the cwd up to the
// project root (never above), Pi's names and precedence, regular files inside the project only, size caps, masking,
// and the mtime-keyed cache. Run:
//   bun test tests/context-files.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CONTEXT_FILE_MAX, CONTEXT_TOTAL_MAX, createContextFiles, formatContextFiles, loadContextFiles, readCapped } from "../src/context-files.ts";
import { registerSecret } from "../src/mask.ts";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "piayn-ctx-")));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
let n = 0;
/** A fresh project folder inside a parent that holds its own AGENTS.md (which must never be read). */
const project = () => {
  const parent = join(tmp, `p${++n}`);
  const root = join(parent, "proj");
  mkdirSync(root, { recursive: true });
  writeFileSync(join(parent, "AGENTS.md"), "ABOVE-THE-ROOT\n");
  return root;
};
const paths = (cwd: string, root: string) => loadContextFiles(cwd, root).files.map((f) => f.path);

describe("loadContextFiles", () => {
  test("one file per folder, Pi's order: AGENTS.override.md > AGENTS.md > AGENTS.MD > CLAUDE.md > CLAUDE.MD; BOM stripped", () => {
    const root = project();
    writeFileSync(join(root, "CLAUDE.md"), "claude\n");
    expect(loadContextFiles(root, root).files.map((f) => [f.path, f.text])).toEqual([[join(root, "CLAUDE.md"), "claude\n"]]);
    writeFileSync(join(root, "AGENTS.md"), "﻿agents\n");
    expect(loadContextFiles(root, root).files.map((f) => [f.path, f.text])).toEqual([[join(root, "AGENTS.md"), "agents\n"]]);
    writeFileSync(join(root, "AGENTS.override.md"), "override\n");
    expect(paths(root, root)).toEqual([join(root, "AGENTS.override.md")]);
  });

  test("from the cwd up to the root, root first; never above the root; a cwd outside the root reads the root alone", () => {
    const root = project();
    const sub = join(root, "a", "b");
    mkdirSync(sub, { recursive: true });
    writeFileSync(join(root, "AGENTS.md"), "root\n");
    writeFileSync(join(root, "a", "CLAUDE.md"), "a\n");
    writeFileSync(join(sub, "AGENTS.md"), "b\n");
    expect(paths(sub, root)).toEqual([join(root, "AGENTS.md"), join(root, "a", "CLAUDE.md"), join(sub, "AGENTS.md")]);
    expect(paths(join(root, "a"), root)).toEqual([join(root, "AGENTS.md"), join(root, "a", "CLAUDE.md")]);
    expect(paths(join(root, ".."), root)).toEqual([join(root, "AGENTS.md")]);
    expect(paths("/", root)).toEqual([join(root, "AGENTS.md")]);
    expect(paths(join(root + "x"), root)).toEqual([join(root, "AGENTS.md")]); // a sibling sharing the prefix is outside
    expect(JSON.stringify(loadContextFiles(sub, root))).not.toContain("ABOVE-THE-ROOT");
    expect(loadContextFiles(root, join(tmp, "missing")).files).toEqual([]);
  });

  test("a worktree top (Stage 2.3b): the walk stops there; the root's own file stands in only when the worktree top has none", () => {
    const root = project();
    const w = join(root, ".piayn", "worktrees", "7"), deep = join(w, "src");
    mkdirSync(deep, { recursive: true });
    writeFileSync(join(root, "AGENTS.md"), "root rules (gitignored: never in a worktree)\n");
    writeFileSync(join(root, ".piayn", "AGENTS.md"), "BETWEEN\n"); // a folder between the root and the worktree: skipped
    writeFileSync(join(deep, "CLAUDE.md"), "deep\n");
    const p3 = (cwd: string, top?: string) => loadContextFiles(cwd, root, top).files.map((f) => f.path);
    expect(p3(deep, w)).toEqual([join(root, "AGENTS.md"), join(deep, "CLAUDE.md")]);
    expect(p3(w, w)).toEqual([join(root, "AGENTS.md")]);
    // the worktree's own copy (a tracked AGENTS.md, or any other name) wins: the root's is not read too
    writeFileSync(join(w, "CLAUDE.md"), "worktree copy\n");
    expect(p3(deep, w)).toEqual([join(w, "CLAUDE.md"), join(deep, "CLAUDE.md")]);
    // no top, or one that is the root, outside the root, or not holding the cwd: the plain walk up to the root
    expect(p3(deep)).toEqual([join(root, "AGENTS.md"), join(root, ".piayn", "AGENTS.md"), join(w, "CLAUDE.md"), join(deep, "CLAUDE.md")]);
    expect(p3(root, root)).toEqual([join(root, "AGENTS.md")]);
    expect(p3(root, w)).toEqual([join(root, "AGENTS.md")]);
    expect(p3(deep, tmp)).toEqual(p3(deep));
    // the cached section follows the top too
    const cf = createContextFiles();
    expect(cf(deep, root, w)).not.toContain("BETWEEN");
    expect(cf(deep, root)).toContain("BETWEEN");
  });

  test("regular files inside the project only: a folder named AGENTS.md and a link out of the project are skipped (the next name is used); a link inside counts", () => {
    const root = project();
    const outside = join(tmp, `outside${n}.md`);
    writeFileSync(outside, "OUTSIDE-TEXT\n");
    mkdirSync(join(root, "AGENTS.override.md"));
    symlinkSync(outside, join(root, "AGENTS.md"));
    writeFileSync(join(root, "CLAUDE.md"), "claude\n");
    expect(paths(root, root)).toEqual([join(root, "CLAUDE.md")]);
    mkdirSync(join(root, "docs"));
    writeFileSync(join(root, "docs", "rules.md"), "linked rules\n");
    const sub = join(root, "sub");
    mkdirSync(sub);
    symlinkSync(join(root, "docs", "rules.md"), join(sub, "AGENTS.md"));
    expect(loadContextFiles(sub, root).files.map((f) => [f.path, f.text])).toEqual([[join(root, "CLAUDE.md"), "claude\n"], [join(sub, "AGENTS.md"), "linked rules\n"]]);
    // the same file reached twice (a link to the root's own file) is read once
    rmSync(join(sub, "AGENTS.md"));
    symlinkSync(join(root, "CLAUDE.md"), join(sub, "AGENTS.md"));
    expect(paths(sub, root)).toEqual([join(root, "CLAUDE.md")]);
  });

  test("caps: one file is cut at CONTEXT_FILE_MAX on a character boundary (noted); past CONTEXT_TOTAL_MAX files are left out (named)", () => {
    const root = project();
    writeFileSync(join(root, "AGENTS.md"), "가".repeat(CONTEXT_FILE_MAX)); // 3 bytes each
    const r = loadContextFiles(root, root);
    expect(r.files[0]!.truncated).toBe(true);
    expect(Buffer.byteLength(r.files[0]!.text)).toBeLessThanOrEqual(CONTEXT_FILE_MAX);
    expect(r.files[0]!.text).toMatch(/^가+$/);
    expect(formatContextFiles(r)).toContain("[... cut at 64 KB (the per-file limit); read the file for the rest]");
    // enough nested folders with full-size files to pass the total
    const per = CONTEXT_TOTAL_MAX / CONTEXT_FILE_MAX;
    let d = root;
    for (let i = 0; i < per; i++) { d = join(d, `d${i}`); mkdirSync(d); writeFileSync(join(d, "AGENTS.md"), "x".repeat(CONTEXT_FILE_MAX)); }
    const all = loadContextFiles(d, root);
    expect(all.files).toHaveLength(per);
    expect(all.omitted).toEqual([join(d, "AGENTS.md")]);
    expect(all.files.reduce((s, f) => s + Buffer.byteLength(f.text), 0)).toBeLessThanOrEqual(CONTEXT_TOTAL_MAX);
    expect(formatContextFiles(all)).toContain(`[${join(d, "AGENTS.md")} left out: the context files' total limit (256 KB) was reached`);
  });

  test("a file cut part-way by the total limit is noted with the limit actually applied", () => {
    const root = project();
    // 40 + 64 + 64 + 64 KB, then a 64 KB file that gets the remaining 24 KB
    const sizes = [40, 64, 64, 64, 64];
    let d = root;
    sizes.forEach((k, i) => { if (i) { d = join(d, `d${i}`); mkdirSync(d); } writeFileSync(join(d, "AGENTS.md"), "y ".repeat(k * 512)); });
    const r = loadContextFiles(d, root);
    expect(r.files.map((f) => f.truncated)).toEqual([false, false, false, false, true]);
    expect(r.files[4]!.cutAt).toBe(24 * 1024);
    expect(Buffer.byteLength(r.files[4]!.text)).toBeLessThanOrEqual(24 * 1024);
    expect(formatContextFiles(r)).toContain("[... cut at 24 KB (the context files' total limit, 256 KB); read the file for the rest]");
    expect(formatContextFiles(r)).not.toContain("cut at 64 KB");
  });

  test("only the capped prefix is read: a huge sparse AGENTS.md is cut quickly", () => {
    const root = project();
    const f = join(root, "AGENTS.md");
    writeFileSync(f, "head\n");
    truncateSync(f, 1900 * 1024 * 1024);
    const t0 = performance.now();
    const r = loadContextFiles(root, root);
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(r.files[0]!.truncated).toBe(true);
    expect(r.files[0]!.text.startsWith("head\n")).toBe(true);
    expect(Buffer.byteLength(r.files[0]!.text)).toBeLessThanOrEqual(CONTEXT_FILE_MAX);
    rmSync(f);
  });

  test("read on the opened fd: a final link is not followed and a path through a linked folder out of the project is refused", () => {
    const root = project();
    const outside = join(tmp, `out${n}`);
    mkdirSync(outside);
    writeFileSync(join(outside, "AGENTS.md"), "OUTSIDE-TEXT\n");
    writeFileSync(join(root, "real.md"), "inside\n");
    expect(readCapped(join(root, "real.md"), root, CONTEXT_FILE_MAX)?.text).toBe("inside\n");
    // as if find() had checked root/AGENTS.md and it was swapped for a link before the read
    symlinkSync(join(outside, "AGENTS.md"), join(root, "AGENTS.md"));
    expect(() => readCapped(join(root, "AGENTS.md"), root, CONTEXT_FILE_MAX)).toThrow();
    // a folder on the checked path swapped for a link out of the project
    symlinkSync(outside, join(root, "sub"));
    expect(readCapped(join(root, "sub", "AGENTS.md"), root, CONTEXT_FILE_MAX)).toBeUndefined();
  });

  test("a known secret across the cut is masked, not shown in part", () => {
    const root = project();
    const secret = "ctx-straddling-secret-ABCDEFGH0123456789";
    registerSecret(secret);
    writeFileSync(join(root, "AGENTS.md"), "z ".repeat((CONTEXT_FILE_MAX - 10) / 2) + secret + " tail\n");
    const text = loadContextFiles(root, root).files[0]!.text;
    expect(text).not.toContain(secret.slice(0, 8));
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(CONTEXT_FILE_MAX);
  });

  test("secret values are masked (known values and key-like patterns)", () => {
    const root = project();
    const secret = "ctx-known-secret-value-0123456789";
    registerSecret(secret);
    writeFileSync(join(root, "AGENTS.md"), `use ${secret} and sk-ant-api03-${"Q".repeat(40)} here\n`);
    const text = formatContextFiles(loadContextFiles(root, root))!;
    expect(text).not.toContain(secret);
    expect(text).not.toContain("Q".repeat(40));
    expect(text).toContain("[REDACTED]");
  });
});

describe("formatContextFiles / createContextFiles", () => {
  test("framed as project instructions with <file path> blocks; none -> undefined", () => {
    const root = project();
    expect(formatContextFiles(loadContextFiles(root, root))).toBeUndefined();
    writeFileSync(join(root, "AGENTS.md"), "\n  Run the tests.  \n\n");
    expect(formatContextFiles(loadContextFiles(root, root))).toBe(`Project instructions from the project's context files (AGENTS.md / CLAUDE.md), the project root's first and a deeper folder's after it (the deeper one wins where they disagree). Follow them for work in this project unless the user says otherwise.\n\n<file path="${join(root, "AGENTS.md")}">\nRun the tests.\n</file>`);
  });

  test("cached: the same string while no file changed; a change (mtime/size), a new higher-precedence file, a removal, or a newly known secret redo it", () => {
    const root = project();
    const get = createContextFiles();
    expect(get(root, root)).toBeUndefined();
    const f = join(root, "AGENTS.md");
    writeFileSync(f, "first\n");
    const a = get(root, root)!;
    expect(a).toContain("first");
    expect(get(root, root)).toBe(a);
    writeFileSync(f, "second\n"); // same size: the mtime tells
    utimesSync(f, new Date(), new Date(Date.now() + 5000));
    const b = get(root, root)!;
    expect(b).toContain("second");
    writeFileSync(join(root, "AGENTS.override.md"), "override\n");
    expect(get(root, root)).toContain("override");
    const later = "ctx-later-secret-value-987654321";
    writeFileSync(join(root, "AGENTS.override.md"), `key ${later}\n`);
    utimesSync(join(root, "AGENTS.override.md"), new Date(), new Date(Date.now() + 9000));
    expect(get(root, root)).toContain(later);
    registerSecret(later);
    expect(get(root, root)).not.toContain(later);
    rmSync(join(root, "AGENTS.override.md"));
    rmSync(f);
    expect(get(root, root)).toBeUndefined();
  });
});
