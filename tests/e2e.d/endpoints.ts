// Stage 4.7q (D229): an OpenAI-compatible endpoint added in Settings > Providers (public/app.d/endpoints.js). A fake
// OpenAI server on 127.0.0.1 (tests/helpers/fake-openai.ts, started in the step and stopped at its end); the form's Find
// models asks about the loopback address first (the confirmation), lists the two models as checkboxes, Save shows the
// row (the key's state, never the key, which is gone from the input), the models reach /api/models, the built-in list
// has no row for it; Edit opens the form with the saved key kept; Remove (confirmed) empties the card.
import { expect } from "bun:test";
import { freshSession, tr, type E2EStep } from "../helpers/e2e.ts";
import { fakeOpenAI } from "../helpers/fake-openai.ts";

const KEY = "sk-e2e-endpoint-key-0123456789abcdef";
const CARD = `document.getElementById("ep-card")`;
const input = (key: string) => `${CARD}.querySelector('input[data-ui-key="${key}"]')`;
const type = (key: string, v: string) => `(() => { const n = ${input(key)}; n.value = ${JSON.stringify(v)}; n.dispatchEvent(new Event("input", { bubbles: true })); })()`;

export default [
  {
    name: "endpoints (Stage 4.7q): add one with Find models (a local address confirmed), its row and models, Edit keeps the key, Remove",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      const fake = fakeOpenAI({ key: KEY });
      try {
        await page.eval(`openSettings("providers")`);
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
] satisfies E2EStep[];
