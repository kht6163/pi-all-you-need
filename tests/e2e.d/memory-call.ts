// Stage 3.2f: under the agent's remember call: a proposal waits with Approve / Edit / Reject on its (opened) card;
// Approve there approves it (the card and its badge say so); a proposed removal rejected there keeps the note; a
// decision from another client (a request, not this page) reaches the card through the state; a reload shows the same
// Stage 3.3b: moved here verbatim from tests/e2e.test.ts; it starts in a fresh session (freshSession) instead of the
// previous step's. Stage 5.5r: a decision pressed from the keyboard leaves the focus on the card's line while it is sent
// (held back here by DevTools) and after.
import { expect } from "bun:test";
import { holdRequests } from "../helpers/browser.ts";
import { freshSession, leave, type E2EStep } from "../helpers/e2e.ts";

export default [
  {
    name: "memory under the call (Stage 3.2f): approve and reject right under the agent's remember call; other clients and a reload agree",
    async run(ctx) {
      const { page } = ctx;
      const msid = await freshSession(ctx);
      const pid = await page.eval(`__piayn.currentProjectId()`) as string;
      const say = (args: unknown) => page.eval(`fetch("/api/sessions/${msid}/messages", { method: "POST", headers: { "content-type": "application/json" }, body: ${JSON.stringify(JSON.stringify({ text: `STUB_TOOL:remember ${JSON.stringify(args)}` }))} }).then((r) => r.status)`);
      const card = (n: number) => `[...document.querySelectorAll("#log details.tool[data-mem-call]")][${n}]`;
      const state = (n: number) => `(${card(n)} && ${card(n)}.querySelector(".mem-call") && ${card(n)}.querySelector(".mem-call").dataset.state)`;
      const badge = (n: number) => `${card(n)}.querySelector("summary .mem-call-badge").textContent`;
      const tr = (key: string) => page.eval(`PiaynI18n.t(${JSON.stringify(key)})`) as Promise<string>;
      const notes = () => page.eval(`fetch("/api/memory/${pid}").then((r) => r.json()).then((j) => j.notes)`) as Promise<any[]>;
      expect(await say({ text: "E2E call note: build with bun run build." })).toBe(202);
      await page.until(`${state(0)} === "waiting" && ${card(0)}.open`, "the proposal waits under the call (the card open)");
      expect(await page.eval(`[...${card(0)}.querySelectorAll(".mem-call [data-mem-call-act]")].map((b) => b.dataset.memCallAct)`)).toEqual(["approve", "edit", "reject"]);
      expect(await page.eval(`${card(0)}.querySelector(".mem-call .mem-call-text").textContent`)).toBe("E2E call note: build with bun run build.");
      expect(await page.eval(badge(0))).toBe(await tr("mem.call.badge.waiting"));
      await page.eval(`${card(0)}.querySelector('.mem-call [data-mem-call-act="approve"]').click()`);
      await page.until(`${state(0)} === "approved"`, "approved under the call");
      expect([await page.eval(badge(0)), await page.eval(`${card(0)}.querySelector(".mem-call-outcome").textContent`)]).toEqual([await tr("mem.call.badge.approved"), await tr("mem.call.approved")]);
      const id = (await notes()).find((n) => n.text === "E2E call note: build with bun run build.").id;
      expect((await notes()).find((n) => n.id === id).status).toBe("approved");
      // a proposed removal of that note: Reject under the call keeps it
      expect(await say({ action: "remove", id })).toBe(202);
      // (Stage 9.3c) and its Reject enabled: card 0's "approved" can come from a stream-made reload before the Approve
      // POST's answer, and the buttons of that note's calls stay disabled until then
      await page.until(`${state(1)} === "waiting" && !!${card(1)}.querySelector('.mem-call [data-mem-call-act="reject"]') && !${card(1)}.querySelector('.mem-call [data-mem-call-act="reject"]').disabled`, "the removal waits");
      expect(await page.eval(`[...${card(1)}.querySelectorAll(".mem-call [data-mem-call-act]")].map((b) => b.dataset.memCallAct)`)).toEqual(["approve", "reject"]);
      await page.eval(`${card(1)}.querySelector('.mem-call [data-mem-call-act="reject"]').click()`);
      await page.until(`${state(1)} === "kept"`, "rejected: the note stays");
      expect([(await notes()).find((n) => n.id === id)?.proposal, await page.eval(badge(1))]).toEqual([undefined, await tr("mem.call.badge.kept")]);
      // new text for it, approved by another client: the card follows (the state's memory rev)
      expect(await say({ action: "update", id, text: "E2E call note: build with make." })).toBe(202);
      await page.until(`${state(2)} === "waiting" && !!${card(2)}.querySelector(".mem-call del.mem-call-old")`, "the update waits (old text struck through)");
      const r = await page.eval(`fetch("/api/memory/${pid}/${id}", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "approve", expect: { text: "E2E call note: build with make." } }) }).then((r) => r.status)`);
      expect(r).toBe(200);
      await page.until(`${state(2)} === "applied"`, "applied, from another client's decision");
      // a reload shows the same (Stage 5.9b: a reload; Page.navigate to the URL the page was at, its hash the same, was a
      // same-document navigation that loaded nothing). (Stage 6.2q) From the server's state, its notes' load ended: the
      // cards can show first from the device's copy (app.d/device-cache.js dcPaint, no state hook runs for it), and the
      // server's first state then fetches the notes once more (syncMemChip: its memory signature is new to this
      // document) — a GET that came within the 100 ms below was counted as the cards' own (__memGets 2)
      await leave(page);
      await page.until(`document.readyState === "complete" && ${state(0)} === "approved" && ${state(1)} === "kept" && ${state(2)} === "applied" && !!__piayn.lastState && document.getElementById("log").dataset.cached === undefined && !__piayn.memCalls.loading`, "the same after a reload (the server's state, its notes loaded)");
      expect(await page.eval(`document.querySelectorAll("#log .mem-call button").length`)).toBe(0);
      // the notes cannot be fetched (offline, a restart): one request, no loop from the cards' own render; the next
      // change (here an explicit load) fetches them again and the cards come back
      await page.eval(`(() => { window.__memGets = 0; window.__fetch = window.fetch; window.fetch = (u, o) => (String(u).startsWith("/api/memory/") ? (window.__memGets++, Promise.reject(new TypeError("offline"))) : window.__fetch(u, o)); })()`);
      await page.eval(`(() => { __piayn.memCalls.notes = null; __piayn.memCallsRender(); })()`);
      await page.until(`window.__memGets >= 1 && !__piayn.memCalls.loading`, "the failed load");
      await page.eval(`new Promise((r) => setTimeout(r, 100))`);
      expect(await page.eval(`window.__memGets`)).toBe(1);
      await page.eval(`(() => { window.fetch = window.__fetch; __piayn.memCallsLoad(__piayn.memCalls.pid); })()`);
      await page.until(`${state(0)} === "approved" && ${state(2)} === "applied"`, "the cards back after the next load");
    },
  },
  {
    name: "memory under the call (Stage 5.5r): Approve pressed with the focus on it: the card's line holds the focus while the decision is sent, and after",
    async run(ctx) {
      const { page } = ctx;
      const msid = await freshSession(ctx);
      const pid = await page.eval(`__piayn.currentProjectId()`) as string;
      const card = `document.querySelector("#log details.tool[data-mem-call]")`;
      const state = `(${card} && ${card}.querySelector(".mem-call") && ${card}.querySelector(".mem-call").dataset.state)`;
      const on = `(document.activeElement === ${card}.querySelector(":scope > summary"))`;
      const r = await page.eval(`fetch("/api/sessions/${msid}/messages", { method: "POST", headers: { "content-type": "application/json" }, body: ${JSON.stringify(JSON.stringify({ text: `STUB_TOOL:remember ${JSON.stringify({ text: "E2E focus note: keep it." })}` }))} }).then((r) => r.status)`);
      expect(r).toBe(202);
      await page.until(`${state} === "waiting" && ${card}.open`, "the proposal waits under the call");
      // the decision's POST (/api/memory/<pid>/<id>; the list's GET has no id) waits until the page is judged
      const hold = await holdRequests(page, `*/api/memory/${pid}/*`);
      try {
        await page.eval(`(() => { const b = ${card}.querySelector('.mem-call [data-mem-call-act="approve"]'); b.focus(); b.click(); })()`);
        await hold.paused();
        expect(await page.eval<[string, boolean]>(`[document.activeElement.tagName, ${on}]`)).toEqual(["SUMMARY", true]);
      } finally {
        await hold.release();
      }
      await page.until(`${state} === "approved"`, "approved under the call");
      expect(await page.eval<boolean>(on)).toBe(true);
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
