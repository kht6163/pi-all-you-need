// Answers are rendered as markdown built from DOM nodes (lib renderMarkdown, no HTML string parsing; TS since Stage 8.6k,
// was app.js fillMarkdown). While an answer streams, only blocks whose source changed are replaced, so finished
// blocks stay untouched and are not even rebuilt (renderMarkdown gets the shown sources and returns __same stand-ins for
// them): each tick makes only the block still growing. An image path in an answer (Stage 2.5m: ![alt](shot.png)) loads through the viewer's raw route, relative to
// the session's folder (sid); a click opens it in the viewer (paths.ts). The one renderer of every answer: the log's
// (web/features/transcript items.tsx), PiP's and the session preview's (web/ui/pip-rows.tsx), a team message's (the
// vanilla teams.js, through bridgeCall("fillMarkdown")).
import { renderRich } from "./render.ts";
import { carryFold, carryImages, renderMarkdown } from "../../lib/core-markdown.ts";
import { viewUrl } from "../../lib/core-paths.ts";
import { i18nApi } from "../../core/globals.ts";

type Block = ChildNode & { __src?: string; __same?: boolean };

/**
 * Fills `n` (a node only this fills) with `text` as Markdown; images relative to session `sid`'s folder. In another
 * language than the last time: all of it anew (code blocks carry translated labels), so a caller fills again on a switch.
 */
export function fillMarkdown(n: Element & { __locale?: string }, text: string, sid?: string | null): void {
  const loc = i18nApi()?.locale();
  if (n.__locale !== loc) { n.__locale = loc; n.replaceChildren(); }
  const old = Array.from(n.childNodes) as Block[];
  const image = sid ? (p: string) => viewUrl(sid, p, true) : undefined;
  const blocks = renderMarkdown(document, text, old.map((o) => o.__src), { image }) as Block[];
  blocks.forEach((b, i) => {
    if (b.__same) return; // same source as old[i] (which exists: its __src was in prev): keep it
    if (!old[i]) n.append(b);
    // a replaced code block keeps the user's expanded fold: through streaming ticks and when its fence closes
    else if (old[i]!.__src !== b.__src) { carryFold(old[i], b); carryImages(old[i], b); old[i]!.replaceWith(b); }
  });
  for (const extra of old.slice(blocks.length)) extra.remove();
  renderRich(n); // math and diagrams not drawn yet (Stage 4.7p, render.ts)
}
