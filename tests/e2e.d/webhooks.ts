// Stage 3.2g: Settings > Webhooks (public/app.d/webhooks.js): the switch on, a generic hook made for the open session in
// the form; its address shows once (Copy clicked) and a post to it becomes the session's message; Rotate (confirmed)
// shows a new address and the old one is dead; Done, then Delete (confirmed) empties the list; the session picker's
// project groups; a GitHub hook's secret Copy button. Posts go from the test process (a 404 from the page would be a
// console error).
// Stage 3.3b: moved here verbatim from tests/e2e.test.ts; it starts in a fresh session (freshSession) instead of the
// previous step's. It leaves the fragment server's webhooks switch on (harmless to the other modules: nothing else
// there looks at webhooks) and deletes the hooks it made.
// Stage 3.4x: before the rotate, the hook is edited in its card: Edit (the form, the name focused), Cancel (nothing
// changed), Edit again, typing kept through a render (renderWebhooks(): what a focus catch-up or relocalize 188 does),
// a chosen session gone meanwhile (the select and the draft agree on the hook's own one), Save; the card's new name, the
// same address, and the next post carries the new name.
import { expect } from "bun:test";
import { freshSession, type E2EStep } from "../helpers/e2e.ts";

export default [
  {
    name: "webhooks (Stage 3.2g): made in Settings > Webhooks, a post arrives, rotate and delete",
    async run(ctx) {
      const { page } = ctx;
      const wsid = await freshSession(ctx);
      expect(await page.eval(`fetch("/api/extensions", { method: "POST", headers: { "content-type": "application/json" }, body: '{"id":"webhooks","on":true}' }).then((r) => r.status)`)).toBe(200);
      await page.eval(`document.getElementById("settings-btn").click()`);
      await page.until(`!document.getElementById("settings").hidden`, "settings open");
      await page.eval(`document.getElementById("st-tab-webhooks").click()`);
      await page.until(`location.hash === "#settings/webhooks" && !document.getElementById("st-webhooks").hidden && document.getElementById("swh-session").value === ${JSON.stringify(wsid)} && !!document.querySelector("#swh-list .swh-empty")`, "the Webhooks tab, the open session chosen");
      expect(await page.eval(`document.getElementById("swh-off").hidden`)).toBe(true);
      await page.eval(`(() => { document.getElementById("swh-name").value = "e2e hook"; document.getElementById("swh-kind").value = "generic"; document.getElementById("swh-instr").value = "E2E webhook instructions"; document.getElementById("swh-add-ok").click(); })()`);
      const url = `document.getElementById("swh-copy-copy-url")`;
      await page.until(`!document.getElementById("swh-made").hidden && !!${url} && !!document.querySelector("#swh-list .swh-hook")`, "the new address, once");
      const first = await page.eval(`${url}.value`) as string;
      expect(first.startsWith(`${ctx.fragSrv.base}/hook/`)).toBe(true);
      expect(await page.eval(`document.querySelector("#swh-list .swh-addr").textContent.endsWith("/…")`)).toBe(true); // the list never shows the secret
      await page.eval(`document.querySelector('#swh-made [data-wh-act="copy-url"]').click()`);
      await page.until(`!document.getElementById("swh-msg").hidden`, "copy answered");
      const post = async (u: string) => (await fetch(u, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ e2e: "webhook payload arrived" }) })).status;
      expect(await post(first)).toBe(202);
      for (let end = Date.now() + 8000; Date.now() < end;) {
        const st = await (await fetch(`${ctx.fragSrv.base}/api/sessions/${wsid}/state`)).json() as any;
        if (JSON.stringify(st.items ?? []).includes("[via webhook e2e hook]")) break;
        await Bun.sleep(20);
      }
      expect(JSON.stringify((await (await fetch(`${ctx.fragSrv.base}/api/sessions/${wsid}/state`)).json() as any).items)).toContain("webhook payload arrived");
      // edit (Stage 3.4x): Cancel leaves the hook as it was
      const editBtn = `document.querySelector('#swh-list .swh-hook [data-wh-act="edit"]')`;
      const addr = await page.eval(`document.querySelector("#swh-list .swh-addr").textContent`);
      const type = (id: string, v: string) => page.eval(`(() => { const n = document.getElementById(${JSON.stringify(id)}); n.value = ${JSON.stringify(v)}; n.dispatchEvent(new Event("input", { bubbles: true })); })()`);
      await page.eval(`${editBtn}.click()`);
      await page.until(`!!document.getElementById("swh-edit") && document.activeElement === document.getElementById("swh-e-name") && document.getElementById("swh-e-name").value === "e2e hook" && document.getElementById("swh-e-session").value === ${JSON.stringify(wsid)}`, "the edit form, its name focused");
      await type("swh-e-name", "cancelled name");
      await page.eval(`document.querySelector('#swh-edit [data-wh-act="cancel"]').click()`);
      await page.until(`!document.getElementById("swh-edit") && document.querySelector("#swh-list .swh-name").textContent === "e2e hook" && document.activeElement === ${editBtn}`, "cancelled: the card as it was, Edit focused");
      // Edit again: typing survives a render (the draft), then Save
      await page.eval(`${editBtn}.click()`);
      await page.until(`document.getElementById("swh-e-name")?.value === "e2e hook"`, "the form again, from the hook");
      await type("swh-e-name", "e2e hook edited");
      await type("swh-e-instr", "E2E edited instructions");
      await page.eval(`(() => { const n = document.getElementById("swh-e-instr"); n.focus(); n.setSelectionRange(3, 3); renderWebhooks(); })()`);
      expect(await page.eval(`[document.getElementById("swh-e-name").value, document.getElementById("swh-e-instr").value, document.activeElement?.id, document.activeElement?.selectionStart]`)).toEqual(["e2e hook edited", "E2E edited instructions", "swh-e-instr", 3]);
      // a chosen session gone meanwhile (a catch-up redrew the form): the select and the draft agree on the hook's own one
      expect(await page.eval(`(() => { whDraft.session = "999999"; renderWebhooks(); return [document.getElementById("swh-e-session").value, whDraft.session]; })()`)).toEqual([wsid, wsid]);
      await page.eval(`document.querySelector('#swh-edit [data-wh-act="save"]').click()`);
      await page.until(`!document.getElementById("swh-edit") && document.querySelector("#swh-list .swh-name").textContent === "e2e hook edited" && document.getElementById("swh-msg").textContent === t("hook.saved")`, "saved: the card's new name");
      expect(await page.eval(`[document.querySelector("#swh-list .swh-addr").textContent, document.querySelector("#swh-list .swh-instr-text").textContent, document.activeElement === ${editBtn}]`)).toEqual([addr, "E2E edited instructions", true]);
      expect(await post(first)).toBe(202); // the same address: nothing new for the service
      for (let end = Date.now() + 8000; Date.now() < end;) {
        const st = await (await fetch(`${ctx.fragSrv.base}/api/sessions/${wsid}/state`)).json() as any;
        if (JSON.stringify(st.items ?? []).includes("[via webhook e2e hook edited]")) break;
        await Bun.sleep(20);
      }
      expect(JSON.stringify((await (await fetch(`${ctx.fragSrv.base}/api/sessions/${wsid}/state`)).json() as any).items)).toContain("E2E edited instructions\\n\\n[via webhook e2e hook edited]");
      // rotate: asks first; a new address, the old one dead
      await page.eval(`document.querySelector('#swh-list .swh-hook [data-wh-act="rotate"]').click()`);
      await page.until(`!document.getElementById("confirm").hidden`, "the rotate question");
      await page.eval(`document.getElementById("cf-ok").click()`);
      await page.until(`!!${url} && ${url}.value !== ${JSON.stringify(first)} && !document.querySelector("#swh-list button").disabled`, "a new address");
      expect([await post(first), await post(await page.eval(`${url}.value`) as string)]).toEqual([404, 202]);
      await page.eval(`document.querySelector('#swh-made [data-wh-act="done"]').click()`);
      await page.until(`document.getElementById("swh-made").hidden`, "the address card gone");
      await page.eval(`document.querySelector('#swh-list .swh-hook [data-wh-act="delete"]').click()`);
      await page.until(`!document.getElementById("confirm").hidden`, "the delete question");
      await page.eval(`document.getElementById("cf-ok").click()`);
      await page.until(`!!document.querySelector("#swh-list .swh-empty") && !document.getElementById("swh-msg").hidden`, "the list empty again");
      expect(await page.eval(`fetch("/api/webhooks").then((r) => r.json()).then((j) => j.hooks.length)`)).toBe(0);
      // the picker: the open session under its project's group, named as the cards name it (never the raw "(untitled)")
      expect(await page.eval(`(() => { const o = document.querySelector("#swh-session option[value=" + JSON.stringify(${JSON.stringify(wsid)}) + "]"); return [o.parentElement.tagName, o.textContent.includes("(untitled)"), !!o.textContent]; })()`)).toEqual(["OPTGROUP", false, true]);
      // a GitHub hook: its made card has the secret with its own Copy button (clicked: copied or "could not copy", no error)
      await page.eval(`(() => { document.getElementById("swh-name").value = "e2e github"; document.getElementById("swh-kind").value = "github"; document.getElementById("swh-add-ok").click(); })()`);
      await page.until(`!document.getElementById("swh-made").hidden && !!document.querySelector('#swh-made [data-wh-act="copy-secret"]')`, "the GitHub hook's secret, once");
      await page.eval(`document.querySelector('#swh-made [data-wh-act="copy-secret"]').click()`);
      await page.until(`[t("hook.copied"), t("hook.copyFailed")].includes(document.getElementById("swh-msg").textContent)`, "secret copy answered");
      await page.eval(`document.querySelector('#swh-made [data-wh-act="done"]').click()`);
      await page.until(`document.getElementById("swh-made").hidden`, "the secret card gone");
      expect(await page.eval(`fetch("/api/webhooks").then((r) => r.json()).then((j) => Promise.all(j.hooks.map((h) => fetch("/api/webhooks/" + h.id, { method: "DELETE", headers: { "content-type": "application/json" } }).then((r) => r.status))))`)).toEqual([200]);
      await page.eval(`document.getElementById("st-close").click()`);
      await page.until(`document.getElementById("settings").hidden && location.hash === ${JSON.stringify(`#${wsid}`)}`, "settings closed");
    },
  },
] satisfies E2EStep[];
