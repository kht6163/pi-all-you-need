// Session titles written by the model (Stage 2.5r; adapted from pi-pocket (MIT) src/server/titles.ts). Opt-in (Settings >
// Models, data/provider.json autoTitles; default off). A session is named after its first message at once (sendMessage);
// after its first answer, when that message is long (wantsTitle), the session's own model is asked once for a 3-6 word
// title (agent.ts writeTitle: the request, maskAll, cleanTitle, normalizeTitle, and a commit that keeps a rename). Never
// another model picked on the side (nobody chose it, and it may cost what nobody agreed to). A reply that is no title (a
// model thinking aloud, or cut off) leaves the first one. A leaf module (but src/mask.ts, which imports nothing): models.ts
// reads TITLE_PROMPT for the stub.
import { clipMasked } from "./mask.ts"; // (Stage 6.2n, D345: the request's message and answer, masked, cut where no marker or pair splits)

/** First messages this long (words) or longer get a written title; shorter single-line ones are a title already. */
export const LONG_WORDS = 9;
/**
 * The same in characters, for languages without spaces between words (Japanese, Chinese): a 40-character line is one
 * "word" there but no short title.
 */
export const LONG_CHARS = 40;
/** A written title is cut to this (the list shows less; TITLE_MAX is the hard limit). */
export const MAX_TITLE = 60;
/**
 * More words than this is no title but prose, such as a model thinking aloud. The model is asked for 3 to 6 words, but
 * some languages put spaces between syllables (Vietnamese), and some models are wordy.
 */
export const MAX_WORDS = 15;
/** How much of the first message, and of the first answer, the model reads. */
export const READ_CHARS = 3000;
export const ANSWER_CHARS = 1000;
/**
 * The reply's token budget: small, but room for a model that reasons before it answers (one that cannot turn its
 * reasoning off would otherwise spend it all there and send no title).
 */
export const TITLE_MAX_TOKENS = 1024;
/** How long the request may take before it is given up (the first title stays). */
export const TITLE_TIMEOUT_MS = 60_000;
/**
 * Reasoning some servers send at the start of the reply's text: a block in tags, or one whose closing tag never came.
 * Such tags further on are the title's own words ("Use <think> tags in prompts").
 */
const REASONING = /^\s*<(think|thinking|reasoning)>[\s\S]*?(<\/\1>|$)/i;
/** Reasoning whose opening tag the server left out: up to a closing tag that ends its line, as such reasoning's does. */
const REASONING_END = /^[\s\S]*?<\/(think|thinking|reasoning)>[^\S\n]*(\n|$)/i;

/** Quotes, markdown and space around the title (CJK corner brackets and full stops too). */
const LEAD = /^["'“‘「『*#\s]+/;
const TRAIL = /["'”’」』*\s.!?:;,。！？]+$/;

/** What the model is asked, before the first message (the stub, models.ts, answers a request that starts with it). */
export const TITLE_PROMPT =
  "You name chat sessions. Reply with only a title of 3 to 6 words for a session that starts with the message below: plain words, no quotes, no punctuation at the end, in the message's language.";

/** Whether the title a first message gives is worth replacing: it is long (words or characters), or more than one line. */
export function wantsTitle(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  return t.split(/\s+/).length >= LONG_WORDS || t.length >= LONG_CHARS || t.includes("\n");
}

/** The request's one user message: the prompt, the first message and the start of the first answer, each cut. */
export function titleRequest(message: string, answer = ""): string {
  const a = answer.trim() ? `\n\nThe assistant's first answer began (for context only; name the session after the message):\n<answer>\n${clipMasked(answer.trim(), ANSWER_CHARS)}\n</answer>` : "";
  return `${TITLE_PROMPT}\n\n<message>\n${clipMasked(message.trim(), READ_CHARS)}\n</message>${a}`;
}

/**
 * A model's reply as a title: its first line, without quotes or a label, and not too long. Undefined when that is
 * empty, or is a sentence rather than a title, as when a model thinks aloud in its reply. Reasoning at its start, in
 * `<think>` tags (or `<thinking>`, `<reasoning>`) as some servers send it, is left out.
 */
export function cleanTitle(reply: string): string | undefined {
  const line = String(reply ?? "")
    .replace(REASONING, "")
    .replace(REASONING_END, "")
    .trim()
    .split("\n")[0]!
    .replace(LEAD, "") // (markdown or quotes around a label too: "**Title: x**")
    .replace(/^(title|session title)\s*:\s*/i, "")
    .replace(LEAD, "")
    .replace(TRAIL, "")
    .trim();
  if (line === "" || line.split(/\s+/).length > MAX_WORDS) return undefined;
  return line.length > MAX_TITLE ? `${line.slice(0, MAX_TITLE - 1).trimEnd()}…` : line;
}
