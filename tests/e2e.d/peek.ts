// Stage 5.8s (D320): a subagent card's Open previews the child's session over the page (public/app.d/peek.js) instead
// of opening it: the parent's brief and the child's answer in a modal (the page's route unchanged), live while the child
// works (its own aux stream: a held stub answer shows at once and ends when its gate opens), a box that sends the child
// a message as its own composer does; Esc and Back close it (the focus back on Open); a Ctrl+click is the browser's (no
// preview); Tab stays in it; Go to session opens the child with no layer's history entry left behind (one entry over
// the parent's, as the link did); a deleted session's preview says so and takes no message.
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
] satisfies E2EStep[];
