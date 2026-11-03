// Stage 3.8k (D153): Settings > Subagents & team (public/app.d/subagent-models.js) in Chrome, and the Models tab it came
// out of. The tab sits right after Models; with none allowed it has no badge and shows the empty text. A model added
// from the search (the add card's rows show only while searching or after "Show all models") becomes a chip, is saved
// (GET /api/settings/subagent-models), and the tab's badge counts it (its words in the tab's description). A "gone"
// chip (page-only: a key no model row has) is struck and still removable (the server takes any removal). Removing the
// last chip with its x puts the focus in the search. The Models tab: the default model folded ([Change] opens the search
// and the list, a choice keeps them open and saves; the default is put back after), the link at its end opens the new
// tab. At 390 px: the badge is a dot on the icon tab, nothing overflows sideways, and with touch emulated the x is
// 44 x 44; at 760 px every tab name is whole (the bar scrolls). The server's list is empty again at the end (later
// modules see none). No refused request from the page.
import { expect } from "bun:test";
import { freshSession, postFromPage, tr, type E2EStep } from "../helpers/e2e.ts";

const STUB = "piayn-stub/stub";
const ROW = `document.querySelector('#sml-list input[name="sml-model"][value="${STUB}"]')`;
const listed = `fetch("/api/settings/subagent-models").then((r) => r.json()).then((j) => JSON.stringify(j.subagentModels))`;
const chips = `[...document.querySelectorAll("#sml-chips .sml-chip")].map((c) => c.querySelector(".sml-x").dataset.key + (c.classList.contains("gone") ? ":gone" : ""))`;
/** Every node of `sel` inside its own box and not scrolling sideways; the page not wider than the window. */
const fits = (sel: string) => `(() => { const c = document.querySelector(${JSON.stringify(sel)}), r = c.getBoundingClientRect();
  const inside = [...c.querySelectorAll("*")].filter((n) => n.getClientRects().length).every((n) => { const b = n.getBoundingClientRect(); return b.width === 0 || (b.left >= r.left - 0.5 && b.right <= r.right + 0.5 && (n.clientWidth === 0 || n.scrollWidth <= n.clientWidth + 1)); });
  return [document.documentElement.scrollWidth <= innerWidth, r.width > 0, r.left >= 0, r.right <= innerWidth + 0.5, inside]; })()`;

