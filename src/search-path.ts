// A PATH's absolute entries (Stage 6.6y: one rule for the places that look a program up on the server's PATH or write
// a PATH out — src/github.ts ghPath, src/git-host.ts gitHostPath, src/ssh/binary.ts findClient and madePath,
// src/service.ts's unit; Stage 6.9r, D373: the SSH remote helper's runs, src/ssh/remote-run.ts programFile): an empty
// entry, "." or a relative one would be looked up from the cwd of whoever reads it (the server's, maybe a project
// folder an agent writes; the unit's working directory, the checkout; a remote run's folder, the project). No imports:
// src/service.ts is a leaf module (bin/piayn.ts loads it before any home exists), and the remote helper bundles it.

/** PATH's absolute entries, each once, in their order; `keep` drops more (a control character in a value written out). */
export function absolutePathEntries(path: string | undefined, keep: (dir: string) => boolean = () => true): string[] {
  return [...new Set((path ?? "").split(":").filter((d) => d.startsWith("/") && keep(d)))];
}

/**
 * (Stage 6.9r, D373) A Windows PATH's absolute entries, in their order: a drive's folder (`C:\x`, `C:/x`) or a UNC
 * path (`\\server\share\x`). The entries are cut as libuv cuts them (src/win/process.c search_path: at ";", an entry
 * that starts with a quote " or ' running to its closing quote first, the quotes dropped); left out are those libuv
 * would join to the spawn's folder (an empty one, ".", a relative one; "C:x" when the folder is on C:) and "\x"
 * (the root of the folder's drive): not absolute, so not taken, as absolutePathEntries does not.
 */
export function absoluteWin32PathEntries(path: string | undefined): string[] {
  const p = path ?? "";
  const out: string[] = [];
  let end = 0;
  for (let first = true; end < p.length; first = false) {
    if (!first || p[0] === ";") end++; // past the ";" the last entry ended at (or a leading one)
    const start = end;
    let from = start;
    const q = p[start];
    if (q === '"' || q === "'") { const close = p.indexOf(q, start + 1); from = close === -1 ? p.length : close; }
    const semi = p.indexOf(";", from);
    end = semi === -1 ? p.length : semi;
    let d = p.slice(start, end);
    if (d[0] === '"' || d[0] === "'") d = d.slice(1);
    if (d.endsWith('"') || d.endsWith("'")) d = d.slice(0, -1);
    const sep = (c: string | undefined) => c === "\\" || c === "/";
    if (d.length > 2 && ((sep(d[0]) && sep(d[1])) || (d[1] === ":" && sep(d[2])))) out.push(d);
  }
  return out;
}
