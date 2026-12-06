// Stage 3.8b (D145): the queue bar's Interrupt. Only while the agent works; chosen, it is pressed (red) and the
// composer says so; a message sent with it stops the long answer at once and is answered; then the bar is back on the
// remembered mode (never saved as it). An unused Interrupt goes back when the agent stops. Stage 4.1g (D195): Edit
// takes a queued message (and its file) back into the composer. Stage 4.1l (D199): Ctrl/⌘+Shift+Enter (4.8j) sends the other
// way. Stage 4.8j (D245): Enter is a new line, Ctrl+Enter sends; on a touch screen only the button sends. Stage 4.9r: a
// submit while the message before is still on its way is not sent and says so (the POST held with holdRequests).
import { expect } from "bun:test";
import { holdRequests } from "../helpers/browser.ts";
import { freshSession, postFromPage, setValue, submit, tr, viewport, type E2ECtx, type E2EStep } from "../helpers/e2e.ts";

// a real Enter key press (CDP modifiers: Ctrl 2, Meta 4, Shift 8); `text` "\\r" is what a plain Enter types
const CTRL = 2, META = 4, SHIFT = 8;
const press = async (page: E2ECtx["page"], modifiers: number, text?: string) => {
  for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, modifiers, ...(type === "keyDown" && text !== undefined ? { text } : {}) });
};
// (Stage 4.9r) working, and the page's own send answered: until then (sending) the next submit is not sent. The
// session's busy event can come before the POST's answer (the server is busy as the run starts).
const WORKING = "__piayn.busy && !__piayn.sending";
const PLACEHOLDER = `document.getElementById("text").placeholder`;
const MODE = `localStorage.getItem("piayn-busy-mode")`;

