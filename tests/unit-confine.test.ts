// Root confinement, two implementations, one table (Stage 3.9d, D163; the wiki's SSH remote projects design §6.4): the
// local file tools' src/confined-env.ts confinePath and the SSH remote helper's port src/ssh/confine.ts confineWith (over
// node:fs/promises and path.posix, as the helper runs it on Linux and macOS) must answer every case the same — the
// path, or the same refusal (outside, a dangling link on the way, "~" refused, an invalid path) or file system error.
// Run: bun test tests/unit-confine.test.ts
import { describe, expect, test } from "bun:test";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { lstat, realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import { confinePath } from "../src/confined-env.ts";
import { confineWith, folderOf, POSIX } from "../src/ssh/confine.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";

cleanEnv();
const tmp = tmpHome("piayn-confine-");
const root = join(tmp, "root"), out = join(tmp, "outside");
mkdirSync(join(root, "sub", "deep"), { recursive: true });
mkdirSync(out, { recursive: true });
mkdirSync(`${root}-evil`, { recursive: true });
writeFileSync(join(root, "a.txt"), "a");
writeFileSync(join(root, "sub", "b.txt"), "b");
writeFileSync(join(out, "secret.txt"), "s");
symlinkSync(join(root, "sub"), join(root, "link-in"));
symlinkSync("sub/b.txt", join(root, "rel-link"));
symlinkSync(out, join(root, "link-out"));
symlinkSync(join(out, "secret.txt"), join(root, "file-out"));
symlinkSync(join(root, "nowhere"), join(root, "dangling"));
symlinkSync(join(out, "nowhere"), join(root, "dangling-out"));
symlinkSync("loop2", join(root, "loop1"));
symlinkSync("loop1", join(root, "loop2"));
symlinkSync(root, join(out, "back-in"));

const io = { realpath, lstat, stat };
type Answer = { path: string } | { error: string };
const answer = async (f: () => Promise<string>): Promise<Answer> => {
  try { return { path: await f() }; } catch (e: any) { return { error: e?.code ?? e?.message }; }
};
const OUT = (p: string, why = "") => ({ error: `path outside the project: ${p}${why}` });

/** [cwd (relative to root), path, tilde ("root" | null), the answer] */
const TABLE: [string, string, "root" | null, Answer][] = [
  ["", "a.txt", null, { path: join(root, "a.txt") }],
  ["", "", null, { path: root }],
  ["", ".", null, { path: root }],
  ["", root, null, { path: root }],
  ["", "sub/../a.txt", null, { path: join(root, "a.txt") }],
  ["", "new/deep/file.txt", null, { path: join(root, "new/deep/file.txt") }],
  ["", "sub/deep/new", null, { path: join(root, "sub/deep/new") }],
  ["sub", "b.txt", null, { path: join(root, "sub/b.txt") }],
  ["sub", "../a.txt", null, { path: join(root, "a.txt") }],
  ["sub", "../../outside/secret.txt", null, OUT("../../outside/secret.txt")],
  ["", "../outside/secret.txt", null, OUT("../outside/secret.txt")],
  ["", join(out, "secret.txt"), null, OUT(join(out, "secret.txt"))],
  ["", "/", null, OUT("/")],
  ["", "/etc/passwd", null, OUT("/etc/passwd")],
  ["", `${root}-evil/x`, null, OUT(`${root}-evil/x`)],
  ["", "link-in/b.txt", null, { path: join(root, "sub/b.txt") }],
  ["", "link-in/new.txt", null, { path: join(root, "sub/new.txt") }],
  ["", "rel-link", null, { path: join(root, "sub/b.txt") }],
  ["", "link-out/secret.txt", null, OUT("link-out/secret.txt")],
  ["", "link-out/new.txt", null, OUT("link-out/new.txt")],
  ["", "file-out", null, OUT("file-out")],
  ["", join(out, "back-in", "a.txt"), null, { path: join(root, "a.txt") }],
  ["", "dangling", null, OUT("dangling", " (dangling symlink)")],
  ["", "dangling/x", null, OUT("dangling/x", " (dangling symlink)")],
  ["", "dangling-out", null, OUT("dangling-out", " (dangling symlink)")],
  ["", "a.txt/x", null, { error: "ENOTDIR" }],
  ["", "loop1", null, { error: "ELOOP" }],
  ["", "~", null, OUT("~", " (use a path relative to the project)")],
  ["", "~/a.txt", null, OUT("~/a.txt", " (use a path relative to the project)")],
  ["", "~/a.txt", "root", { path: join(root, "a.txt") }],
  ["", "~", "root", { path: root }],
  ["", "~x", null, { path: join(root, "~x") }],
  ["", "a\0b", null, { error: "invalid path" }],
];

describe("confinePath (local) and confineWith (the remote helper): one table", () => {
  test("every case: the same answer from both, and the expected one", async () => {
    for (const [cwd, p, tilde, want] of TABLE) {
      const base = cwd ? join(root, cwd) : root;
      const t = tilde === "root" ? root : null;
      const local = await answer(() => confinePath(root, base, p, t));
      const remote = await answer(() => confineWith(io, POSIX, root, base, p, t));
      expect([cwd, p, tilde, local]).toEqual([cwd, p, tilde, want]);
      expect([cwd, p, tilde, remote]).toEqual([cwd, p, tilde, want]);
    }
  });

  test("a non-string path is invalid in both", async () => {
    expect(await answer(() => confinePath(root, root, 42 as any, null))).toEqual({ error: "invalid path" });
    expect(await answer(() => confineWith(io, POSIX, root, root, 42 as any, null))).toEqual({ error: "invalid path" });
  });

  test("folderOf: the first candidate that is an existing folder inside the root (by real path), else the root", async () => {
    const f = (c: unknown) => folderOf(io, POSIX, root, c);
    expect(await f([join(root, "sub"), root])).toBe(join(root, "sub"));
    expect(await f(["sub/deep"])).toBe(join(root, "sub/deep")); // relative to the root
    expect(await f([join(root, "gone"), join(root, "sub")])).toBe(join(root, "sub"));
    expect(await f([join(root, "a.txt"), "link-in"])).toBe(join(root, "sub")); // a file is no folder; a link to one inside is
    expect(await f([out, "link-out", join(out, "back-in")])).toBe(root); // outside (a link back in resolves to the root itself)
    expect(await f(["link-out", "dangling"])).toBe(root);
    expect(await f(undefined)).toBe(root);
    expect(await f([42, "", "x\0y"])).toBe(root);
  });
});
