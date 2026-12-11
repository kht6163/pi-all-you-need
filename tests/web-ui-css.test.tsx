// (Stage 11.7c, D585) The stylesheet rules tests/ui-*.test.ts pinned by their text, read as the browser parses them
// (tests/helpers/css-rules.ts, happy-dom's CSSOM, for a property's value; tests/helpers/sheet.ts for which rules there are —
// Stage 11.7t: it keeps what happy-dom drops): a rule moved, reformatted or minified still reads the same. One block
// per ui-* file the check came from. The page's markup as parsed (DOMParser) for what must not be there.
// Run: bun run t tests/web-ui-css.test.tsx
import { describe, expect, test } from "bun:test";
import { PROJECT_COLORS } from "../src/projects.ts";
import { htmlSource } from "./helpers/source.ts";
import { cssRules, decls, missingRules as noRule } from "./helpers/sheet.ts";
import { webEnv } from "./helpers/web.ts";

await webEnv();
const { cssValues } = await import("./helpers/css-rules.ts");
const one = (selector: string, prop: string, media: string | null = null) => cssValues(media, selector, prop).at(-1) ?? null;
/** Every selector of the stylesheet's style rules, anywhere (tests/helpers/sheet.ts: split at top-level commas). */
const selectors = () => cssRules().flatMap((r) => r.sels);
/** The outline-offset of the :where(.session, …):focus-visible rule (base.css: the rows' ring inside them; its list grows). */
const focusRing = (): string[] => cssRules().filter((r) => r.sels.some((s) => /^:where\(\.session[,)][^)]*\):focus-visible$/.test(s))).map((r) => r.decls["outline-offset"] ?? "");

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
    // (Stage 11.9h) the project's wash under the sidebar's column: none once the sidebar is collapsed (its column gone)
    const wide = { wrap: "@media (min-width: 900px)" };
    expect(decls("#app", wide)?.background).toContain("var(--sb-w)");
    expect(decls("#app.side-collapsed", wide)?.background).toBe("var(--bg)");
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
    // (Stage 11.8f) the list's box: size containment only (a row's change lays out the list alone; no paint clip, no containing block)
    expect(cssRules().filter((r) => r.sels.includes(".sessions") && r.decls.contain).map((r) => r.decls.contain)).toEqual(["size"]);
  });
  test("the page's markup: no inline style attribute (CSP style-src 'self')", () => {
    expect(page().querySelectorAll("[style]").length).toBe(0);
  });
});

// (Stage 11.7f, D585) the rest of the ui-* files' stylesheet and markup checks, the same way
describe("ui-running", () => {
  test("the timeline's 101 data-x steps (left: N%), the run's tool line clipped, one column on a phone", () => {
    const steps = Array.from({ length: 101 }, (_, n) => n);
    expect(steps.map((n) => one(`.rn-tl [data-x="${n}"]`, "left"))).toEqual(steps.map((n) => `${n}%`));
    expect(one(".rn-progress-now", "text-overflow")).toBe("ellipsis");
    expect(one(".rn-row", "grid-template-columns", "(max-width: 699px)")).toBe("minmax(0, 1fr)");
  });
});

describe("ui-groups", () => {
  test("a group's rules; Show earlier hidden while [hidden] or the group folded", () => {
    expect(noRule([".tool-group", ".tool-group-head", ".tool-group-body", ".tool-group.open > .tool-group-head .chev"])).toEqual([]);
    expect(one(".tool-group-earlier[hidden], .tool-group:not(.open) > .tool-group-earlier", "display")).toBe("none");
  });
});

describe("ui-paste", () => {
  test("a long message folded to a height, no fade once it fits; the hint is the composer's (no #paste-hint in the page)", () => {
    expect([one(".bubble.long.folded", "max-height") !== null, one(".bubble.long.folded.fits", "mask-image")]).toEqual([true, "none"]);
    expect(page().getElementById("paste-hint")).toBeNull();
  });
});

describe("ui-diff", () => {
  test("a diff's line numbers and a closed fence's diff have their rules", () => {
    expect(noRule([".ln .no", ".codeblock[data-fold=closed] .cb-diff"])).toEqual([]);
  });
});

describe("ui-context-panel", () => {
  test("(Stage 10.4k, D501) no panel of its own: no #cxp wrap, scrim, foot or close rule", () => {
    expect(selectors().filter((s) => /\.cxp-(wrap|scrim|foot|close)\b/.test(s))).toEqual([]);
  });
});

describe("ui-log-visibility", () => {
  test("content-visibility auto on the log's items (where scroll anchoring is) and the sidebar's rows, nowhere else", () => {
    expect(cssRules().filter((r) => r.decls["content-visibility"] === "auto").map((r) => r.sels.join(", "))).toEqual(["#col > [data-key], #hist > [data-key]", ".s-row"]);
    expect(one("#col > [data-key], #hist > [data-key]", "content-visibility", "(overflow-anchor:auto)")).toBe("auto");
  });
});

describe("ui-peek", () => {
  test("the preview's panel, log, form and box have their rules", () => {
    expect(noRule([".peek-panel", ".peek-log", ".peek-form", ".peek-text"])).toEqual([]);
  });
});

const TOUCH = "(hover: none), (pointer: coarse)";
describe("ui-queue-modes", () => {
  test("touch: the chip's buttons 44 px both ways (a 44 px ::after around them), the menu's rows 44 high", () => {
    expect([one(".q-mode::after, .q-chip-x::after", "inset", TOUCH), one(".q-opt", "min-height", TOUCH)]).toEqual(["calc(50% - 22px)", "44px"]);
  });
});

describe("ui-quote-reply", () => {
  test("touch: the offer, the remove and the clear 44 px", () => {
    expect([one(".qr-offer", "min-height", TOUCH), one(".qr-remove", "width", TOUCH), one(".qr-remove", "height", TOUCH), one(".qr-clear", "min-height", TOUCH)]).toEqual(["44px", "44px", "44px", "44px"]);
  });
});

describe("ui-subagent-models", () => {
  test("(Stage 8.7g, D426) no #st-agent-models section in the page: the settings dialog draws it", () => {
    expect(page().getElementById("st-agent-models")).toBeNull();
  });
});

describe("ui-sources", () => {
  test("the page as served (no web build): the language's dictionary script, the dictionaries' meta in the head, no stylesheet link of its own, no placeholder left", async () => {
    const { loadStatic } = await import("../src/static.ts");
    const { ROOT } = await import("./helpers/env.ts");
    const served = await loadStatic(`${ROOT}/public`)(new Request("http://x/"), "/")!.text();
    const d = new DOMParser().parseFromString(served, "text/html");
    expect([!!d.head.querySelector("meta#i18n"), d.querySelectorAll('script[src^="/assets/i18n/"]').length, d.querySelectorAll('link[rel="stylesheet"]').length, served.includes("{{")]).toEqual([true, 1, 0, false]);
  });
});
