// Stage 4.7q (D229): an OpenAI-compatible endpoint added in Settings > Providers (public/app.d/endpoints.js). A fake
// OpenAI server on 127.0.0.1 (tests/helpers/fake-openai.ts, started in the step and stopped at its end); the form's Find
// models asks about the loopback address first (the confirmation), lists the two models as checkboxes, Save shows the
// row (the key's state, never the key, which is gone from the input), the models reach /api/models, the built-in list
// has no row for it; Edit opens the form with the saved key kept; Remove (confirmed) empties the card.
import { expect } from "bun:test";
import { freshSession, setValueAt, tr, type E2EStep } from "../helpers/e2e.ts";
import { fakeOpenAI } from "../helpers/fake-openai.ts";

const KEY = "sk-e2e-endpoint-key-0123456789abcdef";
const CARD = `document.getElementById("ep-card")`;
const input = (key: string) => `${CARD}.querySelector('input[data-ui-key="${key}"]')`;
const type = (key: string, v: string) => setValueAt(input(key), v);

export default [
  {
    name: "endpoints (Stage 4.7q): add one with Find models (a local address confirmed), its row and models, Edit keeps the key, Remove",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      const fake = fakeOpenAI({ key: KEY });
      try {
        await page.eval(`__piayn.openSettings("providers")`);
        await page.until(`${CARD} && ${CARD}.querySelector(".ep-add") && !${CARD}.querySelector(".ep-add").disabled`, "the endpoints card");
        expect(await page.eval<string>(`${CARD}.querySelector(".ep-title").textContent`)).toBe(await tr(page, "ep.title"));
        expect(await page.eval<boolean>(`document.getElementById("pv-card").nextElementSibling === ${CARD}`)).toBe(true);
        await page.eval(`(() => { ${CARD}.open = true; ${CARD}.querySelector(".ep-add").click(); })()`);
        await page.until(`${input("ep-name")} && document.activeElement === ${input("ep-name")}`, "the form, its name focused");
        expect(await page.eval<string>(`${input("ep-key")}.type`)).toBe("password");
        await page.eval(type("ep-name", "E2E fake"));
        await page.eval(type("ep-url", `${fake.base}/v1`));
        await page.eval(type("ep-key", KEY));
        await page.eval(`${CARD}.querySelector(".ep-find").click()`);
        // a loopback address: asked first
        await page.until(`!document.getElementById("confirm").hidden`, "the local address question");
        expect(await page.eval<string>(`document.getElementById("cf-title").textContent`)).toBe(await tr(page, "ep.localTitle"));
        await page.eval(`document.getElementById("cf-ok").click()`);
        await page.until(`${CARD}.querySelectorAll('.ep-models input[type="checkbox"]').length === 2`, "the two models found");
        expect(await page.eval<boolean[]>(`[...${CARD}.querySelectorAll('.ep-models input[type="checkbox"]')].map((n) => n.checked)`)).toEqual([true, true]);
        expect(fake.seen.filter((s) => s.path === "/v1/models").map((s) => s.auth)).toEqual([`Bearer ${KEY}`]);
        // uncheck one, type another, save
        await page.eval(`${CARD}.querySelector('input[data-ui-key="ep-m:fake-small"]').click()`);
        await page.eval(type("ep-typed", "typed-one"));
        await page.eval(`${CARD}.querySelector(".ep-save").click()`);
        await page.until(`${CARD}.querySelector('.ep-row[data-id="ep-e2e-fake"]') && !${CARD}.querySelector(".ep-form")`, "the row, the form closed");
        expect(await page.eval<string>(`${CARD}.querySelector(".ep-row .ep-status").textContent`)).toBe(await page.eval<string>(`PiaynLib.endpointStatus({ key: "set", models: [1, 2], net: "loopback" })`));
        expect(await page.eval<string>(`${CARD}.querySelector(".ep-msg").textContent`)).toBe(await tr(page, "ep.saved", { name: "E2E fake" }));
        expect(await page.eval<boolean>(`document.body.innerHTML.includes(${JSON.stringify(KEY)}) || [...document.querySelectorAll("input")].some((n) => n.value.includes(${JSON.stringify(KEY)}))`)).toBe(false);
        const models = await page.eval<string[]>(`fetch("/api/models").then((r) => r.json()).then((j) => j.models.filter((m) => m.provider === "ep-e2e-fake").map((m) => m.id).sort())`);
        expect(models).toEqual(["fake-large", "typed-one"]);
        await page.until(`!document.querySelector('#prov-list .prov-row[data-id="ep-e2e-fake"]') && document.querySelector("#prov-list .prov-row")`, "no built-in row for it");
        // Edit: the saved key kept (its placeholder), the models picked; Cancel
        await page.eval(`${CARD}.querySelector('[data-ui-key="ep-edit:ep-e2e-fake"]').click()`);
        await page.until(`${input("ep-key")} && ${input("ep-key")}.placeholder === PiaynI18n.t("ep.keyKeep") && ${input("ep-key")}.value === ""`, "the edit form, the key kept");
        expect(await page.eval<string>(`${input("ep-url")}.value`)).toBe(`${fake.base}/v1`);
        await page.eval(`${CARD}.querySelector(".ep-cancel").click()`);
        await page.until(`!${CARD}.querySelector(".ep-form") && ${CARD}.querySelector('.ep-row[data-id="ep-e2e-fake"]')`, "cancelled");
        // (Stage 5.0f, D264) a model's meta: More opens under its row; images, thinking (the default levels), a short
        // longest answer and Free; Save says the answer limit cuts summaries; the server keeps it all
        await page.eval(`${CARD}.querySelector('[data-ui-key="ep-edit:ep-e2e-fake"]').click()`);
        const META = (m: string) => `[...${CARD}.querySelectorAll(".ep-meta")].find((n) => n.closest(".ep-model").querySelector('input[data-ui-key="ep-m:${m}"]'))`;
        await page.until(`${META("fake-large")} && !${META("fake-large")}.open`, "the edit form, More folded");
        expect(await page.eval<string>(`${META("fake-large")}.querySelector(".ep-meta-line").textContent`)).toBe("33K / —");
        await page.eval(`${META("fake-large")}.querySelector("summary").click()`);
        await page.until(`${input("ep-meta:fake-large:images")}`, "More open");
        await page.eval(`${input("ep-meta:fake-large:images")}.click()`);
        await page.eval(`${input("ep-meta:fake-large:thinking")}.click()`);
        await page.until(`${input("ep-meta:fake-large:lvv:high")} && ${input("ep-meta:fake-large:lvv:high")}.value === "high"`, "the default levels");
        expect(await page.eval<boolean[]>(`PiaynLib.ENDPOINT_LEVELS.map((l) => ${CARD}.querySelector('input[data-ui-key="ep-meta:fake-large:lv:' + l + '"]').checked)`)).toEqual([true, true, true, true, true, false, false]);
        await page.eval(type("ep-meta:fake-large:max", "4096"));
        await page.eval(`${input("ep-meta:fake-large:free")}.click()`);
        await page.until(`!${input("ep-meta:fake-large:p:input")}`, "Free hides the price");
        expect(await page.eval<string>(`${META("fake-large")}.querySelector(".ep-meta-line").textContent`)).toBe([await tr(page, "ep.meta.sumImages"), await tr(page, "ep.meta.sumThinking", { count: 5 }), "33K / 4K", await tr(page, "ep.meta.sumFree")].join(" · "));
        await page.eval(`${CARD}.querySelector(".ep-save").click()`);
        // (Stage 9.3c) and Remove enabled: the save shows its message and closes the form, then loads the list again
        // while still busy (the card's buttons disabled until that GET answers)
        await page.until(`!${CARD}.querySelector(".ep-form") && ${CARD}.querySelector(".ep-msg").textContent.includes(PiaynI18n.t("ep.meta.lowMaxTokens", { max: 4096, min: 8192 })) && !${CARD}.querySelector('[data-ui-key="ep-remove:ep-e2e-fake"]').disabled`, "saved, the answer limit warned");
        const saved = await page.eval<any>(`fetch("/api/endpoints").then((r) => r.json()).then((j) => j.endpoints[0].models.find((m) => m.id === "fake-large"))`);
        expect(saved).toEqual({ id: "fake-large", contextWindow: 32768, maxTokens: 4096, images: true, thinking: ["off", "minimal", "low", "medium", "high"].map((l) => ({ level: l, value: l === "off" ? "" : l })), price: "free" });
        // Remove, confirmed
        await page.eval(`${CARD}.querySelector('[data-ui-key="ep-remove:ep-e2e-fake"]').click()`);
        await page.until(`!document.getElementById("confirm").hidden`, "the remove question");
        await page.eval(`document.getElementById("cf-ok").click()`);
        await page.until(`!${CARD}.querySelector(".ep-row") && ${CARD}.querySelector(".ep-msg").textContent === PiaynI18n.t("ep.removed", { name: "E2E fake" })`, "removed");
        expect(await page.eval<number>(`fetch("/api/endpoints").then((r) => r.json()).then((j) => j.endpoints.length)`)).toBe(0);
        expect(page.errors).toEqual([]);
      } finally { fake.stop(); }
    },
  },
  {
    // (Stage 10.8h; Stage 10.4r, D506) the Responses switch under the model list: off says GPT goes through Chat
    // Completions again and the server keeps it; on again says how many models go through Responses. The test server
    // has no CLIProxyAPI provider (no models.json: the card shows only with a model list), and saving one would put its
    // models in every later module's pickers: the page's answers of /api/provider (GET and the switch's POST, the server's
    // own, at DevTools' response stage) get one pure Codex model in their empty list. The switch, its request and what
    // the server keeps are real.
    name: "responses (Stage 10.8h, D506): Settings > Providers' \"Send GPT through Responses\" off and on again, kept by the server",
    timeout: 20_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      const BOX = `document.querySelector('#pv-responses-card input[data-ui-key="pv-responses"]')`;
      const MSG = `document.getElementById("pv-responses-msg")`;
      const MODEL = { id: "e2e-codex", name: "E2E Codex", api: "openai-responses", reasoning: true, vision: false, contextWindow: 0, hidden: false, codex: true };
      let pending = 0, patched = 0;
      const off = page.on("Fetch.requestPaused", (p) => {
        pending++;
        void (async () => {
          const r = await page.send("Fetch.getResponseBody", { requestId: p.requestId });
          let text: string = r.base64Encoded ? Buffer.from(r.body, "base64").toString("utf8") : r.body;
          const j = JSON.parse(text);
          if (Array.isArray(j.models) && !j.models.length) { j.models = [MODEL]; text = JSON.stringify(j); patched++; }
          const headers = (p.responseHeaders ?? []).filter((h: any) => !/^content-(length|encoding)$/i.test(h.name));
          await page.send("Fetch.fulfillRequest", { requestId: p.requestId, responseCode: p.responseStatusCode, responseHeaders: headers, body: Buffer.from(text).toString("base64") });
        })().catch(() => page.send("Fetch.continueRequest", { requestId: p.requestId }).catch(() => {})).finally(() => { pending--; });
      });
      await page.send("Fetch.enable", { patterns: [{ urlPattern: "*/api/provider", requestStage: "Response" }, { urlPattern: "*/api/provider/responses", requestStage: "Response" }] });
      // (the server's own, never patched: what it keeps)
      const kept = () => page.eval<any>(`fetch("/api/provider?kept=1").then((r) => r.json()).then((j) => ({ on: j.responses, codex: j.codexCount }))`);
      try {
        await page.eval(`__piayn.openSettings("providers")`);
        await page.until(`${BOX} && !document.getElementById("pv-responses-card").hidden && !${BOX}.disabled && ${BOX}.checked`, "the switch, on by default");
        expect((await kept()).on).toBe(true);
        await page.eval(`${BOX}.click()`);
        await page.until(`!${BOX}.checked && !${BOX}.disabled && !${MSG}.hidden && ${MSG}.textContent === PiaynI18n.t("pv.responsesOff")`, "off, said");
        expect((await kept()).on).toBe(false);
        await page.eval(`${BOX}.click()`);
        const { codex } = await kept();
        await page.until(`${BOX}.checked && !${BOX}.disabled && ${MSG}.textContent === PiaynI18n.t("pv.responsesOn", { count: ${Number(codex) || 0} })`, "on again, said");
        expect(await kept()).toEqual({ on: true, codex });
        expect(patched).toBeGreaterThanOrEqual(3); // (the GET, both POSTs)
      } finally {
        for (let i = 0; pending > 0 && i < 400; i++) await Bun.sleep(5);
        off();
        await page.send("Fetch.disable", {});
      }
      // the page's provider as the server has it again (no model list: the card hides) for the modules after
      await page.eval(`__piayn.closeSettings()`);
      await page.eval(`__piayn.openSettings("providers")`);
      await page.until(`document.getElementById("pv-responses-card")?.hidden === true`, "the provider loaded again, unpatched");
      await page.eval(`__piayn.closeSettings()`);
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
