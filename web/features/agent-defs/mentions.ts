// The composer's @ list of agent definitions (Stage 3.9l, D174; was public/app.d/agent-defs.js until Stage 8.7b): the
// definitions the open session may call (GET /api/sessions/<id>/agents), above the files (hook "mentionItems" 100,
// web/features/composer/mentions.ts), wherever the text's @ list opens (Stage 12.7a, D658: the server asks the session's
// model to call each "@<name>" a message holds, src/features/messages.ts agentAsk); a pick writes "@<name> ". `event: agents` (a save or delete anywhere) asks again and reloads the tab's open view.
import { page } from "../../core/page-ref.ts";
import { t } from "../../core/i18n.ts";
import type { MentionItem } from "../../core/stores.ts";
import { update as updateMention } from "../composer/mentions.ts";
import { agentMatches } from "../../lib/agent-defs-first.ts";

const AG_RECHECK_MS = 5000;
type Agent = { name: string; description: string; scope?: string };
type Cache = { list: Agent[] | null; at: number; loading: boolean; memo: Map<string, MentionItem[]> };
const cache = new Map<string, Cache>(); // sid -> its list, and the items made per query
let now = () => Date.now();
/** Test only: the clock. */
export function setAgNow(f: () => number): void { now = f; }

/** Every session's list goes (a definition saved or deleted). */
export function agMentionsClear(): void { cache.clear(); }
/** Test only: how many sessions' lists are kept. */
export const agMentionsCached = (): number => cache.size;
/** A deleted session's list goes. */
export function agMentionsForget(id: string): void { cache.delete(String(id)); }

function listFor(id: string): Cache {
  let c = cache.get(id);
  if (c && (c.loading || now() - c.at < AG_RECHECK_MS)) return c;
  const keep = c ? c.list : null;
  const fresh: Cache = { list: keep, at: now(), loading: true, memo: new Map() };
  c = fresh;
  cache.set(id, c);
  const api = (page.has("api") ? page.api : undefined) as ((p: string) => Promise<any>) | undefined;
  if (!api) { c.loading = false; c.list ??= []; return c; }
  api(`/api/sessions/${id}/agents`).then((r) => {
    fresh.list = Array.isArray(r && r.agents) ? r.agents.filter((a: any) => a && typeof a.name === "string" && typeof a.description === "string") : [];
  }, () => { if (!fresh.list) fresh.list = []; }).finally(() => {
    fresh.loading = false; fresh.at = now(); fresh.memo = new Map();
    const pop = (globalThis as any).__piaynPageStores?.composer.getState().mention;
    if (pop && pop.sid === id) updateMention(); // (Stage 8.9g: imported, was PiaynBridge.provided.mentionUpdate)
  });
  return c;
}

/**
 * The "mentionItems" step: the definitions matching the @ at the caret, wherever it is in the text (Stage 12.7a, D658:
 * after a file, another definition, an image's mark, mid-line; several in one message) — each asks the session's model
 * to call that definition (src/features/messages.ts). null: none, the files alone.
 */
export function agMentionItems({ sid, m }: { sid: string; m: { start: number; query: string } }): MentionItem[] | null {
  if (!sid) return null;
  const c = listFor(sid);
  if (!c.list || !c.list.length) return null;
  const hit = c.memo.get(m.query);
  if (hit) return hit;
  const items: MentionItem[] = (agentMatches(c.list, m.query) as (Agent & { at: number })[]).map((a) => ({
    key: `agent:${a.name}`, label: t("mention.agents"), written: `@${a.name}`,
    agent: { name: a.name, hits: Array.from({ length: m.query.length }, (_, k) => a.at + k), description: a.description, scope: a.scope || "project" },
  }));
  c.memo.set(m.query, items);
  return items;
}
