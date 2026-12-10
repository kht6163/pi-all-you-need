// (Stage 8.9a, D437) web/lib/core.ts's attachments (uploads) and the request / upload error texts (REQUEST_ERRORS,
// registerErrors). core.ts holds the lib's window, the export object and the i18n lookup (t); each core-*.ts's install
// puts its names on PiaynLib (web/lib/index.ts, tests only).
import { t, I18N } from "./core";
import { icon } from "./core-markdown";
// ---- attachments (uploads) ----------------------------------------------------------------------------------------
/** "0 B", "512 B", "1.0 KB", "12.3 KB", "1.5 MB" (base 1024, one decimal). */
export function formatBytes(n: any) {
  n = Number(n) || 0;
  if (n < 1024) return `${Math.max(0, Math.round(n))} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1048576).toFixed(1)} MB`;
  return `${(n / 1073741824).toFixed(1)} GB`;
}
/** The server's stored-name rule (STORED_NAME in src/upload.ts): an ASCII slug, safe in a URL path as it is. */
export const STORED_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
/**
 * The thumbnail URL of a stored upload; undefined unless the id and the name pass the server's rules (a URL is never
 * built from unchecked text). `owner`: the session whose folder holds the file (state items: a fork's inherited
 * messages hold the source's files), as ?from=<owner> when it is another session (the server allows ancestors only).
 */
export function uploadUrl(sessionId: any, name: any, owner?: any) {
  const id = String(sessionId ?? "");
  if (!/^\d+$/.test(id) || typeof name !== "string" || !STORED_NAME.test(name)) return undefined;
  const from = typeof owner === "string" && /^\d{1,15}$/.test(owner) && owner !== id ? `?from=${owner}` : "";
  return `/api/sessions/${id}/uploads/${name}${from}`;
}
/**
 * The attachments of a sent user message (state item.attachments): images as thumbnails linking to the full image
 * (served by the server, same origin), other files as a chip with name and size. Elements and text nodes only.
 */
export function attachmentList(doc: any, sessionId: any, atts: any) {
  const row = doc.createElement("div");
  row.className = "attach-row";
  for (const a of Array.isArray(atts) ? atts : []) {
    const display = String(a?.display || a?.name || "");
    const url = a?.image ? uploadUrl(sessionId, a.name, a.owner) : undefined;
    if (url) {
      const link = doc.createElement("a");
      link.className = a.sent ? "att-img" : "att-img unsent";
      link.setAttribute("href", url);
      link.setAttribute("target", "_blank");
      link.setAttribute("rel", "noopener noreferrer");
      link.setAttribute("title", a.sent ? display : t("att.notSent", { name: display }));
      const img = doc.createElement("img");
      img.setAttribute("src", url);
      img.setAttribute("alt", display);
      img.setAttribute("loading", "lazy");
      img.setAttribute("decoding", "async");
      link.appendChild(img);
      row.appendChild(link);
      continue;
    }
    const chip = doc.createElement("span");
    chip.className = "att-file";
    chip.setAttribute("title", `${display} · ${formatBytes(a?.size)}`);
    const name = doc.createElement("span");
    name.className = "att-name";
    name.textContent = display;
    const size = doc.createElement("span");
    size.className = "att-size";
    size.textContent = formatBytes(a?.size);
    chip.append(icon(doc, "file"), name, size);
    row.appendChild(chip);
  }
  return row;
}
/** An image a tool returned (Stage 2.5m): the n-th image part of the stored tool result `entryId`. */
export function entryImageUrl(sessionId: any, entryId: any, n: any) {
  const id = String(sessionId ?? "");
  if (!/^\d+$/.test(id) || !Number.isSafeInteger(entryId) || entryId < 1 || !Number.isSafeInteger(n) || n < 0) return undefined;
  return `/api/sessions/${id}/image/${entryId}/${n}`;
}
/**
 * The images a tool returned (state item.images: how many; item.resultEntryId: its result entry), as thumbnails like a
 * message's attached images: each links to the full image (a new tab), served by GET /image/<entryId>/<n>. null when
 * there are none. A thumbnail that cannot load (a refused image) shows its label instead.
 */
