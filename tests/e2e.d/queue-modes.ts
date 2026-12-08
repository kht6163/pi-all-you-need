// Stage 3.8b (D145): the queue bar's Interrupt. Only while the agent works; chosen, it is pressed (red) and the
// composer says so; a message sent with it stops the long answer at once and is answered; then the bar is back on the
// remembered mode (never saved as it). An unused Interrupt goes back when the agent stops. Stage 4.1g (D195): Edit
// takes a queued message (and its file) back into the composer. Stage 4.1l (D199): Ctrl/⌘+Shift+Enter (4.8j) sends the other
// way. Stage 4.8j (D245): Enter is a new line, Ctrl+Enter sends; on a touch screen only the button sends. Stage 4.9r: a
// submit while the message before is still on its way is not sent and says so (the POST held with holdRequests).
import { expect } from "bun:test";
import { holdRequests } from "../helpers/browser.ts";
import { freshSession, MOD, OTHER_MOD, postFromPage, setValue, submit, tr, viewport, type E2ECtx, type E2EStep } from "../helpers/e2e.ts";

// a real Enter key press (CDP modifiers: Ctrl 2, Meta 4, Shift 8); `text` "\\r" is what a plain Enter types. (Stage
// 10.6n) The chords use the platform's modifier, MOD (⌘ on a Mac, Ctrl elsewhere: "Ctrl" in the step names below);
// OTHER_MOD is the one that never sends here
const SHIFT = 8;
const press = async (page: E2ECtx["page"], modifiers: number, text?: string) => {
  for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, modifiers, ...(type === "keyDown" && text !== undefined ? { text } : {}) });
};
// (Stage 4.9r) working, and the page's own send answered: until then (sending) the next submit is not sent. The
// session's busy event can come before the POST's answer (the server is busy as the run starts).
const WORKING = "__piayn.busy && !__piayn.sending";
const PLACEHOLDER = `document.getElementById("text").placeholder`;
const MODE = `localStorage.getItem("piayn-busy-mode")`;
// (Stage 9.9q) a queued message is its chip in the composer only (the log draws no bubble for it): the chip with these words
const CHIP = (text: string) => `[...document.querySelectorAll("#queue-chips .q-chip")].find((c) => c.querySelector(".q-text").textContent === ${JSON.stringify(text)})`;
const OPT = (text: string, to: string) => `${CHIP(text)}.querySelector('.q-menu [data-to="${to}"]')`;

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
    name: "queue-modes (Stage 3.8c; 9.9q: its chip's menu, no bubble in the log): a queued message moves to Steer, Esc closes the menu, Interrupt asks once more and sends it first",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      await submit(page, "STUB_LONG:3000@400");
      await page.until(WORKING, "working");
      for (const [text, whenBusy] of [["m1", "followUp"], ["m2", "followUp"]]) {
        expect(await postFromPage(page, `/api/sessions/${sid}/messages`, { text, whenBusy, requestId: `e2e-${sid}-${text}` })).toBe(202);
      }
      // (Stage 9.9c, D466; 9.9q) chips in the composer, above the box: their mode, their words; once — no bubble in the log
      await page.until(`${CHIP("m1")} && ${CHIP("m2")} && document.querySelectorAll("#form #queue-chips .q-chip").length === 2`, "two chips in the composer");
      expect(await page.eval<string[]>(`[...document.querySelectorAll("#queue-chips .q-chip")].map((c) => c.querySelector(".q-mode").textContent + "|" + c.querySelector(".q-text").textContent)`)).toEqual([`${await tr(page, "queue.after")}|m1`, `${await tr(page, "queue.after")}|m2`]);
      expect(await page.eval<number>(`document.querySelectorAll("#col .msg-user.queued").length + [...document.querySelectorAll("#col .msg-user .bubble")].filter((b) => /^m[12]$/.test(b.textContent)).length`)).toBe(0);
      // (Stage 10.1r, review R100 fix 4) the count and Cancel all are in the composer's glass, over no log words (they were
      // above it, bare, over the log's last message's actions): the log at its end, its last item ends above them
      await page.eval(`(() => { const l = document.getElementById("log"); l.scrollTop = l.scrollHeight; })()`);
      await page.until(`(() => { const r = document.getElementById("queue-row"), f = document.getElementById("form").getBoundingClientRect(), b = r.getBoundingClientRect();
        const last = [...document.querySelectorAll("#col > [data-key]")].at(-1).getBoundingClientRect();
        return !r.hidden && !!r.closest("#form") && b.top >= f.top && b.bottom <= f.bottom && last.bottom <= b.top; })()`, "the queue's row in the composer, under the log's end");
      await page.eval(`${CHIP("m1")}.querySelector(".q-mode").click()`);
      await page.until(`${OPT("m1", "steer")} && document.activeElement === ${OPT("m1", "followUp")}`, "the menu opens on its mode");
      expect(await page.eval<string>(`${CHIP("m1")}.querySelector(".q-mode").getAttribute("aria-expanded")`)).toBe("true");
      expect(await page.eval<boolean>(`!${CHIP("m2")}.querySelector(".q-menu")`)).toBe(true);
      await page.eval(`${OPT("m1", "steer")}.click()`);
      await page.until(`${CHIP("m1")}.querySelector(".q-mode").textContent === PiaynI18n.t("queue.now") && !${CHIP("m1")}.querySelector(".q-menu") && document.activeElement === ${CHIP("m1")}.querySelector(".q-mode")`, "moved to steer, the menu closed on its button");
      await page.eval(`${CHIP("m1")}.querySelector(".q-mode").click()`);
      await page.until(`document.activeElement === ${OPT("m1", "steer")}`, "the menu again, on Now");
      await page.key("Escape", "Escape", 27);
      await page.until(`!${CHIP("m1")}.querySelector(".q-menu") && document.activeElement === ${CHIP("m1")}.querySelector(".q-mode")`, "Esc closed the menu, focus on its button");
      expect(await page.eval<boolean>(`__piayn.busy`)).toBe(true); // (that Esc did not count toward Esc-Esc stop)
      // Interrupt on m2: the first tap asks, the second sends it; m1 stays queued behind it
      await page.eval(`${CHIP("m2")}.querySelector(".q-mode").click()`);
      await page.until(OPT("m2", "interrupt"), "m2's menu");
      await page.eval(`${OPT("m2", "interrupt")}.click()`);
      await page.until(`${OPT("m2", "interrupt")}.dataset.armed`, "Interrupt? armed");
      expect(await page.eval<string>(`${OPT("m2", "interrupt")}.textContent`)).toBe(await tr(page, "queue.interruptConfirm"));
      expect(await page.eval<boolean>(`__piayn.busy`)).toBe(true); // nothing sent yet
      await page.eval(`${OPT("m2", "interrupt")}.click()`);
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
      const Q = CHIP("fix the title");
      await page.until(Q, "queued");
      await page.eval(setValue("#text", "typed meanwhile"));
      await page.eval(`${Q}.querySelector(".q-mode").click()`);
      await page.until(OPT("fix the title", "edit"), "the menu with Edit");
      expect(await page.eval<string[]>(`[...${Q}.querySelectorAll(".q-menu button")].map((b) => b.dataset.to)`)).toEqual(["steer", "followUp", "interrupt", "edit"]);
      expect(await page.eval<string>(`${OPT("fix the title", "edit")}.textContent`)).toBe(await tr(page, "queue.edit"));
      await page.eval(`${OPT("fix the title", "edit")}.click()`);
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
      const Q = CHIP;
      await key("by chord", MOD | SHIFT);
      const queued = await tr(page, "queue.after");
      await page.until(`${Q("by chord")} && ${Q("by chord")}.querySelector(".q-mode").textContent === ${JSON.stringify(queued)}`, "queued, though Steer is chosen");
      expect(await page.eval<string>(MODE)).toBe("steer"); // the chosen mode stays
      await page.until(`document.getElementById("text").value === ""`, "the box emptied");
      await key("by send", MOD);
      const steer = await tr(page, "queue.now");
      await page.until(`${Q("by send")} && ${Q("by send")}.querySelector(".q-mode").textContent === ${JSON.stringify(steer)}`, "Ctrl+Enter steers as chosen");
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
      await press(page, OTHER_MOD); // not this platform's modifier
      await type("line two");
      expect(await page.eval<string>(`document.getElementById("text").value`)).toBe("line one\n\nline two");
      expect(await page.eval<number>(users)).toBe(0);
      await press(page, MOD);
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
        await press(page, MOD); // a hardware keyboard's chord: nothing either
        await press(page, MOD | SHIFT);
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