export default [
  {
    name: "queue-modes (Stage 3.8b; 9.9c: no bar button, page.setBusyMode): the one-use Interrupt stops the run for one message, then goes back; the composer says so; never remembered",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      expect(await page.eval<number>(`document.querySelectorAll("#queue-bar [data-mode]").length`)).toBe(0); // (Q5: Settings > General's row)
      await submit(page, "STUB_LONG:3000@400");
      await page.until(WORKING, "working");
      const saved = await page.eval<string | null>(`localStorage.getItem("piayn-busy-mode")`);
      const interrupt = await tr(page, "composer.busyInterrupt");
      await page.eval(`__piayn.setBusyMode("interrupt")`);
      expect(await page.eval<string>(PLACEHOLDER)).toBe(interrupt);
      expect(await page.eval<string | null>(`localStorage.getItem("piayn-busy-mode")`)).toBe(saved); // never remembered
      await submit(page, "never mind");
      await page.until(`!__piayn.busy && [...document.querySelectorAll("#col .msg-assistant")].some((n) => n.textContent.includes("stub reply: never mind"))`, "the message answered after the stop");
      // chosen but unused: back when the agent stops
      await submit(page, "STUB_LONG:3000@400");
      await page.until(WORKING, "working again");
      expect(await page.eval<string>(PLACEHOLDER)).not.toBe(interrupt); // (used once: gone)
      await page.eval(`__piayn.setBusyMode("interrupt")`);
      expect(await page.eval<string>(PLACEHOLDER)).toBe(interrupt);
      expect(await postFromPage(page, `/api/sessions/${sid}/abort`, {})).toBe(200);
      await page.until(`!__piayn.busy`, "stopped");
      await submit(page, "STUB_LONG:3000@400");
      await page.until(`${WORKING} && ${PLACEHOLDER} !== ${JSON.stringify(interrupt)}`, "an unused Interrupt went back when idle");
      expect(await postFromPage(page, `/api/sessions/${sid}/abort`, {})).toBe(200);
      await page.until(`!__piayn.busy`, "stopped again");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "queue-modes (Stage 3.8c): a queued message's row moves it to Steer and back, Esc closes it, Interrupt asks once more and sends it first",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      await submit(page, "STUB_LONG:3000@400");
      await page.until(WORKING, "working");
      for (const [text, whenBusy] of [["m1", "followUp"], ["m2", "followUp"]]) {
        expect(await postFromPage(page, `/api/sessions/${sid}/messages`, { text, whenBusy, requestId: `e2e-${sid}-${text}` })).toBe(202);
      }
      const Q = (text: string) => `[...document.querySelectorAll("#col .msg-user.queued")].find((n) => n.querySelector(".bubble") && n.querySelector(".bubble").textContent === ${JSON.stringify(text)})`;
      await page.until(`${Q("m1")} && ${Q("m2")}`, "both queued");
      // (Stage 9.9c, D466) and chips in the composer, above the box: their mode, their words
      await page.until(`document.querySelectorAll("#form #queue-chips .q-chip").length === 2`, "two chips in the composer");
      expect(await page.eval<string[]>(`[...document.querySelectorAll("#queue-chips .q-chip")].map((c) => c.querySelector(".q-mode").textContent + "|" + c.querySelector(".q-text").textContent)`)).toEqual([`${await tr(page, "queue.after")}|m1`, `${await tr(page, "queue.after")}|m2`]);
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
      expect(await page.eval<boolean>(`__piayn.busy`)).toBe(true); // (that Esc did not count toward Esc-Esc stop)
      // Interrupt on m2: the first tap asks, the second sends it; m1 stays queued behind it
      await page.eval(`${Q("m2")}.querySelector(".q-more").click()`);
      await page.until(`${Q("m2")}.querySelector(".q-int")`, "m2's row");
      await page.eval(`${Q("m2")}.querySelector(".q-int").click()`);
      await page.until(`${Q("m2")}.querySelector(".q-int[data-armed]")`, "Interrupt? armed");
      expect(await page.eval<string>(`${Q("m2")}.querySelector(".q-int").textContent`)).toBe(await tr(page, "queue.interruptConfirm"));
      expect(await page.eval<boolean>(`__piayn.busy`)).toBe(true); // nothing sent yet
      await page.eval(`${Q("m2")}.querySelector(".q-int").click()`);
      await page.until(`!__piayn.busy && [...document.querySelectorAll("#col .msg-assistant")].some((n) => n.textContent.includes("stub reply: m1"))`, "m2 then m1 answered", 20_000);
      const users = await page.eval<string[]>(`[...document.querySelectorAll("#col .msg-user:not(.queued) .bubble")].map((b) => b.textContent)`);
      expect(users.slice(-3)).toEqual(["STUB_LONG:3000@400", "m2", "m1"]);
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
      await submit(page, "STUB_LONG:3000@400");
      await page.until(WORKING, "working");
      expect(await postFromPage(page, `/api/sessions/${sid}/messages`, { text: "fix the title", whenBusy: "followUp", requestId: `e2e-${sid}-edit`, attachments: [{ name: "shot.png", display: "shot.png" }] })).toBe(202);
      const Q = `[...document.querySelectorAll("#col .msg-user.queued")].find((n) => n.querySelector(".bubble") && n.querySelector(".bubble").textContent === "fix the title")`;
      await page.until(Q, "queued");
      await page.eval(setValue("#text", "typed meanwhile"));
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
      await page.until(`!__piayn.busy`, "stopped");
      // sent again as it is now: the file goes with it
      await page.eval(`document.getElementById("form").requestSubmit()`);
      await page.until(`[...document.querySelectorAll("#col .msg-user:not(.queued)")].some((n) => n.querySelector(".bubble") && n.querySelector(".bubble").textContent === "fix the title\\ntyped meanwhile" && n.querySelector("img"))`, "sent with its file");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "queue-modes (Stage 4.1l, 4.8j): while it works, Ctrl+Shift+Enter sends the other way (Steer chosen: queued), the chip stays; Ctrl+Enter as chosen",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      await submit(page, "STUB_LONG:3000@400");
      await page.until(WORKING, "working");
      await page.eval(`__piayn.setBusyMode("steer")`); // (Settings > General's row since Stage 9.9c)
      const key = async (text: string, modifiers: number) => {
        await page.eval(`(() => { ${setValue("#text", text)}; document.getElementById("text").focus(); })()`);
        await press(page, modifiers);
      };
      const Q = (text: string) => `[...document.querySelectorAll("#col .msg-user.queued")].find((n) => n.querySelector(".bubble") && n.querySelector(".bubble").textContent === ${JSON.stringify(text)})`;
      await key("by chord", CTRL | SHIFT);
      const queued = await tr(page, "queue.metaFollowUp");
      await page.until(`${Q("by chord")} && ${Q("by chord")}.querySelector(".q-meta").textContent.includes(${JSON.stringify(queued)})`, "queued, though Steer is chosen");
      expect(await page.eval<string>(MODE)).toBe("steer"); // the chosen mode stays
      await page.until(`document.getElementById("text").value === ""`, "the box emptied");
      await key("by send", CTRL);
      const steer = await tr(page, "queue.metaSteer");
      await page.until(`${Q("by send")} && ${Q("by send")}.querySelector(".q-meta").textContent.includes(${JSON.stringify(steer)})`, "Ctrl+Enter steers as chosen");
      expect(await postFromPage(page, `/api/sessions/${sid}/abort`, {})).toBe(200);
      await page.until(`!__piayn.busy`, "stopped");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "queue-modes (Stage 4.9r): a send while the one before is still on its way is not sent and says so until that one is gone",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      const hold = await holdRequests(page, `*/api/sessions/${sid}/messages*`);
      try {
        await submit(page, "held one");
        await hold.paused();
        expect(await page.eval<boolean>(`__piayn.sending && document.getElementById("notice").hidden`)).toBe(true);
        await page.eval(`document.getElementById("form").requestSubmit()`); // (Ctrl+Enter again on the held text)
        await page.until(`!document.getElementById("notice").hidden && document.getElementById("notice").textContent === PiaynI18n.t("send.stillSending")`, "it says the one before is still being sent");
        expect(await page.eval<string>(`document.getElementById("text").value`)).toBe("held one");
        expect(hold.ids.length).toBe(1); // not sent a second time
      } finally { await hold.release(); }
      await page.until(`!__piayn.busy && !__piayn.sending && [...document.querySelectorAll("#col .msg-assistant")].some((n) => n.textContent.includes("stub reply: held one"))`, "the first one answered");
      expect(await page.eval<string[]>(`[...document.querySelectorAll("#col .msg-user:not(.queued) .bubble")].map((b) => b.textContent)`)).toEqual(["held one"]);
      expect(await page.eval<string>(`document.getElementById("text").value`)).toBe("");
      expect(await page.eval<boolean>(`document.getElementById("notice").hidden`)).toBe(true); // it was the same text: nothing to send again
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "queue-modes (Stage 4.8j): Enter is a new line and never sends, Ctrl+Enter sends (⌘+Enter does nothing off a Mac); on a touch screen only the button sends",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      const users = `document.querySelectorAll("#col .msg-user").length`;
      const bubble = (text: string) => `[...document.querySelectorAll("#col .msg-user .bubble")].some((n) => n.textContent === ${JSON.stringify(text)})`;
      const answered = (text: string) => `!__piayn.busy && [...document.querySelectorAll("#col .msg-assistant")].some((n) => n.textContent.includes(${JSON.stringify(text)}))`;
      const type = (text: string) => page.send("Input.insertText", { text });
      await page.eval(`(() => { ${setValue("#text", "")}; document.getElementById("text").focus(); })()`);
      await type("line one");
      await press(page, 0, "\r"); // a real Enter: the textarea's own new line
      await press(page, SHIFT, "\r");
      await press(page, META); // not this platform's modifier
      await type("line two");
      expect(await page.eval<string>(`document.getElementById("text").value`)).toBe("line one\n\nline two");
      expect(await page.eval<number>(users)).toBe(0);
      await press(page, CTRL);
      await page.until(`${bubble("line one\n\nline two")} && ${users} === 1 && document.getElementById("text").value === ""`, "Ctrl+Enter sent the lines as one message");
      await page.until(answered("stub reply: line one"), "answered");
      try {
        await viewport(page, { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
        await page.until(`matchMedia("(pointer: coarse)").matches`, "a touch screen");
        expect(await page.eval<string | null>(`document.getElementById("text").getAttribute("enterkeyhint")`)).toBe("enter");
        await page.eval(`document.getElementById("text").focus()`);
        await type("touch one");
        await press(page, 0, "\r");
        await press(page, CTRL); // a hardware keyboard's chord: nothing either
        await press(page, CTRL | SHIFT);
        await type("touch two");
        expect(await page.eval<string>(`document.getElementById("text").value`)).toBe("touch one\ntouch two");
        expect(await page.eval<number>(users)).toBe(1);
        await page.eval(`document.getElementById("send").click()`);
        await page.until(`${bubble("touch one\ntouch two")} && ${users} === 2`, "the button sent it");
        await page.until(answered("stub reply: touch one"), "answered on touch");
      } finally {
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: false });
        await viewport(page, null);
      }
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
