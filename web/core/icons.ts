// (Stage 8.8h, D430) The icons' sprite is a file (web/icons.svg, served as /assets/icons.<hash>.svg, immutable): the
// page names it on its preload link #icons (src/static.ts); an icon is <use href="<that URL>#i-name">. Same origin:
// the CSP is unchanged. No #icons link (a test's page): "#i-name", a symbol of the document itself.
// web/lib/core.ts icon() has the same two lines (lib does not import web/core).

/** The sprite's URL (the #icons link's href), or "". */
export function iconsUrl(doc: Document = document): string {
  return doc.getElementById("icons")?.getAttribute("href") ?? "";
}
/** The <use href> of icon `name` ("check": "/assets/icons.<hash>.svg#i-check"). */
export const iconHref = (name: string, doc?: Document): string => `${iconsUrl(doc)}#i-${name}`;
