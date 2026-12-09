// Stage 10.9x (D553; user 2026-12-09: "a command's card opened and closed at once"): a tool card stays folded in every
// state and shows its preview under the row — a command's last 3 lines while it runs (they follow its newest output) and
// the same once it is done, so the row's height does not change back; a script's newest calls with "… N more"; a
// failure folded with its tail. A click opens the whole body (the preview hides). Following the log's end does not move
// as the preview's text changes, and on a 390 px phone nothing runs past the screen's edge. Made-up states in the page
// (render(), the app's own; nothing is sent or stored), as tests/e2e.d/activity-fold.ts.
import { expect } from "bun:test";
import { freshSession, viewport, type E2EStep } from "../helpers/e2e.ts";

/** A state: `fill` answers, then a bash call (its output, its status), a script with `calls` calls and a failed command. */
const STATE = (out: string, status: string, fill = 0) => `(() => {
  const items = [{ type: "user", text: "go", entryId: 1 }];
  for (let i = 0; i < ${fill}; i++) items.push({ type: "assistant", text: "filler line " + i + "\\n\\nmore", entryId: 10 + i });
  items.push({ type: "assistant", text: "running it", entryId: 90 });
  items.push({ type: "tool", id: "pk-b", name: "bash", args: { command: "bun test src/login" }, status: ${JSON.stringify(status)}, output: ${JSON.stringify(out)}, entryId: 100 });
  __piayn.render({ ...__piayn.lastState, items, busy: ${JSON.stringify(status)} === "running", live: null, e2ePeek: true });
})()`;
const OTHERS = `(() => {
  const calls = []; for (let i = 0; i < 5; i++) calls.push({ id: i + 1, name: i % 2 ? "bash" : "read", target: i % 2 ? "git status" : "src/auth" + i + ".ts", path: "src/auth" + i + ".ts", status: "ok", durationMs: 40 });
  const items = [{ type: "user", text: "go", entryId: 1 }, { type: "assistant", text: "a script", entryId: 2 },
    { type: "tool", id: "pk-s", name: "codemode", args: { code: "const a = await read('src/auth.ts');" }, status: "done", calls, output: "", entryId: 200 },
    { type: "assistant", text: "and a failure", entryId: 3 },
    { type: "tool", id: "pk-f", name: "bash", args: { command: "bun run lint" }, status: "error", output: "src/a.ts:1 bad\\nsrc/b.ts:2 bad\\nsrc/c.ts:3 bad\\n\\nCommand exited with code 1", entryId: 201 }];
  __piayn.render({ ...__piayn.lastState, items, busy: false, live: null, e2ePeek: true });
})()`;
/**
 * A card's look: [open?, the preview's lines (shown ones only), its row's height (the summary's: a folded card is that;
 * the log's rows are content-visibility:auto, whose size while skipped is a guess), its preview's right edge <= the card's].
 */
const CARD = (id: string) => `(() => {
  const c = document.querySelector('#col details.tool[data-key="t:${id}"]');
  if (!c) return null;
  const pk = c.querySelector(":scope > summary > .tool-peek"), shown = !!pk && pk.getClientRects().length > 0;
  const lines = shown ? [...pk.querySelectorAll(".pk-line")].map((l) => l.textContent) : [];
  return [c.open, lines, Math.round(c.querySelector(":scope > summary").getBoundingClientRect().height), !shown || pk.getBoundingClientRect().right <= c.getBoundingClientRect().right + 0.5];
})()`;
const LOG_END = `(() => { const l = document.getElementById("log"); return Math.abs(l.scrollHeight - l.scrollTop - l.clientHeight) < 2; })()`;

