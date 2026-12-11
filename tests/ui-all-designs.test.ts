// Every design in every session, in the UI (Stage 4.5b, D209): lib.d/all-designs.js — the server's answer read safely,
// the groups (the newest design first; a search's words in the session's or the design's words), the counts, a row's
// words, the version pill, the arrows — the ad.* texts in every language and CSS (the session cards' own frame, the
// phone's whole screen, 44 px on touch). The sheet itself is React's since Stage 8.3j: tests/web-all-designs.test.tsx.
// Browser-less (tests/e2e.d/all-designs.ts opens it in Chrome). Run: bun test tests/ui-all-designs.test.ts
import { describe, expect, test } from "bun:test";
import { loadLib, withLocale } from "./helpers/source.ts";
import { decls } from "./helpers/sheet.ts";

for (const f of ["ko", "en", "ja", "zh-CN"]) require(`../public/i18n/${f}.js`);
require("./helpers/i18n.ts");
const I18N = (globalThis as any).PiaynI18n;
const UI = loadLib();

const d = (id: string, version: number, at: number, extra: Record<string, unknown> = {}) => ({ id, version, at, versions: version, open: 0, ...extra });
const answer = {
  on: true, now: 9, more: 3,
  sessions: [
    { id: "4", title: "Pricing work", projectId: "p1", updatedAt: 50, at: 400, designs: [d("h-pricing", 2, 400, { title: "Pricing", open: 2 })], more: 0 },
    { id: "7", title: "Shop", projectId: "p2", worktree: { branch: "feat/basket" }, updatedAt: 60, at: 300, designs: [d("a-checkout", 1, 100, { type: "workflow" }), d("h-cart", 3, 300, { title: "Cart", pruned: 1, versions: 2 })], more: 4 },
    { id: "x", designs: [d("h-a", 1, 1)] }, { id: "8", designs: [] }, { id: "9", designs: [d("h-bad", 0, 1), d("../x", 1, 1), { id: "h-up", version: 1.5 }] }, null,
  ],
};

