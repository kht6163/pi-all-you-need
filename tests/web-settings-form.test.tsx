// (Stage 10.2b, D483; design system sheet s5 Settings) The settings panes' form on the glass panel: no card on it (a
// group is a title and its rows over a hairline, a card inside a group no face of its own), Settings > General's rows
// (a name and its hint at the left, the control at the right), the design system's select (web/ui/select.tsx
// PartSelect: the menu part shown, the native <select> kept hidden as the value's holder — its id, options, value and
// change event as before), the login card's picker and its one filled button at its own width.
// Run: bun run t tests/web-settings-form.test.tsx
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { useState } from "react";
import { ROOT } from "./helpers/env.ts";
import { cssParts } from "../src/web-build.ts";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";

const W = await webEnv();
const { act, render } = W;
const read = (f: string) => (existsSync(join(ROOT, f)) ? readFileSync(join(ROOT, f), "utf8") : "");
type Rule = { sel: string; body: string; wrap?: string };
const decls = (f: string, sel: string) => (cssParts(read(f)).filter((p) => !("text" in p)) as Rule[])
  .filter((r) => !r.wrap && r.sel.split(",").map((s) => s.trim().replace(/\s+/g, " ")).includes(sel)).map((r) => r.body).join(";").replace(/\s+/g, "");

afterEach(() => { setPage(null); document.body.innerHTML = ""; });

describe("the panes on the glass: groups, not cards (settings.css)", () => {
  test("a pane's st-card has no face or edge (a card has no shadow); groups part on a hairline; its title a muted group title; a card in a pane no face", () => {
    const f = "web/features/settings/settings.css";
    const g = decls(f, ".st-pane .st-card");
    for (const d of ["border-width:001px", "border-radius:0"]) expect([d, g.includes(d)]).toEqual([d, true]);
    expect(decls(f, ".st-pane .st-card > .card-title")).toContain("color:var(--fg-muted)");
    expect(decls(f, ".st-pane .card")).toContain("background:none"); // (an st-card is a card too)
    // (the window's glass shows through: the providers' rows and the current model's box paint no face of their own)
    for (const s of [".prov-row", ".pv-current"]) expect([s, /background/.test(decls("web/styles/parts.css", s))]).toEqual([s, false]);
  });

  test("Settings > General's rows: the name at the left, the control at the right, a hairline between (its own lazy stylesheet)", () => {
    const f = "web/features/general/general.css";
    const row = decls(f, "#st-general .gp-row");
    for (const d of ["display:flex", "justify-content:space-between", "border-bottom:1pxsolidvar(--border)"]) expect([d, row.includes(d)]).toEqual([d, true]);
    expect(decls(f, "#st-general .ap-label")).toContain("font-weight:500");
    expect(read("web/features/general/index.ts")).toContain('withCss("general", import("./GeneralPane.tsx"))');
    // (the rules only the pane draws left the first stylesheet)
    expect(/\.(ap-row|ap-label|about-list|gp-row)\b/.test(read("web/features/settings/settings.css"))).toBe(false);
  });
});

describe("PartSelect (web/ui/select.tsx): the menu part over a hidden native select", () => {
  test("the native select kept (id, value) but hidden from the page and its keys; the trigger names it and its value; a pick sets the native value and fires its change", async () => {
    const { PartSelect } = await import("../web/ui/select.tsx");
    setPage({ closeOverlays: () => {} });
    const picks: string[] = [];
    function Host() {
      const [v, setV] = useState("b");
      return (
        <PartSelect name="Kind">
          <select id="ps" className="input" value={v} onChange={(e) => { picks.push(e.currentTarget.value); setV(e.currentTarget.value); }}>
            <option value="a">Alpha</option><option value="b">Beta</option>
            <optgroup label="More"><option value="c">Gamma</option></optgroup>
          </select>
        </PartSelect>
      );
    }
    render(<Host />);
    const sel = document.getElementById("ps") as HTMLSelectElement;
    const btn = document.querySelector(".ui-select .smc-select") as HTMLButtonElement;
    expect([sel.closest(".ui-select") === btn.closest(".ui-select"), sel.getAttribute("aria-hidden"), sel.tabIndex, btn.getAttribute("aria-label"), btn.getAttribute("aria-haspopup")])
      .toEqual([true, "true", -1, "Kind: Beta", "listbox"]);
    act(() => btn.click());
    const rows = [...document.querySelectorAll('.ui-select [role="option"]')] as HTMLElement[];
    expect([rows.map((r) => r.dataset.value), document.querySelector(".ui-select .smc-lb-caption")?.textContent, document.activeElement]).toEqual([["a", "b", "c"], "More", rows[1]]);
    act(() => rows[2]!.click());
    expect([picks, sel.value, btn.getAttribute("aria-label"), document.activeElement]).toEqual([["c"], "c", "Kind: Gamma", btn]);
    // a value set on the native select from outside (the e2e's setValue and its bubbling change): the pane and the trigger follow
    sel.value = "a";
    act(() => { sel.dispatchEvent(new Event("change", { bubbles: true })); });
    expect([picks, btn.getAttribute("aria-label")]).toEqual([["c", "a"], "Kind: Alpha"]);
    // the native select focused (a pane's refocus): the trigger takes it
    act(() => sel.focus());
    expect(document.activeElement).toBe(btn);
  });

  test("every select of the settings panes is in a PartSelect; the login card's picker is the part's closed look (no native arrow, a chevron)", () => {
    for (const f of ["web/features/general/GeneralPane.tsx", "web/features/webhooks/WebhooksPane.tsx", "web/features/memory/MemoryPane.tsx", "web/features/models-tab/ModelsPane.tsx"]) {
      const s = read(f);
      expect([f, (s.match(/<select\b/g) ?? []).length, (s.match(/<PartSelect\b/g) ?? []).length > 0 && (s.match(/<select\b/g) ?? []).length === (s.match(/<PartSelect\b/g) ?? []).length]).toEqual([f, (s.match(/<select\b/g) ?? []).length, true]);
    }
    const f = "web/features/frame/frame.css";
    expect(decls(f, ".login-lang .lang-select")).toContain("appearance:none");
    expect(read("web/features/frame/Login.tsx")).toContain('<Icon name="chevron-down"');
  });

  test("the login card: its one filled button at its own width (not the card's)", () => {
    const f = "web/features/frame/frame.css";
    expect(decls(f, ".login-card .btn-primary")).toContain("align-self:flex-end");
  });
});
