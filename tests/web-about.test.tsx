// related: whole-tree web/core/
// Settings > General > About as a React island (Stage 2.5v; React since Stage 8.1d, D415): web/features/about's
// AboutCard in happy-dom with a fake api, and what still holds it in the page (index.html's section, app.js's bridge
// calls, the CSS, the texts). Replaces tests/ui-about.test.ts's aboutRows and "index.html card, app.js loading" tests.
// Run: bun test tests/web-about.test.tsx
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";
import { I18N_LOCALES } from "../src/static.ts";
import { cssSource, htmlSource, missingKeys, withLocale } from "./helpers/source.ts";
import { mentions, pageFiles } from "./helpers/ast-names.ts";
import { webEnv } from "./helpers/web.ts";

const W = await webEnv();
const { act, render, waitFor } = W;
const { AboutCard } = await import("../web/features/about/AboutCard.tsx");
const { aboutRows } = await import("../web/features/about/rows.ts");
const { stores } = await import("../web/core/store.ts");

const V = { version: "2026.12.3", commit: "abc1234", bun: "1.4.3" };
/** selectTab(tab) as app.js's bridgeTab writes it. */
const showTab = (tab: string) => act(() => { stores().ui.setState((u) => ({ page: "settings", settingsTab: tab, tabShown: u.tabShown + 1 })); });
/** The card as index.html holds it: the section React draws into. */
function card() {
  const section = document.createElement("section");
  section.id = "sg-about-card";
  section.className = "card st-card";
  section.setAttribute("aria-labelledby", "sg-about-h");
  document.body.append(section);
  return render(<AboutCard />, { container: section });
}
const rows = () => [...document.querySelectorAll("#sg-about > *")].map((n) => `${n.tagName.toLowerCase()}${n.className ? `.${n.className}` : ""}:${n.textContent}`);
const msg = () => document.getElementById("sg-about-msg") as HTMLElement;
/** (Stage 10.9o) GET /api/version's calls (the update block under the rows asks /api/update: tests/web-update.test.tsx). */
const versionCalls = () => W.calls.filter((c) => c === "/api/version");

