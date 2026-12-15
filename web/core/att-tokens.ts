// (Stage 12.4p, D639) An attachment's token in the composer's text: "[Image#1]", "[File#2]" — put where the file was
// attached (paste, drop, the picker), numbered per kind within the draft (1 again once it is sent). The token is the
// attachment's (web/core/attachments.ts Att.token, kept with its stored reference): deleting its text takes the file
// off the draft, a message's bubble draws it as the same token (web/features/transcript), and the server starts the
// model note's line for the file with it (src/upload.ts ATT_TOKEN — the same shape).

/** A token anywhere in a text (global: use with matchAll / split). Group 1: its kind, group 2: its number. */
export const TOKEN_RE = /\[(Image|File)#([1-9]\d{0,2})\]/g;
export type TokenKind = "Image" | "File";

export const tokenOf = (kind: TokenKind, n: number): string => `[${kind}#${n}]`;
/** An image the model can see (the server's IMAGE_EXTS) is an Image, anything else a File. */
export const kindOfType = (mime: string | undefined): TokenKind => (/^image\/(png|jpeg|gif|webp)$/i.test(mime || "") ? "Image" : "File");
/** The tokens in `text`, in order (a token twice: once). */
export function tokensIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(TOKEN_RE)) if (!out.includes(m[0])) out.push(m[0]);
  return out;
}
/** The next number of `kind` after the tokens `taken` (1 with none). */
export function nextNumber(kind: TokenKind, taken: Iterable<string | undefined>): number {
  let most = 0;
  for (const t of taken) {
    const m = t ? /^\[(Image|File)#(\d+)\]$/.exec(t) : null;
    if (m && m[1] === kind) most = Math.max(most, Number(m[2]));
  }
  return most + 1;
}
/** `text` with its tokens renamed by `map` (one pass: "[Image#1]"→"[Image#2]" and "[Image#2]"→"[Image#3]" both hold). */
export const renameTokens = (text: string, map: Record<string, string>): string => text.replace(TOKEN_RE, (t) => map[t] ?? t);
