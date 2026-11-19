// Every design in every session, in the UI (Stage 4.5b, D209): lib.d/all-designs.js — the server's answer read safely,
// the groups (the newest design first; a search's words in the session's or the design's words), the counts, a row's
// words, the version pill, the arrows — and app.d/all-designs.js: a session's card on a fake DOM (text only), the
// registrations (orders ending in 4: launcher 84, relocalize 294, the overlay's occasions; /designs), the open and close
// (a modal: #app inert, a back-stack layer), a row opening its design (a view, not a mark: also while the switch is off),
// the ad.* texts in every language, CSS (the session cards' own frame, the phone's whole screen, 44 px on touch) and
// CSP. Browser-less (tests/e2e.d/all-designs.ts opens it in Chrome). Run: bun test tests/ui-all-designs.test.ts
import { describe, expect, test } from "bun:test";
import { fakeDoc, ser, type FakeEl } from "./helpers/fakedom.ts";
import { appSource, commandRunner, cssSource, fnBody, hooks, loadLib, overlayRegs, publicSource, withLocale } from "./helpers/source.ts";

for (const f of ["ko", "en", "ja", "zh-CN"]) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const I18N = (globalThis as any).PiaynI18n;
const UI = loadLib();
const app = appSource();
const frag = publicSource("app.d/all-designs.js");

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

