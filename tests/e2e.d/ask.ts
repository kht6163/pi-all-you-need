// Stage 4.1d (D192): the Ask card. The stub calls the ask tool (STUB_TOOL:ask): the card shows above the composer
// (never over it), the call's tool card says it waits, the list row is "asking" and the tab title starts with "? ".
// Picks and own words: Send answer is off until every question has an answer; the answer goes back as one line per
// question and the call's card lists the answers. A second card at 390 px fits the screen and is declined. A third one
// is left by writing in the chat instead.
import { expect } from "bun:test";
import { freshSession, submit, tr, type E2EStep } from "../helpers/e2e.ts";

const QUESTIONS = [
  { header: "Database", question: "Which database should the service use for its records?", options: [{ label: "Postgres", description: "One server" }, { label: "SQLite", description: "A file" }] },
  { header: "Parts", question: "Which parts?", options: [{ label: "API" }, { label: "UI" }, { label: "CLI" }], multiSelect: true },
];
const ASK = `STUB_TOOL:ask ${JSON.stringify({ questions: QUESTIONS })}`;
const CARD = `document.querySelector("#ask-dock .ask-card")`;
const ROW = (sid: string) => `document.querySelector('#sessions .s-row[data-id="${sid}"]')`;
const OPT = (q: number, label: string) => `${CARD}.querySelector('.ask-q[data-q="${q}"] .ask-opt[data-label="${label}"]')`;

