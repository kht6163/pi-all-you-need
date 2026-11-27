// Stage 5.8s (D320): a subagent card's Open previews the child's session over the page (public/app.d/peek.js) instead
// of opening it: the parent's brief and the child's answer in a modal (the page's route unchanged), live while the child
// works (its own aux stream: a held stub answer shows at once and ends when its gate opens), a box that sends the child
// a message as its own composer does; Esc and Back close it (the focus back on Open); a Ctrl+click is the browser's (no
// preview); Tab stays in it; Go to session opens the child with no layer's history entry left behind (one entry over
// the parent's, as the link did); a deleted session's preview says so and takes no message.
// Stage 5.8t (D319): a subagent's report shows its answer as Markdown under its own head (a heading, bold, a code block
// drawn as in an answer), Original shows the text the parent's model got (the head line, the fence) and back, and the
// report's Open previews the child.
// Stage 5.8u (D320): over the subagents board the preview is one layer more: the board stays behind it (inert), Esc,
// Back and the backdrop close the preview only (the focus back on the board's Open), Go to session closes both.
// Stage 5.8v (D321): the area of a session's subagents: none without any; on a wide screen a panel on the right beside
// the chat (not over the composer), folded to a rail by its button and kept so after a reload; on a phone a line above
// the composer that opens the same rows as a sheet from the bottom, a row's preview one layer over it. Stage 5.8w (D318):
// no line on a low screen (a phone's keyboard up).
import { expect } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gate, HOLD_HEAD, HOLD_TEXT } from "../helpers/gate.ts";
import { freshSession, layers, postFromPage, tabStaysIn, tr, type E2EStep } from "../helpers/e2e.ts";

// the courier brings a child's answer to an idle parent after 50 ms (src/subagents.ts gatherMs; the subagents module's too)
export const serverEnv = { PIAYN_SUBAGENT_GATHER_MS: "50" };

const SHOWN = `!document.getElementById("peek").hidden`;
const LOG = `document.getElementById("peek-log").textContent`;

