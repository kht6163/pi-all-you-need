// piayn's steer worker for Antigravity: the inbox its hooks read (Stage 9.5k, D451; design
// .wt/notes/9.5/design-agy.md §4; after pi-pocket (MIT) PR #453 and #461, antigravity/pi-worker/lib/inbox.mjs).
// piayn writes a run's steering messages to <inbox>/<conversation id>/<ms>-<12 hex>.json ({ts, from, message}); a hook
// gives agy the ones it can move to delivered/ first (a rename: one hook wins a message, never two). It reads only the
// folder PIAYN_AGY_INBOX names and what agy gives on stdin, writes only that rename, and never uses the network.
import { lstatSync, mkdirSync, readdirSync, readFileSync, renameSync } from "node:fs";
import { isAbsolute, join } from "node:path";

const CONVERSATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NAME = /^[0-9]{1,16}-[0-9a-f]{12}\.json$/;
/** At most this many messages at a time, each file at most this big. */
const MAX_MESSAGES = 20;
const MAX_FILE = 16 * 1024;

/** agy's JSON on stdin ({} when there is none or it is not JSON). */
export function readStdinJson() {
  try {
    const raw = readFileSync(0, "utf8").trim();
    const v = raw ? JSON.parse(raw) : {};
    return v !== null && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

/** The inbox's folder from the environment: an absolute path, else undefined. */
export function inboxRoot() {
  const v = process.env.PIAYN_AGY_INBOX;
  return typeof v === "string" && isAbsolute(v) && !v.includes("\0") ? v : undefined;
}

/** The messages queued for `conversationId`, moved to delivered/ (only those this call moved). */
export function drainInbox(root, conversationId) {
  if (!root || typeof conversationId !== "string" || !CONVERSATION_ID.test(conversationId.trim())) return [];
  const dir = join(root, conversationId.trim().toLowerCase());
  let names;
  try {
    if (!lstatSync(dir).isDirectory()) return [];
    names = readdirSync(dir).filter((n) => NAME.test(n)).sort();
  } catch {
    return [];
  }
  const delivered = join(dir, "delivered");
  const out = [];
  for (const name of names) {
    if (out.length >= MAX_MESSAGES) break;
    const src = join(dir, name);
    let envelope;
    try {
      const st = lstatSync(src);
      if (!st.isFile() || st.size > MAX_FILE) continue;
      envelope = JSON.parse(readFileSync(src, "utf8"));
    } catch {
      continue;
    }
    const message = envelope !== null && typeof envelope === "object" && typeof envelope.message === "string" ? envelope.message.trim() : "";
    if (!message) continue;
    try {
      mkdirSync(delivered, { recursive: true, mode: 0o700 });
      renameSync(src, join(delivered, name));
    } catch {
      continue; // (another hook moved it first)
    }
    out.push({ from: envelope.from === "owner" ? "the owner" : "piayn's agent", message });
  }
  return out;
}

/** The text agy gets: one block per message. */
export function steeringText(messages, beforeExit = false) {
  return messages
    .map((m) => `[Mid-run update from ${m.from}${beforeExit ? ", arrived before you finished" : ""}]:\n${m.message}\n\nAcknowledge and apply this update before you go on.`)
    .join("\n\n---\n\n");
}
