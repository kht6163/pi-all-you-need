// (Stage 9.1h, D442) The syntax highlighting grammars (web/lib/core-highlight-langs.ts) are a lazy chunk: the page draws
// its first screen with plain code and starts this import right after (web/core/boot.ts, after drawParts — not at
// idle: a cached session's code blocks are on that screen). When it is here, setLexer paints the code drawn plain
// meanwhile in place (web/lib/core-highlight.ts hlWait). The file viewer and Changes (lazy panes) wait for it before
// they draw: `chunk(import(pane)).then(withHighlight)`.
import { chunk } from "./chunk.ts";
import { setLexer } from "../lib/core-highlight.ts";

let loading: Promise<void> | null = null;

/** Imports the grammars once (a failed import: chunk's "a new version", never settles) and hands their lexer in. */
export function loadHighlight(): Promise<void> {
  return loading ??= chunk(import("../lib/core-highlight-langs.ts")).then((m) => { setLexer(m.lex); });
}

/** `m` once the grammars are here (a lazy pane that highlights draws once, colored). */
export function withHighlight<T>(m: T): Promise<T> {
  return loadHighlight().then(() => m);
}
