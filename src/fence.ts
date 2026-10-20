/**
 * Text from elsewhere placed between a fence's tags, as data (Stage 3.2g: one helper for memory's `<memory>` section,
 * src/memory.ts memorySection, and a webhook's `<webhook-payload>`, src/webhooks.ts). Nothing inside may end the fence
 * early or open another one of the same name: every `<` that starts `<tag` or `</tag` (any case; spaces and invisible
 * characters allowed around the `/`) loses its `<` (it becomes `‹`). Other tags (`<div>`, `Vec<T>`) stay as they are.
 * Moved out of src/memory.ts (Stage 3.1b `unfence`), which had the same rule without the invisible characters.
 */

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
