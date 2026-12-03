// Stage 3.3d (D96): auxiliary session streams (public/lib.d/aux-streams.js, App.auxStream / openAux in app.js). With
// session A open in the main view, a kind declared from the test ("e2e-aux", registered in the page: the registry takes
// a kind at any time) streams a second session B: B's states reach only the kind's callback (A's title, log and URL
// stay, the fragment's both-streams `sessions` handler never runs on the aux source), the same kind and id give the same
// handle, a third stream is refused (aux_full) without a request; deleting B ends its stream with "gone"; A untouched.
// It deletes the session it made; nothing server-wide changes.
import { expect } from "bun:test";
import { freshSession, shown, type E2EStep } from "../helpers/e2e.ts";

export default [
  {
    name: "aux-streams (Stage 3.3d): a second session streams beside the open one, only to its kind; deleted, it ends with gone",
    async run(ctx) {
      const { page } = ctx;
      const a = await freshSession(ctx);
      // A's view as it stands, to compare after B's traffic (the log's row keys, the header title)
      const view = `JSON.stringify([location.hash, ${shown}, document.getElementById("title").textContent, [...document.getElementById("col").children].map((n) => n.dataset.key || n.className)])`;
      
      const before = await page.eval<string>(view);
      // a kind of the test's own: every callback as text in window.__e2eAux
      await page.eval(`(() => {
        window.__e2eAux = [];
        __piayn.App.auxStream("e2e-aux", {
          state: (s, h) => window.__e2eAux.push("state:" + h.id + ":" + s.items.length + ":" + JSON.stringify(s.items).includes("stub reply: hello aux")),
          open: (h) => window.__e2eAux.push("open:" + h.id),
          closed: (h, why) => window.__e2eAux.push("closed:" + h.id + ":" + why),
        });
      })()`);
      // B: a second session in A's project (made over HTTP: the main view stays on A)
      const pid = await page.eval<string>(`fetch("/api/sessions/${a}/state").then((r) => r.json()).then((j) => j.projectId)`);
      const b = await page.eval<string>(`fetch("/api/sessions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ projectId: ${JSON.stringify(pid)} }) }).then((r) => r.json()).then((j) => String(j.id))`);
      expect(b).toMatch(/^\d+$/);
      expect(b).not.toBe(a);
      const sse0 = await page.eval<number>(`window.e2eFragment.sse.length`);
      // B's stream: open, its first (full) state
      expect(await page.eval(`(() => { const h = __piayn.App.openAux("e2e-aux", ${JSON.stringify(b)}); return [h.kind, h.id, __piayn.App.openAux("e2e-aux", ${JSON.stringify(b)}) === h, __piayn.App.auxList().length]; })()`)).toEqual(["e2e-aux", b, true, 1]);
      await page.until(`window.__e2eAux.includes("open:${b}") && window.__e2eAux.includes("state:${b}:0:false")`, "B's stream open, its first state");
      // the cap: a second stream (A itself, beside its main stream) is fine, a third is refused before any request
      expect(await page.eval(`(() => { __piayn.App.openAux("e2e-aux", ${JSON.stringify(a)}); try { __piayn.App.openAux("e2e-aux", "999999"); return "opened"; } catch (e) { return e.code; } })()`)).toBe("aux_full");
      await page.until(`window.__e2eAux.includes("open:${a}")`, "A's aux stream open");
      await page.eval(`__piayn.App.auxList().find((h) => h.id === ${JSON.stringify(a)}).close()`);
      expect(await page.eval(`[window.__e2eAux.includes("closed:${a}:owner"), __piayn.App.auxList().map((h) => h.id)]`)).toEqual([true, [b]]);
      // a message to B: its states reach the kind's callback, A's view does not move
      expect(await page.eval(`fetch("/api/sessions/${b}/messages", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "hello aux" }) }).then((r) => r.status)`)).toBe(202);
      await page.until(`window.__e2eAux.some((x) => x.startsWith("state:${b}:") && x.endsWith(":true"))`, "B's answer in the aux states");
      expect(await page.eval<string>(view)).toBe(before);
      expect(await page.eval(`document.getElementById("col").textContent.includes("hello aux")`)).toBe(false);
      // the fragment's both-streams handler (order 15) pushes "?" for a source that is neither the session stream nor the list feed
      expect(await page.eval(`window.e2eFragment.sse.slice(${sse0}).filter((x) => x === "?")`)).toEqual([]);
      // B deleted: its aux stream ends with gone, once; A stays open and untouched
      expect(await page.eval(`fetch("/api/sessions/${b}/delete", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).then((r) => r.status)`)).toBe(200);
      await page.until(`window.__e2eAux.includes("closed:${b}:gone") && __piayn.App.auxList().length === 0`, "B's aux stream closed: gone");
      await page.until(`!document.querySelector('#sessions .s-row[data-id="${b}"]')`, "B's row gone from the list");
      expect(await page.eval(`window.__e2eAux.filter((x) => x.startsWith("closed:${b}:"))`)).toEqual([`closed:${b}:gone`]);
      expect(await page.eval<string>(view)).toBe(before);
      expect(await page.eval(`window.e2eFragment.sse.slice(${sse0}).filter((x) => x === "?")`)).toEqual([]);
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
