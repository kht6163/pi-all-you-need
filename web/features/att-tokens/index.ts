// (Stage 12.4p, D639) An attachment as a token in the text ("[Image#1]"): the composer's layer that draws them behind
// its box (TokenMirror) and a sent message's text with them (TokenText) — ./AttTokens.tsx and ./att-tokens.css, a lazy
// chunk with its own stylesheet (off the first screen): the composer asks for it once its draft has a file, the log
// once a message's text holds a token of its files (the text as it is meanwhile).
import { chunk } from "../../core/chunk.ts";
import { withCss } from "../../core/css.ts";
import { lazyPart } from "../../core/lazy-part.tsx";

export const TokenMirror = lazyPart(() => chunk(withCss("att-tokens", import("./AttTokens.tsx"))).then((m) => m.TokenMirror));
export const TokenText = lazyPart(() => chunk(withCss("att-tokens", import("./AttTokens.tsx"))).then((m) => m.TokenText), { frame: ({ text }: { text: string }) => text });
