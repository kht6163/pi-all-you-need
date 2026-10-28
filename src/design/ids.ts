// What a design page holds (Stage 4.0a, D189; spec §6): scanHtml reads, with Bun's HTMLRewriter (a real HTML
// tokenizer, no regexes over the markup), the element ids a comment or a text edit can follow from one version to the
// next, how many outside addresses the canvas will block, and whether the page sets its own CSP in a <meta>.
//
//  - pid: data-pid (an HTML design's own ids, the design skill asks for them); node: Archify's data-node-id; edge:
//    data-edge-id, else data-edge-key (Archify's index of the edge); block: an Archify explainer block's id
//    ([data-block-type][id]). Each list unique, in page order, at most DESIGN_IDS, only ids of 1–100 of
//    [A-Za-z0-9_.:-] (the bridge's rule, spec §8). `duplicatePids`: a data-pid seen more than once (a text edit refuses it).
//  - external: src / href / srcset / poster / data / action values and CSS url(...) / @import (style attributes and
//    <style> text) that start with http:, https: or //. The canvas's CSP blocks every one of them (spec §9); the
//    design tool's answer names the first few.
//  - metaCsp: a <meta http-equiv="Content-Security-Policy">; a page that blocks inline scripts blocks the inspector too.
import { DESIGN_IDS } from "./limits.ts";

export type DesignIds = { pid: string[]; node: string[]; edge: string[]; block: string[] };
export type HtmlScan = { ids: DesignIds; duplicatePids: string[]; external: { count: number; first: string[] }; metaCsp: boolean };

const ID = /^[A-Za-z0-9_.:-]{1,100}$/;
const URL_ATTRS = ["src", "href", "srcset", "poster", "data", "action", "xlink:href"];
const outside = (v: string) => /^\s*(?:https?:|\/\/)/i.test(v);
const cssUrls = (css: string): string[] => {
  const out: string[] = [];
  for (const m of css.matchAll(/url\(\s*(['"]?)([^'")]*)\1\s*\)|@import\s+(['"])([^'"]*)\3/gi)) out.push(m[2] ?? m[4] ?? "");
  return out;
};

export function scanHtml(html: string): HtmlScan {
  const lists: Record<keyof DesignIds, string[]> = { pid: [], node: [], edge: [], block: [] };
  const seen: Record<keyof DesignIds, Set<string>> = { pid: new Set(), node: new Set(), edge: new Set(), block: new Set() };
  const dup = new Set<string>();
  const add = (kind: keyof DesignIds, v: string | null) => {
    if (v === null || !ID.test(v)) return;
    if (seen[kind].has(v)) { if (kind === "pid") dup.add(v); return; }
    seen[kind].add(v);
    if (lists[kind].length < DESIGN_IDS) lists[kind].push(v);
  };
  let count = 0, metaCsp = false, styleText = "";
  const first: string[] = [];
  const note = (v: string) => { if (!outside(v)) return; count++; if (first.length < 3) first.push(v.trim().slice(0, 200)); };
  const rw = new HTMLRewriter()
    .on("*", {
      element(e) {
        add("pid", e.getAttribute("data-pid"));
        add("node", e.getAttribute("data-node-id"));
        const edge = e.getAttribute("data-edge-id") ?? e.getAttribute("data-edge-key");
        add("edge", edge);
        if (e.hasAttribute("data-block-type")) add("block", e.getAttribute("id"));
        for (const a of URL_ATTRS) {
          const v = e.getAttribute(a);
          if (v === null) continue;
          if (a === "srcset") { for (const part of v.split(",")) note(part.trim().split(/\s+/)[0] ?? ""); } else note(v);
        }
        const st = e.getAttribute("style");
        if (st) for (const u of cssUrls(st)) note(u);
        if (e.tagName === "meta" && (e.getAttribute("http-equiv") ?? "").trim().toLowerCase() === "content-security-policy") metaCsp = true;
      },
    })
    .on("style", {
      text(t) {
        styleText += t.text;
        if (t.lastInTextNode) { for (const u of cssUrls(styleText)) note(u); styleText = ""; }
      },
    });
  rw.transform(html);
  return { ids: lists, duplicatePids: [...dup], external: { count, first }, metaCsp };
}
