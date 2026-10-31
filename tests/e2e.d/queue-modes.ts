// Stage 3.8b (D145): the queue bar's Interrupt. Only while the agent works; chosen, it is pressed (red) and the
// composer says so; a message sent with it stops the long answer at once and is answered; then the bar is back on the
// remembered mode (never saved as it). An unused Interrupt goes back when the agent stops. Stage 4.1g (D195): Edit
// takes a queued message (and its file) back into the composer. Stage 4.1l (D199): Ctrl/⌘+Enter sends the other way.
import { expect } from "bun:test";
import { freshSession, postFromPage, submit, tr, type E2EStep } from "../helpers/e2e.ts";

const BTN = (mode: string) => `document.querySelector('#queue-bar [data-mode="${mode}"]')`;
const PRESSED = `[...document.querySelectorAll("#queue-bar .seg-btn")].filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => b.dataset.mode).join()`;

export default [
  {
    name: "queue-modes (Stage 3.8b): Interrupt shows while the agent works, stops the run for one message, then goes back",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      expect(await page.eval<boolean>(`${BTN("interrupt")}.hidden`)).toBe(true);
      await submit(page, "STUB_LONG:3000");
      await page.until(`busy && !${BTN("interrupt")}.hidden`, "Interrupt shows while it works");
      const saved = await page.eval<string | null>(`localStorage.getItem("piayn-busy-mode")`);
      await page.eval(`${BTN("interrupt")}.click()`);
      expect(await page.eval<string>(PRESSED)).toBe("interrupt");
      expect(await page.eval<string>(`document.getElementById("text").placeholder`)).toBe(await tr(page, "composer.busyInterrupt"));
      expect(await page.eval<string | null>(`localStorage.getItem("piayn-busy-mode")`)).toBe(saved); // never remembered
      await submit(page, "never mind");
      await page.until(`!busy && [...document.querySelectorAll("#col .msg-assistant")].some((n) => n.textContent.includes("stub reply: never mind"))`, "the message answered after the stop");
      expect(await page.eval<string>(PRESSED)).toBe(saved === "followUp" ? "followUp" : "steer");
      expect(await page.eval<boolean>(`${BTN("interrupt")}.hidden`)).toBe(true);
      // chosen but unused: back when the agent stops
      await submit(page, "STUB_LONG:3000");
      await page.until(`busy && !${BTN("interrupt")}.hidden`, "working again");
      await page.eval(`${BTN("interrupt")}.click()`);
      expect(await page.eval<string>(PRESSED)).toBe("interrupt");
      expect(await postFromPage(page, `/api/sessions/${sid}/abort`, {})).toBe(200);
      await page.until(`!busy && ${PRESSED} !== "interrupt"`, "an unused Interrupt goes back when idle");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "queue-modes (Stage 3.8c): a queued message's row moves it to Steer and back, Esc closes it, Interrupt asks once more and sends it first",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      await submit(page, "STUB_LONG:3000");
      await page.until(`busy`, "working");
      for (const [text, whenBusy] of [["m1", "followUp"], ["m2", "followUp"]]) {
        expect(await postFromPage(page, `/api/sessions/${sid}/messages`, { text, whenBusy, requestId: `e2e-${sid}-${text}` })).toBe(202);
      }
      const Q = (text: string) => `[...document.querySelectorAll("#col .msg-user.queued")].find((n) => n.querySelector(".bubble") && n.querySelector(".bubble").textContent === ${JSON.stringify(text)})`;
      await page.until(`${Q("m1")} && ${Q("m2")}`, "both queued");
      await page.eval(`${Q("m1")}.querySelector(".q-more").click()`);
      await page.until(`${Q("m1")}.querySelector(".q-actions .q-move")`, "the row opens");
      expect(await page.eval<string>(`${Q("m1")}.querySelector(".q-move").textContent`)).toBe(await tr(page, "queue.toSteer"));
      expect(await page.eval<string>(`${Q("m1")}.querySelector(".q-more").getAttribute("aria-expanded")`)).toBe("true");
      expect(await page.eval<boolean>(`!${Q("m2")}.querySelector(".q-actions")`)).toBe(true); // one row at a time
      await page.eval(`${Q("m1")}.querySelector(".q-move").focus(); ${Q("m1")}.querySelector(".q-move").click()`);
      const steerMeta = await tr(page, "queue.metaSteer");
      await page.until(`${Q("m1")}.querySelector(".q-meta").textContent.includes(${JSON.stringify(steerMeta)}) && ${Q("m1")}.querySelector(".q-move") && ${Q("m1")}.querySelector(".q-move").textContent === PiaynI18n.t("queue.toFollowUp")`, "moved to steer, the row stays with Move to queue");
      expect(await page.eval<boolean>(`document.activeElement === ${Q("m1")}.querySelector(".q-move")`)).toBe(true); // the refill kept the focus
      await page.key("Escape", "Escape", 27);
      await page.until(`!${Q("m1")}.querySelector(".q-actions") && document.activeElement === ${Q("m1")}.querySelector(".q-more")`, "Esc closed the row, focus on its button");
      expect(await page.eval<boolean>(`busy`)).toBe(true); // (that Esc did not count toward Esc-Esc stop)
      // Interrupt on m2: the first tap asks, the second sends it; m1 stays queued behind it
      await page.eval(`${Q("m2")}.querySelector(".q-more").click()`);
      await page.until(`${Q("m2")}.querySelector(".q-int")`, "m2's row");
      await page.eval(`${Q("m2")}.querySelector(".q-int").click()`);
      await page.until(`${Q("m2")}.querySelector(".q-int[data-armed]")`, "Interrupt? armed");
      expect(await page.eval<string>(`${Q("m2")}.querySelector(".q-int").textContent`)).toBe(await tr(page, "queue.interruptConfirm"));
      expect(await page.eval<boolean>(`busy`)).toBe(true); // nothing sent yet
      await page.eval(`${Q("m2")}.querySelector(".q-int").click()`);
      await page.until(`!busy && [...document.querySelectorAll("#col .msg-assistant")].some((n) => n.textContent.includes("stub reply: m1"))`, "m2 then m1 answered", 20_000);
      const users = await page.eval<string[]>(`[...document.querySelectorAll("#col .msg-user:not(.queued) .bubble")].map((b) => b.textContent)`);
      expect(users.slice(-3)).toEqual(["STUB_LONG:3000", "m2", "m1"]);
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "queue-modes (Stage 4.1g): Edit takes a queued message with its file back into the composer, above what is typed",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
      expect(await postFromPage(page, `/api/sessions/${sid}/uploads`, { name: "shot.png", data: PNG })).toBe(201);
      await submit(page, "STUB_LONG:3000");
      await page.until(`busy`, "working");
      expect(await postFromPage(page, `/api/sessions/${sid}/messages`, { text: "fix the title", whenBusy: "followUp", requestId: `e2e-${sid}-edit`, attachments: [{ name: "shot.png", display: "shot.png" }] })).toBe(202);
      const Q = `[...document.querySelectorAll("#col .msg-user.queued")].find((n) => n.querySelector(".bubble") && n.querySelector(".bubble").textContent === "fix the title")`;
      await page.until(Q, "queued");
      await page.eval(`(() => { const x = document.getElementById("text"); x.value = "typed meanwhile"; x.dispatchEvent(new Event("input")); })()`);
      await page.eval(`${Q}.querySelector(".q-more").click()`);
      await page.until(`${Q}.querySelector(".q-actions .q-edit")`, "the row with Edit");
      expect(await page.eval<string>(`${Q}.querySelector(".q-actions").firstElementChild.textContent`)).toBe(await tr(page, "queue.edit")); // first
      await page.eval(`${Q}.querySelector(".q-edit").click()`);
      await page.until(`!(${Q}) && document.getElementById("text").value === "fix the title\\ntyped meanwhile"`, "out of the queue, the words above the typed text");
      const chips = await page.eval<string[]>(`[...document.querySelectorAll("#attachments .att-chip")].map((li) => li.dataset.status + ":" + li.querySelector(".att-name").textContent + ":" + !!li.querySelector("img.att-thumb"))`);
      expect(chips).toEqual(["done:shot.png:true"]);
      expect(await page.eval<number[]>(`(() => { const x = document.getElementById("text"); return [x.selectionStart, x.selectionEnd, document.activeElement === x ? 1 : 0]; })()`)).toEqual([13, 13, 1]);
      expect(await page.eval<boolean>(`document.getElementById("send").disabled`)).toBe(false);
      expect(await postFromPage(page, `/api/sessions/${sid}/abort`, {})).toBe(200);
      await page.until(`!busy`, "stopped");
      // sent again as it is now: the file goes with it
      await page.eval(`document.getElementById("form").requestSubmit()`);
      await page.until(`[...document.querySelectorAll("#col .msg-user:not(.queued)")].some((n) => n.querySelector(".bubble") && n.querySelector(".bubble").textContent === "fix the title\\ntyped meanwhile" && n.querySelector("img"))`, "sent with its file");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "queue-modes (Stage 4.1l): while it works, Ctrl+Enter sends the other way (Steer chosen: queued), the chip stays; Enter as chosen",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      await submit(page, "STUB_LONG:3000");
      await page.until(`busy`, "working");
      await page.eval(`${BTN("steer")}.click()`);
      const key = (text: string, ctrl: boolean) => page.eval(`(() => { const x = document.getElementById("text"); x.value = ${JSON.stringify(text)}; x.dispatchEvent(new Event("input")); x.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: ${ctrl}, bubbles: true, cancelable: true })); })()`);
      const Q = (text: string) => `[...document.querySelectorAll("#col .msg-user.queued")].find((n) => n.querySelector(".bubble") && n.querySelector(".bubble").textContent === ${JSON.stringify(text)})`;
      await key("by chord", true);
      const queued = await tr(page, "queue.metaFollowUp");
      await page.until(`${Q("by chord")} && ${Q("by chord")}.querySelector(".q-meta").textContent.includes(${JSON.stringify(queued)})`, "queued, though Steer is chosen");
      expect(await page.eval<string>(PRESSED)).toBe("steer"); // the chip stays
      await page.until(`document.getElementById("text").value === ""`, "the box emptied");
      await key("by enter", false);
      const steer = await tr(page, "queue.metaSteer");
      await page.until(`${Q("by enter")} && ${Q("by enter")}.querySelector(".q-meta").textContent.includes(${JSON.stringify(steer)})`, "Enter steers as chosen");
      expect(await postFromPage(page, `/api/sessions/${sid}/abort`, {})).toBe(200);
      await page.until(`!busy`, "stopped");
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