export default [
  {
    name: "agent models tab (Stage 3.8k): after Models, add from the search, a chip and the badge, remove with x, a gone chip",
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      const wait = async (want: string) => {
        for (let end = Date.now() + 5000; Date.now() < end && (await page.eval(listed)) !== want;) await Bun.sleep(20);
        expect(await page.eval(listed)).toBe(want);
      };
      await page.eval(`location.hash = "#settings/agent-models"`);
      await page.until(`!document.getElementById("settings").hidden && !document.getElementById("st-agent-models").hidden && document.getElementById("sml-count").textContent !== ""`, "Settings > Subagents & team, loaded");
      // the tab right after Models, named, no badge (none allowed): the empty text, no chips, no rows yet
      expect(await page.eval(`(() => { const t = [...document.querySelectorAll("#st-tabs [role=tab]")].map((b) => b.dataset.tab); return t.slice(t.indexOf("models"), t.indexOf("models") + 2); })()`)).toEqual(["models", "agent-models"]);
      expect(await page.eval(`[document.querySelector("#st-tab-agent-models span").textContent, document.getElementById("sml-badge").hidden, document.getElementById("sml-count").textContent, document.getElementById("sml-empty").hidden, document.getElementById("sml-chips").hidden, document.getElementById("sml-list").hidden, document.getElementById("sml-pin").hidden]`))
        .toEqual([await tr(page, "settings.agent-models"), true, "0 / 50", false, true, true, true]);
      // search: the rows show; check the stub model: a chip at once, saved, the badge counts it, the row says Allowed
      await page.eval(`(() => { const q = document.getElementById("sml-q"); q.focus(); q.value = "stub"; q.dispatchEvent(new Event("input")); })()`);
      await page.until(`!document.getElementById("sml-list").hidden && !!${ROW}`, "the matching rows");
      await page.eval(`${ROW}.click()`);
      await page.until(`JSON.stringify(${chips}) === ${JSON.stringify(JSON.stringify([STUB]))}`, "the chip at once");
      await wait(JSON.stringify([STUB]));
      await page.until(`${ROW}.checked && !!${ROW}.closest("label").querySelector(".tag")`, "the row checked and tagged");
      expect(await page.eval(`[document.getElementById("sml-badge").hidden, document.getElementById("sml-badge").textContent, document.getElementById("sml-badge-sr").textContent, document.getElementById("st-tab-agent-models").getAttribute("aria-describedby"), document.getElementById("sml-count").textContent, document.getElementById("sml-empty").hidden, document.querySelector("#sml-chips .sml-chip-sub").textContent === ${ROW}.closest(".pv-group").querySelector(".pv-group-h").textContent]`))
        .toEqual([false, "1", await tr(page, "sml.badge", { count: 1 }), "sml-badge-sr", "1 / 50", true, true]); // (the chip's second line: its provider's name)
      // the search cleared: the rows go; "Show all models" brings every one
      await page.eval(`(() => { const q = document.getElementById("sml-q"); q.value = ""; q.dispatchEvent(new Event("input")); })()`);
      await page.until(`document.getElementById("sml-list").hidden`, "no rows without a search");
      await page.eval(`document.getElementById("sml-all").click()`);
      await page.until(`!document.getElementById("sml-list").hidden && document.getElementById("sml-all").getAttribute("aria-expanded") === "true" && document.querySelectorAll("#sml-list input").length > 1`, "every row shown");
      await page.eval(`document.getElementById("sml-all").click()`);
      await page.until(`document.getElementById("sml-list").hidden`, "hidden again");
      // a gone key (page-only: no model row has it): struck, "Not available now", removable (the server takes any removal)
      await page.eval(`smlState = { ...smlState, list: [...smlState.list, "piayn-stub/gone-model"] }; smlRender()`);
      await page.until(`JSON.stringify(${chips}) === ${JSON.stringify(JSON.stringify([STUB, "piayn-stub/gone-model:gone"]))}`, "the gone chip");
      expect(await page.eval(`(() => { const c = document.querySelector("#sml-chips .sml-chip.gone"); return [getComputedStyle(c.querySelector(".sml-chip-name")).textDecorationLine, c.querySelector(".sml-chip-sub").textContent]; })()`))
        .toEqual(["line-through", await tr(page, "sml.gone")]);
      await page.eval(`document.querySelector('#sml-chips .sml-x[data-key="piayn-stub/gone-model"]').click()`);
      await page.until(`JSON.stringify(${chips}) === ${JSON.stringify(JSON.stringify([STUB]))} && document.activeElement && document.activeElement.dataset.key === ${JSON.stringify(STUB)}`, "the gone chip removed, the focus on the one before");
      await wait(JSON.stringify([STUB]));
      // the last chip removed with its x: the focus in the search, the badge gone, the empty text back
      await page.eval(`document.activeElement.click()`);
      await page.until(`document.getElementById("sml-chips").hidden && document.activeElement === document.getElementById("sml-q")`, "no chip, the focus in the search");
      await wait("[]");
      expect(await page.eval(`[document.getElementById("sml-badge").hidden, document.getElementById("sml-badge-sr").textContent, document.getElementById("sml-empty").hidden]`)).toEqual([true, "", false]);
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "agent models tab (Stage 3.8k): the Models tab's default model folded, [Change] opens it, a choice saves; its link opens the tab",
    async run(ctx) {
      const { page } = ctx;
      const me = await page.eval<{ provider: string; modelId: string; thinkingLevel?: string }>(`(({ provider, modelId, thinkingLevel }) => ({ provider, modelId, ...(thinkingLevel ? { thinkingLevel } : {}) }))(meDefault)`);
      await page.eval(`document.getElementById("st-tab-models").click()`);
      await page.until(`location.hash === "#settings/models" && !document.getElementById("st-models").hidden && document.getElementById("sm-list").querySelectorAll("input").length > 1`, "the Models tab with its rows");
      // folded: the current default and [Change]; the search and the list hidden; the subagent card is not here any more
      expect(await page.eval(`[document.getElementById("sm-pick").hidden, document.getElementById("sm-change").getAttribute("aria-expanded"), document.getElementById("sm-change").disabled, document.getElementById("sm-list").getClientRects().length, !!document.querySelector("#st-models .sml-chip, #st-models #sml-card")]`))
        .toEqual([true, "false", false, 0, false]);
      await page.eval(`document.getElementById("sm-change").click()`);
      await page.until(`!document.getElementById("sm-pick").hidden && document.getElementById("sm-change").getAttribute("aria-expanded") === "true" && document.getElementById("sm-list").getClientRects().length > 0`, "unfolded");
      expect(await page.eval(`document.getElementById("sm-change-t").textContent`)).toBe(await tr(page, "settings.models.fold"));
      // the focus went into the list (the search, or the chosen row)
      expect(await page.eval(`document.getElementById("sm-pick").contains(document.activeElement)`)).toBe(true);
      // choose another model: saved (the current line follows), still unfolded
      const cur = `${me.provider}/${me.modelId}`;
      const other = await page.eval<string>(`[...document.querySelectorAll('#sm-list input[name="sm-model"]')].map((i) => i.value).find((v) => v !== ${JSON.stringify(cur)})`);
      try {
        await page.eval(`[...document.querySelectorAll('#sm-list input[name="sm-model"]')].find((i) => i.value === ${JSON.stringify(other)}).click()`);
        await page.until(`document.getElementById("sm-current-id").textContent === ${JSON.stringify(other)}`, "the new default shown");
        expect(await page.eval(`[document.getElementById("sm-pick").hidden, document.getElementById("sm-change").getAttribute("aria-expanded")]`)).toEqual([false, "true"]);
      } finally {
        expect(await postFromPage(page, "/api/models/default", me)).toBe(200); // (the default put back for the later modules)
      }
      await page.eval(`refreshMe()`);
      await page.until(`document.getElementById("sm-current-id").textContent === ${JSON.stringify(cur)}`, "the old default back");
      // fold it again
      await page.eval(`document.getElementById("sm-change").click()`);
      await page.until(`document.getElementById("sm-pick").hidden && document.getElementById("sm-change").getAttribute("aria-expanded") === "false"`, "folded again");
      // the link at the column's end: where the subagent models went, with the count; it opens the tab
      expect(await page.eval(`(() => { const l = document.getElementById("sml-link"); return [l.parentElement.lastElementChild === l, l.textContent]; })()`))
        .toEqual([true, await tr(page, "sml.movedCount", { count: 0 })]);
      await page.eval(`document.getElementById("sml-link").click()`);
      await page.until(`location.hash === "#settings/agent-models" && !document.getElementById("st-agent-models").hidden && document.activeElement === document.getElementById("st-tab-agent-models")`, "the tab opened from the link, its tab focused");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "agent models tab (Stage 3.8k): 390 px: the badge a dot on the icon tab, no sideways overflow, the x 44 px with touch",
    async run(ctx) {
      const { page } = ctx;
      expect(await postFromPage(page, "/api/settings/subagent-models", { model: STUB, on: true })).toBe(200);
      try {
        await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
        await page.until(`innerWidth === 390 && matchMedia("(max-width: 599px)").matches`, "390 px");
        // the Models tab chosen: the Subagents & team tab is an icon with a dot (its number visually hidden)
        await page.eval(`document.getElementById("st-tab-models").click()`);
        await page.until(`!document.getElementById("st-models").hidden && !document.getElementById("sml-badge").hidden`, "the Models tab, the badge loaded");
        expect(await page.eval(`(() => { const b = document.getElementById("sml-badge"), s = getComputedStyle(b), r = b.getBoundingClientRect(), t = document.getElementById("st-tab-agent-models").getBoundingClientRect(); return [b.textContent, Math.round(r.width), Math.round(r.height), s.fontSize, r.left >= t.left && r.right <= t.right + 0.5]; })()`))
          .toEqual(["1", 8, 8, "0px", true]);
        expect(await page.eval(fits("#st-models .pv-col"))).toEqual([true, true, true, true, true]);
        // [Change] under the current default (a column), the link fits
        expect(await page.eval(`(() => { const c = document.querySelector("#st-models .pv-current").getBoundingClientRect(), b = document.getElementById("sm-change").getBoundingClientRect(); return b.top >= c.bottom - 0.5; })()`)).toBe(true);
        // the tab itself: a long gone key (page-only) wraps inside its chip
        // (the tab's own load (smlLoad) puts a new smlState from the server: waited for, else it can land after the
        // page-only key below and take it away again — under load it did)
        await page.eval(`window.__e2eSml = smlState; document.getElementById("st-tab-agent-models").click()`);
        await page.until(`smlState !== window.__e2eSml && !document.getElementById("st-agent-models").hidden && document.querySelectorAll("#sml-chips .sml-chip").length === 1`, "the tab at 390 px with its chip, loaded");
        await page.eval(`delete window.__e2eSml`);
        expect(await page.eval(`(() => { const b = document.getElementById("sml-badge"); return [getComputedStyle(b).fontSize, b.getBoundingClientRect().width > 8]; })()`)).toEqual(["11px", true]); // (the chosen tab shows its name and the number)
        await page.eval(`smlState = { ...smlState, list: [...smlState.list, "piayn-stub/" + "x".repeat(200)] }; smlRender()`);
        await page.until(`document.querySelectorAll("#sml-chips .sml-chip.gone").length === 1`, "the long gone chip drawn");
        await page.eval(`(() => { const q = document.getElementById("sml-q"); q.value = "stub"; q.dispatchEvent(new Event("input")); })()`);
        await page.until(`!document.getElementById("sml-list").hidden && !!${ROW}`, "the rows");
        expect(await page.eval(fits("#st-agent-models .pv-col"))).toEqual([true, true, true, true, true]);
        // touch: the x 44 x 44
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
        await page.until(`matchMedia("(pointer: coarse)").matches`, "touch");
        expect(await page.eval(`[...document.querySelectorAll("#sml-chips .sml-x")].map((x) => { const r = x.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; })`)).toEqual([[44, 44], [44, 44]]);
        // 760 px (a row of named tabs): every name whole (the bar scrolls instead), the badge a pill, no sideways page
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: false });
        await page.send("Emulation.setDeviceMetricsOverride", { width: 760, height: 844, deviceScaleFactor: 1, mobile: false });
        await page.until(`innerWidth === 760 && !matchMedia("(max-width: 599px)").matches`, "760 px");
        await page.eval(`document.getElementById("st-tab-models").click()`);
        await page.until(`!document.getElementById("st-models").hidden`, "the Models tab at 760 px");
        expect(await page.eval(`[[...document.querySelectorAll("#st-tabs [role=tab] span")].filter((s) => s.scrollWidth > s.clientWidth + 1).length, getComputedStyle(document.getElementById("sml-badge")).fontSize, document.documentElement.scrollWidth <= innerWidth]`)).toEqual([0, "11px", true]);
      } finally {
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: false });
        await page.send("Emulation.clearDeviceMetricsOverride", {});
        await page.eval(`(() => { const q = document.getElementById("sml-q"); q.value = ""; smlState = { ...smlState, list: smlState.list.filter((k) => !k.includes("xxxx")) }; smlRender(); })()`);
        expect(await postFromPage(page, "/api/settings/subagent-models", { model: STUB, on: false })).toBe(200); // (none allowed again)
      }
      await page.until(`innerWidth > 899`, "the desktop width again");
      await page.eval(`document.getElementById("st-close").click()`);
      await page.until(`document.getElementById("settings").hidden`, "settings closed");
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
