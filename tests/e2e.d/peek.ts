// Stage 5.8s (D320): a subagent card's Open previews the child's session over the page (public/app.d/peek.js) instead
// of opening it (Stage 11.3j, D574: drawn as the main log draws it — thinking, tool calls; the child's context use in its
// head): the parent's brief and the child's answer in a modal (the page's route unchanged), live while the child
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
import { freshSession, laterSession, layers, postFromPage, setValue, tabStaysIn, tr, viewport, type E2EStep } from "../helpers/e2e.ts";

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
        await page.until(`${SHOWN} && ${layers(1)} && document.querySelector("#peek-log .sa-msg") && ${LOG}.includes("stub reply: hello peek")`, "the preview with the brief and the answer");
        expect(await page.eval(`[location.hash, document.querySelector("#peek-title .peek-name").textContent, document.querySelector("#peek-log .sa-msg .tm-from").textContent, document.getElementById("peek-go").getAttribute("href"), document.getElementById("app").inert]`))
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
        await page.eval(`(() => { ${setValue("#peek-text", g.hold)}; document.getElementById("peek-form").requestSubmit(); })()`);
        // (a live answer shows the start of its head: the stream's masker holds its last words back until more come)
        await page.until(`([...document.querySelectorAll("#peek-log .msg-assistant")].at(-1)?.textContent || "").startsWith(${JSON.stringify(HOLD_HEAD.slice(0, 14))}) && document.querySelector("#peek-log .thinking.live") && document.getElementById("peek-state").dataset.busy === "1" && !document.getElementById("peek-state").hidden && document.getElementById("peek-text").value === ""`, "the held answer live, working, the box emptied");
        expect(await page.eval(`document.getElementById("peek-text").placeholder`)).toBe(await tr(page, "peek.placeholderBusy", { name: "e2e-peek", mode: await tr(page, "queue.steer") }));
        expect(await page.eval(`[...document.querySelectorAll("#peek-log .msg-user .bubble")].some((b) => b.textContent === ${JSON.stringify(g.hold)})`)).toBe(true);
        g.open();
        await page.until(`${LOG}.includes(${JSON.stringify(HOLD_TEXT)}) && document.getElementById("peek-state").hidden`, "the answer ended live, not working");
        // (Stage 11.3j, D574) drawn as the main log draws it: the child's thinking and its tool call (a Trace row), not one
        // short line; the head has the child's context use (the main meter's ring and %)
        await page.eval(`(() => { ${setValue("#peek-text", "STUB_THINK_PLAIN")}; document.getElementById("peek-form").requestSubmit(); })()`);
        await page.until(`document.querySelector("#peek-log .reasoning") && document.querySelector('#peek-log .tool.tr[data-status="done"] .target') && ${LOG}.includes("thinking=") && document.getElementById("peek-state").hidden`, "the child's thinking and its tool call");
        expect(await page.eval(`[document.querySelector("#peek-log .tool.tr .target").textContent, /^(<1|\\d+)%$/.test(document.querySelector("#peek-meter .meter-pct").textContent), !!document.querySelector("#peek-meter [id]"), !document.querySelector("#peek-log .msg-edit, #peek-log .ans-fork")]`))
          .toEqual(["echo think-ok", true, false, true]);
        expect(await page.eval(`location.hash`)).toBe(`#${psid}`);
        // Go to session: the child opens; the preview's entry went first, so the child's entry is right over the parent's
        await page.eval(`document.getElementById("peek-go").click()`);
        await page.until(`location.hash === "#${child}" && __piayn.current === "${child}" && !${SHOWN} && ${layers(0)} && !document.getElementById("sa-parent").hidden`, "the child's session");
        expect(await page.eval(`[${at}, !!(history.state && history.state.piaynLayers)]`)).toEqual([start + 1, false]);
        await page.until(`document.getElementById("col").textContent.includes(${JSON.stringify(HOLD_TEXT)})`, "the child's log has its answer");
        // a deleted session: its preview says so, its box takes nothing
        await page.eval(`history.back()`);
        await page.until(`location.hash === "#${psid}" && __piayn.current === "${psid}"`, "back in the parent");
        expect(await postFromPage(page, `/api/sessions/${child}/delete`, {})).toBe(200);
        await page.until(`document.querySelector('#col .sa-card[data-status="deleted"]') && !document.querySelector("#col .sa-card .sa-open")`, "the card says deleted");
        await page.eval(`__piayn.peekOpen("${child}", { label: "e2e-peek" })`);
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
      const psid = await laterSession(ctx);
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
      await page.until(`${SHOWN} && ${layers(1)} && document.querySelector("#peek-title .peek-name").textContent === "e2e-md" && document.querySelector("#peek-log .msg-assistant h2")`, "the child's preview, its answer as Markdown");
      await page.key("Escape", "Escape", 27);
      await page.until(`!${SHOWN} && ${layers(0)} && location.hash === "#${psid}"`, "closed");
    },
  },
  {
    name: "peek (Stage 5.8u, D320): over the subagents board one layer more: Esc, Back and the backdrop close the preview only, the board behind it again; Go to session closes both",
    async run(ctx) {
      const { page } = ctx;
      const psid = await laterSession(ctx);
      const body = JSON.stringify({ text: `STUB_TOOL:subagent ${JSON.stringify({ action: "spawn", name: "e2e-over", message: "hi" })}` });
      expect(await page.eval(`fetch("/api/sessions/${psid}/messages", { method: "POST", headers: { "content-type": "application/json" }, body: ${JSON.stringify(body)} }).then((r) => r.status)`)).toBe(202);
      await page.until(`document.querySelector('#col .sa-card[data-status="idle"]') && document.querySelector("#col details.sa-report")`, "the spawn card and the report");
      const child = await page.eval<string>(`document.querySelector("#col .sa-card").dataset.sid`);
      const board = `!document.getElementById("rn-board").hidden`;
      const cell = `document.querySelector('#sb-main .sb-cell[data-id="${child}"]')`;
      const open = `document.querySelector("#sb-detail .sb-open")`;
      await page.eval(`__piayn.openBoard()`);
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
      await page.until(`location.hash === "#${child}" && __piayn.current === "${child}" && !${SHOWN} && !${board} && ${layers(0)} && !document.getElementById("app").inert && !document.getElementById("rn-board").inert`, "Go to session: the child, nothing over it");
    },
  },
  {
    name: "peek (Stage 5.8v, D321; Stage 10.0d, D471, F26; Stage 10.4m, D502): the agents: none without subagents; a wide screen's overview group (the third column gives way to it), a row's preview a modal in the middle; the overview closed: the third column's row, its preview in the middle too; a phone's Subagents opens the sheet, a row's preview over it",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      const psid = await laterSession(ctx);
      const none = `[document.getElementById("lp").hidden, document.getElementById("lp-line").hidden, !!document.getElementById("ov-agents"), document.getElementById("app").dataset.lp || ""]`;
      expect(await page.eval(none)).toEqual([true, true, false, ""]);
      /** (Stage 10.4m) The preview's box in the middle of the screen (both ways, a pixel's rounding). */
      const middle = `(() => { const p = document.querySelector("#peek .peek-panel").getBoundingClientRect(); return [Math.abs((p.left + p.right) / 2 - innerWidth / 2) <= 1, Math.abs((p.top + p.bottom) / 2 - innerHeight / 2) <= 1]; })()`;
      const body = JSON.stringify({ text: `STUB_TOOL:subagent ${JSON.stringify({ action: "spawn", name: "e2e-area", message: "hi" })}` });
      expect(await page.eval(`fetch("/api/sessions/${psid}/messages", { method: "POST", headers: { "content-type": "application/json" }, body: ${JSON.stringify(body)} }).then((r) => r.status)`)).toBe(202);
      await page.until(`document.querySelector('#col .sa-card[data-status="idle"]') && document.querySelector("#col details.sa-report")`, "the card, the report");
      // a wide screen: Subagents opens the overview (beside the chat: the composer left of it) on its group, the row focused
      await page.eval(`__piayn.openSubagents()`);
      await page.until(`document.querySelector("#ov-agents #sa-rows .sa-row-link") && document.activeElement && document.activeElement.classList.contains("sa-row-link") && ${layers(0)}`, "the overview's group, its row focused");
      // (Stage 10.4m) the third column gives way to the open right panel: no column, no rows of its own (one #sa-rows)
      expect(await page.eval(`(() => { const a = document.getElementById("aside").getBoundingClientRect(), f = document.getElementById("form").getBoundingClientRect(); return [f.width > 200 && f.right <= a.left, !!document.getElementById("app").dataset.lp, getComputedStyle(document.getElementById("lp")).display, document.querySelectorAll("#sa-rows").length]; })()`)).toEqual([true, true, "none", 1]);
      // a row's preview: a modal in the middle (Stage 10.4m, D502), one layer
      await page.eval(`document.querySelector("#sa-rows .sa-row-link").click()`);
      await page.until(`${SHOWN} && ${layers(1)}`, "the row's preview");
      expect(await page.eval(middle)).toEqual([true, true]);
      await page.key("Escape", "Escape", 27);
      await page.until(`!${SHOWN} && ${layers(0)}`, "Esc: the preview closed");
      await page.eval(`document.querySelector("#aside .ph-close").click()`);
      // (Stage 10.4m) the overview closed: the third column on the right with the row; its preview in the middle too
      await page.eval(`localStorage.removeItem("piayn.linkedPanel")`);
      await page.until(`document.getElementById("aside").hidden && getComputedStyle(document.getElementById("lp")).display === "flex" && document.querySelector("#lp #sa-rows .sa-row-link")`, "the third column with the row");
      expect(await page.eval(`(() => { const l = document.getElementById("lp").getBoundingClientRect(), f = document.getElementById("form").getBoundingClientRect(); return [Math.round(innerWidth - l.right) <= 8, f.right <= l.left, document.getElementById("bg-pill")]; })()`)).toEqual([true, true, null]);
      await page.eval(`document.querySelector("#lp #sa-rows .sa-row-link").click()`);
      await page.until(`${SHOWN} && ${layers(1)}`, "the column row's preview");
      expect(await page.eval(middle)).toEqual([true, true]);
      await page.key("Escape", "Escape", 27);
      await page.until(`!${SHOWN} && ${layers(0)}`, "Esc: closed again");
      // a phone: Subagents opens the sheet from the bottom with the rows; a row's preview over it
      try {
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
        await viewport(page, { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
        await page.until(`innerWidth === 390`, "390 px");
        await page.eval(`__piayn.openSubagents()`);
        await page.until(`!document.getElementById("lp-sheet").hidden && ${layers(1)} && document.getElementById("lp-sheet").contains(document.getElementById("lp-body")) && document.activeElement && document.activeElement.classList.contains("sa-row-link")`, "the sheet with the rows, its row focused");
        expect(await page.eval(`(() => { const p = document.querySelector("#lp-sheet .lp-sheet-panel").getBoundingClientRect(); return [Math.round(innerHeight - p.bottom), p.top > 0]; })()`)).toEqual([0, true]);
        await page.eval(`document.querySelector("#sa-rows .sa-row-link").click()`);
        await page.until(`${SHOWN} && ${layers(2)} && document.getElementById("lp-sheet").inert && !document.getElementById("lp-sheet").hidden`, "the row's preview over the sheet");
        await page.key("Escape", "Escape", 27);
        await page.until(`!${SHOWN} && ${layers(1)} && !document.getElementById("lp-sheet").inert`, "Esc: the sheet again");
        await page.key("Escape", "Escape", 27);
        await page.until(`document.getElementById("lp-sheet").hidden && ${layers(0)}`, "Esc: closed");
        // (Stage 11.2e) a tap on the line's words (not its padding) opens the sheet, again and again (was: the line's
        // onClick ran only for a press on the button itself, its words a part's portal beside it in React's tree)
        for (let i = 0; i < 3; i++) {
          const at = await page.eval<number[]>(`(() => { const b = document.querySelector("#lp-line .lp-line-text").getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; })()`);
          expect(await page.eval(`document.elementFromPoint(${at[0]}, ${at[1]}).className`)).toBe("lp-line-text");
          await page.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: at[0], y: at[1] }] });
          await page.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
          await page.until(`!document.getElementById("lp-sheet").hidden && ${layers(1)}`, `the line's words tapped (${i + 1}): the sheet`);
          await page.eval(`document.getElementById("lp-sheet-backdrop").click()`);
          await page.until(`document.getElementById("lp-sheet").hidden && ${layers(0)}`, `the backdrop (${i + 1}): closed`);
        }
      } finally {
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: false });
        await viewport(page, null);
      }
      await page.until(`innerWidth > 899`, "the desktop size");
    },
  },
] satisfies E2EStep[];
