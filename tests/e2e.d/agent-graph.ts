// Stage 11.9y (D607): the agent map. A session's to-do plan (t1 done, t2 after t1, t3 handed to the workflow "e2e map")
// and that run (a at work, b after a): the workflow card's Graph opens the map (Stage 12.0c, D610: a pane beside the
// conversation, opened by itself already — the plan shows; its edge widens it with ← and keeps the width) — the plan's band first, t2 under t1,
// the run's band under it with b under a and an edge per dependsOn (Stage 12.1o, D617: top to bottom, no band wider than
// the pane); a's card opens a's conversation over the map with its feedback box at the foot (Stage 12.4b, D633; Esc back); at 390 px the same graph top to
// bottom, its edges, every card inside the screen (Stage 12.0d, D611: the map screen under the
// top bar, in the log's place, its switch [Conversation | Map] on Map, one history step — Back, then Conversation,
// return); a language switch redraws the words; Esc closes it. The run is cancelled at the end. (Stage 12.2a, D621) At
// both widths no card over another and no title over three lines; the states in colour (a handed-off card in --live).
import { expect } from "bun:test";
import { freshSession, layers, postFromPage, submit, viewport, type E2EStep } from "../helpers/e2e.ts";

const MAP = `document.getElementById("amap-map")`;
const SHOWN = `${MAP} && !${MAP}.hidden`;
const CARD = (k: string) => `[...document.querySelectorAll("#amap-map [data-f]")].find((n) => n.dataset.f === ${JSON.stringify(k)})`;
const Y = (k: string) => `${CARD(k)}.getBoundingClientRect().top`;
/** (D617) every band's graph within its band: nothing to scroll sideways, every card inside the map */
const FITS = `[...document.querySelectorAll("#amap-map .amap-graph--on")].every((g) => g.scrollWidth <= g.clientWidth + 1) && [...document.querySelectorAll("#amap-map .amap-graph--on [data-f]")].every((n) => n.getBoundingClientRect().right <= ${MAP}.getBoundingClientRect().right + 1)`;
/** (Stage 12.2a, D621) what goes wrong in the looks: two cards of a band overlapping, a title over three lines */
const LOOKS = `[...document.querySelectorAll("#amap-map .amap-graph--on")].flatMap((g) => { const rs = [...g.querySelectorAll("[data-f]")].map((n) => n.getBoundingClientRect()); return rs.flatMap((a, i) => rs.slice(i + 1).filter((b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1).map(() => "overlap")); }).concat([...document.querySelectorAll("#amap-map .amap-tt")].filter((t) => t.getBoundingClientRect().height > 3 * parseFloat(getComputedStyle(t).lineHeight) + 1).map(() => "title"))`;
/** a card's stripe colour (its ::before) and its pill's words' */
const HUE = (k: string) => `[getComputedStyle(${CARD(k)}, "::before").backgroundColor, getComputedStyle(${CARD(k)}.querySelector(".amap-st")).color]`;
const tool = (name: string, args: unknown) => `STUB_TOOL:${name} ${JSON.stringify(args)}`;
/** (Stage 12.4d, D635) ? opens the icons' legend inside the pane (8 states), the focus in it; Esc: closed, the focus on ?, the pane still there. */
async function legend(page: Parameters<E2EStep["run"]>[0]["page"]) {
  const HELP = `${MAP}.querySelector(".amap-sum-help")`, POP = `${MAP}.querySelector(".amap-legend")`;
  await page.eval(`${HELP}.click()`);
  await page.until(`${POP} && ${POP}.contains(document.activeElement)`, "the legend open, the focus in it");
  // (Stage 12.9o) ? in the pane's head right after List | Graph, every control of the head inside it (a phone's too);
  // the popover inside the pane and the screen, its bottom too
  expect(await page.eval<unknown[]>(`(() => { const p = ${POP}.getBoundingClientRect(), m = ${MAP}.getBoundingClientRect(), h = ${MAP}.querySelector(".amap-head"), hr = h.getBoundingClientRect();
    return [${POP}.querySelectorAll(".amap-lg-w").length, p.left >= m.left - 1 && p.right <= m.right + 1 && p.right <= innerWidth && p.bottom <= innerHeight, ${HELP}.getAttribute("aria-expanded"), document.documentElement.scrollWidth <= innerWidth,
      ${HELP}.parentElement === h && ${HELP}.previousElementSibling.classList.contains("amap-seg"), h.scrollWidth <= h.clientWidth + 1 && [...h.children].every((c) => c.getBoundingClientRect().right <= hr.right + 1 && c.getBoundingClientRect().left >= hr.left - 1)]; })()`)).toEqual([8, true, "true", true, true, true]);
  await page.key("Escape", "Escape", 27);
  await page.until(`!${POP} && document.activeElement === ${HELP} && ${SHOWN}`, "the legend closed by Esc, the focus on ?, the pane still there");
}
/**
 * (Stage 12.9p) the legend in a language: each description's and the foot note's [lines, words on its last line] (a word's
 * line: the top of its last box, Range). A lone last word (lines > 1, one word) is what text-wrap: pretty takes away.
 */
