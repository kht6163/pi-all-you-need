// A running test server's stored documents, read straight from its database (Stage 12.9d): a test asserts what a
// session's meta holds (e.g. madeWorktrees) without a route that shows it. Its own read-only connection: the server's
// WAL database lets it read beside the server's writes; never writes.
import { Database } from "bun:sqlite";
import { apply } from "@earendil-works/chord/delta";
import { join } from "node:path";

/** The current value of the conversation document `kind` of conversation `id` in `home`'s database, or undefined. */
export function storedDoc(home: string, kind: string, id: string | number): any {
  const db = new Database(join(home, "data", "piayn.sqlite"), { readonly: true });
  try {
    const doc = db.query("SELECT id FROM documents WHERE kind = ? AND scope_kind = 'conversation' AND owner_id = ? AND retired_at IS NULL ORDER BY created_at DESC LIMIT 1").get(kind, Number(id)) as { id: number } | null;
    if (!doc) return undefined;
    const base = db.query("SELECT seq, version, content FROM document_revisions WHERE document_id = ? AND kind = 'base' ORDER BY seq DESC LIMIT 1").get(doc.id) as { seq: number; version: number; content: string } | null;
    if (!base) return undefined;
    let value = JSON.parse(base.content);
    for (const r of db.query("SELECT content FROM document_revisions WHERE document_id = ? AND seq > ? ORDER BY seq").all(doc.id, base.seq) as { content: string }[]) value = apply(value, JSON.parse(r.content));
    return value;
  } finally { db.close(); }
}

/** A session's meta (src/session-base.ts SessionMeta, kind "piayn.meta") as the server stored it. */
export const storedMeta = (home: string, id: string | number): any => storedDoc(home, "piayn.meta", id);
