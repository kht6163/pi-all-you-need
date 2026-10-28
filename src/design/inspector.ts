// The design page's bridge script and the page's headers (Stage 4.0a, D189; spec §8, §9).
//
// The server, not the app, puts one fixed <script> first in every design page it serves (withInspector): the canvas's
// <iframe> has an opaque origin (no allow-same-origin), so the app cannot reach into the page; the page talks to the
// app only through the MessageChannel port the inspector takes on the frame's first load (Stage 4.0c). Stage 4.0a
// ships the empty stub: it only removes its own element (so the page's scripts never see it). The string is a
// constant: no user, page or session value is ever put into it, and HTMLRewriter places it (no string splicing of the
// page's markup).
//
// Where it goes: before the document's first element, or as the first child when that element is <html> — so it runs
// before any script of the page wherever the page put one (a <script> ahead of <head>, a page without <head> or
// <html>); after a doctype or a leading comment (a script before the doctype would put the page into quirks mode); a
// page without any element gets it at the end (after its doctype). For a usual page this is the first child of <html>,
// which the parser moves into <head> as its first child (the spec's "<head>'s first child").
//
// DESIGN_PAGE_HEADERS: the html route's (src/view.ts HTML_PREVIEW_HEADERS, Stage 3.8o, D155) with the CSP's sandbox
// tokens the same as the canvas's <iframe sandbox>: an HTML design gets allow-scripts only (no downloads behind the
// user's back), an Archify diagram allow-scripts allow-downloads (its own export menu). Never allow-same-origin.
import { HTML_PREVIEW_HEADERS } from "../view.ts";
import type { DesignSource } from "./limits.ts";

/** The bridge script (Stage 4.0a: the stub; Stage 4.0c fills it in). Fixed text, no "</script" inside. */
export const DESIGN_INSPECTOR = `/* piayn-design inspector (stub) */(function(){"use strict";var s=document.currentScript;if(s&&s.parentNode)s.parentNode.removeChild(s);})();`;
const TAG = `<script data-piayn-design="inspector">${DESIGN_INSPECTOR}</script>`;

/** The page with the inspector first (see the head of this file). */
export function withInspector(html: string): string {
  let done = false;
  return new HTMLRewriter()
    .on("*", {
      element(e) {
        if (done) return;
        done = true;
        if (e.tagName === "html") e.prepend(TAG, { html: true }); else e.before(TAG, { html: true });
      },
    })
    .onDocument({ end(d) { if (!done) d.append(TAG, { html: true }); } })
    .transform(html);
}

/** The sandbox tokens of a source's page: the CSP's and the <iframe>'s (Stage 4.0b uses the same). */
export const designSandbox = (source: DesignSource) => source === "archify" ? "allow-scripts allow-downloads" : "allow-scripts";

/** The served page's headers (see the head of this file). */
export function DESIGN_PAGE_HEADERS(source: DesignSource): Record<string, string> {
  const csp = HTML_PREVIEW_HEADERS["content-security-policy"].replace(/^sandbox [^;]*;/, `sandbox ${designSandbox(source)};`);
  return { ...HTML_PREVIEW_HEADERS, "content-security-policy": csp };
}