async function legendLines(page: Parameters<E2EStep["run"]>[0]["page"], lang: string): Promise<number[][]> {
  const HELP = `${MAP}.querySelector(".amap-sum-help")`, POP = `${MAP}.querySelector(".amap-legend")`;
  const was = await page.eval<string>(`PiaynI18n.locale()`);
  try {
    await page.eval(`PiaynI18n.setLocale(${JSON.stringify(lang)})`);
    await page.until(`document.documentElement.lang === ${JSON.stringify(lang)}`, `the page in ${lang}`);
    await page.eval(`${HELP}.click()`);
    await page.until(`${POP} && ${POP}.contains(document.activeElement)`, "the legend open");
    const lines = await page.eval<number[][]>(`[...${POP}.querySelectorAll(".amap-lg-d, .amap-lg-n")].map((el) => {
      const tops = [], w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n; (n = w.nextNode());) for (const m of n.data.matchAll(/\\S+/g)) { const r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length); const rs = r.getClientRects(); tops.push(rs[rs.length - 1].top); }
      const last = Math.max(...tops), ls = [];
      for (const t of [...tops].sort((a, b) => a - b)) if (!ls.length || t - ls[ls.length - 1] > 2) ls.push(t);
      return [ls.length, tops.filter((t) => last - t <= 2).length]; })`);
    await page.key("Escape", "Escape", 27);
    await page.until(`!${POP}`, "the legend closed");
    return lines;
  } finally {
    await page.eval(`PiaynI18n.setLocale(${JSON.stringify(was)})`);
  }
}
const lone = (ls: number[][]) => ls.filter(([lines, last]) => lines! > 1 && last === 1).length;
/** (Stage 12.9p) each job head's Show in chat: [its right end's gap to the head's inner right end, the head not wider than itself]. */
const GO_GAPS = `[...document.querySelectorAll("#amap-map .amap-job-h")].map((h) => { const g = h.querySelector(".amap-job-go"), cs = getComputedStyle(h), r = h.getBoundingClientRect();
  return [Math.round((r.right - parseFloat(cs.borderRightWidth) - parseFloat(cs.paddingRight) - g.getBoundingClientRect().right) * 100) / 100, h.scrollWidth <= h.clientWidth + 1]; })`;

