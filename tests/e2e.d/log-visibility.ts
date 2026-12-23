// Stage 5.7p (D303; review R8 P6): the log on the items' real heights. The steps draw a made-up long log in the page
// (render(), the app's own; nothing is sent or stored; only the step's states are drawn: the session's own late ones are
// dropped, as in activity-fold): it opens at its end; an item that grows later (an image, a diagram, a skipped item drawn)
// is followed at the end while the log follows, not right after a hand in the log; Jump to latest lands at the end; Find
// puts a match far up in the log's middle (smooth, and with reduced motion); Load earlier keeps the place read, also
// without scroll anchoring (iOS Safari). Stage 5.7q: the items are content-visibility auto (an item off screen has an
// estimated height until drawn), and all of the above holds; in view, every part of every kind of row is where it is with
// every item drawn (no containment: #log.log-drawn). Stage 12.1u: at the end, many tool calls at once are followed (a desktop
// and a phone), a person's wheel up still stops it; a step's made-up reader scroll starts with a wheel, as a person's does.
// Stage 12.3c: at the end, a row grown by its job chips and the to-do line above the composer keep it there.
// Stage 12.8c: on a phone, a finger's weak drag up from the end (Chrome's touch input) stops following at once, in a
// stopped session and a streaming one; dragged back to the end it follows again.
import { expect } from "bun:test";
import { freshSession, laterSession, osMedia, postFromPage, viewport, type E2ECtx, type E2EStep } from "../helpers/e2e.ts";

/** 400 items: 200 questions and answers of different lengths (answer 20 holds "lvneedle"). */
const ITEMS = `(() => { const items = []; for (let i = 0; i < 200; i++) {
  items.push({ type: "user", text: "question " + i, entryId: 1000 + 2 * i });
  items.push({ type: "assistant", text: "answer " + i + " " + "word ".repeat(40 + (i % 7) * 40) + (i === 20 ? " lvneedle" : ""), entryId: 1001 + 2 * i });
} return items; })()`;
/** Only states marked e2eLV are drawn from here on (the session's own late ones would draw its real, empty log). */
const ONLY_MINE = `(() => { const real = __piayn.render; window.__e2eLVReal = window.__e2eLVReal || real; __piayn.render = function (state, cached) { if (state && state.e2eLV) return real(state, cached); window.__e2eLVDropped = (window.__e2eLVDropped || 0) + 1; }; })()`;
/**
 * (Stage 11.7n) The app's own render back at a step's end: the next step's new session in the same document
 * (laterSession) draws its own state first. (A step that failed leaves it changed: the next one's laterSession loads the
 * page afresh then.)
 */
const MINE_DONE = `(() => { if (window.__e2eLVReal) { __piayn.render = window.__e2eLVReal; delete window.__e2eLVReal; } })()`;
const DRAW = (earlier = false) => `__piayn.render({ ...__piayn.lastState, items: ${ITEMS}, busy: false, live: null, earlier: ${earlier}, e2eLV: true })`;
/**
 * (Stage 12.3c, D625) The log with a todo card of two new jobs after the last question (its row gets their chips) and the
 * plan's jobs in the state (the to-do line comes above the composer).
 */
const JOBS = `(() => { const items = ${ITEMS}, js = [{ id: "j1", name: "Scroll follow", done: 1, total: 2, new: true }, { id: "j2", name: "Tool names", done: 0, total: 1, new: true }];
  items.splice(399, 0, { type: "tool", id: "td", name: "todo", args: {}, status: "done", output: "", entryId: 2999, progress: { done: 1, total: 3, jobs: js } });
  __piayn.render({ ...__piayn.lastState, items, busy: false, live: null, earlier: false, e2eLV: true,
    progress: { done: 1, total: 3, source: "todo", steps: [], nodes: [], jobs: js.map((j, i) => ({ ...j, state: i ? "open" : "doing", at: 1, lastAt: 1 })) } }); })()`;
