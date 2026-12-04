// (Stage 8.8y6) Expects that fail with a happy-dom element inside them, on purpose: tests/dom-print.serial.test.ts
// runs this file in a child `bun test` under a low memory cap and a time limit and wants a short failure, fast.
// Not a test file of the suite (its name is not *.test.*): only that test runs it. DOM_PRINT_ONLY=<name> runs one.
import { expect, test } from "bun:test";
import { webEnv } from "../helpers/web.ts";

await webEnv();

const only = process.env.DOM_PRINT_ONLY;
const t = (name: string, fn: () => void) => (only && only !== name ? test.skip : test)(name, fn);

function page() {
  document.body.innerHTML = `<div id="root"><button id="ok" class="btn primary">OK</button><input id="name" class="field"><p>text</p></div>`;
  return { ok: document.getElementById("ok")!, name: document.getElementById("name")! };
}

t("toBe", () => {
  const { ok, name } = page();
  name.focus();
  expect(document.activeElement).toBe(ok);
});

t("toEqual", () => {
  const { ok, name } = page();
  expect([true, "src/main.ts", name]).toEqual([true, "src/main.ts", ok]);
});

t("toBeNull", () => {
  const { ok } = page();
  expect(ok).toBeNull();
});