describe("app.d/all-designs.js", () => {
  /** adGroupNode on a fake DOM, with the app's helpers it calls. */
  function groupNode(g: any, projects: Record<string, any> = {}) {
    const el = (tag: string, cls?: string, text?: string) => { const n = fakeDoc.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
    const icon = (name: string, cls?: string) => { const n = el("svg", cls ? `i ${cls}` : "i"); n.dataset.icon = name; return n; };
    const projSq = (p: any, cls: string) => { const n = el("span", `proj-sq ${cls}`); n.dataset.color = p ? p.color : "none"; return n; };
    const f = new Function("el", "icon", "t", "projectById", "projectLabel", "sessionTitle", "relTime", "fullTime", "projSq", "allDesignsLabel", "allDesignsVersion", "allDesignsWhat",
      `"use strict";\n${fnBody(app, "adGroupNode")}\n}\nreturn adGroupNode;`)(
      el, icon, (k: string, p?: object) => I18N.t(k, p), (id: string) => projects[id], (p: any) => p.name, UI.sessionTitle, (at: number) => `t${at}`, (at: number) => `full ${at}`, projSq,
      UI.allDesignsLabel, UI.allDesignsVersion, UI.allDesignsWhat);
    return f(g, 1000) as FakeEl;
  }

  test("a session's card: the project's color, the title linking to the session with its project and branch, the time; a row per design; N more", () => {
    withLocale("en", () => {
      const g = UI.allDesignsGroups(UI.allDesignsView(answer), "")[1];
      const n = groupNode(g, { p2: { name: "Storefront", color: "green" } });
      const head = n.children[0] as FakeEl, link = head.children[1] as FakeEl;
      expect([n.className, n.dataset.sid, n.getAttribute("aria-label"), head.className, (head.children[0] as FakeEl).dataset.color]).toEqual(["ad-group", "7", "Shop", "ad-head", "green"]);
      expect([link.href, link.dataset.go, link.title, link.textContent, (head.children[2] as FakeEl).title]).toEqual(["#7", "7", "Open Shop", "ShopStorefront · feat/basket", "full 300"]);
      const rows = n.children.filter((c: any) => c.className === "ad-row") as FakeEl[];
      expect(rows.map((r) => [r.dataset.sid, r.dataset.did, r.type])).toEqual([["7", "h-cart", "button"], ["7", "a-checkout", "button"]]);
      expect(ser(rows[0]!)).toBe('<button aria-label="Cart, Current version: 3 (2 versions kept), t300" class="ad-row"><svg class="i ad-icon"></svg><span class="ad-main"><span class="ad-name">Cart</span><span class="ad-what">HTML · cart</span></span><span class="ad-side"><span class="ad-version">v3</span><span class="ad-time">t300</span></span></button>');
      expect([(rows[0]!.children[0] as FakeEl).dataset.icon, (rows[1]!.children[0] as FakeEl).dataset.icon]).toEqual(["code", "git-branch"]);
      expect(ser(n.children.at(-1) as FakeEl)).toBe('<p class="ad-more">4 more designs in this session are not shown</p>');
      // open comments: a count with its words; a session without a project or branch, untitled
      const one = groupNode({ ...UI.allDesignsGroups(UI.allDesignsView(answer), "")[0], title: "(untitled)", projectId: "gone" });
      expect(ser(one)).toContain('<span class="ad-open"><svg class="i"></svg><span>2</span></span>');
      expect(((one.children[1] as FakeEl).children[2] as FakeEl).title).toBe("2 open comments");
      expect([(one.children[0] as FakeEl).children[1]!.textContent, (one.children[0] as FakeEl).children[1]!.children.length]).toEqual([I18N.t("session.new"), 1]);
      // a server string stays text: markup is never parsed
      expect(ser(groupNode({ ...g, title: "<img src=x onerror=alert(1)>" }))).toContain("&lt;img src=x onerror=alert(1)>");
    });
  });

  test("registrations: orders ending in 4 (track 4.5b), the overlay's occasions; /designs; no new SSE, state or menu hooks", () => {
    expect([hooks(frag, "relocalize").map((h) => h.order), hooks(frag, "launcher").map((h) => h.order)]).toEqual([[294], [84]]);
    expect(hooks(frag, "launcher")[0]!.fn).toContain('L.act(t("ad.menu"), "panel", () => { leaveSettings(); adOpen(); }');
    for (const hook of ["state", "sessionOpen", "sessionClose", "sessionMenu", "sessionForget"]) expect([hook, hooks(frag, hook)]).toEqual([hook, []]);
    expect(frag).not.toContain("App.onSse(");
    const ov = overlayRegs(app).find((o) => o.name === "all-designs");
    expect(ov).toMatchObject({ close: "() => adClose()", closeOn: { login: 74, hashchange: 44, "open:overlay": 44, "open:launcher": 54, "open:settings": 64, settings: 54 } });
    expect(Object.values(ov!.closeOn).every((o) => o % 10 === 4)).toBe(true);
    expect(commandRunner(app, "designs")).toBe('App.command("designs", async () => { leaveSettings(); adOpen(); });');
    expect(publicSource("lib.d/all-designs.js")).toContain('api.registerCommand({ name: "designs" });');
    expect(UI.COMMANDS.find((c: any) => c.name === "designs")).toEqual({ name: "designs" });
  });

  test("open and close: a modal over the app; a row closes it and opens its session's canvas on that design (a view, never a mark)", () => {
    const open = fnBody(app, "adOpen");
    for (const s of ['App.closeOverlays("open:overlay");', 'backStack.open("all-designs", () => adClose(true));', '$("app").inert = true;', "adLoad();"]) expect([s, open.includes(s)]).toEqual([s, true]);
    const close = fnBody(app, "adClose");
    for (const s of ['backStack.close("all-designs");', '$("all-designs").hidden = true;', '$("app").inert = false;', "syncInert();"]) expect([s, close.includes(s)]).toEqual([s, true]);
    const pick = fnBody(app, "adPick");
    expect(pick).toContain("adClose(false);\n  openDesign(sid, allDesignsWant(d));");
    expect(pick).not.toContain("mark");
    // openDesign without `mark` posts nothing (no write: the switch may be off), and opens another session first
    const od = fnBody(app, "openDesign");
    expect(od).toContain(": w.mark ? {} : null;");
    expect(od).toContain("if (sid !== current) { openSession(sid); dsnShow(sid, w.quiet === true); return; }"); // (Stage 5.0w: quiet, a session's panels put back)
    expect(fnBody(app, "adLoad")).toContain('await api("/api/design/all")');
    expect(fnBody(app, "adBuild")).toContain("document.body.append(box);");
    expect(frag).not.toMatch(/\.style\b|style=|setProperty|innerHTML|insertAdjacentHTML|fillMarkdown/);
  });

  test("the ad.* texts in every language (the same keys, cmd.designs too); CSS: the session cards' frame, a phone's whole screen, 44 px on touch", () => {
    const keys = (loc: string) => Object.keys((globalThis as any).PiaynLocales[loc] ?? {}).filter((k) => k.startsWith("ad.") || k === "cmd.designs").sort();
    const en = keys("en");
    expect(en.length).toBe(18);
    for (const loc of ["ko", "ja", "zh-CN"]) expect([loc, keys(loc)]).toEqual([loc, en]);
    for (const loc of ["ko", "en", "ja", "zh-CN"]) withLocale(loc, () => {
      expect([loc, I18N.t("ad.sub", { count: 3, sessions: 2 }).includes("3"), I18N.t("ad.versionTitle", { n: 5, count: 4 }).includes("5")]).toEqual([loc, true, true]);
    });
    const css = cssSource();
    expect(css).toContain(".ad-group{ flex:none; border:1px solid var(--border); border-radius:var(--r-lg); overflow:hidden; }");
    expect(css).toContain(".ad-head{ display:flex; align-items:center; gap:var(--s-2); padding:10px 12px 10px 14px; background:var(--surface); }");
    expect(css).toMatch(/@media \(max-width: 699px\)\{\n  \.ad-list\{ padding:0; \}\n  \.ad-panel\{ width:100%; height:100%; border-radius:0; \}/);
    expect(css).toMatch(/@media \(pointer: coarse\)\{\n  \.ad-row, \.ad-session\{ min-height:44px; \}/);
  });
});