export default [
  {
    name: "peek (Stage 5.8s, D320): a card's Open previews the child over the page, live; its box messages it; Esc and Back close it; Ctrl+click is the browser's; Go to session leaves no layer entry",
    async run(ctx) {
      const { page } = ctx;
      const psid = await freshSession(ctx);
      const tmp = mkdtempSync(join(tmpdir(), "piayn-e2e-peek-"));
      try {
        const body = JSON.stringify({ text: `STUB_TOOL:subagent ${JSON.stringify({ action: "spawn", name: "e2e-peek", message: "hello peek" })}` });
        expect(await page.eval(`fetch("/api/sessions/${psid}/messages", { method: "POST", headers: { "content-type": "application/json" }, body: ${JSON.stringify(body)} }).then((r) => r.status)`)).toBe(202);
        await page.until(`document.querySelector('#col .sa-card[data-status="idle"] .sa-open') && document.querySelector("#col details.sa-report")`, "the spawn card and the report");
        const child = await page.eval<string>(`document.querySelector("#col .sa-card").dataset.sid`);
        const open = `document.querySelector("#col .sa-card .sa-open")`;
        expect(await page.eval(`[${open}.getAttribute("href"), ${open}.dataset.peek, ${open}.title]`)).toEqual([`#${child}`, child, await tr(page, "peek.openTitle")]);
        const at = `navigation.currentEntry.index`;
        const start = await page.eval<number>(at);
        // the plain click: the preview over the parent (the route stays), the brief and the answer, the child's name
        await page.eval(`(() => { const a = ${open}; a.focus(); a.click(); })()`);
        await page.until(`${SHOWN} && ${layers(1)} && document.querySelector("#peek-log .peek-from") && ${LOG}.includes("stub reply: hello peek")`, "the preview with the brief and the answer");
        expect(await page.eval(`[location.hash, document.querySelector("#peek-title .peek-name").textContent, document.querySelector("#peek-log .peek-from .tm-from").textContent, document.getElementById("peek-go").getAttribute("href"), document.getElementById("app").inert]`))
          .toEqual([`#${psid}`, "e2e-peek", await tr(page, "sa.fromParent"), `#${child}`, true]);
        await tabStaysIn(page, "#peek .peek-panel");
        // Esc: closed, the focus back on Open
        await page.eval(`document.getElementById("peek-close").focus()`);
        await page.key("Escape", "Escape", 27);
        await page.until(`!${SHOWN} && ${layers(0)} && document.activeElement === ${open} && !document.getElementById("app").inert`, "closed by Esc, the focus back on Open");
        // a Ctrl+click is the browser's: no preview (the test's own listener stops the new tab after the page's ran)
        expect(await page.eval(`(() => { let seen = null; const stop = (e) => { seen = e.defaultPrevented; e.preventDefault(); }; addEventListener("click", stop); ${open}.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true, button: 0 })); removeEventListener("click", stop); return [seen, !document.getElementById("peek").hidden]; })()`)).toEqual([false, false]);
        // Back closes it
        await page.eval(`${open}.click()`);
        await page.until(`${SHOWN} && ${layers(1)}`, "the preview again");
        await page.eval(`history.back()`);
        await page.until(`!${SHOWN} && ${layers(0)} && location.hash === "#${psid}"`, "closed by Back");
        // live: the box sends the child a held answer; it shows at once, working, and ends when the gate opens
        const g = gate(tmp, "peek-live");
        await page.eval(`${open}.click()`);
        await page.until(`${SHOWN} && ${layers(1)} && ${LOG}.includes("stub reply: hello peek")`, "the preview a third time");
        await page.eval(`(() => { const x = document.getElementById("peek-text"); x.value = ${JSON.stringify(g.hold)}; x.dispatchEvent(new Event("input")); document.getElementById("peek-form").requestSubmit(); })()`);
        // (a live answer shows the start of its head: the stream's masker holds its last words back until more come)
        await page.until(`([...document.querySelectorAll("#peek-log .pip-answer")].at(-1)?.textContent || "").startsWith(${JSON.stringify(HOLD_HEAD.slice(0, 14))}) && document.querySelector("#peek-log .pip-working") && document.getElementById("peek-state").dataset.busy === "1" && !document.getElementById("peek-state").hidden && document.getElementById("peek-text").value === ""`, "the held answer live, working, the box emptied");
        expect(await page.eval(`document.getElementById("peek-text").placeholder`)).toBe(await tr(page, "peek.placeholderBusy", { name: "e2e-peek", mode: await tr(page, "queue.steer") }));
        expect(await page.eval(`[...document.querySelectorAll("#peek-log .pip-user .pip-bubble")].some((b) => b.textContent === ${JSON.stringify(g.hold)})`)).toBe(true);
        g.open();
        await page.until(`${LOG}.includes(${JSON.stringify(HOLD_TEXT)}) && document.getElementById("peek-state").hidden`, "the answer ended live, not working");
        expect(await page.eval(`location.hash`)).toBe(`#${psid}`);
        // Go to session: the child opens; the preview's entry went first, so the child's entry is right over the parent's
        await page.eval(`document.getElementById("peek-go").click()`);
        await page.until(`location.hash === "#${child}" && current === "${child}" && !${SHOWN} && ${layers(0)} && !document.getElementById("sa-parent").hidden`, "the child's session");
        expect(await page.eval(`[${at}, !!(history.state && history.state.piaynLayers)]`)).toEqual([start + 1, false]);
        await page.until(`document.getElementById("col").textContent.includes(${JSON.stringify(HOLD_TEXT)})`, "the child's log has its answer");
        // a deleted session: its preview says so, its box takes nothing
        await page.eval(`history.back()`);
        await page.until(`location.hash === "#${psid}" && current === "${psid}"`, "back in the parent");
        expect(await postFromPage(page, `/api/sessions/${child}/delete`, {})).toBe(200);
        await page.until(`document.querySelector('#col .sa-card[data-status="deleted"]') && !document.querySelector("#col .sa-card .sa-open")`, "the card says deleted");
        await page.eval(`peekOpen("${child}", { label: "e2e-peek" })`);
        await page.until(`${SHOWN} && ${LOG} === ${JSON.stringify(await tr(page, "peek.gone"))} && document.getElementById("peek-text").disabled && document.getElementById("peek-send").disabled`, "the deleted session's preview");
        // (its stream asked and was refused: the page's console may have that 404, which is expected here; nothing else)
        expect(page.errors.filter((x) => !JSON.stringify(x).includes(`/api/sessions/${child}/`))).toEqual([]);
        page.errors.splice(0);
        await page.key("Escape", "Escape", 27);
        await page.until(`!${SHOWN} && ${layers(0)}`, "closed");
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
    },
  },
  {
    name: "peek (Stage 5.8t, D319): a report's answer as Markdown under its head; Original shows the text the model got, and back; its Open previews the child",
    async run(ctx) {
      const { page } = ctx;
      const psid = await freshSession(ctx);
      const brief = "x\n\n## Found\n- **a.txt**\n\n```js\nlet a = 1;\n```";
      const body = JSON.stringify({ text: `STUB_TOOL:subagent ${JSON.stringify({ action: "spawn", name: "e2e-md", message: brief })}` });
      expect(await page.eval(`fetch("/api/sessions/${psid}/messages", { method: "POST", headers: { "content-type": "application/json" }, body: ${JSON.stringify(body)} }).then((r) => r.status)`)).toBe(202);
      const rep = `document.querySelector("#col details.sa-report")`;
      await page.until(`${rep} && ${rep}.querySelector(".sa-part")`, "the report, read into its parts");
      const child = await page.eval<string>(`document.querySelector("#col .sa-card").dataset.sid`);
      await page.eval(`${rep}.querySelector("summary").click()`);
      await page.until(`${rep}.open && ${rep}.querySelector(".sa-part-md h2")`, "the report unfolded, its answer drawn");
      expect(await page.eval(`(() => { const p = ${rep}.querySelector(".sa-part"), md = p.querySelector(".sa-part-md"); return [p.querySelector(".sa-report-who").textContent, p.querySelector(".sa-open").dataset.peek, md.querySelector("h2").textContent, md.querySelector("strong").textContent, !!md.querySelector(".codeblock pre code"), md.textContent.includes("<subagent-answer>"), ${rep}.querySelector(".sa-raw").getAttribute("aria-pressed")]; })()`))
        .toEqual([`e2e-md · ${await tr(page, "sa.reportStatus.answered")}`, child, "Found", "a.txt", true, false, "false"]);
      // Original: the text the parent's model got, its head line and fence; the focus stays on the toggle; again: back
      await page.eval(`${rep}.querySelector(".sa-raw").click()`);
      await page.until(`${rep}.querySelector(".sa-raw").getAttribute("aria-pressed") === "true" && ${rep}.querySelector("pre.sa-report-text")`, "the Original text");
      expect(await page.eval(`(() => { const t = ${rep}.querySelector("pre.sa-report-text").textContent; return [t.startsWith("[subagent e2e-md answered, no reply needed]\\n<subagent-answer>\\nstub reply: x"), t.includes("## Found"), !${rep}.querySelector(".sa-part"), document.activeElement === ${rep}.querySelector(".sa-raw")]; })()`)).toEqual([true, true, true, true]);
      await page.eval(`${rep}.querySelector(".sa-raw").click()`);
      await page.until(`${rep}.querySelector(".sa-raw").getAttribute("aria-pressed") === "false" && ${rep}.querySelector(".sa-part-md h2")`, "formatted again");
      // its Open: the child's preview
      await page.eval(`${rep}.querySelector(".sa-part .sa-open").click()`);
      await page.until(`${SHOWN} && ${layers(1)} && document.querySelector("#peek-title .peek-name").textContent === "e2e-md" && document.querySelector("#peek-log .pip-answer h2")`, "the child's preview, its answer as Markdown");
      await page.key("Escape", "Escape", 27);
      await page.until(`!${SHOWN} && ${layers(0)} && location.hash === "#${psid}"`, "closed");
    },
  },
  {
    name: "peek (Stage 5.8u, D320): over the subagents board one layer more: Esc, Back and the backdrop close the preview only, the board behind it again; Go to session closes both",
    async run(ctx) {
      const { page } = ctx;
      const psid = await freshSession(ctx);
      const body = JSON.stringify({ text: `STUB_TOOL:subagent ${JSON.stringify({ action: "spawn", name: "e2e-over", message: "hi" })}` });
      expect(await page.eval(`fetch("/api/sessions/${psid}/messages", { method: "POST", headers: { "content-type": "application/json" }, body: ${JSON.stringify(body)} }).then((r) => r.status)`)).toBe(202);
      await page.until(`document.querySelector('#col .sa-card[data-status="idle"]') && document.querySelector("#col details.sa-report")`, "the spawn card and the report");
      const child = await page.eval<string>(`document.querySelector("#col .sa-card").dataset.sid`);
      const board = `!document.getElementById("rn-board").hidden`;
      const cell = `document.querySelector('#sb-main .sb-cell[data-id="${child}"]')`;
      const open = `document.querySelector("#sb-detail .sb-open")`;
      await page.eval(`openBoard()`);
      await page.until(`${board} && ${layers(1)} && ${cell}`, "the board with the child");
      await page.eval(`${cell}.click()`);
      await page.until(`${open} && ${open}.dataset.peek === "${child}"`, "the child selected, its Open");
      const over = `${SHOWN} && ${board} && ${layers(2)} && document.getElementById("rn-board").inert && document.getElementById("app").inert && document.getElementById("rn-board").compareDocumentPosition(document.getElementById("peek")) === Node.DOCUMENT_POSITION_FOLLOWING`;
      const under = `!${SHOWN} && ${board} && ${layers(1)} && !document.getElementById("rn-board").inert && document.getElementById("app").inert`;
      // Esc: the preview only; the focus back on the board's Open
      await page.eval(`(() => { const a = ${open}; a.focus(); a.click(); })()`);
      await page.until(`${over} && ${LOG}.includes("stub reply: hi")`, "the preview over the board, the board inert behind it");
      await page.key("Escape", "Escape", 27);
      await page.until(`${under} && document.activeElement === ${open}`, "Esc: the board again, the focus on its Open");
      // Back: the preview only
      await page.eval(`${open}.click()`);
      await page.until(over, "the preview again");
      await page.eval(`history.back()`);
      await page.until(under, "Back: the board again");
      // the backdrop: the preview only
      await page.eval(`${open}.click()`);
      await page.until(over, "the preview a third time");
      await page.eval(`document.getElementById("peek-backdrop").click()`);
      await page.until(under, "the backdrop: the board again");
      // Go to session: both close, the child opens
      await page.eval(`${open}.click()`);
      await page.until(over, "the preview a fourth time");
      await page.eval(`document.getElementById("peek-go").click()`);
      await page.until(`location.hash === "#${child}" && current === "${child}" && !${SHOWN} && !${board} && ${layers(0)} && !document.getElementById("app").inert && !document.getElementById("rn-board").inert`, "Go to session: the child, nothing over it");
    },
  },
  {
    name: "peek (Stage 5.8v, D321): the area: none without subagents; a wide screen's panel beside the chat, folded to a rail and kept after a reload; a phone's line opens it as a sheet, a row's preview over it",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      const psid = await freshSession(ctx);
      const area = `[document.getElementById("lp").hidden, document.getElementById("lp-line").hidden, document.getElementById("app").dataset.lp || ""]`;
      expect(await page.eval(area)).toEqual([true, true, ""]);
      await page.eval(`localStorage.removeItem("piayn.linkedPanel")`);
      const body = JSON.stringify({ text: `STUB_TOOL:subagent ${JSON.stringify({ action: "spawn", name: "e2e-area", message: "hi" })}` });
      expect(await page.eval(`fetch("/api/sessions/${psid}/messages", { method: "POST", headers: { "content-type": "application/json" }, body: ${JSON.stringify(body)} }).then((r) => r.status)`)).toBe(202);
      await page.until(`document.querySelector('#col .sa-card[data-status="idle"]') && document.querySelector("#col details.sa-report") && document.querySelector("#sa-rows .sa-row-link")`, "the card, the report, the area's row");
      // the panel: the last column, beside the chat (the composer left of it, not under it); the line not on a wide screen
      const geo = `(() => { const p = document.getElementById("lp").getBoundingClientRect(), m = document.querySelector(".main").getBoundingClientRect(), f = document.getElementById("form").getBoundingClientRect(); return { right: Math.round(innerWidth - p.right), width: Math.round(p.width), gap: Math.round(p.left - m.right), form: f.width > 200 && f.right <= p.left, line: document.getElementById("lp-line").getClientRects().length }; })()`;
      expect(await page.eval(area)).toEqual([false, false, "open"]);
      expect(await page.eval(geo)).toEqual({ right: 0, width: 280, gap: 0, form: true, line: 0 });
      // (this browser has made no choice: unfolded on a screen this wide, 1280 px; folded below 1200 px)
      expect(await page.eval(`(() => { localStorage.removeItem("piayn.linkedPanel"); return [saFolded(), lpRoomy.matches]; })()`)).toEqual([false, true]);
      // folded: a 44 px rail, this browser's choice (after a reload too); unfolded again
      await page.eval(`document.getElementById("lp-fold").click()`);
      await page.until(`document.getElementById("app").dataset.lp === "closed" && Math.round(document.getElementById("lp").getBoundingClientRect().width) === 44 && document.getElementById("lp-fold").getAttribute("aria-expanded") === "false" && document.activeElement === document.getElementById("lp-fold")`, "folded to its rail");
      expect(await page.eval(`[localStorage.getItem("piayn.linkedPanel"), document.getElementById("lp-body").getClientRects().length]`)).toEqual(["closed", 0]);
      await page.send("Page.reload", {});
      await page.until(`document.readyState === "complete" && current === "${psid}" && document.getElementById("app").dataset.lp === "closed" && document.querySelector("#sa-rows .sa-row-link")`, "folded after a reload");
      await page.eval(`openSubagents()`);
      await page.until(`document.getElementById("app").dataset.lp === "open" && document.activeElement && document.activeElement.classList.contains("sa-row-link") && localStorage.getItem("piayn.linkedPanel") === "open"`, "Subagents unfolds it, its row focused");
      // a phone: no panel; the line above the composer; its sheet from the bottom with the rows; a row's preview over it
      try {
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
        await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
        await page.until(`innerWidth === 390 && document.getElementById("lp-line").getClientRects().length && !document.getElementById("lp").getClientRects().length`, "390 px: the line, no panel");
        expect(await page.eval(`(() => { const l = document.getElementById("lp-line").getBoundingClientRect(), q = document.getElementById("form").getBoundingClientRect(); return [l.bottom <= q.top + 1, Math.round(l.height) >= 44, document.querySelector("#lp-line .lp-line-text").textContent === PiaynLib.subagentGroupText(PiaynLib.subagentGroupCounts(saChildren)), document.scrollingElement.scrollHeight - innerHeight]; })()`)).toEqual([true, true, true, 0]);
        await page.eval(`(() => { const b = document.getElementById("lp-line"); b.focus(); b.click(); })()`);
        await page.until(`!document.getElementById("lp-sheet").hidden && ${layers(1)} && document.getElementById("lp-sheet").contains(document.getElementById("lp-body")) && document.getElementById("lp-line").getAttribute("aria-expanded") === "true" && document.activeElement && document.activeElement.classList.contains("sa-row-link")`, "the sheet with the rows, its row focused");
        expect(await page.eval(`(() => { const p = document.querySelector("#lp-sheet .lp-sheet-panel").getBoundingClientRect(); return [Math.round(innerHeight - p.bottom), p.top > 0]; })()`)).toEqual([0, true]);
        await page.eval(`document.querySelector("#sa-rows .sa-row-link").click()`);
        await page.until(`${SHOWN} && ${layers(2)} && document.getElementById("lp-sheet").inert && !document.getElementById("lp-sheet").hidden`, "the row's preview over the sheet");
        await page.key("Escape", "Escape", 27);
        await page.until(`!${SHOWN} && ${layers(1)} && !document.getElementById("lp-sheet").inert`, "Esc: the sheet again");
        await page.key("Escape", "Escape", 27);
        await page.until(`document.getElementById("lp-sheet").hidden && ${layers(0)} && document.getElementById("lp").contains(document.getElementById("lp-body")) && document.activeElement === document.getElementById("lp-line")`, "Esc: closed, the rows back in the panel, the focus on the line");
        // (Stage 5.8w, D318) a phone's keyboard up (480 px tall or less): no line, the log keeps its room; down: back
        await page.send("Emulation.setDeviceMetricsOverride", { width: 360, height: 320, deviceScaleFactor: 2, mobile: true });
        await page.until(`innerHeight === 320 && !document.getElementById("lp-line").getClientRects().length && !document.getElementById("lp-line").hidden`, "360 x 320: no line");
        await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
        await page.until(`innerHeight === 844 && document.getElementById("lp-line").getClientRects().length`, "390 x 844: the line again");
      } finally {
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: false });
        await page.send("Emulation.clearDeviceMetricsOverride", {});
      }
      await page.until(`innerWidth > 899 && document.getElementById("lp").getClientRects().length`, "the desktop size, the panel again");
    },
  },
] satisfies E2EStep[];
