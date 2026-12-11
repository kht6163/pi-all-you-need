// (Stage 11.7c, D585) The stylesheet rules tests/ui-*.test.ts pinned by their text, read as the browser parses them
// (tests/helpers/css-rules.ts, happy-dom's CSSOM): a rule moved, reformatted or minified still reads the same. One block
// per ui-* file the check came from. The page's markup as parsed (DOMParser) for what must not be there.
// Run: bun run t tests/web-ui-css.test.tsx
import { describe, expect, test } from "bun:test";
import { PROJECT_COLORS } from "../src/projects.ts";
import { cssSource, htmlSource } from "./helpers/source.ts";
import { webEnv } from "./helpers/web.ts";

await webEnv();
const { cssValues } = await import("./helpers/css-rules.ts");
const one = (selector: string, prop: string, media: string | null = null) => cssValues(media, selector, prop).at(-1) ?? null;
let parsed: any[] | undefined;
/** Every style rule of the stylesheet, top level and inside @media / @supports blocks (parsed once). */
function styleRules(): any[] {
  if (!parsed) {
    const s = document.createElement("style");
    s.textContent = cssSource();
    document.head.append(s);
    const flat = (rs: any[]): any[] => rs.flatMap((r) => (typeof r.selectorText === "string" ? [r] : r.cssRules ? flat([...r.cssRules]) : []));
    parsed = flat([...(s.sheet as any).cssRules]);
    s.remove();
  }
  return parsed;
}
/** The selectors of `want` no style rule has (exactly, as the CSSOM writes it). */
const noRule = (want: string[]) => { const have = new Set(styleRules().map((r) => r.selectorText)); return want.filter((s) => !have.has(s)); };
/** The outline-offset of the :where(.session, …):focus-visible rule (base.css: the rows' ring inside them; its list grows). */
const focusRing = (): string[] => styleRules().filter((r) => /^:where\(\.session[,)][^)]*\):focus-visible$/.test(r.selectorText)).map((r) => r.style.getPropertyValue("outline-offset"));

const page = () => new DOMParser().parseFromString(htmlSource(), "text/html");

describe("ui-back", () => {
  test("index.html: the manifest's link, the home-screen metas, the dark theme color", () => {
    const d = page();
    const meta = (n: string) => d.head.querySelector(`meta[name="${n}"]`)?.getAttribute("content") ?? null;
    const link = (rel: string) => d.head.querySelector(`link[rel="${rel}"]`)?.getAttribute("href") ?? null;
    expect([link("manifest"), link("apple-touch-icon")]).toEqual(["/manifest.webmanifest", "/apple-touch-icon.png"]);
    expect(["theme-color", "mobile-web-app-capable", "apple-mobile-web-app-capable", "apple-mobile-web-app-title", "apple-mobile-web-app-status-bar-style"].map(meta)).toEqual(["#0a0a0a", "yes", "yes", "piayn", "black"]);
  });
});

describe("ui-commands", () => {
  test("the / popup's lines and a sent template's expanded text have their rules", () => {
    expect(noRule([".cmd-desc", ".cmd-off", ".cmd-expanded-text"])).toEqual([]);
  });
});

describe("ui-teams", () => {
  test("the team message card, its bar, the relay count, the peers, the sidebar's marks have their rules", () => {
    expect(noRule(["div.tm-msg", "div.tm-msg > .tm-head", ".tm-bar", ".tm-bar[hidden]", ".sa-rows .sa-group", ".sa-rows .tm-group .tm-relay-count[data-paused=true]", ".tm-peer[data-status=working]", ".s-team", ".s-team.lead"])).toEqual([]);
  });
});

describe("ui-projects", () => {
  test("--proj-* tokens in all three theme blocks, a data-color rule per color", () => {
    // (light, dark, and the system's dark when no theme is chosen light)
    for (const [media, block] of [[null, ":root"], [null, ":root[data-theme=dark]"], ["(prefers-color-scheme: dark)", ":root:not([data-theme=light])"]] as const) {
      for (const c of PROJECT_COLORS) expect([block, c, /^oklch\([\d. ]+\)$/.test(one(block, `--proj-${c}`, media) ?? "")]).toEqual([block, c, true]);
    }
    for (const c of PROJECT_COLORS) expect([c, one(`[data-color=${c}]`, "--proj")]).toEqual([c, `var(--proj-${c})`]);
  });
  test("the sidebar's view buttons are content-sized; #confirm above the folder picker; the picker's and the project menu's lines", () => {
    expect(one(".side-seg .seg-btn", "flex")).toBe("1 1 auto");
    expect([one(".confirm", "z-index"), one(".picker", "z-index")]).toEqual(["80", "70"]);
    expect(one(".pk-msg.warn", "color")).toBe("var(--fg-muted)");
    expect(one(".pk-lead", "border-bottom")).not.toBeNull(); // (a line under the lead; happy-dom splits a var() border oddly, so its value is not compared)
    expect(one(".hm-model", "text-overflow")).toBe("ellipsis");
    expect(one(".sp-mlist", "overflow-y")).toBe("auto");
  });
  test("rows out of view skip layout; the focus ring inside the row", () => {
    expect([one(".s-row", "content-visibility"), one(".s-row", "contain-intrinsic-size")]).toEqual(["auto", "auto 52px"]);
    expect(focusRing()).toEqual(["-2px"]);
  });
  test("the page's markup: no inline style attribute (CSP style-src 'self')", () => {
    expect(page().querySelectorAll("[style]").length).toBe(0);
  });
});
