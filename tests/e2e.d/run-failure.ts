// Stage 4.7l (D224): a run that ended without an answer. The stub refuses (a 400 until a time two seconds on): the
// transcript ends with the run-failure line (why, in the UI's language) and Continue; the session's row has the failed
// mark. Once the stub answers again, Continue runs the session on as it is: the answer comes, no new message of the
// person's, the line and the mark go.
import { expect } from "bun:test";
import { freshSession, submit, tr, type E2EStep } from "../helpers/e2e.ts";

const LINE = `document.querySelector("#col .run-failure")`;
const ROW = (sid: string) => `document.querySelector('#sessions .s-row[data-id="${sid}"]')`;

export default [
  {
    name: "run-failure (Stage 4.7l): the line says why; Continue goes on without a message; the line and the row's mark go",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      // (Stage 11.4k: 2 s, was 4 — the line comes within one; submit has the POST's answer, the model's request follows it)
      const until = Date.now() + 2000;
      await submit(page, `STUB_LIMIT:${JSON.stringify({ until, status: 400, text: "400 invalid_request_error: the stub refuses" })}`);
      await page.until(`${LINE} && ${LINE}.querySelector(".rf-continue")`, "the line with Continue", 15_000);
      expect(await page.eval<string>(`${LINE}.querySelector(".rf-text").textContent`)).toBe(await tr(page, "runfail.model_error"));
      expect(await page.eval<string>(`${LINE}.querySelector(".rf-continue").textContent`)).toBe(await tr(page, "runfail.continue"));
      await page.until(`${ROW(sid)} && ${ROW(sid)}.querySelector(".s2 .st-fail")`, "the row's failed word", 10_000);
      const users = await page.eval<number>(`document.querySelectorAll("#col .msg-user").length`);
      const wait = until + 200 - Date.now();
      if (wait > 0) await Bun.sleep(wait);
      await page.eval(`${LINE}.querySelector(".rf-continue").click()`);
      await page.until(`[...document.querySelectorAll("#col .msg-assistant")].some((n) => n.textContent.includes("stub reply: limit cleared"))`, "the answer", 15_000);
      await page.until(`!${LINE}`, "the line goes");
      expect(await page.eval<number>(`document.querySelectorAll("#col .msg-user").length`)).toBe(users);
      await page.until(`!${ROW(sid)}.querySelector(".s2 .st-fail")`, "the mark goes", 10_000);
    },
  },
] satisfies E2EStep[];