/** How far the log is from its end (px), and whether it follows. */
const GAP = `(() => { const l = document.getElementById("log"); return { gap: Math.round(l.scrollHeight - l.scrollTop - l.clientHeight), stick: __piayn.stick }; })()`;
const AT_END = `(() => { const l = document.getElementById("log"); return { end: l.scrollHeight - l.scrollTop - l.clientHeight < 2, stick: __piayn.stick }; })()`;
const FRAMES = `new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(1))))`;
/** The last item grows by a long paragraph, as an image or a diagram does when it loads. */
const GROW = `(() => { const p = document.createElement("p"); p.textContent = "grown ".repeat(1500); document.querySelector("#col > [data-key]:last-child").append(p); })()`;
/** A log of every kind of row: questions, answers with a list, a table and code, thinking, tool cards, groups of calls. */
const MIXED = `(() => { const items = [], fence = "\\u0060\\u0060\\u0060"; for (let i = 0; i < 40; i++) {
  const e = 5000 + i * 10;
  items.push({ type: "user", text: "question " + i + (i % 3 ? "" : "\\nsecond line\\nthird line"), entryId: e });
  if (i % 4 === 1) items.push({ type: "thinking", text: "thinking " + i + " " + "idea ".repeat(30), entryId: e + 1 });
  if (i % 4 === 2) for (let k = 0; k < 3; k++) items.push({ type: "tool", id: "t" + i + "-" + k, name: "read", args: { path: "src/f" + k + ".ts" }, status: "done", output: "line\\n".repeat(5 + k), entryId: e + 2 + k });
  if (i % 4 === 3) items.push({ type: "tool", id: "b" + i, name: "bash", args: { command: "ls -la" }, status: "done", output: "a\\nb\\nc", entryId: e + 5 });
  items.push({ type: "assistant", text: "answer " + i + "\\n\\n- one\\n- two\\n\\n| a | b |\\n|---|---|\\n| 1 | 2 |\\n\\n" + fence + "js\\nconst x = " + i + ";\\n" + fence + "\\n\\n" + "word ".repeat(20 + (i % 5) * 30), entryId: e + 6 });
} __piayn.render({ ...__piayn.lastState, items, busy: false, live: null, earlier: false, e2eLV: true }); })()`;
// (Stage 9.8d, D459) the log runs under the floating top bar and composer: "in view" is its scrollport less the scroll
// padding they take (VIEW: the log's box, its top and bottom moved in), where a find match centers and a scroll lands;
// PARTS reads the items between the log's padding (the room they leave); a part not drawn (display:none: a 0 x 0 box at
// the page's corner) is "none", not its place against an item that may sit at a fraction of a pixel
const VIEW = `((l) => { const b = l.getBoundingClientRect(), s = getComputedStyle(l); return { top: b.top + parseFloat(s.scrollPaddingTop), bottom: b.bottom - parseFloat(s.scrollPaddingBottom) }; })(document.getElementById("log"))`;
/**
 * The parts of the items in view, each against its item's box (with the item's size), as drawn now and with every item
 * drawn (#log.log-drawn: no containment), and the items' content-visibility in each case.
 *   (Stage 12.4u) The same items both times, those in view as drawn now: drawing every item gives the items above their
 * real heights (never drawn: 120 px each), and whether the log keeps its place for that (scroll anchoring, in this
 * synchronous read) is the browser's — Chrome kept it with the log at its end, not with it 817 px above (the step's
 * scroll to the end came before the items there were drawn taller; the growth is not followed within 500 ms of the
 * step's wheel), and items further up were "in view" then (merge lane at load 9.6; 3 of 14 runs under taskset -c 0).
 */
const PARTS = `(() => { const log = document.getElementById("log"), lr = ${VIEW.replace(/scrollPadding/g, "padding")};
  const seen = [...document.querySelectorAll("#col > [data-key]")].filter((n) => { const r = n.getBoundingClientRect(); return r.bottom > lr.top && r.top < lr.bottom; });
  const take = () => seen.map((n) => { const r = n.getBoundingClientRect(); return [n.dataset.key, Math.round(r.width), Math.round(r.height), ...[...n.querySelectorAll("*")].map((c) => { const q = c.getBoundingClientRect(); return !q.width && !q.height ? "none" : [Math.round(q.left - r.left), Math.round(q.top - r.top), Math.round(q.width), Math.round(q.height)].join(","); })]; });
  const cv = () => [...new Set([...document.querySelectorAll("#col > [data-key]")].map((n) => getComputedStyle(n).contentVisibility))];
  const plain = take(), plainCv = cv();
  log.classList.add("log-drawn");
  const drawn = take(), drawnCv = cv();
  log.classList.remove("log-drawn");
  return { same: JSON.stringify(plain) === JSON.stringify(drawn), items: plain.length, parts: plain.reduce((n, p) => n + p.length - 3, 0), plainCv, drawnCv }; })()`;