describe("Stage 8.1d: the about card (React)", () => {
  test("aboutRows: version, commit (or a muted note), bun; odd values dropped", () => withLocale("en", () => {
    const t = (k: string) => W.I18N.t(k);
    expect(aboutRows({ version: "0.2.0", commit: "abc1234", bun: "1.4.3" }, t)).toEqual([["about.version", "0.2.0", false], ["about.commit", "abc1234", false], ["about.bun", "1.4.3", false]]);
    expect(aboutRows({ version: "0.2.0", bun: "1.4.3" }, t)).toEqual([["about.version", "0.2.0", false], ["about.commit", "(not a git checkout)", true], ["about.bun", "1.4.3", false]]);
    expect(aboutRows({ version: "0.2.0", commit: 5 as any }, t)).toEqual([["about.version", "0.2.0", false], ["about.commit", "(not a git checkout)", true]]);
    for (const v of [null, undefined, {}, { version: "" }, { version: 1 as any }, { version: "x".repeat(81) }]) expect(aboutRows(v, t)).toEqual([]);
    // (Stage 10.9o, D550/D551) how it was installed, after the commit; an unknown kind: no row
    expect(aboutRows({ version: "0.2.0", bun: "1.4.3", install: "npm" }, t)).toEqual([["about.version", "0.2.0", false], ["about.commit", "(not a git checkout)", true], ["about.install", "npm package", false], ["about.bun", "1.4.3", false]]);
    expect(aboutRows({ version: "0.2.0", commit: "9d24b82", install: "github" }, t)[2]).toEqual(["about.install", "package from GitHub", false]);
    expect(aboutRows({ version: "0.2.0", install: "<b>" as any }, t).map((r) => r[0])).toEqual(["about.version", "about.commit"]);
  }));

  test("the same title, list and status line (ids, classes, ARIA); empty until the general tab shows", () => {
    W.fakeApi({ "/api/version": V });
    card();
    const h = document.getElementById("sg-about-h")!;
    expect(h.tagName).toBe("H3");
    expect(h.className).toBe("card-title");
    expect(h.textContent).toBe(W.I18N.t("settings.about"));
    const dl = document.getElementById("sg-about")!;
    expect([dl.tagName, dl.className, dl.children.length]).toEqual(["DL", "about-list", 0]);
    expect([msg().tagName, msg().className, msg().getAttribute("role"), msg().hidden, msg().textContent]).toEqual(["P", "pv-meta error", "status", true, ""]);
    expect([...document.getElementById("sg-about-card")!.children].map((n) => n.id)).toEqual(["sg-about-h", "sg-about", "sg-about-msg"]);
    expect(W.calls).toEqual([]); // nothing fetched before the tab shows
  });

  test("the general tab's first showing fetches /api/version once: dt/dd rows, a missing commit muted; never again", async () => {
    W.fakeApi({ "/api/version": { version: V.version, bun: V.bun } });
    card();
    showTab("models"); // another tab: nothing
    expect(W.calls).toEqual([]);
    showTab("general");
    await waitFor(() => expect(rows().length).toBe(6));
    withLocale(W.I18N.locale(), () => expect(rows()).toEqual([
      `dt:${W.I18N.t("about.version")}`, `dd:${V.version}`,
      `dt:${W.I18N.t("about.commit")}`, `dd.muted:${W.I18N.t("about.noCommit")}`,
      `dt:${W.I18N.t("about.bun")}`, `dd:${V.bun}`,
    ]));
    showTab("models");
    showTab("general");
    await act(async () => {});
    expect(versionCalls()).toEqual(["/api/version"]); // once per page (a restart reloads it)
    expect(msg().hidden).toBe(true);
  });

  test("a failure shows the status line and is tried again on the next showing; a sign-out says nothing", async () => {
    let answer: unknown = new Error("HTTP 500");
    W.fakeApi({ "/api/version": () => answer });
    card();
    showTab("general");
    await waitFor(() => expect(msg().hidden).toBe(false));
    expect(msg().textContent).toBe(W.I18N.t("about.loadFailed"));
    expect(rows()).toEqual([]);
    answer = V;
    showTab("general");
    await waitFor(() => expect(msg().hidden).toBe(true));
    expect(msg().textContent).toBe("");
    expect(rows().length).toBe(6);
    expect(versionCalls()).toEqual(["/api/version", "/api/version"]);
  });

  test("api's unauthorized (the login shows) leaves the status line hidden", async () => {
    W.fakeApi({ "/api/version": new Error("unauthorized") });
    card();
    showTab("general");
    await waitFor(() => expect(versionCalls().length).toBe(1));
    await act(async () => {});
    expect(msg().hidden).toBe(true);
  });

  test("a language switch redraws the labels and the note (no relocalize handler); values are text, never markup", async () => {
    const prev = W.I18N.locale();
    try {
      act(() => { W.I18N.setLocale("en", { persist: false }); });
      W.fakeApi({ "/api/version": { version: "1.0.0-<b>x</b>" } });
      card();
      showTab("general");
      await waitFor(() => expect(rows().length).toBe(4));
      expect(rows()).toEqual(["dt:Version", "dd:1.0.0-<b>x</b>", "dt:Commit", "dd.muted:(not a git checkout)"]);
      expect(document.querySelector("#sg-about b")).toBeNull();
      expect(document.getElementById("sg-about-h")!.textContent).toBe("About");
      act(() => { W.I18N.setLocale("ko", { persist: false }); });
      expect(document.getElementById("sg-about-h")!.textContent).toBe(withLocale("ko", () => W.I18N.t("settings.about")));
      expect(rows()[3]).toBe(`dd.muted:${withLocale("ko", () => W.I18N.t("about.noCommit"))}`);
      expect(versionCalls()).toEqual(["/api/version"]);
    } finally { act(() => { W.I18N.setLocale(prev, { persist: false }); }); }
  });

  test("Settings > General draws it (Stage 8.7g: no island of its own, web/features/general's pane)", () => {
    const pane = readFileSync(join(ROOT, "web", "features", "general", "GeneralPane.tsx"), "utf8");
    expect(pane).toContain('<section id="sg-about-card" className="card st-card" aria-labelledby="sg-about-h"><AboutCard /></section>');
    expect(existsSync(join(ROOT, "web", "features", "about", "index.ts"))).toBe(false);
  });

  test("app.js draws nothing of it (the card after the restart card in General's pane); CSS and texts", () => {
    const css = cssSource();
    const pane = readFileSync(join(ROOT, "web", "features", "general", "GeneralPane.tsx"), "utf8");
    expect(pane.indexOf('id="sg-about-card"')).toBeGreaterThan(pane.indexOf("<RestartCard t={t} />"));
    // (Stage 8.9c: the page's names, parsed - so no relocalize handler of its either)
    for (const gone of ["renderAbout", "loadAbout", "aboutInfo", "sg-about"]) expect([gone, mentions(pageFiles(), gone)]).toEqual([gone, false]);
    expect(css).toContain(".about-list{");
    expect(missingKeys(["settings.about", "about.version", "about.commit", "about.bun", "about.noCommit", "about.loadFailed"])).toEqual([]);
    for (const loc of I18N_LOCALES) withLocale(loc, () => {
      for (const k of ["settings.about", "about.version", "about.commit", "about.noCommit", "about.loadFailed"]) expect([loc, k, W.I18N.t(k) !== k]).toEqual([loc, k, true]);
    });
  });
});
