/**
 * Text from elsewhere placed between a fence's tags, as data (Stage 3.2g: one helper for memory's `<memory>` section,
 * src/memory.ts memorySection, and a webhook's `<webhook-payload>`, src/webhooks.ts). Nothing inside may end the fence
 * early or open another one of the same name: every `<` that starts `<tag` or `</tag` (any case; spaces and invisible
 * characters allowed around the `/`) loses its `<` (it becomes `‹`). Other tags (`<div>`, `Vec<T>`) stay as they are.
 * Moved out of src/memory.ts (Stage 3.1b `unfence`), which had the same rule without the invisible characters.
 */

import type { ClipOptions } from "./mask.ts";

/**
 * Characters nobody sees, for a regular expression's `[…]` (as src/memory.ts INVISIBLE): controls, format characters
 * (zero-width, bidi, tags), private use, unassigned, lone surrogates, the variation selectors and the blank letters.
 */
const INVISIBLE_CLASS = "\\p{Cc}\\p{Cf}\\p{Co}\\p{Cn}\\p{Cs}\\u{FE00}-\\u{FE0F}\\u{E0100}-\\u{E01EF}\\u115F\\u1160\\u3164\\uFFA0\\u2800";

const closers = new Map<string, RegExp>();

/** `text` made safe to put between `<tag …>` and `</tag>`: no `<tag` or `</tag` survives in it (each `<` becomes `‹`). */
export function unfence(text: string, tag: string): string {
  let re = closers.get(tag);
  if (!re) {
    if (!/^[a-z][a-z0-9_-]*$/i.test(tag)) throw new Error(`unfence: bad tag ${tag}`);
    const name = tag;
    // (one run of blanks, then a second run only after a `/`: never two adjacent unbounded runs, which backtracked
    // quadratically on `<` + a long run of spaces; linear, tests/timing.serial.test.ts)
    re = new RegExp(`<(?=[\\s${INVISIBLE_CLASS}]*(?:\\/[\\s${INVISIBLE_CLASS}]*)?${name})`, "giu");
    closers.set(tag, re);
  }
  return text.replace(re, "‹");
}

// ---- inline values and clips (Stage 3.3j, PR watch; adapted from pi-pocket (MIT) src/server/fence.ts quoted /
// attribute / clip). Text from elsewhere (a PR's title, a check's name, a login) that a message carries OUTSIDE a fence.

/** oneLine's tidy: whitespace runs (line breaks too) become one space, trimmed. */
export const lineTidy = (text: string): string => text.replace(/\s+/g, " ").trim();

/** One line of at most `max` characters: whitespace runs (line breaks too) become one space; longer is cut with "…". */
export function oneLine(text: string, max: number): string {
  const line = lineTidy(text);
  return line.length > max ? `${line.slice(0, Math.max(0, max - 1))}…` : line;
}

/** quoted's cleaning: invisible format characters go, controls and line or paragraph separators become spaces. */
const quoteClean = (text: string): string => text.replace(/\p{Cf}/gu, "").replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, " ");
/** A line already cut in quoted's curly quotes: no tag (every `<` becomes `‹`), its own curly quotes straightened. */
export const quote = (line: string): string => `“${line.replace(/</g, "‹").replace(/[“”]/g, '"')}”`;

/**
 * Text from elsewhere where the model reads it outside a fence: one line (controls and line separators become spaces),
 * without invisible format characters (zero-width, bidi, tags), cut to `max`, with no tag of any kind (every `<` becomes
 * `‹`), in curly quotes it cannot close (its own become `"`). The message around it says such values are data.
 */
export function quoted(text: string, max = 120): string {
  return quote(oneLine(quoteClean(text), max));
}

/** A value made safe for a fence tag's attribute (`<tag x="…">`): one line, no quote, angle bracket or invisible character. */
export function attribute(value: string, max = 80): string {
  return oneLine(value.replace(/[<>"\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " "), max);
}

/** Text cut to `max` characters, keeping its lines (a suggested change in a review is code): trimmed, "…" when cut. */
export function clip(text: string, max: number): string {
  const t = text.trim();
  return t.length > max ? `${t.slice(0, Math.max(0, max - 1))}…` : t;
}

// (Stage 5.9m, D327) The same cuts of text that is masked: src/mask.ts maskClip(text, max, ONE_LINE) (CLIPPED, and
// quote(maskClip(text, max, QUOTED)) for quoted) masks the whole text, tidies it as these do and cuts it where no marker
// ([REDACTED]) or surrogate pair is split, "…" where it cut; oneLine(maskAll(text), max) left "[REDAC…". Add `exec:
// true` for the execution level ({ ...ONE_LINE, exec: true }). tests/unit-mask.test.ts keeps a fence cut of masked text
// out of src/.
/** maskClip's options for oneLine's cut. */
export const ONE_LINE: Readonly<ClipOptions> = Object.freeze({ tidy: lineTidy, more: "…" });
/** maskClip's options for clip's cut. */
export const CLIPPED: Readonly<ClipOptions> = Object.freeze({ tidy: (t: string) => t.trim(), more: "…" });
/** maskClip's options for quoted's cut (then quote() it). */
export const QUOTED: Readonly<ClipOptions> = Object.freeze({ tidy: (t: string) => lineTidy(quoteClean(t)), more: "…" });
/** (Stage 6.2m, D345) maskClip's options for attribute's cut. */
export const ATTRIBUTE: Readonly<ClipOptions> = Object.freeze({ tidy: (t: string) => lineTidy(t.replace(/[<>"\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ")), more: "…" });