export default [
  {
    name: "agent-graph (Stage 11.9y, D607): the workflow card's Graph opens the map — the plan's band, the run under its node, a card's conversation and its feedback box (D633), the phone's graph, the language",
    timeout: 60_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      await submit(page, tool("todo", { set: [{ id: "t1", title: "scan", state: "done" }, { id: "t2", title: "build", after: ["t1"] }, { id: "t3", title: "auth", by: { workflow: "e2e map" } }] }));
      await page.until(`!__piayn.busy && !__piayn.sending`, "the plan set");
      await submit(page, tool("subagent", { action: "workflow", workflow: { op: "guide" } })); // (a run starts after its guide is read)
      await page.until(`!__piayn.busy && !__piayn.sending && document.querySelector('#log .tool[data-wf-guide="1"]')`, "the guide read");
      await submit(page, tool("subagent", { action: "workflow", workflow: { op: "start", name: "e2e map", nodes: [
        { id: "a", brief: `STUB_CALLS:${JSON.stringify([["bash", { command: "sleep 30" }]])}`, writes: ["scratch/**"] },
        { id: "b", brief: "after a", dependsOn: ["a"], toolset: "read-only" },
      ] } }));
      const wfCard = `document.querySelector("#log .wf-card")`;
      await page.until(`!__piayn.busy && !__piayn.sending && ${wfCard}?.querySelector('.wf-node[data-node="a"]')?.dataset.state === "running" && ${wfCard}.querySelector(".wf-graph")`, "the run's card, a at work");
      const run = await page.eval<string>(`${wfCard}.dataset.run`);
      try {
        await page.eval(`${wfCard}.querySelector(".wf-graph").click()`);
        await page.until(`${SHOWN} && ${layers(0)} && ${CARD("todo/t2")} && ${CARD(`${run}/b`)}`, "the map with the plan and the run");
        // (Stage 12.4b, D632) the band by what is linked: Tasks (t3, linked to none) above the chain t1 → t2, whose done
        // head (t1) is folded at its head's right until opened
        const GROUP = (sel: string) => `document.querySelector('#amap-map [data-band="todo"] ${sel}')`;
        expect(await page.eval<unknown[]>(`[${GROUP("[data-group=tasks]")}.getBoundingClientRect().bottom <= ${GROUP("[data-chain=t1]")}.getBoundingClientRect().top, !!${CARD("todo/t1")}, ${GROUP(".amap-g-more")}.textContent]`)).toEqual([true, false, "▸✓완료 1"]); // (Stage 12.9t, D667: Korean here)
        // (Stage 12.9h, D664) between two groups a 1 px line; (Stage 12.9j) a row's title as big as a card's, the group's
        // head and the summary's chips 13.5 px
        const px = (sel: string, p = "fontSize") => `getComputedStyle(${sel})["${p}"]`;
        expect(await page.eval<string[]>(`[${px(GROUP("[data-chain=t1]"), "borderTopWidth")}, ${px(GROUP("[data-chain=t1]"), "borderTopStyle")}, ${px(GROUP("[data-group=tasks]"), "borderTopWidth")},
          ${px(`${CARD("todo/t3")}.querySelector(".amap-row-t")`)}, ${px(`${CARD("todo/t2")}.querySelector(".amap-tt")`)}, ${px(GROUP(".amap-g-t"))}, ${px(GROUP(".amap-g-h"))}, ${px(`${MAP}.querySelector(".amap-sum-b")`)}]`))
          .toEqual(["1px", "solid", "0px", "14px", "14px", "13.5px", "13.5px", "13.5px"]);
        await page.eval(`${GROUP(".amap-g-more")}.click()`);
        await page.until(`${CARD("todo/t1")}`, "the chain's done head opened");
        // (D610) a column of #app right of the conversation; its edge: ← widens it by 16 (kept in this browser)
        expect(await page.eval<boolean>(`${MAP}.parentElement.id === "app" && ${MAP}.getBoundingClientRect().left >= document.querySelector(".main").getBoundingClientRect().right - 1`)).toBe(true);
        const w0 = await page.eval<number>(`Math.round(${MAP}.getBoundingClientRect().width)`);
        await page.eval(`${MAP}.querySelector(".amap-sep").focus()`);
        await page.key("ArrowLeft", "ArrowLeft", 37);
        await page.until(`Math.round(${MAP}.getBoundingClientRect().width) === ${w0 + 16} && localStorage.getItem("piayn.agmap.w") === String(Number(${MAP}.querySelector(".amap-sep").getAttribute("aria-valuenow")))`, "the pane 16 px wider, kept");
        expect(await page.eval<string[]>(`[...document.querySelectorAll("#amap-map [data-band]")].map((b) => b.dataset.band)`)).toEqual(["todo", `run:${run}`]);
        await page.until(`${Y("todo/t2")} > ${Y("todo/t1")} && ${Y(`${run}/b`)} > ${Y(`${run}/a`)} && ${FITS}`, "t2 under t1, b under a, every band inside the pane");
        expect(await page.eval<number>(`document.querySelector('#amap-map [data-band="run:${run}"] svg.amap-edges').querySelectorAll("path.amap-e").length`)).toBe(1);
        expect(await page.eval<string[]>(`[${CARD("todo/t3")}.className, ${CARD("todo/t1")}.className]`)).toEqual(["amap-n amap-t amap-row amap-n--delegated", "amap-n amap-t amap-n--done"]);
        // (Stage 12.2a, D621) no card over another, no title over three lines; the states in colour: t3 handed off in
        // --live (its stripe and its pill), t1 done in another, t2 waiting in a third
        expect(await page.eval<string[]>(LOOKS)).toEqual([]);
        const [h3, h1, h2] = await page.eval<string[][]>(`[${HUE("todo/t3")}, ${HUE("todo/t1")}, ${HUE("todo/t2")}]`);
        const live = await page.eval<string>(`(() => { const p = document.createElement("i"); p.style.color = "var(--live)"; document.body.append(p); const c = getComputedStyle(p).color; p.remove(); return c; })()`);
        expect([h3![0] === live, h3![1] === live, new Set([h3![0], h1![0], h2![0]]).size]).toEqual([true, true, 3]);
        // (Stage 12.4b, D633; before, Stage 12.2f: its detail, then View session) a's card (a node with a session of its
        // own) opens a's conversation over the map, the card's feedback box at its foot in the message box's place; Esc:
        // the map, the focus on a's card
        expect(await page.eval<string[]>(`[${CARD(`${run}/a`)}.tagName, ${CARD(`${run}/a`)}.getAttribute("role")]`)).toEqual(["DIV", "button"]);
        await page.eval(`${CARD(`${run}/a`)}.click()`);
        await page.until(`!document.getElementById("peek").hidden && ${layers(1)} && document.querySelector("#peek .amap-f") && !document.getElementById("peek-form") && !document.querySelector("#amap-map .amap-d")`, "a's conversation, its feedback box");
        expect(await page.eval<boolean>(`(() => { const f = document.querySelector("#peek .amap-f").getBoundingClientRect(), p = document.querySelector("#peek .peek-panel").getBoundingClientRect(); return Math.abs(f.bottom - p.bottom) <= 2 && f.left >= p.left - 1 && f.right <= p.right + 1; })()`)).toBe(true);
        await page.key("Escape", "Escape", 27);
        await page.until(`document.getElementById("peek").hidden && ${SHOWN} && ${layers(0)} && document.activeElement?.dataset?.f === ${JSON.stringify(`${run}/a`)}`, "the map again, the focus on a's card");
        // a phone: the same graph top to bottom, its edges, every card inside the screen (D617; before, a list)
        await viewport(page, { width: 390, height: 800, deviceScaleFactor: 1, mobile: true }, { until: `${SHOWN} && ${MAP}.getBoundingClientRect().width <= 390 && document.querySelector('#amap-map [data-band="run:${run}"] svg.amap-edges')?.querySelectorAll("path.amap-e").length === 1 && ${Y("todo/t2")} > ${Y("todo/t1")} && ${FITS}`, what: "the graph on the phone, inside the screen" });
        expect(await page.eval<string[]>(LOOKS)).toEqual([]);
        expect(await page.eval<number>(`document.querySelectorAll("#amap-map .amap-seg-b").length`)).toBe(2);
        // (D611) the map screen: the switch on Map, the log hidden, the top bar over the map's head, one history step
        const SW = (b: string) => `document.querySelector("#amap-sw .amap-sw-${b}")`;
        const LOG = (v: string) => `getComputedStyle(document.getElementById("log")).visibility === "${v}"`;
        await page.until(`!document.getElementById("amap-sw").hidden && ${SW("map")}.getAttribute("aria-pressed") === "true" && ${LOG("hidden")} && ${layers(1)}`, "the map screen, the switch on Map");
        expect(await page.eval<number[]>(`[${SW("chat")}.getBoundingClientRect().height, ${SW("map")}.getBoundingClientRect().height, document.querySelector(".topbar").getBoundingClientRect().bottom <= ${MAP}.querySelector(".amap-head").getBoundingClientRect().top ? 1 : 0, document.getElementById("amap-btn").getClientRects().length]`)).toEqual([44, 44, 1, 0]);
        await page.eval(`history.back()`);
        await page.until(`${MAP}.hidden && ${LOG("visible")} && ${layers(0)} && ${SW("chat")}.getAttribute("aria-pressed") === "true"`, "the conversation again (Back)");
        await page.eval(`${SW("map")}.click()`);
        await page.until(`${SHOWN} && ${layers(1)}`, "the map screen again (Map)");
        await page.eval(`${SW("chat")}.click()`);
        await page.until(`${MAP}.hidden && ${LOG("visible")} && ${layers(0)}`, "the conversation again (Conversation)");
        await page.eval(`${SW("map")}.click()`);
        await page.until(`${SHOWN} && ${layers(1)}`, "the map screen once more");
        await viewport(page, null, { until: `${SHOWN} && ${layers(0)} && document.getElementById("amap-sw").getClientRects().length === 0`, what: "the pane beside the conversation again" });
        // the language: the map's words follow — (Stage 12.9t, D667; was English in every language, D632) the band, the
        // groups, the view buttons
        const WORDS = `[document.querySelector('#amap-map [data-band="todo"] .amap-bt').textContent, ...[...document.querySelectorAll("#amap-map .amap-g-t, #amap-map .amap-seg-b")].map((n) => n.textContent)]`;
        const was = await page.eval<string>(`PiaynI18n.locale()`);
        try {
          await page.eval(`PiaynI18n.setLocale("en")`);
          await page.until(`document.documentElement.lang === "en" && document.querySelector('#amap-map [data-band="todo"] .amap-bt')?.textContent === "To-do"`, "the map in English");
          expect(await page.eval<string[]>(WORDS)).toEqual(["To-do", "List", "Graph", "Tasks", "Chain"]);
          await page.eval(`PiaynI18n.setLocale("ko")`);
          await page.until(`document.documentElement.lang === "ko" && document.querySelector('#amap-map [data-band="todo"] .amap-bt')?.textContent === "할 일"`, "the map in Korean");
          expect(await page.eval<string[]>(WORDS)).toEqual(["할 일", "목록", "그래프", "개별 일", "이어진 일"]);
        } finally {
          await page.eval(`PiaynI18n.setLocale(${JSON.stringify(was)})`);
          await page.until(`document.documentElement.lang === ${JSON.stringify(was)}`, "the language as it was");
        }
        await page.eval(`${MAP}.focus()`);
        await page.key("Escape", "Escape", 27);
        await page.until(`${MAP}.hidden && ${layers(0)} && document.getElementById("amap-btn").getAttribute("aria-pressed") === "false"`, "the map closed");
        await page.eval(`localStorage.removeItem("piayn.agmap.w")`);
      } finally {
        await viewport(page, null);
        await postFromPage(page, `/api/sessions/${sid}/workflows/${run}/cancel`, {});
      }
    },
  },
  {
    // (Stage 12.3b, D625; design jobs §1) a plan of two jobs: a band per job, the ended one a line. (Stage 12.9h, D664)
    // no filter row; the ended jobs behind one folded line; the groups flat (no box), a chain of one card a level as wide
    // as the job's inside (640 at most), no line of links in the graph view; a card waiting with nothing beside its mark:
    // the mark in its title line (a phone too), the page not wider
    name: "agent-graph: a plan of two jobs — a band per job, the ended ones behind one folded line, flat groups, wide cards",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      await page.eval(`localStorage.removeItem("piayn.agmap.legend")`); // (Stage 12.4d: the first-use line shows)
      await submit(page, tool("todo", { set: [
        { id: "w1", title: "design", job: "Work map", state: "done" }, { id: "w2", title: "build", job: "Work map", state: "doing", after: ["w1"] }, { id: "w3", title: "check", job: "Work map", after: ["w2"], by: { subagent: "ci-wait" } },
        { id: "s1", title: "repro", job: "Scroll follow", state: "done" },
      ] }));
      await page.until(`!__piayn.busy && !__piayn.sending`, "the plan set");
      const JOBS = `[...document.querySelectorAll("#amap-map [data-job]")]`;
      try {
        // (Stage 12.3n) a desktop session with no record opens its pane by itself once a plan with open steps shows
        // (D610, auto.ts agmState). Not clicked: the top bar's button shows a moment before that opening (76 ms at CPU x6),
        // so "not shown yet, click" could land after it and close the pane as the person did (merge line, load 14, 5dd5febd)
        await page.until(`${SHOWN} && document.getElementById("amap-btn").getAttribute("aria-pressed") === "true" && ${JOBS}.length === 1 && ${CARD("todo/w3")}`, "the pane opened by itself with the open job's band");
        const ENDED = `${MAP}.querySelector(".amap-ended-b")`;
        expect(await page.eval<unknown[]>(`[${JOBS}.length, ${MAP}.querySelectorAll(".amap-jf, .amap-jf-b").length, ${JOBS}[0].querySelectorAll("path.amap-e").length, ${ENDED}.getAttribute("aria-expanded"), ${ENDED}.querySelector(".amap-jl-t").textContent]`))
          .toEqual([1, 0, 1, "false", "끝난 작업 1"]); // (Stage 12.4b: w1, the chain's done head, folded; Stage 12.9t, D667: Korean here)
        await page.until(`${Y("todo/w3")} > ${Y("todo/w2")} && ${FITS}`, "the job's graph top to bottom, inside the pane");
        // (Stage 12.9h, D664) flat: the chain no box; its cards the job's inner width (one card a level; 640 at most); no
        // line of links (the arrows say it); w3 (waiting, mine, no time): its mark in its title line, no first line
        const FLAT = `(() => { const g = ${JOBS}[0].querySelector(".amap-chain"), cs = getComputedStyle(g), gr = ${JOBS}[0].querySelector(".amap-graph--on"), w = ${CARD("todo/w3")}.getBoundingClientRect().width;
          return [cs.borderLeftWidth, cs.borderTopWidth, cs.backgroundColor, Math.abs(w - Math.min(640, gr.clientWidth)) <= 1, ${JOBS}[0].querySelectorAll(".amap-rel").length, !!${CARD("todo/w3")}.querySelector(".amap-l1"), !!${CARD("todo/w3")}.querySelector(".amap-tt > .amap-st--in"), parseFloat(getComputedStyle(${JOBS}[0].querySelector(".amap-job-c small")).fontSize)]; })()`;
        expect(await page.eval<unknown[]>(FLAT)).toEqual(["0px", "0px", "rgba(0, 0, 0, 0)", true, 0, false, true, 13.5]);
        // the Ended jobs line opens (a line a job): the ended job's line
        await page.eval(`${ENDED}.click()`);
        await page.until(`${JOBS}.length === 2 && ${JOBS}[1].classList.contains("amap-job--line") && ${ENDED}.getAttribute("aria-expanded") === "true"`, "the ended job's line under the opened Ended jobs line");
        // the job at work: its pill in --live (the state's colour, as a card's), the ended one's mark in another
        const live = await page.eval<string>(`(() => { const p = document.createElement("i"); p.style.color = "var(--live)"; document.body.append(p); const c = getComputedStyle(p).color; p.remove(); return c; })()`);
        expect(await page.eval<boolean[]>(`[getComputedStyle(${JOBS}[0].querySelector(".amap-job-st")).color === ${JSON.stringify(live)}, getComputedStyle(${JOBS}[1].querySelector(".amap-jl-k")).color === ${JSON.stringify(live)}]`)).toEqual([true, false]);
        expect(await page.eval<string[]>(LOOKS)).toEqual([]);
        // (Stage 12.4d, D635) the states as icons: every pill's, chip's and number's word off the screen (1 px), its title
        // there; the legend: the first-use line under the summary, ? opens what the icons mean inside the pane, the focus
        // in it; Esc closes it (the pane stays), the focus on ?; Got it: the line gone, kept in this browser
        expect(await page.eval<unknown[]>(`[[...document.querySelectorAll("#amap-map .amap-st--ico, #amap-map .amap-bw")].every((p) => p.title && p.querySelector(".amap-said").getBoundingClientRect().width <= 1), document.querySelectorAll("#amap-map .amap-st--ico").length > 0, !!${MAP}.querySelector(".amap-first")]`)).toEqual([true, true, true]);
        await legend(page);
        // (Stage 12.9p) the legend's descriptions: no lone last word (text-wrap: pretty), in English and in Korean
        const en = await legendLines(page, "en"), ko = await legendLines(page, "ko");
        expect([en.length, lone(en), ko.length, lone(ko)]).toEqual([9, 0, 9, 0]);
        await page.eval(`${MAP}.querySelector(".amap-first-ok").click()`);
        await page.until(`!${MAP}.querySelector(".amap-first") && localStorage.getItem("piayn.agmap.legend") === "1"`, "the first-use line gone, kept");
        // (Stage 12.9j) w3's owner chip (to hand to ci-wait, not started): the whole sentence shown on a desktop, its title
        // and name the same; the List view's cards 640 px at most too (the graph's BOX.max)
        const CHIP = `${CARD("todo/w3")}.querySelector(".amap-tl > .amap-by--plan")`;
        // (Stage 12.9o) no aria-label on the span (a screen reader may skip it): its title; what a screen reader reads of it
        // (Chrome's accessibility tree: the text nodes not ignored) the one sentence
        const chipSeen = `[${CHIP}.innerText.trim(), ${CHIP}.title, ${CHIP}.getAttribute("aria-label")]`;
        const axText = async (): Promise<string> => {
          const { result } = await page.send("Runtime.evaluate", { expression: CHIP });
          const { nodes } = await page.send("Accessibility.queryAXTree", { objectId: result.objectId, role: "StaticText" });
          const all = nodes as { ignored: boolean; role?: { value: string }; name?: { value: string } }[];
          return all.filter((n) => !n.ignored && n.role?.value === "StaticText").map((n) => n.name?.value ?? "").join("");
        };
        const [shown, title, named] = await page.eval<string[]>(chipSeen);
        // (Stage 12.9p) a card is a button: the card's name says the sentence ("To hand to ci-wait", not "handed to"), the
        // chip hidden from a screen reader (the sentence once)
        const cardName = async (): Promise<string> => {
          const { result } = await page.send("Runtime.evaluate", { expression: CARD("todo/w3") });
          const { nodes } = await page.send("Accessibility.getPartialAXTree", { objectId: result.objectId, fetchRelatives: false });
          return (nodes as { name?: { value: string } }[])[0]?.name?.value ?? "";
        };
        const said = await cardName();
        expect<unknown[]>([shown === title, named, title.includes("ci-wait"), title.length > "ci-wait".length, await axText(), said.includes(title), said.split("ci-wait").length - 1]).toEqual([true, null, true, true, "", true, 1]);
        await page.eval(`[...${MAP}.querySelectorAll(".amap-seg-b")][0].click()`);
        await page.until(`localStorage.getItem("piayn.agmap.view") === "list" && ${CARD("todo/w3")}`, "the List view");
        expect(await page.eval<string>(`getComputedStyle(${CARD("todo/w3")}).maxWidth`)).toBe("640px");
        await page.eval(`[...${MAP}.querySelectorAll(".amap-seg-b")][1].click()`);
        await page.until(`localStorage.getItem("piayn.agmap.view") === "graph" && ${MAP}.querySelector(".amap-graph--on")`, "the Graph view again");
        // a phone: the page no wider than the screen; w3's mark and title on one line, its card the job's inner width
        await viewport(page, { width: 390, height: 800, deviceScaleFactor: 1, mobile: true }, { until: `${SHOWN} && ${MAP}.getBoundingClientRect().width <= 390 && ${CARD("todo/w3")} && ${FITS}`, what: "the jobs on the phone" });
        await legend(page); // (Stage 12.4d: the legend inside the phone's screen)
        expect(await page.eval<unknown[]>(`(() => { const st = ${CARD("todo/w3")}.querySelector(".amap-st--in").getBoundingClientRect(), id = ${CARD("todo/w3")}.querySelector(".amap-id").getBoundingClientRect();
          return [document.documentElement.scrollWidth <= innerWidth, id.top < st.bottom && id.left >= st.right - 1]; })()`)).toEqual([true, true]);
        expect(await page.eval<unknown[]>(FLAT)).toEqual(["0px", "0px", "rgba(0, 0, 0, 0)", true, 0, false, true, 13.5]);
        // (Stage 12.9j) the phone: the owner chip shows its icon and the name only ("To hand to …" cut it to "To hand to ···"),
        // the sentence its title and name; dashed still (not handed yet)
        // (Stage 12.9o: the sentence is in innerText too, off the screen — what shows is what is wider than 1 px)
        const [pShown, pTitle] = await page.eval<string[]>(`[[...${CHIP}.querySelectorAll(".amap-byw, .amap-byo")].filter((e) => e.getBoundingClientRect().width > 1).map((e) => e.innerText.trim()).join(""), ${CHIP}.title]`);
        expect([pShown, pTitle === title, await page.eval<unknown[]>(`[${CHIP}.querySelector("svg")?.getBoundingClientRect().width > 0, getComputedStyle(${CHIP}).borderTopStyle, ${CHIP}.querySelector(".amap-byn").scrollWidth <= ${CHIP}.querySelector(".amap-byn").clientWidth + 1]`)])
          .toEqual(["ci-wait", true, [true, "dashed", true]]);
        // (Stage 12.9p; 12.9o: the chip's sentence) a screen reader: the card's name says the sentence, the chip nothing
        // (Stage 12.9q: the sentence not drawn at all, display none — was off the screen for a screen reader)
        expect([await axText(), (await cardName()).includes(title), await page.eval<unknown[]>(`[getComputedStyle(${CHIP}.querySelector(".amap-byw")).display, ${CHIP}.getAttribute("aria-hidden")]`)])
          .toEqual(["", true, ["none", "true"]]);
        // (Stage 12.9p) Show in chat at the head's right end on a phone as on a desktop (unfolded, then folded: its owners
        // in the head), the head and the page no wider
        const goGaps = async () => (await page.eval<[number, boolean][]>(GO_GAPS)).map(([gap, fits]) => [Math.abs(gap) <= 1, fits]);
        expect([await goGaps(), await page.eval<boolean>(`document.documentElement.scrollWidth <= innerWidth`)]).toEqual([[[true, true]], true]);
        await page.eval(`${JOBS}[0].querySelector(".amap-job-b").click()`);
        await page.until(`${JOBS}[0].querySelector(".amap-job-o") && !${CARD("todo/w3")}`, "the job folded, its owners in its head");
        expect([await goGaps(), await page.eval<boolean>(`document.documentElement.scrollWidth <= innerWidth`)]).toEqual([[[true, true]], true]);
        await page.eval(`${JOBS}[0].querySelector(".amap-job-b").click()`);
        await page.until(`${CARD("todo/w3")}`, "the job unfolded again");
      } finally {
        await viewport(page, null);
      }
    },
  },
] satisfies E2EStep[];
