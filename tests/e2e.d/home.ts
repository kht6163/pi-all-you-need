// Stage 10.0b (D469): the home. With no session open the empty view (data-view "empty", the title "New session") draws
// the home: a session waiting on an Ask card is its question card in "Needs you", answered there (a pick, Send answer:
// the same POST /ask as the dock); its run then ends unseen and it moves to "Finished" with the unread dot; its title
// opens it. The screen's filled buttons: the card's Send answer at most (the composer's ↑ is quiet while empty). The
// step opens the asker again at the end (a session is open after it, as before it).
import { expect } from "bun:test";
import { freshSession, submit, tr, type E2EStep } from "../helpers/e2e.ts";

const ASK = `STUB_TOOL:ask ${JSON.stringify({ questions: [{ header: "Scope", question: "Home: how far should it go?", options: [{ label: "Small" }, { label: "Big" }] }] })}`;
const FILLED = `(() => { const probe = document.createElement("i"); probe.style.background = "var(--primary)"; document.body.append(probe); const pc = getComputedStyle(probe).backgroundColor; probe.remove();
  return [...document.querySelectorAll("button:not([disabled])")].filter((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && r.bottom > 0 && r.top < innerHeight && getComputedStyle(b).backgroundColor === pc; }).map((b) => b.className); })()`;

export default [
  {
    name: "home (Stage 10.0b): with no session open, a question waits as its card and is answered there; then Finished with the dot; its title opens it",
    timeout: 45_000,
    async run(ctx) {
      const { page } = ctx;
      const asker = await freshSession(ctx);
      await submit(page, ASK);
      await page.until(`document.querySelector("#ask-dock .ask-card")`, "the card shows in the session", 15_000);
      const CARD = `document.querySelector('#home .hm-ask[data-for="${asker}"] .ask-card')`;
      try {
        await page.eval(`__piayn.App.emit("sessionClose", __piayn.current); __piayn.syncHash(); __piayn.syncHeader(null)`);
        await page.until(`document.documentElement.dataset.view === "empty" && ${CARD}`, "the home with the question's card", 15_000);
        expect(await page.eval<unknown[]>(`[document.getElementById("title").textContent, document.querySelector("#new span").textContent, ${CARD}.querySelector(".ask-title").textContent,
          document.querySelector("#hm-needs .hm-h span").textContent, getComputedStyle(document.querySelector(".view-empty")).display !== "none"]`))
          .toEqual([await tr(page, "session.new"), await tr(page, "session.new"), await page.eval<string>(`document.querySelector('#sessions .s-row[data-id="${asker}"] .session').dataset.title`), await tr(page, "home.needs"), true]);
        // the filled one: Send answer (a pick first), the composer's ↑ quiet
        await page.eval(`${CARD}.querySelector('.ask-opt[data-label="Big"]').click()`);
        await page.until(`!${CARD}.querySelector(".ask-send").disabled`, "Send answer ready");
        expect(await page.eval<string[]>(FILLED)).toEqual([expect.stringContaining("ask-send")] as never);
        await page.eval(`${CARD}.querySelector(".ask-send").click()`);
        const DONE = `document.querySelector('#hm-finished .hm-row[data-id="${asker}"]')`;
        await page.until(`${DONE} && ${DONE}.querySelector(".unread") && !document.querySelector('#hm-needs [data-for="${asker}"], #hm-needs [data-id="${asker}"]')`, "answered: Finished, unread", 20_000);
        await page.eval(`${DONE}.querySelector(".hm-t").click()`);
        await page.until(`location.hash.slice(1) === ${JSON.stringify(asker)} && document.documentElement.dataset.view === "chat"`, "its title opens it");
      } finally {
        if (await page.eval<boolean>(`location.hash.slice(1) !== ${JSON.stringify(asker)}`)) await page.eval(`__piayn.openSession(${JSON.stringify(asker)})`);
      }
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
