// The old per-project HOME folders (Stage 6.5o, D354): $PIAYN_HOME/homes/<project id>, each project's HOME while the
// sandbox gave it one (before Stage 6.4a; 6.4f kept them for the owner to look at). src/features/cleanup.ts's
// /api/cleanup/homes counts and deletes them (its own looks at worktrees go through the projects' backends: this module
// is the one that reads $PIAYN_HOME/homes on the server). Only real folders named like a project id: never
// homes/archify-<id> or homes/design-<id> (the scratch HOMEs Archify's finalize and the design check still use), never
// a link or a file, nothing when homes/ itself is not a real folder. Asynchronous (the server's loop is never held by a
// big folder): the count stops after HOMES_COUNT_MAX entries or HOMES_COUNT_MS, the delete is fs.promises.rm.
import { lstat, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { PROJECT_ID } from "./projects.ts";

/** Counting their size stops after this many entries or this long (then: not known). */
export const HOMES_COUNT_MAX = 200_000;
export const HOMES_COUNT_MS = 3_000;
const realDir = async (p: string) => { try { const s = await lstat(p); return s.isDirectory() && !s.isSymbolicLink(); } catch { return false; } };

/** homes/'s old per-project HOME folders (real folders named like a project id), sorted. */
export async function oldHomes(homesDir: string): Promise<string[]> {
  if (!(await realDir(homesDir))) return [];
  let names: string[] = [];
  try { names = await readdir(homesDir); } catch { return []; }
  const out: string[] = [];
  for (const n of names) if (PROJECT_ID.test(n) && (await realDir(join(homesDir, n)))) out.push(n);
  return out.sort();
}

/** The bytes of the files under these folders (links not followed), or null when the count ran out of entries or time. */
export async function treeBytes(dirs: readonly string[], o: { max?: number; ms?: number; now?: () => number } = {}): Promise<number | null> {
  const now = o.now ?? Date.now, until = now() + (o.ms ?? HOMES_COUNT_MS), max = o.max ?? HOMES_COUNT_MAX;
  const stack = [...dirs];
  let bytes = 0, seen = 0;
  while (stack.length) {
    if (now() > until) return null;
    const d = stack.pop()!;
    let names: string[];
    try { names = await readdir(d); } catch { continue; }
    if ((seen += names.length) > max) return null;
    for (const n of names) {
      if (now() > until) return null;
      const p = join(d, n);
      let s;
      try { s = await lstat(p); } catch { continue; }
      if (s.isDirectory()) stack.push(p);
      else if (s.isFile()) bytes += s.size;
    }
  }
  return bytes;
}

/** How many there are and their size (bytes 0 for none). */
export async function oldHomesView(homesDir: string): Promise<{ folders: number; bytes: number | null }> {
  const names = await oldHomes(homesDir);
  return { folders: names.length, bytes: names.length ? await treeBytes(names.map((n) => join(homesDir, n))) : 0 };
}

/**
 * Deletes each that is still a real folder (looked at again right before: never through a link put there meanwhile; rm
 * removes links, never follows them). `failed`: those it could not delete (all or part: a read-only tree).
 */
export async function deleteOldHomes(homesDir: string): Promise<{ removed: number; failed: number }> {
  let removed = 0, failed = 0;
  for (const n of await oldHomes(homesDir)) {
    const p = join(homesDir, n);
    if (!(await realDir(p))) continue;
    try { await rm(p, { recursive: true, force: true }); removed++; } catch { failed++; }
  }
  return { removed, failed };
}