export default [
  {
    name: "ask (Stage 4.1d): the card above the composer, the asking row and title; picks, own words and Send answer",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      await submit(page, ASK);
      await page.until(`${CARD} && ${CARD}.querySelectorAll(".ask-q").length === 2`, "the card shows", 15_000);
      expect(await page.eval<string>(`${CARD}.querySelector(".ask-title").textContent`)).toBe(await tr(page, "ask.title"));
      expect(await page.eval<string[]>(`[...${CARD}.querySelectorAll(".ask-legend .ask-chip")].map((n) => n.textContent)`)).toEqual(["Database", "Parts"]);
      // in the composer's column, above the composer, not over it
      expect(await page.eval<boolean>(`${CARD}.getBoundingClientRect().bottom <= document.getElementById("form").getBoundingClientRect().top`)).toBe(true);
      const send = `${CARD}.querySelector(".ask-send")`;
      expect(await page.eval<boolean>(`${send}.disabled`)).toBe(true);
      await page.until(`${ROW(sid)} && ${ROW(sid)}.dataset.state === "asking"`, "the row asks");
      expect(await page.eval<string>(`${ROW(sid)}.querySelector(".s-state").getAttribute("aria-label")`)).toBe(await tr(page, "ask.row"));
      expect(await page.eval<boolean>(`document.title.startsWith("? ")`)).toBe(true);
      await page.until(`document.querySelector("#col .ask-call[data-state=waiting]")`, "the call's card waits");
      // a single choice: a pick, another pick replaces it; own words drop it
      await page.eval(`${OPT(0, "Postgres")}.click()`);
      await page.eval(`${OPT(0, "SQLite")}.click()`);
      expect(await page.eval<string[]>(`[...${CARD}.querySelectorAll('.ask-q[data-q="0"] .ask-opt[aria-pressed="true"]')].map((b) => b.dataset.label)`)).toEqual(["SQLite"]);
      expect(await page.eval<boolean>(`${send}.disabled`)).toBe(true); // the second question has no answer yet
      // several: two picks and own words
      await page.eval(`${OPT(1, "UI")}.click(); ${OPT(1, "API")}.click()`);
      await page.eval(`(() => { const i = ${CARD}.querySelector('.ask-q[data-q="1"] .ask-other input'); i.focus(); i.value = "and docs"; i.dispatchEvent(new Event("input")); })()`);
      expect(await page.eval<boolean>(`${send}.disabled`)).toBe(false);
      await page.eval(`${send}.click()`);
      await page.until(`!${CARD}`, "the card leaves", 15_000);
      await page.until(`[...document.querySelectorAll("#col .ask-call[data-state=answered] dd")].map((n) => n.textContent).join("|") === 'SQLite|API; UI; Other: "and docs"'`, "the call lists the answers", 15_000);
      await page.until(`[...document.querySelectorAll("#col .msg-assistant")].some((n) => n.textContent.includes("Database: SQLite"))`, "Pi got the lines");
      await page.until(`${ROW(sid)}.dataset.state !== "asking" && !document.title.startsWith("? ")`, "the row no longer asks");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "ask (Stage 4.1d): at 390 px the card fits the screen and Decline answers it",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      try {
        await page.until(`innerWidth === 390`, "phone width");
        await submit(page, ASK);
        await page.until(`${CARD} && ${CARD}.querySelector(".ask-decline")`, "the card shows", 15_000);
        const fits = await page.eval<boolean>(`(() => { const r = ${CARD}.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && [...${CARD}.querySelectorAll(".ask-opt, .ask-other, .btn")].every((n) => n.getBoundingClientRect().right <= innerWidth + 0.5); })()`);
        expect(fits).toBe(true);
        expect(await page.eval<boolean>(`document.getElementById("ask-dock").getBoundingClientRect().bottom <= document.getElementById("form").getBoundingClientRect().top + 0.5`)).toBe(true);
        await page.eval(`${CARD}.querySelector(".ask-decline").click()`);
        await page.until(`!${CARD}`, "declined", 15_000);
        await page.until(`[...document.querySelectorAll("#col .ask-call[data-state=declined]")].length === 1`, "the call says declined");
      } finally { await page.send("Emulation.clearDeviceMetricsOverride", {}); }
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "ask (Stage 4.1d): a message in the chat instead leaves the card; Pi reads the message next",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      await submit(page, ASK);
      await page.until(`${CARD}`, "the card shows", 15_000);
      await submit(page, "just pick the simplest");
      await page.until(`!${CARD}`, "the card leaves", 15_000);
      await page.until(`document.querySelectorAll("#col .ask-call[data-state=declined]").length === 2`, "the call says it was answered in the chat", 15_000);
      expect(await page.eval<string>(`[...document.querySelectorAll("#col .ask-call[data-state=declined] .ask-call-line")].pop().textContent`)).toBe(await tr(page, "ask.inChat"));
      expect(page.errors).toEqual([]);
    },
  },
  {
    // (Stage 4.9p, D260) before, a reload showed the card empty again (the picks were in this tab's memory only)
    name: "ask (Stage 4.9p): picks and own words not sent yet survive a reload; Send answer forgets them",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      const KEPT = `JSON.parse(localStorage.getItem("piayn.ask.${sid}") || "null")`;
      await submit(page, ASK);
      await page.until(`${CARD} && ${CARD}.querySelectorAll(".ask-q").length === 2`, "the card shows", 15_000);
      await page.eval(`${OPT(0, "Postgres")}.click(); ${OPT(1, "CLI")}.click()`);
      await page.eval(`(() => { const i = ${CARD}.querySelector('.ask-q[data-q="1"] .ask-other input'); i.focus(); i.value = "and the tests"; i.dispatchEvent(new Event("input")); })()`);
      const kept = await page.eval<any>(KEPT);
      expect([kept?.v, Object.values(kept?.cards ?? {}).map((c: any) => [c.picked, c.other])]).toEqual([1, [[[["Postgres"], ["CLI"]], ["", "and the tests"]]]]);
      await page.eval(`window.__e2eAskReload = true`);
      await page.send("Page.reload", {});
      await page.until(`!window.__e2eAskReload && document.readyState === "complete" && current === ${JSON.stringify(sid)} && ${CARD} && ${CARD}.querySelectorAll(".ask-q").length === 2`, "the card again after the reload", 15_000);
      const pressed = `[...${CARD}.querySelectorAll('.ask-opt[aria-pressed="true"]')].map((b) => b.dataset.label)`;
      await page.until(`${pressed}.join() === "Postgres,CLI"`, "the picks are back");
      expect(await page.eval<string>(`${CARD}.querySelector('.ask-q[data-q="1"] .ask-other input').value`)).toBe("and the tests");
      const send = `${CARD}.querySelector(".ask-send")`;
      expect(await page.eval<boolean>(`${send}.disabled`)).toBe(false);
      await page.eval(`${send}.click()`);
      await page.until(`!${CARD}`, "the card leaves", 15_000);
      await page.until(`${KEPT} === null`, "nothing kept after the send");
      await page.until(`[...document.querySelectorAll("#col .ask-call[data-state=answered] dd")].map((n) => n.textContent).join("|") === 'Postgres|CLI; Other: "and the tests"'`, "the call lists the answers", 15_000);
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
