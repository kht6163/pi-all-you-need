// An HTML design's text edits (Stage 4.0f, D189 spec §10.1): the canvas's Text mode lets a person change the words of
// an element that has a data-pid and holds text only (no child element); the server writes them into a copy of the
// version's page and keeps it as a new version (origin edit, src/features/design.ts POST <did>/edit). No model.
//
// applyTextEdits reads the page twice with Bun's HTMLRewriter (a real HTML tokenizer, no regexes over the markup):
//  1. every [data-pid] element: how many have that id, whether anything but text is inside it (an element, as the
//     tokenizer sees it: an implicitly closed element counts its followers as children, so it is refused, never cut),
//     and its text (entities decoded; an entity it does not know makes the element not editable);
//  2. each edited element's content set to the new text (setInnerContent with html: false: escaped, never markup).
// An edit applies only when its id is on exactly one element, that element holds text only, and its text (white space
// collapsed, as the inspector compares it) is the edit's `before`; any edit that does not: none applies (the ids that
// did not, for 409 edit_conflict).
export type TextEdit = { kind: "pid"; id: string; before: string; after: string };
export type TextEditResult = { html: string } | { conflict: string[] };

/** White space collapsed and trimmed (the inspector's comparison: textContent.replace(/\s+/g, " ").trim()). */
export const flatText = (s: string) => s.replace(/\s+/g, " ").trim();

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: "\u00a0", AMP: "&", LT: "<", GT: ">", QUOT: "\"" };
/** A text chunk's entities decoded; undefined when it holds a named entity outside the small set above. */
export function decodeEntities(s: string): string | undefined {
  let unknown = false;
  const out = s.replace(/&(#[xX][0-9a-fA-F]{1,6}|#[0-9]{1,7}|[A-Za-z][A-Za-z0-9]{0,31});?/g, (m, body: string) => {
    if (body[0] === "#") {
      const n = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : "\ufffd";
    }
    if (Object.hasOwn(NAMED, body) && m.endsWith(";")) return NAMED[body]!;
    unknown = true;
    return m;
  });
  return unknown ? undefined : out;
}

type Seen = { count: number; child: boolean; text: string; bad: boolean };

/** The [data-pid] elements of a page as the edit sees them: id -> {count, child, text (decoded, flat), bad}. */
export function pidTexts(html: string): Map<string, { count: number; textOnly: boolean; text: string }> {
  const seen = new Map<string, Seen>();
  const open: Seen[] = [];
  // (each element's end takes its own record off, whatever order the tokenizer closes them in)
  const enter = (e: { onEndTag(f: () => void): void }, rec: Seen) => { open.push(rec); e.onEndTag(() => { const i = open.lastIndexOf(rec); if (i >= 0) open.splice(i, 1); }); };
  new HTMLRewriter()
    .on("*", {
      element(e) {
        for (const s of open) s.child = true;
        const pid = e.getAttribute("data-pid");
        if (pid === null) {
          if (e.canHaveContent) enter(e, { count: 0, child: false, text: "", bad: false });
          return;
        }
        let s = seen.get(pid);
        if (!s) { s = { count: 0, child: false, text: "", bad: false }; seen.set(pid, s); }
        s.count++;
        if (!e.canHaveContent) { s.child = true; return; }
        // (a second element with the id: refused by its count; its own text goes to a throwaway record)
        enter(e, s.count === 1 ? s : { count: 0, child: false, text: "", bad: false });
      },
    })
    .onDocument({
      text(t) {
        if (!t.text || !open.length) return;
        const d = decodeEntities(t.text);
        for (const s of open) { if (d === undefined) s.bad = true; else s.text += d; }
      },
    })
    .transform(html);
  const out = new Map<string, { count: number; textOnly: boolean; text: string }>();
  for (const [id, s] of seen) out.set(id, { count: s.count, textOnly: !s.child && !s.bad, text: flatText(s.text) });
  return out;
}

/** The page with `edits` applied, or the ids that cannot be (see the head of this file). */
export function applyTextEdits(html: string, edits: readonly TextEdit[]): TextEditResult {
  const els = pidTexts(html);
  const conflict: string[] = [];
  const want = new Map<string, string>();
  for (const e of edits) {
    const s = els.get(e.id);
    if (e.kind !== "pid" || !s || s.count !== 1 || !s.textOnly || s.text !== flatText(e.before) || want.has(e.id)) { conflict.push(e.id); continue; }
    want.set(e.id, e.after);
  }
  if (conflict.length) return { conflict };
  const out = new HTMLRewriter()
    .on("[data-pid]", {
      element(e) {
        const id = e.getAttribute("data-pid");
        if (id !== null && want.has(id)) e.setInnerContent(want.get(id)!, { html: false });
      },
    })
    .transform(html);
  return { html: out };
}
