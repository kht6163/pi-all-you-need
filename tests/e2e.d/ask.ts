// Stage 4.1d (D192): the Ask card. The stub calls the ask tool (STUB_TOOL:ask): the card shows above the composer
// (never over it), the call's tool card says it waits, the list row is "asking" and the tab title starts with "? ".
// Picks and own words: Send answer is off until every question has an answer; the answer goes back as one line per
// question and the call's card lists the answers. A second card at 390 px fits the screen and is declined. A third one
// is left by writing in the chat instead.
import { expect } from "bun:test";
import { freshSession, laterSession, leave, setValueAt, submit, tr, viewport, type E2EStep } from "../helpers/e2e.ts";

const QUESTIONS = [
  { header: "Database", question: "Which database should the service use for its records?", options: [{ label: "Postgres", description: "One server" }, { label: "SQLite", description: "A file" }] },
  { header: "Parts", question: "Which parts?", options: [{ label: "API" }, { label: "UI" }, { label: "CLI" }] },
];
const ASK = `STUB_TOOL:ask ${JSON.stringify({ questions: QUESTIONS })}`;
// (Stage 12.1q) the card a person reported: one long question, four answers with long descriptions
const LONG_Q = {
  header: "노션 읽기",
  question: "일반 서브에이전트는 이미 노션을 씁니다. 막힌 건 읽기 전용 서브에이전트와 plan mode로, MCP 도구는 사용자가 '읽기 전용'으로 표시한 것만 허용하고 서버가 말하는 readOnlyHint는 일부러 믿지 않기 때문입니다(§5.11). 어떻게 풀까요?",
  options: [
    { label: "노션 도구를 읽기 전용으로 표시", description: "설정의 MCP 화면에서 노션 서버의 읽기 도구들(search, fetch 등)을 사용자가 직접 '읽기 전용'으로 표시합니다. 코드는 바꾸지 않고 지금 규칙대로 갑니다." },
    { label: "readOnlyHint를 믿는 옵션", description: "서버별로 '이 서버의 readOnlyHint를 믿음' 스위치를 두어, 켠 서버는 힌트가 붙은 도구를 읽기 전용으로 봅니다. §5.11의 예외가 되므로 설정 화면에 경고를 둡니다." },
    { label: "노션만 내장 허용 목록", description: "노션 공식 서버의 읽기 도구 이름을 코드에 목록으로 넣어 읽기 전용으로 허용합니다. 서버가 도구 이름을 바꾸면 목록을 고쳐야 하고, 다른 서버에는 적용되지 않습니다." },
    { label: "지금처럼 둠", description: "읽기 전용 서브에이전트와 plan mode에서는 노션을 쓰지 않고, 필요하면 일반 서브에이전트에 맡깁니다. 아무것도 바꾸지 않습니다." },
  ],
};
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
      // (Stage 13.1a, D670) every question: a second pick joins the first, own words keep both, a second tap takes one back
      await page.eval(`${OPT(0, "Postgres")}.click()`);
      await page.eval(`${OPT(0, "SQLite")}.click()`);
      expect(await page.eval<string[]>(`[...${CARD}.querySelectorAll('.ask-q[data-q="0"] .ask-opt[aria-pressed="true"]')].map((b) => b.dataset.label)`)).toEqual(["Postgres", "SQLite"]);
      await page.eval(setValueAt(`${CARD}.querySelector('.ask-q[data-q="0"] .ask-other input')`, "MySQL later", { focus: true }));
      await page.eval(`${OPT(0, "Postgres")}.click()`);
      expect(await page.eval<unknown[]>(`[${CARD}.querySelector('.ask-q[data-q="0"] .ask-other input').value, ...[...${CARD}.querySelectorAll('.ask-q[data-q="0"] .ask-opt[aria-pressed="true"]')].map((b) => b.dataset.label)]`)).toEqual(["MySQL later", "SQLite"]);
      await page.eval(`${OPT(0, "Postgres")}.click()`);
      expect(await page.eval<boolean>(`${send}.disabled`)).toBe(true); // the second question has no answer yet
      await page.eval(`${OPT(1, "UI")}.click(); ${OPT(1, "API")}.click()`);
      await page.eval(setValueAt(`${CARD}.querySelector('.ask-q[data-q="1"] .ask-other input')`, "and docs", { focus: true }));
      expect(await page.eval<boolean>(`${send}.disabled`)).toBe(false);
      await page.eval(`${send}.click()`);
      await page.until(`!${CARD}`, "the card leaves", 15_000);
      await page.until(`[...document.querySelectorAll("#col .ask-call[data-state=answered] dd")].map((n) => n.textContent).join("|") === 'Postgres; SQLite; Other: "MySQL later"|API; UI; Other: "and docs"'`, "the call lists the answers", 15_000);
      await page.until(`[...document.querySelectorAll("#col .msg-assistant")].some((n) => n.textContent.includes("Database: Postgres; SQLite; Other:"))`, "Pi got the lines");
      await page.until(`${ROW(sid)}.dataset.state !== "asking" && !document.title.startsWith("? ")`, "the row no longer asks");
    },
  },
  {
    name: "ask (Stage 4.1d): at 390 and 1280 px the card fits the screen, two picks and own words in it (13.1a), and Decline answers it",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      await viewport(page, { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      try {
        await page.until(`innerWidth === 390`, "phone width");
        await submit(page, ASK);
        await page.until(`${CARD} && ${CARD}.querySelector(".ask-decline")`, "the card shows", 15_000);
        await page.eval(`${OPT(0, "Postgres")}.click(); ${OPT(0, "SQLite")}.click()`);
        await page.eval(setValueAt(`${CARD}.querySelector('.ask-q[data-q="0"] .ask-other input')`, "or MySQL, once the records outgrow one server and a file no longer does", { focus: true }));
        for (const size of [{ width: 390, height: 844, deviceScaleFactor: 1, mobile: true }, { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }]) {
          await viewport(page, size);
          await page.until(`innerWidth === ${size.width}`, `${size.width} px`);
          const fits = await page.eval<boolean>(`(() => { const r = ${CARD}.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && ${CARD}.scrollWidth <= ${CARD}.clientWidth && [...${CARD}.querySelectorAll(".ask-how, .ask-opt, .ask-other, .btn")].every((n) => n.getBoundingClientRect().right <= r.right + 0.5); })()`);
          const above = await page.eval<boolean>(`document.getElementById("ask-dock").getBoundingClientRect().bottom <= document.getElementById("form").getBoundingClientRect().top + 0.5`);
          expect([size.width, fits, above, await page.eval<number>(`${CARD}.querySelectorAll('.ask-opt[aria-pressed="true"]').length`)]).toEqual([size.width, true, true, 2]);
        }
        await page.eval(`${CARD}.querySelector(".ask-decline").click()`);
        await page.until(`!${CARD}`, "declined", 15_000);
        await page.until(`[...document.querySelectorAll("#col .ask-call[data-state=declined]")].length === 1`, "the call says declined");
      } finally { await viewport(page, null); }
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
    },
  },
  {
    // (Stage 4.9p, D260) before, a reload showed the card empty again (the picks were in this tab's memory only)
    name: "ask (Stage 4.9p): picks and own words not sent yet survive a reload; Send answer forgets them",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await laterSession(ctx);
      const KEPT = `JSON.parse(localStorage.getItem("piayn.ask.${sid}") || "null")`;
      await submit(page, ASK);
      await page.until(`${CARD} && ${CARD}.querySelectorAll(".ask-q").length === 2`, "the card shows", 15_000);
      await page.eval(`${OPT(0, "Postgres")}.click(); ${OPT(1, "CLI")}.click()`);
      await page.eval(setValueAt(`${CARD}.querySelector('.ask-q[data-q="1"] .ask-other input')`, "and the tests", { focus: true }));
      const kept = await page.eval<any>(KEPT);
      expect([kept?.v, Object.values(kept?.cards ?? {}).map((c: any) => [c.picked, c.other])]).toEqual([1, [[[["Postgres"], ["CLI"]], ["", "and the tests"]]]]);
      await page.eval(`window.__e2eAskReload = true`);
      await leave(page);
      await page.until(`!window.__e2eAskReload && document.readyState === "complete" && __piayn.current === ${JSON.stringify(sid)} && ${CARD} && ${CARD}.querySelectorAll(".ask-q").length === 2`, "the card again after the reload", 15_000);
      const pressed = `[...${CARD}.querySelectorAll('.ask-opt[aria-pressed="true"]')].map((b) => b.dataset.label)`;
      await page.until(`${pressed}.join() === "Postgres,CLI"`, "the picks are back");
      expect(await page.eval<string>(`${CARD}.querySelector('.ask-q[data-q="1"] .ask-other input').value`)).toBe("and the tests");
      const send = `${CARD}.querySelector(".ask-send")`;
      expect(await page.eval<boolean>(`${send}.disabled`)).toBe(false);
      await page.eval(`${send}.click()`);
      await page.until(`!${CARD}`, "the card leaves", 15_000);
      await page.until(`${KEPT} === null`, "nothing kept after the send");
      await page.until(`[...document.querySelectorAll("#col .ask-call[data-state=answered] dd")].map((n) => n.textContent).join("|") === 'Postgres|CLI; Other: "and the tests"'`, "the call lists the answers", 15_000);
    },
  },
  {
    // (Stage 12.1q) a person got the card below with no input box in sight: the whole card scrolled inside the dock and
    // its own words and Send answer were under the dock's foot on a phone (input top 937 px, the dock's foot 728)
    name: "ask (Stage 12.1q): a card taller than the dock keeps own words and Send answer in sight, phone and desktop",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      const inDock = (sel: string) => page.eval<string>(`(() => { const d = document.getElementById("ask-dock").getBoundingClientRect(), n = ${CARD}.querySelector(${JSON.stringify(sel)}); const r = n.getBoundingClientRect(); return r.top >= d.top - 0.5 && r.bottom <= d.bottom + 0.5 && r.bottom <= innerHeight ? "in" : "out: " + Math.round(r.top) + "-" + Math.round(r.bottom) + " of " + Math.round(d.top) + "-" + Math.round(d.bottom); })()`);
      const sizes = [{ width: 390, height: 844, deviceScaleFactor: 1, mobile: true }, { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }];
      try {
        await submit(page, `STUB_TOOL:ask ${JSON.stringify({ questions: [LONG_Q] })}`);
        await page.until(`${CARD} && ${CARD}.querySelector(".ask-send")`, "the long card shows", 15_000);
        for (const size of sizes) {
          await viewport(page, size);
          expect([size.width, await inDock(".ask-other"), await inDock(".ask-send")]).toEqual([size.width, "in", "in"]);
        }
        // (Stage 12.1s) folded: the dock is one line just above the composer and the chat's last line is in sight;
        // unfolded: the card as before (own words and Send answer in sight)
        const dockH = `Math.round(document.getElementById("ask-dock").getBoundingClientRect().height)`;
        const lastSeen = `(() => { const m = document.getElementById("col").lastElementChild, l = document.getElementById("log").getBoundingClientRect(), d = document.getElementById("ask-dock").getBoundingClientRect(); if (!m) return "no message"; const r = m.getBoundingClientRect(); return r.bottom > l.top + 16 && r.bottom <= Math.min(l.bottom, d.top) + 0.5 ? "seen" : "hidden: " + Math.round(r.top) + "-" + Math.round(r.bottom) + " log " + Math.round(l.top) + "-" + Math.round(l.bottom) + " dock " + Math.round(d.top); })()`;
        await page.eval(`(() => { const b = ${CARD}.querySelector(".ask-fold"); b.focus(); b.click(); })()`);
        for (const size of sizes) {
          await viewport(page, size);
          await page.until(`${dockH} <= 64`, `the folded dock is one line at ${size.width}`);
          await page.until(`${lastSeen} === "seen"`, `the chat's last line above the folded dock at ${size.width}`);
          expect([size.width, await page.eval<boolean>(`document.activeElement === ${CARD}.querySelector(".ask-fold")`), await page.eval<boolean>(`document.getElementById("ask-dock").getBoundingClientRect().bottom <= document.getElementById("form").getBoundingClientRect().top + 0.5`)]).toEqual([size.width, true, true]);
        }
        await page.eval(`${CARD}.querySelector(".ask-fold").click()`);
        for (const size of sizes) {
          await viewport(page, size);
          expect([size.width, await inDock(".ask-other"), await inDock(".ask-send")]).toEqual([size.width, "in", "in"]);
        }
        await page.eval(`${CARD}.querySelector(".ask-decline").click()`);
        await page.until(`!${CARD}`, "declined", 15_000);
        // four long questions: Send answer stays in sight (each question's own words scroll with it)
        const four = [0, 1, 2, 3].map((i) => ({ ...LONG_Q, header: `Q${i + 1}`, options: LONG_Q.options.slice(0, i % 2 ? 2 : 4) }));
        await submit(page, `STUB_TOOL:ask ${JSON.stringify({ questions: four })}`);
        await page.until(`${CARD} && ${CARD}.querySelectorAll(".ask-q").length === 4`, "the four-question card shows", 15_000);
        for (const size of sizes) {
          await viewport(page, size);
          expect([size.width, await inDock(".ask-send")]).toEqual([size.width, "in"]);
        }
        await page.eval(`${CARD}.querySelector(".ask-decline").click()`);
        await page.until(`!${CARD}`, "declined", 15_000);
      } finally { await viewport(page, null); }
    },
  },
] satisfies E2EStep[];
