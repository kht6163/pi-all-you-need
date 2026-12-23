// The model chip and the thinking chip beside it (Stage 13.0f, D668; one chip since 9.9c, D466): "Model ⌄" "level ⌄". At
// 1280 px (clicks) and 390 px (taps) the chip, then a level: set, its menu closed, the model menu never open; the menu
// inside the screen, Esc and Back close it. The step answers the model list and the session's
// model in the page (the e2e server's stub has no reasoning models); the catalogue is reloaded after. (Stage 11.7w) The
// "/thinking " list (3.6h, D129: the levels under the model's head, the current one marked, filtered; a model without
// levels names the ones with; Tab fills, Esc closes) is tests/web-page-me.test.ts "thinkingArgs: …" (the rows from the
// page's model state) and tests/web-commands.test.tsx "\"/thinking <level>\": …" (the popup drawn from them).
// Stage 12.9k: on a phone (360, 390, 412 px, touch) the row's six tools (+, the two chips, Plan, the gauge, Send or Stop) stay
// inside it, 44 px tall, no words under 13 px, and "Claude Opus 5.5" and "xhigh" show whole from 390 px (the chip had a 44vw cap);
// at 1280 px the row as before. (Stage 12.9n) measured beside a two-digit gauge (a big stub message: "21%"), 8 px to spare.
import { expect } from "bun:test";
import { freshSession, layers, postFromPage, submit, viewport, type E2EStep } from "../helpers/e2e.ts";

// a held stub answer whose flag never comes: the agent at work (Stop shown) until the step stops it
const HOLD = `STUB_HOLD:/nonexistent/piayn-e2e-thinking-${process.pid}`;
/** The composer's tool row: each shown item's box, the chip's name cut or not, its font, the page's overflow. */
const ROW = `(() => {
  const row = document.querySelector("#form .composer-row"), rb = row.getBoundingClientRect();
  const items = [...row.querySelectorAll("#attach, #model-chip, #think-chip, #plan-chip, #composer-meter, #composer-send button")].filter((n) => n.getClientRects().length);
  const name = document.getElementById("model-chip-text");
  return { items: items.map((n) => { const b = n.getBoundingClientRect(); return [n.id || n.className, Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)]; }),
    out: items.filter((n) => { const b = n.getBoundingClientRect(); return b.left < rb.left - 0.5 || b.right > rb.right + 0.5; }).map((n) => n.id),
    name: name.clientWidth, cut: name.scrollWidth > name.clientWidth, short: name.scrollWidth - name.clientWidth,
    // (Stage 12.9n) the name's room: the row's free space (after the empty push, before the gauge), or minus what it is short
    spare: name.scrollWidth > name.clientWidth ? name.clientWidth - name.scrollWidth
      : document.getElementById("composer-meter").getBoundingClientRect().left - row.querySelector(".row-push").getBoundingClientRect().right - parseFloat(getComputedStyle(row).columnGap),
    pct: document.querySelector("#composer-meter .meter-pct").textContent,
    fonts: [...new Set([name, document.querySelector("#think-chip .tc-text"), document.getElementById("plan-chip")].filter(Boolean).map((n) => parseFloat(getComputedStyle(n).fontSize)))],
    think: document.getElementById("think-chip").getBoundingClientRect().width,
    over: document.scrollingElement.scrollWidth - innerWidth };
})()`;