export default [
  {
    name: "tool peek (Stage 10.9x, D553): a running command's card folded with its last 3 lines, the same height done; a click opens it whole; a script's calls; a failure; the log's end kept; on a phone",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      await page.until(`!!__piayn.lastState && !!__piayn.current`, "the session's state");
      // only the step's made-up states are drawn from here on (a late state of the session's own would draw the real log)
      await page.eval(`(() => { const real = __piayn.render; __piayn.render = function (state, cached) { if (state && state.e2ePeek) return real(state, cached); }; })()`);
      try {
        for (const width of [1280, 390]) {
          await viewport(page, { width, height: 800, deviceScaleFactor: 1, mobile: width < 600 });
          // just started, no output yet: one line (no room held for lines that may never come)
          await page.eval(STATE("", "running"));
          await page.until(`!!document.querySelector('#col details.tool[data-key="t:pk-b"]')`, "the running command's card");
          const [, none, h0] = (await page.eval<[boolean, string[], number, boolean]>(CARD("pk-b")))!;
          expect(none).toEqual([]);
          // its output grows: the lines follow its newest, up to 3; then the height holds
          const seen: unknown[] = [];
          for (const out of ["12 pass", "12 pass\n0 fail", "12 pass\n0 fail\nRan 12 tests across 1 file.", "a\n12 pass\n0 fail\nRan 12 tests across 1 file.\n"]) {
            await page.eval(STATE(out, "running"));
            await page.until(`${CARD("pk-b")}[1].length > 0 && ${CARD("pk-b")}[1].at(-1) === ${JSON.stringify(out.trim().split("\n").at(-1))}`, "the preview's newest line");
            seen.push(await page.eval(CARD("pk-b")));
          }
          const [h1, h2, h3, h4] = seen.map((s: any) => s[2]);
          expect([width, seen.map((s: any) => [s[0], s[1], s[3]])]).toEqual([width, [
            [false, ["12 pass"], true], [false, ["12 pass", "0 fail"], true],
            [false, ["12 pass", "0 fail", "Ran 12 tests across 1 file."], true], [false, ["12 pass", "0 fail", "Ran 12 tests across 1 file."], true],
          ]]);
          // (one 18 px line each — the first also its 2 px gap, over a row's min height — then still)
          expect([h1! > h0, h2! - h1! >= 17 && h2! - h1! <= 19, h3! - h2! >= 17 && h3! - h2! <= 19, h4! - h3!]).toEqual([true, true, true, 0]);
          // done: the same 3 lines, the same height, still folded
          await page.eval(STATE("a\n12 pass\n0 fail\nRan 12 tests across 1 file.\n", "done"));
          await page.until(`document.querySelector('#col details.tool[data-key="t:pk-b"]').dataset.status === "done"`, "the command done");
          expect(await page.eval(CARD("pk-b"))).toEqual([false, ["12 pass", "0 fail", "Ran 12 tests across 1 file."], h3, true]);
          // a click opens it whole: the body's output, the preview gone
          await page.eval(`document.querySelector('#col details.tool[data-key="t:pk-b"] > summary').click()`);
          await page.until(`document.querySelector('#col details.tool[data-key="t:pk-b"]').open`, "the card open");
          expect(await page.eval<[string[], string]>(`[${CARD("pk-b")}[1], document.querySelector('#col details.tool[data-key="t:pk-b"] .tool-body > .term').textContent]`))
            .toEqual([[], "a\n12 pass\n0 fail\nRan 12 tests across 1 file.\n"]);
          // folded again by hand: the preview back, the same height (the choice is kept: the next width starts folded)
          await page.eval(`document.querySelector('#col details.tool[data-key="t:pk-b"] > summary').click()`);
          await page.until(`!document.querySelector('#col details.tool[data-key="t:pk-b"]').open`, "the card folded");
          expect(await page.eval(CARD("pk-b"))).toEqual([false, ["12 pass", "0 fail", "Ran 12 tests across 1 file."], h3, true]);
          // a script: "… 3 more" and its newest 2 calls; a failure folded with its tail (the exit line last)
          await page.eval(OTHERS);
          await page.until(`!!document.querySelector('#col details.tool[data-key="t:pk-f"]')`, "the script and the failure");
          const more = await page.eval<string>(`PiaynI18n.t("tool.peekMore", { count: 3 })`);
          const s = (await page.eval<[boolean, string[], number, boolean]>(CARD("pk-s")))!, f = (await page.eval<[boolean, string[], number, boolean]>(CARD("pk-f")))!;
          expect([s[0], s[1][0], s[1].length, s[3], f[0], f[1], f[3]]).toEqual([false, more, 3, true, false, ["src/b.ts:2 bad", "src/c.ts:3 bad", "Command exited with code 1"], true]);
          expect(await page.eval<boolean>(`document.documentElement.scrollWidth <= ${width}`)).toBe(true);
        }
        await viewport(page, null);
        // following the log's end: a long log at its end; the preview's text changes (its height does not): still at the end
        await page.eval(STATE("1\n2\n3", "running", 40));
        await page.until(`document.getElementById("log").scrollHeight > document.getElementById("log").clientHeight + 200`, "a log taller than its box");
        await page.eval(`(() => { const l = document.getElementById("log"); l.scrollTop = l.scrollHeight; })()`);
        await page.until(LOG_END, "at the log's end");
        // (where the card stands on the screen, not scrollTop: the rows far above are content-visibility:auto, their
        // guessed size settles as they are drawn, which moves scrollTop and scrollHeight together)
        const AT = `Math.round(document.querySelector('#col details.tool[data-key="t:pk-b"] > summary').getBoundingClientRect().top)`;
        // (the last rows first drawn: until they come on screen they stand at their 120 px guess)
        const frames = `new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`;
        await page.eval(frames);
        await page.until(LOG_END, "at the log's end, its last rows drawn");
        const top = await page.eval<number>(AT);
        for (let i = 4; i < 8; i++) {
          await page.eval(STATE(Array.from({ length: i }, (_, k) => String(k + 1)).join("\n"), "running", 40));
          await page.until(`${CARD("pk-b")}[1].at(-1) === "${i}"`, "the preview's newest line");
          await page.eval(frames);
        }
        expect([await page.eval<boolean>(LOG_END), await page.eval<number>(AT)]).toEqual([true, top]);
      } finally {
        await viewport(page, null);
      }
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
