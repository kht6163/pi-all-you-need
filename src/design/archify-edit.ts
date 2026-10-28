// An Archify diagram's label edits (Stage 4.0f, D189 spec §10.2): the canvas's Text mode lets a person change a node's
// or an edge's label; the server writes the change into that version's candidate.json and finalizes it again in the
// session's Archify folder (src/features/design.ts POST <did>/edit -> refinalize: runFinalize, no model), so Archify
// lays the diagram out again and its gates check it (the page's HTML is never edited by hand).
//
// The page's ids are Archify's own (vendor/archify/renderers/shared/cli.mjs, no vendor change): a node's data-node-id is
// its candidate element's id; an edge's data-edge-id its id when it has one, else data-edge-key, the index in its array.
// LABEL_PATHS names, per diagram type, the candidate's node array and label key and its edge array and label key
// (the schemas in vendor/archify/schemas; tests/design-edit.test.ts renders every vendor example and checks that each
// page's data-node-label / data-edge-label is that element's label). An explainer (its candidate is Markdown) has no
// label edit in phase 1 (Q9: comments only).
export type LabelEdit = { kind: "node" | "edge"; id: string; before: string; after: string };
export type LabelPath = { nodes: [string, string]; edges?: [string, string] };

export const LABEL_PATHS: Readonly<Record<string, LabelPath>> = Object.freeze({
  architecture: { nodes: ["components", "label"], edges: ["connections", "label"] },
  workflow: { nodes: ["nodes", "label"], edges: ["edges", "label"] },
  dataflow: { nodes: ["nodes", "label"], edges: ["flows", "label"] },
  sequence: { nodes: ["participants", "label"], edges: ["messages", "label"] },
  // (a transition without a label shows its note: that is what its edit changes)
  lifecycle: { nodes: ["states", "label"], edges: ["transitions", "label"] },
  erd: { nodes: ["entities", "label"], edges: ["relationships", "label"] },
  class: { nodes: ["types", "label"], edges: ["relationships", "label"] },
  tree: { nodes: ["nodes", "label"] },
  timeline: { nodes: ["events", "title"] },
  waterfall: { nodes: ["spans", "name"] },
});
/** A label's characters at most (the bridge's limit for a node or an edge, public/lib.d/design.js checkDesignMessage). */
export const LABEL_MAX = 200;

export type LabelEditResult = { text: string } | { conflict: string[] } | { unavailable: true };

const own = (o: any, k: string) => o && typeof o === "object" && Object.hasOwn(o, k);

/**
 * The candidate `text` (JSON) of a `type` diagram with `edits` applied (JSON.stringify(…, null, 2)), or the ids that
 * cannot be: an element that is not there, a label that is no longer `before`, the same element twice, an empty or
 * too long `after`; unavailable for an explainer, an unknown type or a candidate that is not a JSON object.
 */
export function applyLabelEdits(text: string, type: string, edits: readonly LabelEdit[]): LabelEditResult {
  const path = Object.hasOwn(LABEL_PATHS, type) ? LABEL_PATHS[type]! : undefined;
  if (!path) return { unavailable: true };
  let c: any;
  try { c = JSON.parse(text); } catch { return { unavailable: true }; }
  if (!c || typeof c !== "object" || Array.isArray(c)) return { unavailable: true };
  const conflict: string[] = [], done = new Set<object>();
  const changes: [any, string, string][] = [];
  for (const e of edits) {
    const where = e.kind === "node" ? path.nodes : e.kind === "edge" ? path.edges : undefined;
    const arr = where && own(c, where[0]) && Array.isArray(c[where[0]]) ? c[where[0]] as any[] : undefined;
    let el: any;
    if (arr) {
      el = arr.find((x) => x && typeof x === "object" && (typeof x.id === "string" || typeof x.id === "number") && String(x.id) === e.id);
      // (an edge without an id: data-edge-key, its index)
      if (!el && e.kind === "edge" && /^\d{1,5}$/.test(e.id)) { const x = arr[Number(e.id)]; if (x && typeof x === "object" && (x.id === undefined || x.id === null || x.id === "")) el = x; }
    }
    let key = where?.[1];
    if (el && type === "lifecycle" && e.kind === "edge" && !(typeof el.label === "string" && el.label) && typeof el.note === "string") key = "note";
    const now = el && key && typeof el[key] === "string" ? el[key] as string : undefined;
    const after = e.after.trim();
    if (!el || !key || now === undefined || now !== e.before || !after || after.length > LABEL_MAX || done.has(el)) { conflict.push(e.id); continue; }
    done.add(el);
    changes.push([el, key, after]);
  }
  if (conflict.length) return { conflict };
  for (const [el, key, after] of changes) el[key] = after;
  return { text: JSON.stringify(c, null, 2) };
}