const ROWS = [
  { provider: "alpha", providerName: "Alpha", id: "deep", name: "Alpha Deep", reasoning: true, thinkingLevels: ["off", "low", "medium", "high"] },
  { provider: "zeta", providerName: "Zeta", id: "flat", name: "Zeta Flat", reasoning: false, thinkingLevels: ["off"] },
];
export default [
  {
    name: "the thinking chip (Stage 13.0f, D668; was the one chip of 9.9c): beside the model chip, at 1280 px and on a phone a press and a level set it, the model menu never open; its menu inside the screen; Esc, Back; none without levels",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      await page.until(`__piayn.current && __piayn.sessionInfo && __piayn.sessionInfo.sid === __piayn.current`, "the session's model state");
      // the page's own answers (window.__e2eModel) for the model list and the session's model: the same at once and from a later request
      const shows = async (provider: string, modelId: string, level: string, text: string, word: string | null) => {
        await page.eval(`(window.__e2eModel = ${JSON.stringify({ model: { provider, modelId }, thinkingLevel: level, modelSet: true, pinned: false })}, __piayn.refreshSessionModel(), true)`);
        await page.until(`document.getElementById("model-chip-text").textContent === ${JSON.stringify(text)} && (document.getElementById("think-chip")?.textContent ?? null) === ${JSON.stringify(word)}`, `the chips: ${text} ${word}`);
      };
      const press = async (sel: string, touch: boolean) => {
        const [x, y] = await page.eval<number[]>(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
        if (touch) { await page.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] }); await page.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); }
        else for (const type of ["mousePressed", "mouseReleased"]) await page.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 });
      };
      const opened = () => page.until(`!document.getElementById("think-menu").hidden && document.activeElement?.getAttribute("aria-checked") === "true" && ${layers(1)}`, "the level menu, its level focused");
      const closed = (what: string) => page.until(`document.getElementById("think-menu").hidden && ${layers(0)}`, what);
      try {
        // (the stub server knows no reasoning model); the model menu watched
        await page.eval(`(() => {
          const real = window.__e2eFetch = window.fetch;
          window.fetch = async (u, o) => {
            const path = String(u.url || u), json = (v) => new Response(JSON.stringify(v), { headers: { "content-type": "application/json" } });
            if (path.endsWith("/api/models")) return json({ models: ${JSON.stringify(ROWS)}, favorites: [] });
            if (!path.endsWith("/model")) return real(u, o);
            if (o?.method === "POST") { const b = JSON.parse(o.body); window.__e2eModel = { ...window.__e2eModel, model: { provider: b.provider, modelId: b.modelId }, thinkingLevel: b.thinkingLevel }; }
            return json(window.__e2eModel);
          };
          window.__e2eMenu = 0;
          window.__e2eWatch = new MutationObserver(() => { if (!document.getElementById("model-menu").hidden) window.__e2eMenu++; });
          window.__e2eWatch.observe(document.getElementById("model-menu"), { attributes: true });
        })()`);
        await page.until(`__piayn.modelsLoading === null`, "no older model list on its way");
        await page.eval(`(__piayn.modelRows = ${JSON.stringify(ROWS)}, __piayn.modelsAt = Date.now(), true)`);
        for (const width of [1280, 390]) {
          const touch = width < 900;
          await viewport(page, { width, height: 844, deviceScaleFactor: 1, mobile: touch });
          await page.send("Emulation.setTouchEmulationEnabled", { enabled: touch, ...(touch ? { maxTouchPoints: 5 } : {}) });
          await shows("alpha", "deep", "medium", "Alpha Deep", "medium");
          expect(await page.eval<any>(`[getComputedStyle(document.getElementById("think-chip")).borderTopWidth, document.querySelectorAll("#think-chip use").length, document.getElementById("think-chip").getBoundingClientRect().left >= document.getElementById("model-chip").getBoundingClientRect().right]`)).toEqual(["0px", 1, true]);
          await press("#think-chip", touch);
          await opened();
          // inside the screen, over the chip, nothing on top of its entries; a phone's 44 px tall
          expect([width, await page.eval<any>(`(() => {
            const m = document.getElementById("think-menu").getBoundingClientRect(), c = document.getElementById("think-chip").getBoundingClientRect(), b = [...document.querySelectorAll("#think-menu button")];
            return [m.left >= 0 && m.top >= 0 && m.right <= innerWidth, m.bottom <= c.top, document.scrollingElement.scrollWidth - innerWidth, b.map((n) => n.textContent),
              b.every((n) => { const r = n.getBoundingClientRect(); return n.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); }), ${touch} ? b.every((n) => n.getBoundingClientRect().height >= 44) : true];
          })()`)]).toEqual([width, [true, true, 0, ["off", "low", "medium", "high"], true, true]]);
          await press('#think-menu [data-level="high"]', touch);
          await page.until(`document.getElementById("think-chip").textContent === "high"`, "high set");
          await closed("the pick closed it");
          expect([width, await page.eval<any>(`[document.activeElement.id, window.__e2eMenu]`)]).toEqual([width, ["think-chip", 0]]); // (not the text field: no keyboard)
          await press("#think-chip", touch);
          await opened();
          await page.key("Escape", "Escape", 27);
          await closed("Esc closed it");
          expect(await page.eval<string>(`document.activeElement.id`)).toBe("think-chip");
          await press("#think-chip", touch);
          await opened();
          await page.eval(`history.back()`);
          await closed("Back closed it");
          // the two menus: one at a time, one layer
          await press("#think-chip", touch);
          await opened();
          await press("#model-chip", touch);
          await page.until(`!document.getElementById("model-menu").hidden && document.getElementById("think-menu").hidden && ${layers(1)}`, "the model menu instead");
          await press("#think-chip", touch);
          await opened();
          expect(await page.eval<boolean>(`document.getElementById("model-menu").hidden`)).toBe(true);
          await page.key("Escape", "Escape", 27);
          await closed("Esc closed it again");
          await page.eval(`window.__e2eMenu = 0`);
        }
        // a model without levels: no thinking chip
        await shows("zeta", "flat", "", "Zeta Flat", null);
      } finally {
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: false });
        await viewport(page, null);
        await page.eval(`(() => { window.__e2eWatch?.disconnect(); if (window.__e2eFetch) window.fetch = window.__e2eFetch; delete window.__e2eFetch; delete window.__e2eModel; delete window.__e2eWatch; delete window.__e2eMenu; __piayn.closeModelMenu && __piayn.closeModelMenu(false); __piayn.modelsAt = 0; __piayn.refreshSessionModel(); })()`);
      }
    },
  },
  {
    name: "the model and thinking chips fit a phone's row (Stage 12.9k, 13.0f): \"Claude Opus 5.5\" and \"xhigh\" uncut at 390 and 412 px, idle and at work; nothing leaves the row; the desktop row as before",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      const rows = [{ provider: "anthropic", providerName: "Anthropic", id: "claude-opus-5-5", name: "Claude Opus 5.5", reasoning: true, thinkingLevels: ["off", "low", "medium", "high", "xhigh"] }];
      const set = `(__piayn.modelRows = ${JSON.stringify(rows)}, __piayn.modelsAt = Date.now(),
        __piayn.sessionInfo = { ...__piayn.sessionInfo, model: { provider: "anthropic", modelId: "claude-opus-5-5" }, thinkingLevel: "xhigh", modelSet: true, pinned: false }, __piayn.renderChip())`;
      const shows = () => page.until(`(${set}, document.getElementById("model-chip-text").textContent === "Claude Opus 5.5" && document.getElementById("think-chip")?.textContent === "xhigh")`, "the chips: Claude Opus 5.5 xhigh");
      try {
        await submit(page, `STUB_BIG:${"lorem ipsum ".repeat(12000)}`);
        await page.until(`!__piayn.busy && document.getElementById("composer-meter")?.hidden === false`, "answered, the row's gauge");
        // the desktop row as before: the chip's cap 300 px (min(300px, 44vw) at 1280 px), 13 px words, 8 px between the tools
        await viewport(page, { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
        await shows();
        const desk = await page.eval<any>(ROW);
        expect([desk.cut, desk.fonts, desk.over, await page.eval(`[getComputedStyle(document.getElementById("model-chip")).maxWidth, getComputedStyle(document.querySelector("#form .composer-row")).columnGap]`)])
          .toEqual([false, [13], 0, ["300px", "8px"]]);
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
        for (const busy of [false, true]) {
          if (busy) { await submit(page, HOLD); await page.until(`__piayn.busy && document.querySelector("#composer-send .stop")`, "at work, Stop"); }
          for (const width of [360, 390, 412]) {
            await viewport(page, { width, height: 844, deviceScaleFactor: 2, mobile: true });
            await shows();
            const m = await page.eval<any>(ROW);
            // nothing leaves the row, the page never scrolls sideways; no text under 13 px, every tool 44 px tall
            expect([width, busy, m.items.map((x: any[]) => x[0]).length, m.out, m.over, Math.min(...m.fonts) >= 13, m.items.every((x: any[]) => x[4] >= 44), m.think >= 44]).toEqual([width, busy, 6, [], 0, true, true, true]);
            // the name uncut at 390 px and wider, with 8 px to spare beside a two-digit gauge (Stage 12.9n: a phone's own font
            // may be wider than headless Chrome's); 360: an ellipsis may show
            expect([width, busy, /^\d\d%$/.test(m.pct)]).toEqual([width, busy, true]);
            if (width >= 390) expect([width, busy, m.cut, m.spare >= 8 ? "8+" : m.spare]).toEqual([width, busy, false, "8+"]);
          }
        }
      } finally {
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: false });
        await viewport(page, null);
        if (await page.eval<boolean>(`!!__piayn.busy`)) { await postFromPage(page, `/api/sessions/${sid}/abort`, {}); await page.until(`!__piayn.busy`, "stopped"); }
        await page.eval(`(() => { __piayn.modelsAt = 0; __piayn.refreshSessionModel(); })()`);
      }
    },
  },
] satisfies E2EStep[];
