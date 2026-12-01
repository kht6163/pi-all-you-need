// A PATH's absolute entries (Stage 6.6y: one rule for the places that look a program up on the server's PATH or write
// a PATH out — src/github.ts ghPath, src/git-host.ts gitHostPath, src/ssh/binary.ts findClient and madePath,
// src/service.ts's unit): an empty entry, "." or a relative one would be looked up from the cwd of whoever reads it
// (the server's, maybe a project folder an agent writes; the unit's working directory, the checkout). No imports:
// src/service.ts is a leaf module (bin/piayn.ts loads it before any home exists).

/** PATH's absolute entries, each once, in their order; `keep` drops more (a control character in a value written out). */
export function absolutePathEntries(path: string | undefined, keep: (dir: string) => boolean = () => true): string[] {
  return [...new Set((path ?? "").split(":").filter((d) => d.startsWith("/") && keep(d)))];
}
