// Home menu (Stage 4.7s, D231; app.d/home-menu.js, css.d/home-menu.css): with no session open the top bar's ⋯ opens the
// launcher. Source checks here; the button pressed in the browser (shown only with no session, opens the launcher, Esc
// gives the focus back, hidden once a session opens): tests/e2e.d/home-menu.ts.
// Run: bun test tests/ui-home-menu.test.ts
import { describe, expect, test } from "bun:test";
import { I18N_LOCALES } from "../src/static.ts";
import { appSource, cssSource, fnBody, hooks } from "./helpers/source.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
const DICT = (globalThis as any).PiaynLocales;
const app = appSource();
const css = cssSource();

describe("home menu (app.d/home-menu.js)", () => {
  test("a button before #new-top that opens the launcher, a dialog it controls; no px placement", () => {
    const make = fnBody(app, "hmMake");
    expect(make).toContain('$("new-top").before(b);');
    expect(make).toContain("b.onclick = () => openLauncher();");
    expect(make).toContain('b.setAttribute("aria-haspopup", "dialog");');
    expect(make).toContain('b.setAttribute("aria-controls", "launcher");');
    expect(make).toContain('b.append(icon("more"));');
    expect(make + fnBody(app, "hmTexts")).not.toContain(".style");
    // the signal it hangs on: #title-btn is disabled exactly while no session is open
    expect(fnBody(app, "syncHeader")).toContain('$("title-btn").disabled = !current;');
  });
  test("shown only with no session open; first row on a phone; 44 px touch area", () => {
    expect(css).toContain(".topbar:not(:has(#title-btn:disabled)) > .home-menu{ display:none; }");
    expect(css).toContain("@media (max-width: 899px){ .topbar > .home-menu{ order:-2; } }");
    expect(css).toContain("@media (hover: none), (pointer: coarse){ .home-menu{ position:relative; } .home-menu::before{ content:\"\"; position:absolute; inset:-4px; } }");
  });
  test("its name follows the language and names the launcher's keys, in every locale", () => {
    expect(hooks(app, "relocalize").find((h) => h.fn === "hmTexts")?.order).toBe(303);
    for (const l of I18N_LOCALES) {
      const v = DICT[l]?.["home.menu"];
      expect([l, typeof v === "string" && v.includes("{keys}")]).toEqual([l, true]);
    }
  });
});