describe("lib.d/all-designs.js", () => {
  test("allDesignsView: only well-formed sessions and designs; the source from the id; numbers that mean something", () => {
    const v = UI.allDesignsView(answer);
    expect([v.on, v.now, v.more, v.sessions.map((s: any) => s.id)]).toEqual([true, 9, 3, ["4", "7"]]);
    expect(v.sessions[1]).toEqual({ id: "7", title: "Shop", projectId: "p2", branch: "feat/basket", updatedAt: 60, at: 300, more: 4, designs: [
      { id: "a-checkout", source: "archify", name: "checkout", title: "", type: "workflow", version: 1, at: 100, versions: 1, pruned: 0, open: 0 },
      { id: "h-cart", source: "html", name: "cart", title: "Cart", type: "", version: 3, at: 300, versions: 2, pruned: 1, open: 0 },
    ] });
    // a source that disagrees with the id follows the id; a missing count is one version
    expect(UI.allDesignsView({ sessions: [{ id: "1", designs: [{ id: "a-x", source: "html", version: 2 }] }] }).sessions[0].designs[0]).toMatchObject({ source: "archify", versions: 1, at: 0, open: 0 });
    expect([UI.allDesignsView(null), UI.allDesignsView({ sessions: "x", more: -1, on: "yes" })]).toEqual([{ sessions: [], more: 0, on: false, now: 0 }, { sessions: [], more: 0, on: false, now: 0 }]);
  });

  test("allDesignsGroups: the newest design first (sessions and designs); every word of a search in the session's words (all its designs) or a design's", () => {
    const v = UI.allDesignsView(answer);
    const names: Record<string, string> = { p1: "Billing", p2: "Storefront" };
    const groups = (q: string) => UI.allDesignsGroups(v, q, (id: string) => names[id]).map((g: any) => [g.id, g.designs.map((x: any) => x.id)]);
    expect(groups("")).toEqual([["4", ["h-pricing"]], ["7", ["h-cart", "a-checkout"]]]);
    withLocale("en", () => {
      expect(groups("cart")).toEqual([["7", ["h-cart"]]]);
      expect(groups("SHOP")).toEqual([["7", ["h-cart", "a-checkout"]]]); // the session's title: all its designs
      expect(groups("storefront workflow")).toEqual([["7", ["a-checkout"]]]); // the project's name and the kind
      expect(groups("feat/basket archify")).toEqual([["7", ["a-checkout"]]]); // the branch and the source's word
      expect(groups("billing pricing")).toEqual([["4", ["h-pricing"]]]);
      expect(groups("nothing here")).toEqual([]);
    });
    // a throwing name lookup is no name; the order of equal times: the higher session id first, the designs as given
    expect(UI.allDesignsGroups(v, "billing", () => { throw new Error("x"); })).toEqual([]);
    const tie = UI.allDesignsView({ sessions: [{ id: "2", designs: [d("h-a", 1, 5), d("h-b", 1, 5)] }, { id: "3", designs: [d("h-c", 1, 5)] }] });
    expect(UI.allDesignsGroups(tie, "").map((g: any) => [g.id, g.designs.map((x: any) => x.id)])).toEqual([["3", ["h-c"]], ["2", ["h-a", "h-b"]]]);
    expect(UI.allDesignsCount(UI.allDesignsGroups(v, ""))).toEqual({ sessions: 2, designs: 3 });
  });

  test("a row's words, the version pill, what opens, the sessions left out, the arrows", () => {
    withLocale("en", () => {
      const [cart, checkout] = [UI.allDesignsView(answer).sessions[1].designs[1], UI.allDesignsView(answer).sessions[1].designs[0]];
      expect([UI.allDesignsLabel(cart), UI.allDesignsWhat(cart), UI.allDesignsLabel(checkout), UI.allDesignsWhat(checkout)]).toEqual(["Cart", "HTML · cart", "checkout", "Archify · workflow"]);
      expect(UI.allDesignsVersion(cart)).toEqual({ text: "v3", title: "Current version: 3 (2 versions kept)" });
      expect(UI.allDesignsVersion({ version: 1, versions: 1 }).title).toBe("Current version: 1 (1 version kept)");
      expect(UI.allDesignsWant(cart)).toEqual({ design: "h-cart", version: 3 });
      expect([UI.allDesignsMore({ more: 3 }), UI.allDesignsMore({ more: 0 }), UI.allDesignsMore(null)]).toEqual(["3 more sessions with designs are not shown", "", ""]);
    });
    expect([["ArrowDown", -1], ["ArrowDown", 1], ["ArrowDown", 2], ["ArrowUp", -1], ["ArrowUp", 0], ["ArrowUp", 2], ["Home", 2], ["End", 0], ["Enter", 0], ["x", 1]].map(([k, i]) => UI.allDesignsStep(3, i, k)))
      .toEqual([0, 2, 2, 2, 0, 1, 0, 2, -1, -1]);
    expect(UI.allDesignsStep(0, -1, "ArrowDown")).toBe(-1);
  });
});

describe("the all-designs texts and CSS", () => {
  test("the ad.* texts in every language (the same keys, cmd.designs too); CSS: the session cards' frame, a phone's whole screen, 44 px on touch", () => {
    const keys = (loc: string) => Object.keys((globalThis as any).PiaynLocales[loc] ?? {}).filter((k) => k.startsWith("ad.") || k === "cmd.designs").sort();
    const en = keys("en");
    expect(en.length).toBe(18);
    for (const loc of ["ko", "ja", "zh-CN"]) expect([loc, keys(loc)]).toEqual([loc, en]);
    for (const loc of ["ko", "en", "ja", "zh-CN"]) withLocale(loc, () => {
      expect([loc, I18N.t("ad.sub", { count: 3, sessions: 2 }).includes("3"), I18N.t("ad.versionTitle", { n: 5, count: 4 }).includes("5")]).toEqual([loc, true, true]);
    });
    // (Stage 11.7e, D585: the stylesheet parsed, tests/helpers/sheet.ts)
    expect(decls(".ad-group")).toEqual({ flex: "none", border: "1px solid var(--border)", "border-radius": "var(--r-lg)", overflow: "hidden" });
    expect(decls(".ad-head")).toEqual({ display: "flex", "align-items": "center", gap: "var(--s-2)", padding: "10px 12px 10px 14px", background: "var(--surface)" });
    const phone = { wrap: "@media (max-width: 699px)" };
    expect([decls(".ad-list", phone)?.padding, decls(".ad-panel", phone)]).toEqual(["0", { width: "100%", height: "100%", "border-radius": "0" }]);
    for (const s of [".ad-row", ".ad-session"]) expect([s, decls(s, { wrap: "@media (pointer: coarse)" })?.["min-height"]]).toEqual([s, "44px"]);
  });
});