export function toolImages(doc: any, sessionId: any, item: any) {
  const count = Math.min(Number(item?.images) || 0, 8), rid = item?.resultEntryId;
  if (count < 1 || typeof rid !== "number") return null;
  const row = doc.createElement("div");
  row.className = "attach-row tool-images";
  for (let n = 0; n < count; n++) {
    const url = entryImageUrl(sessionId, rid, n);
    if (!url) return null;
    const label = t("tool.image", { n: n + 1 });
    const a = doc.createElement("a");
    a.className = "att-img";
    a.setAttribute("href", url);
    a.setAttribute("target", "_blank");
    a.setAttribute("rel", "noopener noreferrer");
    a.setAttribute("title", label);
    const img = doc.createElement("img");
    img.setAttribute("src", url);
    img.setAttribute("alt", label);
    img.setAttribute("loading", "lazy");
    img.setAttribute("decoding", "async");
    // broken: the label only, no longer a link (the route would answer a 404 JSON in the new tab)
    img.addEventListener("error", () => {
      a.replaceChildren(doc.createTextNode(t("tool.imageFailed", { n: n + 1 })));
      a.className = "att-img broken";
      for (const k of ["href", "target", "rel"]) a.removeAttribute(k);
    }, { once: true });
    a.appendChild(img);
    row.appendChild(a);
  }
  return row;
}
// Upload/attachment error codes with a text of their own ("upload.err.<code>" in the dictionaries). (Exported for the
// tests' registry checks, tests/lib-exports.test.ts; not on PiaynLib.)
export const UPLOAD_ERRORS = new Set(["too_large", "secret", "unscannable", "too_many", "too_many_attachments", "busy", "not_found", "not_plain", "bad_data", "bad_attachment", "exists", "network", "fs"]);
/** Localized text for an upload/attachment error code from the server (or "network"); otherwise the server's message. */
export function uploadErrorText(code: any, fallback?: any) {
  return typeof code === "string" && UPLOAD_ERRORS.has(code) ? t(`upload.err.${code}`) : t("upload.failed", { detail: fallback || code || t("error.unknown") });
}
// Request error codes whose text is under another key than their own "err.<code>" (code -> dictionary key; params pass
// through): a message send, a rename, a queued message's move or edit. A code with an "err.<code>" text needs no entry
// (Stage 5.8l, D315: requestErrorText reads it, with the same params: params.reason, a deny.<code> key as
// project_unavailable's, worktree_unavailable's or not_revertible's, is localized as well).
// "too_large" here is the request-size cap answering a message POST: the message is too long, not a file.
export const REQUEST_ERRORS: Record<string, string> = {
  message_too_large: "send.err.message_too_large", too_large: "send.err.message_too_large", text_required: "send.err.text_required",
  bad_json_body: "send.err.bad_json_body", input_unscannable: "send.err.input_unscannable", queue_full: "send.err.queue_full",
  title_required: "rename.err.title_required", title_too_long: "rename.err.title_too_long", title_unscannable: "rename.err.title_unscannable",
  // move a queued message (POST /api/sessions/:id/queue/<id>, Stage 3.8c)
  queue_already_sent: "queue.moveGone", queue_changing: "queue.moveChanging", queue_not_movable: "queue.moveNotMovable", bad_queue_move: "queue.moveBad",
  interrupt_not_sent: "queue.interruptNotSent", // (the composer's Interrupt sent nothing, Stage 5.0a)
  queue_not_editable: "queue.editNotEditable", queue_text_masked: "queue.editMasked", // (Stage 4.1g)
};
/** Adds a feature's request error codes next to its own code (Stage 3.0e; a section below this one): only a code whose text is another key than its err.<code> (Stage 5.8l). */
export const registerErrors = (codes: any) => Object.assign(REQUEST_ERRORS, codes);
/**
 * Localized text for a failed request's error code: a registered code's key, then an attachment code's, then the
 * code's own "err.<code>" when the dictionaries have it (Stage 5.8k, D315: as errText reads it; an entry is needed
 * only for a code whose text is another key), else the server's message. params pass through; params.reason (a
 * deny.<code> key) is localized.
 */
export function requestErrorText(code: any, message?: any, params?: any) {
  const own = typeof code === "string" && Object.prototype.hasOwnProperty.call(REQUEST_ERRORS, code);
  if (!own && typeof code === "string" && UPLOAD_ERRORS.has(code)) return t(`upload.err.${code}`);
  const key = own ? REQUEST_ERRORS[code] : typeof code === "string" && /^[a-z_]{1,40}$/.test(code) && I18N() && I18N().has(`err.${code}`) ? `err.${code}` : "";
  if (key) {
    const p = params && typeof params === "object" ? { ...params } : {};
    if (typeof p.reason === "string" && /^[a-z_]{1,40}$/.test(p.reason)) p.reason = t(`deny.${p.reason}`);
    return t(key, p);
  }
  return message || code || t("error.unknown");
}
/** Errors worth a retry button (the same file may succeed later). */
export const RETRYABLE = new Set(["busy", "network", "fs"]);
const PASTE_EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };
/**
 * A pasted screenshot arrives as "image.png" (or "blob") every time: name it by local time instead
 * ("paste-20261018-142233.png"), so pasted files are told apart. Any other name is kept.
 */
export function pasteName(name: any, mime: any, date: any) {
  const n = String(name || "");
  if (n && !/^(image\.(png|jpe?g|gif|webp)|blob)$/i.test(n)) return n;
  const d = date instanceof Date ? date : new Date();
  const p = (x: any) => String(x).padStart(2, "0");
  return `paste-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.${PASTE_EXT[mime] || "png"}`;
}
// GET /api/sessions/:id/search (params.max)
registerErrors({ bad_find_query: "find.badQuery" });

export function install(root: any): void {
  const api = root.PiaynLib;
  Object.assign(api, { formatBytes, uploadUrl, attachmentList, entryImageUrl, toolImages, uploadErrorText,
    requestErrorText, RETRYABLE, pasteName, registerErrors });
}
