// UI source text for the source-check tests (Stage 3.0a). Every reader goes through publicSource(), which returns the
// bytes src/static.ts serves for that asset (today: the file in public/ as is; index.html is the template, before its
// {{NAME_EXT}} placeholders are filled). When the served assets come to be assembled from several files, only this
// module changes. tests/helpers.test.ts checks that the text equals what the server serves.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./env.ts";

const cache = new Map<string, string>();
/** A public/ file's text, as served ("app.js", "i18n/ko.js", ...); read once per test file. */
export function publicSource(name: string): string {
  let s = cache.get(name);
  if (s === undefined) cache.set(name, (s = readFileSync(join(ROOT, "public", name), "utf8")));
  return s;
}
export const appSource = () => publicSource("app.js");
export const libSource = () => publicSource("lib.js");
export const cssSource = () => publicSource("app.css");
/** public/index.html as written (placeholders not filled). */
export const htmlSource = () => publicSource("index.html");

/**
 * The text of `function name(` (or `async function name(`) up to its closing "\n}\n" (a top-level function: the brace
 * at column 0). Throws when there is no such function, so a renamed function fails the test instead of checking "",
 * and when no closing brace follows (an indented function), so it never checks the whole rest of the file instead.
 */
export function fnBody(src: string, name: string): string {
  const m = new RegExp(`(async )?function ${name.replace(/[$]/g, "\\$")}\\(`).exec(src);
  if (!m) throw new Error(`fnBody: no function ${name}( in the source`);
  const j = src.indexOf("\n}\n", m.index);
  if (j < 0) throw new Error(`fnBody: function ${name}( has no closing brace at column 0`);
  return src.slice(m.index, j);
}

/** The text from the first `start` up to the next `end` (not included). Throws when `start` or that `end` is missing. */
export function between(src: string, start: string, end = "\n}\n"): string {
  const i = src.indexOf(start);
  if (i < 0) throw new Error(`between: ${JSON.stringify(start.slice(0, 60))} not in the source`);
  const j = src.indexOf(end, i);
  if (j < 0) throw new Error(`between: no ${JSON.stringify(end.slice(0, 60))} after ${JSON.stringify(start.slice(0, 60))}`);
  return src.slice(i, j);
}
