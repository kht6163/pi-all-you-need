// The transcript's view (Stage 5.7s2, review R8 S9: moved from src/agent.ts, which exports these names again for the
// modules that import them from there): the entry kind -> item converter table and the helpers the converters share.
// It imports src/agent.ts for types only (tests/src-modules.test.ts: no value-import cycle).
import { entryViewTable, type Stamp } from "./features/entry-views.ts";
import { VIA_PREFIX } from "./pip.ts";
import { SCHEDULED_PREFIX } from "./schedules.ts";
import { ATTACH_ENTRY_KIND, MAX_ATTACHMENTS } from "./upload.ts";

/**
 * The transcript's entry kind -> item converters (Stage 3.0y, src/features/entry-views.ts): viewItems hands each entry
 * to its kind's converter. A feature registers its kind beside its own code below, with the note codes it emits.
 */
const entryViews = entryViewTable();
/** The kinds the transcript shows (tests: the fixture covers each). */
export const entryViewKinds = (): string[] => entryViews.kinds();
/** Every note code the transcript can emit (tests: each has a `note.<code>` text in every dictionary). */
export const noteCodes = (): string[] => entryViews.noteCodes();

const textOf = (content: any) => typeof content === "string" ? content
  : (content ?? []).filter((p: any) => p.type === "text").map((p: any) => p.text).join("");
/**
 * The session whose uploads folder holds an attachment: the <id> of its stored path <prefix>/<id>/<name> (either
 * prefix). A fork's inherited messages hold the source's files (Stage 2.3e), so the thumbnail URL names that session
 * (GET /uploads/<name>?from=<owner>, allowed for the fork's ancestors only). Nothing for a path of another shape.
 */
export const uploadOwner = (a: any): { owner?: string } => {
  const m = typeof a?.path === "string" ? /(?:^|\/)(\d{1,15})\/([^/]+)$/.exec(a.path) : null;
  return m && m[2] === a.name ? { owner: m[1] } : {};
};
/**
 * A user item for the UI. A message with attachments (entry kind piayn.user) shows only what the user typed (its first
 * text part, when userText says there was one) plus the references from the entry data: the note for the model and
 * the image parts never go into state (image base64 would be resent on every change).
 */
const userItem = (content: any, entry: any) => {
  if (entry?.kind !== ATTACH_ENTRY_KIND) return { type: "user", text: textOf(content) };
  const data = entry.data ?? {};
  const first = Array.isArray(content) ? content.find((p: any) => p?.type === "text") : undefined;
  const text = data.userText ? (typeof content === "string" ? content : String(first?.text ?? "")) : "";
  const attachments = (Array.isArray(data.attachments) ? data.attachments : []).slice(0, MAX_ATTACHMENTS).map((a: any) => ({
    name: String(a?.name ?? ""), display: String(a?.display ?? a?.name ?? ""), size: Number(a?.size) || 0, mime: String(a?.mime ?? ""), image: a?.image === true, sent: a?.sent === true,
    ...uploadOwner(a),
  }));
  // a typed template / skill command (Stage 2.5e): what was typed, shown with the text it became folded below it
  const c = data.command;
  const command = c && typeof c.typed === "string" && (c.kind === "template" || c.kind === "skill") ? { command: { kind: c.kind, name: String(c.name ?? ""), typed: c.typed } } : {};
  // a scheduled message (Stage 2.5k): the text without the prefix the model got, and the mark
  // (one PiP scheduled into a session, Stage 3.3h: its VIA_PREFIX after that prefix goes too, and it is marked via "pip")
  if (data.scheduled) {
    const t = text.startsWith(SCHEDULED_PREFIX) ? text.slice(SCHEDULED_PREFIX.length) : text;
    return { type: "user", text: t.startsWith(VIA_PREFIX) ? t.slice(VIA_PREFIX.length) : t, attachments, ...command, scheduled: true, ...(t.startsWith(VIA_PREFIX) ? { via: "pip" } : {}) };
  }
  // a message PiP sent (Stage 3.3h): the text without the prefix the model got, and the mark
  if (data.via === "pip") return { type: "user", text: text.startsWith(VIA_PREFIX) ? text.slice(VIA_PREFIX.length) : text, attachments, ...command, via: "pip" };
  return { type: "user", text, attachments, ...command };
};
/**
 * An item's origin (Stage 2.3c): the pi-durable entry id it came from and its time `at` (ms): the message timestamp
 * pi-durable / pi-ai stamp on every user, assistant and tool-result message (for a display-only entry without one,
 * `timed.at`), kept only when positive and within the Date range (so the browser can format it). Left out when
 * unknown, so an item without them is what it was before. The client's reconcile keys do not use them
 * (PiaynLib.itemKeys): a live answer, which has no entry yet, keeps its node when it is stored.
 */
const stamp = (entry: any, timed: any): Stamp => {
  const id = Number(entry?.id), at = timed?.timestamp ?? timed?.at;
  return { ...(entry?.id !== undefined && Number.isFinite(id) ? { entryId: id } : {}), ...(typeof at === "number" && Number.isFinite(at) && at > 0 && at <= 8.64e15 ? { at } : {}) };
};

// used by src/agent.ts's transcript code (not exported from there)
export { entryViews, stamp, textOf, userItem };