/** Where `key`'s item is against the log's middle (px; 0: centered). */
const OFF_CENTER = (key: string) => `(() => { const l = ${VIEW}, n = document.querySelector('#col > [data-key="${key}"]').getBoundingClientRect();
  return Math.round((n.top + n.height / 2) - (l.top + l.bottom) / 2) + 0; })()`; // (+ 0: a -0 does not come back by value — CDP gives undefined; Stage 9.8f)

/**
 * (Stage 12.1u) Many tool calls at once: states of a run growing by a call every 3 ms (faster than frames: a state comes
 * between the log's scroll to its end and that scroll's event), then done (its group folds). Resolves with what the
 * log's scroll events and every frame saw: frames or events not following, with Jump to latest shown, scroll events.
 */
const BURST = (n: number) => `new Promise((done) => { const l = document.getElementById("log"), j = document.getElementById("jump-latest"), seen = { off: 0, shown: 0, events: 0 };
  const look = () => { if (!__piayn.stick) seen.off++; if (!j.hidden) seen.shown++; };
  const onScroll = () => { seen.events++; look(); }; // (after the log's own listener)
  l.addEventListener("scroll", onScroll);
  let on = true; const f = () => { if (on) { look(); requestAnimationFrame(f); } }; requestAnimationFrame(f);
  const st = (k, live) => { const items = ${ITEMS}; for (let i = 0; i < k; i++) items.push({ type: "tool", id: "lv" + i, name: "bash", args: { command: "seq " + i }, status: live && i === k - 1 ? "running" : "done", output: "line\\n".repeat(3 + (i % 5) * 4), entryId: 3000 + i });
    if (!live) items.push({ type: "assistant", text: "done " + "word ".repeat(40), entryId: 3100 });
    return { ...__piayn.lastState, items, busy: live, live: null, earlier: false, e2eLV: true }; };
  let k = 0; const tick = () => { k++; __piayn.render(st(k, true)); if (k < ${n}) { setTimeout(tick, 3); return; }
    setTimeout(() => { __piayn.render(st(k, false)); requestAnimationFrame(() => requestAnimationFrame(() => { on = false; l.removeEventListener("scroll", onScroll); done(seen); })); }, 100); };
  tick(); })`;
/** (Stage 12.1u) A person's wheel up over the log (three notches, Chrome's own input). */
const wheelUp = async (page: E2ECtx["page"]) => {
  const at = await page.eval<number[]>(`(() => { const b = document.getElementById("log").getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; })()`);
  for (let i = 0; i < 3; i++) await page.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: at[0], y: at[1], deltaX: 0, deltaY: -400 });
};

/**
 * (Stage 12.8c, D661) A finger's slow drag over the log's middle, Chrome's own touch input (8 moves, 30 ms apart): `dy`
 * > 0 moves the finger down (the log scrolls up, to earlier items); the finger rests 300 ms before it lifts (no fling)
 * unless `fling`.
 */
const drag = async (page: E2ECtx["page"], dy: number, fling = false) => {
  const at = await page.eval<number[]>(`(() => { const b = document.getElementById("log").getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2 - ${dy > 0 ? 150 : -150}]; })()`);
  await page.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: at[0], y: at[1] }] });
  for (let i = 1; i <= 8; i++) {
    await page.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: at[0], y: at[1] + (i * dy) / 8 }] });
    await new Promise((r) => setTimeout(r, 30));
  }
  if (!fling) await new Promise((r) => setTimeout(r, 300)); // (held still before the lift: no fling)
  await page.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
};
/** (Stage 12.8c) The last item grows by a few lines. */
const GROW_SOME = GROW.replace("repeat(1500)", "repeat(20)");
/** (Stage 12.8c) A streaming run's state: the 400 items, then `k` calls, the last one running. */
const STREAM = (k: number) => `(() => { const items = ${ITEMS}; for (let i = 0; i < ${k}; i++) items.push({ type: "tool", id: "ls" + i, name: "bash", args: { command: "seq " + i }, status: i === ${k} - 1 ? "running" : "done", output: "line\\n".repeat(3 + (i % 5) * 4), entryId: 4000 + i });
  __piayn.render({ ...__piayn.lastState, items, busy: true, live: null, earlier: false, e2eLV: true }); })()`;

