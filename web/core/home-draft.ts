// (Stage 13.3f) The words typed with no session open (the "new" draft) and their long pastes, stored twice under the same
// keys: in this tab's sessionStorage, its own (a reload shows them again, whatever other tabs store), and in the
// browser's localStorage, one for all tabs, what a tab with none of its own shows. Each version of them has an id (a
// uuid and the fingerprint of what it names, so an id left beside other words, or beside a copy cut short, names
// nothing); a tab that shows the browser's ones, and a duplicated tab, have the same id. A version that went into a
// session leaves its id in GONE_KEY: a copy of it elsewhere (another tab's box, a tab restored later) is known by the
// id, never by words that only read the same. web/core/composer.ts uses these; every access may fail (no storage, full).
import { DRAFT_MAX, pastesKey, readDraft, readPastes, writeDraft, writePastes } from "../lib/core-composer.ts";
import { sendFingerprint } from "../lib/send-id.ts";

export type Home = { id: string; text: string; pastes: Record<string, string> };
type Store = Storage | null;
const ID_KEY = "piayn.home.id", GONE_MAX = 200;
export const GONE_KEY = "piayn.home.gone";

const get = (s: Store, k: string): string | null => { try { return s ? s.getItem(k) : null; } catch { return null; } };
const mark = (text: string, pastes: Record<string, string>) => `:${sendFingerprint([text, pastes])}`;
/** A new version of the words. */
export const homeOf = (uuid: string, text: string, pastes: Record<string, string>): Home => ({ id: uuid + mark(text, pastes), text, pastes });

function gone(all: Store): string[] {
  try { const v = JSON.parse(get(all, GONE_KEY) || "[]"); return Array.isArray(v) ? v : []; } catch { return []; }
}
export const isGone = (all: Store, id: string): boolean => gone(all).includes(id);
/** Version `id` went into a session: said to the other tabs (their "storage" event) and to later reads. */
export function setGone(all: Store, id: string): void {
  try { all?.setItem(GONE_KEY, JSON.stringify([id, ...gone(all).filter((x) => x !== id)].slice(0, GONE_MAX))); } catch {}
}

/** The words to show: this tab's (`tab`), else the browser's (`all`); none that went into a session. */
export function readHome(tab: Store, all: Store, uuid: () => string): Home | null {
  for (const s of [tab, all]) {
    const text = readDraft(s, null), pastes = readPastes(s, null), id = get(s, ID_KEY);
    if (!text.trim()) continue;
    if (!id?.endsWith(mark(text, pastes))) return homeOf(uuid(), text, pastes);
    if (!isGone(all, id)) return { id, text, pastes };
  }
  return null;
}
/** Stores `h` in `s`; false: not all of it fits. */
export function writeHome(s: Store, h: Home): boolean {
  if (!writeDraft(s, null, h.text)) return false;
  const pastes = get(s, pastesKey(null)) === JSON.stringify(h.pastes) || writePastes(s, null, h.pastes);
  try { s!.setItem(ID_KEY, h.id); } catch { return false; }
  return pastes;
}
export function clearHome(s: Store): void {
  writeDraft(s, null, ""); writePastes(s, null, {});
  try { s?.removeItem(ID_KEY); } catch {}
}
/** This tab has no such words now: its copy goes, the browser's only when it is `h` (another tab's stays). */
export function dropHome(tab: Store, all: Store, h: Home | null): void {
  clearHome(tab);
  if (h && readDraft(all, null) === h.text.slice(0, DRAFT_MAX)) clearHome(all);
}