export default [
  {
    name: "log visibility (Stage 5.7p): a long log opens at its end, an item that grows later is followed there (not right after a hand in the log), Jump to latest lands at the end",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      await page.until(`!!__piayn.lastState && !!__piayn.current`, "the session's state");
      await page.eval(ONLY_MINE);
      await page.eval(DRAW());
      await page.until(`document.querySelectorAll("#col > [data-key]").length >= 400`, "the 400 items");
      // (Stage 5.7q) the items near the end are drawn after the state's scroll: the log comes to its end as they are
      // (the items are laid out at the frames after the drawing: the end is read once they were, twice in a row)
      const END = `(() => { const l = document.getElementById("log"); return __piayn.stick && l.scrollHeight - l.scrollTop - l.clientHeight < 2; })()`;
      await page.until(END, "the log at its end, following", 3000);
      await page.eval(FRAMES);
      await page.until(END, "the log at its end, following, a frame later", 3000);
      // grown later, no state: followed (the log's ResizeObserver; before 5.7p it stayed where the state put it). Its
      // scroll events are noted for the failure's message (a frame's order is the browser's)
      await page.eval(`(() => { const l = document.getElementById("log"); window.__e2eLVScrolls = [];
        l.addEventListener("scroll", () => window.__e2eLVScrolls.push([Math.round(l.scrollTop), Math.round(l.scrollHeight - l.scrollTop - l.clientHeight), __piayn.stick, Math.round(performance.now() - __piayn.logTouchedAt)])); })()`);
      await page.eval(GROW);
      await page.eval(FRAMES);
      try { await page.until(END, "the grown end followed", 2000); }
      catch (e) { throw new Error(`${(e as Error).message}: ${JSON.stringify(await page.eval(`({ scrolls: window.__e2eLVScrolls, touched: Math.round(performance.now() - __piayn.logTouchedAt), drawn: document.getElementById("log").classList.contains("log-drawn"), dropped: window.__e2eLVDropped || 0 })`))}`); }
      // a press in the log (a card opened at the end by a click): its time is taken; within 500 ms of one, with the log
      // where it was pressed, a growth is not followed (the card stays where it was opened) and Jump to latest shows
      // (Stage 12.4y: following, but nothing may come to take it to the end); later it is followed again, the button hidden
      const JUMP = `!document.getElementById("jump-latest").hidden`;
      await page.eval(`document.getElementById("log").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))`);
      expect(await page.eval<number>(`performance.now() - __piayn.logTouchedAt`)).toBeLessThan(5000);
      await page.eval(`__piayn.logTouchedAt = performance.now() + 60000`); // (just touched, whatever the load: no clock in the check)
      await page.eval(GROW);
      await page.eval(FRAMES);
      expect([(await page.eval<any>(GAP)).gap > 100, await page.eval<boolean>(JUMP)]).toEqual([true, true]);
      await page.eval(`__piayn.logTouchedAt = -Infinity`);
      await page.eval(GROW);
      await page.eval(FRAMES);
      expect([await page.eval<any>(AT_END), await page.eval<boolean>(JUMP)]).toEqual([{ end: true, stick: true }, false]);
      // (Stage 12.4y, D642) a person's wheel up, then down to the end (Chrome's own input), and the last item grows at
      // once (an answer streaming; a wheel event just before it: within 500 ms of a hand, whatever the load): followed,
      // at the end (before, it stayed off its end, following, with no Jump to latest — 817 px in 12.4u)
      await wheelUp(page);
      await page.until(`!__piayn.stick`, "the wheel up: not following", 3000);
      const mid = await page.eval<number[]>(`(() => { const b = document.getElementById("log").getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; })()`);
      for (let i = 0; i < 4; i++) await page.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: mid[0], y: mid[1], deltaX: 0, deltaY: 4000 });
      await page.until(END, "the wheel down: at the end, following", 3000);
      await page.eval(`(() => { document.getElementById("log").dispatchEvent(new WheelEvent("wheel", { bubbles: true })); ${GROW}; })()`);
      await page.eval(FRAMES);
      try { await page.until(`${END} && !(${JUMP})`, "the end grown right after the wheel to it: followed", 2000); }
      catch (e) { throw new Error(`${(e as Error).message}: ${JSON.stringify([await page.eval(GAP), await page.eval(JUMP)])}`); }
      await page.eval(`__piayn.logTouchedAt = -Infinity`); // (the burst below: no hand before it, whatever the load)
      // (Stage 12.1u) at the end, many tool calls at once: followed all along (no frame or scroll event off, Jump to latest
      // never shown; before, the event of the log's scroll to its end, read after more calls came, stopped it), at the
      // end once the group folds
      const burst = async (what: string) => {
        const seen = await page.eval<any>(BURST(24));
        expect([what, seen.off, seen.shown, seen.events > 0]).toEqual([what, 0, 0, true]);
        await page.until(END, `${what}: the log at its end after the burst, following`, 3000);
      };
      await burst("a desktop");
      // (Stage 12.3c, D625) at the end, the last question's row grows by its job chips and the to-do line comes above the
      // composer (the log's room shrinks): still at the end, following
      await page.eval(JOBS);
      await page.eval(FRAMES);
      await page.until(END, "the log at its end with the job chips and the to-do line, following", 3000);
      expect(await page.eval<[string[], boolean]>(`[[...document.querySelectorAll("#col .job-chip")].map((c) => c.closest("[data-key]").dataset.itype + ":" + c.dataset.job), !!document.getElementById("job-line")]`))
        .toEqual([["user:j1", "user:j2"], true]);
      await page.eval(DRAW());
      // a person's wheel up while the calls come: not following, Jump to latest shown, the log stays where it was put
      await page.eval(`window.__e2eLVBurst = ${BURST(24)}`);
      await wheelUp(page);
      await page.eval(`window.__e2eLVBurst`);
      expect([await page.eval<boolean>(`__piayn.stick || document.getElementById("jump-latest").hidden`), (await page.eval<any>(GAP)).gap > 300]).toEqual([false, true]);
      // scrolled to the top: not following; Jump to latest (smooth) lands at the end and follows again
      await page.eval(`(() => { const l = document.getElementById("log"); l.dispatchEvent(new WheelEvent("wheel")); l.scrollTop = 0; l.dispatchEvent(new Event("scroll")); })()`);
      await page.until(`!__piayn.stick && !document.getElementById("jump-latest").hidden`, "Jump to latest shown");
      await page.eval(`document.getElementById("jump-latest").click()`);
      await page.until(`(() => { const l = document.getElementById("log"); return __piayn.stick && l.scrollHeight - l.scrollTop - l.clientHeight < 2 && !l.classList.contains("log-drawn"); })()`, "at the end, following, every item drawn no more", 5000);
      // a desktop: the composer's box ready to type in
      expect(await page.eval(`document.activeElement && document.activeElement.id`)).toBe("text");
      // (Stage 11.2f) a phone (390 px, touch): a tap on Jump to latest scrolls to the end only, the box not focused (its
      // keyboard would come up over the log)
      try {
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
        await viewport(page, { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
        await page.until(`innerWidth === 390 && matchMedia("(pointer: coarse)").matches`, "390 px, touch");
        await page.until(END, "a phone: the log at its end, following", 3000);
        await burst("a phone");
        // (Stage 12.8c, D661) a finger's weak drag up from the end (20-70 px; before, within atBottom's 80 px it still
        // followed and the next state or growth put it back at the end: Samsung Internet's shaking log) stops following
        // at once and the log stays where the finger left it, through later states and growth, a stopped session's and
        // a streaming one's; Jump to latest shows. Dragged back down to the end: following again, Jump to latest hidden,
        // the next growth followed
        const weak: any[] = [];
        for (const what of ["stopped", "streaming"]) {
          await page.eval(what === "stopped" ? DRAW() : STREAM(1));
          await page.until(END, `${what}: at the end, following`, 3000);
          await page.eval(`__piayn.logTouchedAt = -Infinity`);
          await drag(page, 48);
          await page.eval(FRAMES);
          const top = await page.eval<number>(`document.getElementById("log").scrollTop`);
          const gap = (await page.eval<any>(GAP)).gap;
          for (let k = 2; k <= 4; k++) { await page.eval(what === "stopped" ? DRAW() : STREAM(k)); await page.eval(GROW_SOME); await page.eval(FRAMES); }
          weak.push([what, gap >= 20 && gap < 80, Math.abs((await page.eval<number>(`document.getElementById("log").scrollTop`)) - top) < 1, await page.eval<boolean>(`__piayn.stick`), await page.eval<boolean>(JUMP)]);
          for (let n = 0; n < 3 && !(await page.eval<boolean>(END)); n++) { await drag(page, -400, true); await page.eval(FRAMES); } // (a fling's length is Chrome's)
          try { await page.until(`${END} && !(${JUMP})`, `${what}: dragged back to the end, following`, 3000); }
          catch (e) { throw new Error(`${(e as Error).message}: ${JSON.stringify([weak, await page.eval(GAP), await page.eval(JUMP)])}`); }
          await page.eval(what === "stopped" ? GROW_SOME : STREAM(5));
          await page.eval(FRAMES);
          await page.until(`${END} && !(${JUMP})`, `${what}: the next growth followed`, 3000);
        }
        expect(weak).toEqual([["stopped", true, true, false, true], ["streaming", true, true, false, true]]);
        await page.eval(`document.activeElement && document.activeElement.blur()`);
        await page.eval(`(() => { const l = document.getElementById("log"); l.dispatchEvent(new WheelEvent("wheel")); l.scrollTop = 0; l.dispatchEvent(new Event("scroll")); })()`);
        await page.until(`!__piayn.stick && !document.getElementById("jump-latest").hidden`, "a phone: Jump to latest shown");
        const at = await page.eval<number[]>(`(() => { const b = document.getElementById("jump-latest").getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; })()`);
        await page.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: at[0], y: at[1] }] });
        await page.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        await page.until(`(() => { const l = document.getElementById("log"); return __piayn.stick && l.scrollHeight - l.scrollTop - l.clientHeight < 2 && !l.classList.contains("log-drawn"); })()`, "a phone: at the end, following", 5000);
        expect(await page.eval(`document.activeElement && document.activeElement.id`)).not.toBe("text");
      } finally {
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: false });
        await viewport(page, null);
      }
      await page.until(`innerWidth > 899`, "the desktop size");
      await page.eval(MINE_DONE);
    },
  },
  {
    name: "log visibility (Stage 5.7p): Find puts a match far up in the log's middle, smooth and with reduced motion",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      await laterSession(ctx);
      await page.until(`!!__piayn.lastState && !!__piayn.current`, "the session's state");
      await page.eval(ONLY_MINE);
      await page.eval(DRAW());
      await page.until(`document.querySelectorAll("#col > [data-key]").length >= 400`, "the 400 items");
      await page.eval(FRAMES);
      const key = await page.eval<string>(`document.querySelector('#col > [data-eid="1041"]').dataset.key`);
      // (the server found it: its match, as runFind keeps it; findGo places it)
      const go = `(() => { __piayn.openFind(); Object.assign(__piayn.find, { sid: __piayn.current, q: "lvneedle", matches: [{ entryId: 1041, type: "assistant", n: 0 }], total: 1, i: -1 }); return __piayn.findGo(0, false); })()`;
      // the scroll at rest: the same place for 10 frames in a row (a smooth scroll moves every frame), at most 5 s
      const settled = `new Promise((r) => { const l = document.getElementById("log"); let last = -1, same = 0; setTimeout(() => r(false), 5000);
        const f = () => { same = l.scrollTop === last ? same + 1 : 0; last = l.scrollTop; if (same >= 10 && !l.classList.contains("log-drawn")) r(true); else requestAnimationFrame(f); }; requestAnimationFrame(f); })`;
      try {
        for (const reduce of [false, true]) {
          await osMedia(page, [{ name: "prefers-reduced-motion", value: reduce ? "reduce" : "no-preference" }]);
          await page.eval(`(() => { const l = document.getElementById("log"); l.dispatchEvent(new WheelEvent("wheel")); l.scrollTop = l.scrollHeight; l.dispatchEvent(new Event("scroll")); })()`);
          await page.eval(FRAMES);
          await page.eval(go);
          await page.until(`document.querySelector('#col > [data-key="${key}"]').dataset.find === "1"`, "the match marked");
          expect([reduce, await page.eval<boolean>(settled)]).toEqual([reduce, true]);
          expect([reduce, Math.abs(await page.eval<number>(OFF_CENTER(key))) < 4]).toEqual([reduce, true]);
          await page.eval(`__piayn.closeFind(false)`);
        }
      } finally {
        await osMedia(page);
      }
      await page.eval(MINE_DONE);
    },
  },
  {
    name: "log visibility (Stage 5.7p): Load earlier keeps the place read, and so does the masking switch that drops the loaded items (Stage 13.0k), with scroll anchoring and without",
    timeout: 60_000,
    async run(ctx) {
      const { page } = ctx;
      await laterSession(ctx);
      await page.until(`!!__piayn.lastState && !!__piayn.current`, "the session's state");
      await page.eval(ONLY_MINE);
      // the history's page: 60 earlier items (the server's GET /history answer, made up in the page for this session)
      await page.eval(`(() => { const real = window.fetch; window.__e2eLVFetch = real;
        window.fetch = (u, o) => String(u).includes("/history?before=") ? Promise.resolve(new Response(JSON.stringify({ hasMore: false,
          items: Array.from({ length: 60 }, (_, i) => ({ type: i % 2 ? "assistant" : "user", text: "earlier " + i + " " + "word ".repeat(30 + (i % 5) * 50), entryId: 100 + i })) }),
          { headers: { "content-type": "application/json" } })) : real(u, o); })()`);
      try {
        let on = false; // (the "secret-masking" switch: off by default)
        for (const anchor of ["none", "auto"]) {
          await page.eval(`(() => { __piayn.resetEarlier(__piayn.current); document.getElementById("log").style.overflowAnchor = "${anchor}"; })()`);
          await page.eval(DRAW(true));
          await page.until(`document.querySelectorAll("#col > [data-key]").length >= 400 && !document.getElementById("earlier-btn").hidden`, "the items and Load earlier");
          // read near item 100: scrolled there (not following), its place against the log's top noted once drawn
          await page.eval(`(() => { const l = document.getElementById("log"), n = document.querySelector('#col > [data-eid="1100"]');
            l.dispatchEvent(new WheelEvent("wheel")); l.scrollTop += n.getBoundingClientRect().top - l.getBoundingClientRect().top - 60; l.dispatchEvent(new Event("scroll")); })()`);
          await page.eval(FRAMES);
          const top = `document.querySelector('#col > [data-eid="1100"]').getBoundingClientRect().top - document.getElementById("log").getBoundingClientRect().top`;
          const before = await page.eval<number>(top);
          expect(await page.eval<boolean>(`__piayn.stick`)).toBe(false);
          await page.eval(`document.getElementById("earlier-btn").click()`);
          await page.until(`document.querySelectorAll("#hist > [data-key]").length >= 60 && !__piayn.earlier.loading`, "the earlier items in #hist");
          await page.eval(FRAMES);
          expect([anchor, Math.abs((await page.eval<number>(top)) - before) < 2]).toEqual([anchor, true]);
          // (Stage 13.0k) the "secret-masking" switch turned (the server's own event): the loaded items go, the place stays
          const turn = async (loaded: boolean) => {
            await page.eval(`(() => { window.__e2eLVLists = 0; const f = window.fetch; window.__e2eLVTurn = f; window.fetch = (u, o) => { if (/\\/api\\/sessions(\\?|$)/.test(String(u))) window.__e2eLVLists++; return f(u, o); }; })()`);
            expect(await postFromPage(page, "/api/extensions", { id: "secret-masking", on: (on = !on) })).toBe(200);
            await page.until(`window.__e2eLVLists > 0${loaded ? ` && !document.querySelector("#hist > [data-key]")` : ""}`, "the masking switch's event taken", 5000);
            await page.eval(`(() => { window.fetch = window.__e2eLVTurn; })()`);
            await page.eval(FRAMES);
          };
          const again = async () => {
            await page.eval(`document.getElementById("earlier-btn").click()`);
            await page.until(`document.querySelectorAll("#hist > [data-key]").length >= 60 && !__piayn.earlier.loading`, "the earlier items again");
            await page.eval(FRAMES);
          };
          await turn(true);
          expect([anchor, "a live item read", Math.abs((await page.eval<number>(top)) - before) < 2, await page.eval<boolean>(`__piayn.stick`)]).toEqual([anchor, "a live item read", true, false]);
          // nothing loaded: nothing moves
          const still = await page.eval<number>(`document.getElementById("log").scrollTop`);
          await turn(false);
          expect([anchor, "nothing loaded", await page.eval<number>(`document.getElementById("log").scrollTop`)]).toEqual([anchor, "nothing loaded", still]);
          // a loaded item read: the first live item comes in view, at its top
          await again();
          await page.eval(`(() => { const l = document.getElementById("log"), n = document.querySelectorAll("#hist > [data-key]")[20];
            l.dispatchEvent(new WheelEvent("wheel")); l.scrollTop += n.getBoundingClientRect().top - l.getBoundingClientRect().top - 60; l.dispatchEvent(new Event("scroll")); })()`);
          await page.eval(FRAMES);
          await turn(true);
          const first = await page.eval<[number, number, number]>(`(() => { const v = ${VIEW}, n = document.querySelector("#col > [data-key]").getBoundingClientRect(); return [n.top, v.top, v.bottom]; })()`);
          expect([anchor, "a loaded item read", first[0] >= first[1] - 2 && first[0] < first[2] - 100]).toEqual([anchor, "a loaded item read", true]);
          // following the end: at the end still
          await again();
          await page.eval(`document.getElementById("jump-latest").click()`);
          await page.until(`(() => { const s = ${AT_END}; return s.end && s.stick && !document.getElementById("log").classList.contains("log-drawn"); })()`, "at the end, following", 5000);
          await turn(true);
          expect([anchor, await page.eval<any>(AT_END)]).toEqual([anchor, { end: true, stick: true }]);
        }
      } finally {
        await postFromPage(page, "/api/extensions", { id: "secret-masking", on: null });
        await page.eval(`(() => { if (window.__e2eLVFetch) window.fetch = window.__e2eLVFetch; document.getElementById("log").style.overflowAnchor = ""; })()`);
      }
      await page.eval(MINE_DONE);
    },
  },
  {
    name: "log visibility (Stage 5.7q): the log's items are content-visibility auto (visible while a scroll lands); in view each part of every kind of row is where it is with every item drawn",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      await laterSession(ctx);
      await page.until(`!!__piayn.lastState && !!__piayn.current`, "the session's state");
      await page.eval(ONLY_MINE);
      await page.eval(MIXED);
      await page.until(`document.querySelectorAll("#col > .tool-group").length >= 5 && !!document.querySelector("#col > details.reasoning")`, "every kind of row");
      // at the end, in the middle, at the top: the items in view, the same parts at the same places with every item drawn
      for (const at of ["end", "middle", "top"]) {
        await page.eval(`(() => { const l = document.getElementById("log"); l.dispatchEvent(new WheelEvent("wheel")); l.scrollTop = ${at === "end" ? "l.scrollHeight" : at === "top" ? "0" : "l.scrollHeight / 2"}; l.dispatchEvent(new Event("scroll")); })()`);
        await page.eval(FRAMES);
        const r = await page.eval<any>(PARTS);
        expect([at, r.same, r.plainCv, r.drawnCv]).toEqual([at, true, ["auto"], ["visible"]]);
        expect(r.items).toBeGreaterThan(1);
        expect(r.parts).toBeGreaterThan(20);
      }
    },
  },
] satisfies E2EStep[];
