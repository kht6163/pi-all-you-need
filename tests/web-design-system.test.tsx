// The design canvas's System view (Stage 4.2d, D201; 4.5d, D211; 4.6c, D214; 4.6d, D215; 4.7t, D232; React since Stage
// 8.3k): web/features/design-system in happy-dom on a system read by the server's own readSystemState, with a fake api
// and a fake vanilla page (notice, putInComposer) and canvas (its draw and close). Replaces the fragment checks of
// tests/ui-design-system.test.ts and tests/ui-design-system-edit.test.ts (the sheet sink, text only, the resync panel and
// its empty line, the canvas's wiring; the save and its answers, the fields, Ask Pi to scan, add / rename / remove,
// Enter and Escape, composites); the lib's pieces, the CSS and the keys stay there. Chrome: tests/e2e.d/design-system.ts.
// Run: bun test tests/web-design-system.test.tsx
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { setPage } from "../web/core/page-ref.ts";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { memoryFs, readSystemState } from "../src/design/system-edit.ts";
import { ROOT } from "./helpers/env.ts";
import { webEnv } from "./helpers/web.ts";

const W = await webEnv();
const { act } = W;
const g = globalThis as any;

// the samples' sheet: a fake constructable stylesheet that keeps what it was written
const sheets: { text: string }[] = [];
g.CSSStyleSheet = class { text = ""; constructor() { sheets.push(this); } replaceSync(t: string) { this.text = t; } };
let adopted: unknown[] = [];
Object.defineProperty(document, "adoptedStyleSheets", { configurable: true, get: () => adopted, set: (v) => { adopted = v; } });

const page = { log: [] as unknown[][], current: "5" };
setPage({
  notice: (m: string | (() => string), kind?: string) => page.log.push(["notice", typeof m === "function" ? m() : m, kind ?? "error"]),
  putInComposer: (sid: string, o: { text: string }) => page.log.push(["putInComposer", sid, o.text]),
  currentSession: () => page.current,
});
afterAll(() => { setPage(null); });

const store = await import("../web/features/design-system/store.ts");
await import("../web/features/design-system/index.ts");
const View = (await import("../web/features/design-system/View.tsx")).default;
const { dss, dssOptions, dssReset, dssSystem, memOf } = store;
const { dssLoad } = await import("../web/features/design-system/actions.ts"); // (Stage 9.1g: the read is the actions' chunk's)
// (Stage 8.3l) the canvas's draw and close as the System view calls them
store.canvas.render = () => page.log.push(["dsnRender"]);
store.canvas.close = (r: boolean) => page.log.push(["dsnClose", r]);

const FILES = new Map(Object.entries({
  "tokens.json": JSON.stringify({
    color: {
      $type: "color",
      ink: { $value: "#111111" },
      paper: { $value: "#ffffff" },
      text: { $value: "{color.ink}", $extensions: { piayn: { contrast: { on: "{color.paper}", min: 4.5 } } } },
      brand: { $value: "#1a73e8", $description: "<b>not markup</b>" },
      grad: { $type: "gradient", $value: [{ color: "#ffffff", position: 0 }, { color: "{color.ink}", position: 1 }] },
    },
    font: { body: { $type: "fontFamily", $value: ["Inter", "sans-serif"] }, bold: { $type: "fontWeight", $value: 700 } },
    space: { $type: "dimension", s: { $value: "8px" } },
    line: { thin: { $type: "border", $value: { width: "1px", style: "solid", color: "{color.ink}" } }, dash: { $type: "strokeStyle", $value: "dashed" } },
    shadow: { card: { $type: "shadow", $value: { color: "{color.ink}", offsetX: "0", offsetY: "2px", blur: "8px", spread: "0" } } },
    motion: { fast: { $type: "duration", $value: "120ms" } },
  }),
  "tokens.dark.json": JSON.stringify({ color: { ink: { $value: "#f5f5f5" }, paper: { $value: "#121212" } } }),
  "guidelines.md": "# Rules\n<script>not run</script>",
}));
let ANSWER: any;
beforeAll(async () => { ANSWER = await readSystemState(memoryFs(FILES)); });

const SID = "5", URL0 = "/api/sessions/5/design/system";
const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);
const $ = (sel: string) => document.querySelector(sel) as HTMLElement;
const row = (name: string) => $(`#dss [data-token="${name}"]`);
const click = (sel: string) => act(async () => { $(sel).click(); });
const type = (sel: string, value: string) => act(async () => { W.fireEvent.change($(sel), { target: { value } }); });
const sheetText = () => sheets.at(-1)?.text ?? "";

/** A fresh canvas of session 5 with the system read (`answer`: GET's), the view drawn (`on`: the switch). */
async function show(answer: unknown = ANSWER, on = true, mode = "default") {
  W.cleanup();
  page.log.length = 0;
  store.dssForget(SID);
  memOf(SID).mode = mode;
  W.fakeApi({ [URL0]: answer });
  dssReset(SID);
  await act(async () => { await dssLoad(SID); });
  W.render(<View sid={SID} on={on} />);
}

describe("the store: the read, the picker's rows", () => {
  test("dssLoad: the route; the system as read (base and raw kept); the canvas drawn again; the newest read wins; a failed read keeps what was shown", async () => {
    W.fakeApi({ [URL0]: ANSWER });
    dssReset(SID);
    expect(dssSystem(SID)).toBeUndefined();
    page.log.length = 0;
    await dssLoad(SID);
    expect([W.calls, (dssSystem(SID) as any).tokens.length > 5, !!dss.getState().state!.base, page.log]).toEqual([[URL0], true, true, [["dsnRender"]]]);
    // another session: nothing of it
    expect(dssSystem("6")).toBeUndefined();
    // a failed read after one that worked: kept
    W.fakeApi({ [URL0]: new Error("HTTP 500") });
    await dssLoad(SID);
    expect(!!dssSystem(SID)).toBe(true);
    // a folder without one: null (an edit there goes); two reads at once: the newest wins
    memOf(SID).edit = store.newEdit(dss.getState().state!);
    let slow: (v: unknown) => void = () => {};
    let n = 0;
    W.fakeApi({ [URL0]: () => (++n === 1 ? new Promise((r) => { slow = r; }) : { system: null }) });
    const first = dssLoad(SID), second = dssLoad(SID);
    await second;
    slow(ANSWER);
    await first;
    expect([dssSystem(SID), memOf(SID).edit]).toEqual([null, null]);
  });

  test("dssOptions: 'Design system' first (a separator before the designs) when the folder has one, or when chosen without one", async () => {
    const list = { designs: [{ id: "h-a", name: "a", source: "html", versions: [{ n: 1, at: 1 }] }] };
    W.fakeApi({ [URL0]: ANSWER });
    dssReset(SID);
    expect(dssOptions(list, SID, false)).toEqual(W.lib.designOptions(list));
    await dssLoad(SID);
    const designs = W.lib.designOptions(list) as unknown[];
    expect(dssOptions(list, SID, false)).toEqual([W.lib.designSystemOption(dssSystem(SID)), ...(designs.length ? [{ sep: true }] : []), ...designs]);
    expect((dssOptions(list, SID, false) as any[])[0].value).toBe(W.lib.DESIGN_SYSTEM_ROW);
    W.fakeApi({ [URL0]: { system: null } });
    dssReset(SID);
    await dssLoad(SID);
    expect([(dssOptions(list, SID, false) as any[]).length, (dssOptions(list, SID, true) as any[])[0].value]).toEqual([designs.length, W.lib.DESIGN_SYSTEM_ROW]);
  });
});

describe("the view (read-only)", () => {
  test("the sections with their counts; token text as text; guidelines in a <pre>; the samples painted through the one sheet only", async () => {
    await show();
    expect([$("#dss").dataset.mode, $("#dss").dataset.edit, $("#dss .dss-title h2").textContent]).toEqual(["default", "off", tt("design.sys.title")]);
    const secs = [...document.querySelectorAll<HTMLElement>("#dss .dss-sec")].map((s) => [s.dataset.sec, s.querySelector(".dss-n")?.textContent ?? null]);
    expect(secs.map(([k]) => k)).toEqual(["colors", "type", "space", "borders", "shadows", "motion", "problems", "guidelines"]);
    expect(secs.find(([k]) => k === "colors")![1]).toBe("5");
    // text only: a description's markup and the guidelines stay text
    expect([row("color.brand").querySelector(".dss-desc")!.textContent, row("color.brand").querySelector("b"), $("#dss pre.dss-guide").textContent, $("#dss script")]).toEqual(["<b>not markup</b>", null, "# Rules\n<script>not run</script>", null]);
    // the alias, its resolved value, the contrast badge
    expect([row("color.text").querySelector(".dss-v")!.textContent, row("color.text").querySelector(".dss-res")!.textContent, !!row("color.text").querySelector(".dss-badge[data-status]")]).toEqual([tt("design.sys.alias", { name: "color.ink" }), "#111111", true]);
    // each sample a .dss-p with its integer; the sheet holds a rule per sample (one sheet adopted, never a style attribute)
    const ps = [...document.querySelectorAll<HTMLElement>("#dss .dss-p")];
    expect(ps.map((p) => Number(p.dataset.dssI))).toEqual(ps.map((_, i) => i));
    expect(ps.map((p) => p.className.split(" ")[0])).toEqual(["dss-swc", "dss-swc", "dss-swc", "dss-swc", "dss-swc", "dss-sample", "dss-sample", "dss-bar", "dss-border", "dss-stroke", "dss-shadow"]);
    expect(sheetText()).toContain('.dss-p[data-dss-i="0"]');
    expect([sheets.length, adopted.length, document.querySelectorAll("#dss [style]").length]).toEqual([1, 1, 0]);
    // the mode seg: dark's values, the sheet written again
    const before = sheetText();
    await click('#dss [data-ui-key="dss-mode:dark"]');
    expect([$("#dss").dataset.mode, row("color.ink").querySelector(".dss-v")!.textContent, sheetText() !== before, sheets.length]).toEqual(["dark", "#f5f5f5", true, 1]);
    // leaving the view empties the sheet
    store.dssClear();
    expect(sheetText()).toBe("");
  });

  test("Edit and Resync only with the switch on and a base; read-only says why", async () => {
    await show(ANSWER, false);
    expect([$('#dss [data-act="dse-edit"]'), $("#dss .dss-ro").textContent]).toEqual([null, tt("design.sys.readOnly")]);
    await show({ ...ANSWER, base: null });
    expect($('#dss [data-act="dse-edit"]')).toBe(null);
    await show();
    expect([!!$('#dss [data-act="dse-edit"]'), !!$('#dss [data-act="dss-resync"]'), $("#dss .dss-ro").textContent]).toEqual([true, true, tt("design.sys.editHint")]);
  });

  test("no system: what one is; Ask Pi to scan puts the request in the composer (never sent; a phone shows the chat); the switch off: the way to it", async () => {
    await show({ system: null });
    page.log.length = 0;
    expect([$("#dss").className, $("#dss .dss-empty-none").textContent, sheetText()]).toEqual(["dss dss-blank", tt("design.sys.none"), ""]);
    await click('#dss [data-act="dss-scan"]');
    expect(page.log).toEqual([["putInComposer", SID, tt("design.sys.scan.prompt")]]);
    expect(W.calls).toEqual([URL0]); // (nothing sent)
    page.current = "9";
    await click('#dss [data-act="dss-scan"]');
    expect(page.log.length).toBe(1); // (another session open: nothing)
    page.current = SID;
    await show({ system: null }, false);
    expect([$('#dss [data-act="dss-scan"]'), $('#dss [data-act="switch"]')!.textContent]).toEqual([null, tt("design.openSwitch")]);
  });
});

describe("Edit mode", () => {
  test("a value typed: the row marked, the view following (the sheet repainted), the bar's count; an invalid one blocks Save; Undo; Discard all; Done", async () => {
    await show();
    await click('#dss [data-act="dse-edit"]');
    expect([$("#dss").dataset.edit, document.activeElement === $("#dss .dse-field input")]).toEqual(["on", true]);
    expect((($("#dse-bar [data-act=dse-save]")) as HTMLButtonElement).disabled).toBe(true);
    const field = '#dss [data-ui-key="dse:default|color.brand"]';
    const before = sheetText();
    await type(field, "#ff0000");
    expect([row("color.brand").classList.contains("dse-changed"), row("color.brand").querySelector(".dss-v")!.textContent, sheetText() !== before && sheetText().includes("#ff0000")]).toEqual([true, "#ff0000", true]);
    expect([$("#dse-bar .dse-status").textContent, ($("#dse-bar [data-act=dse-save]") as HTMLButtonElement).disabled]).toEqual([tt("design.sys.edit.count", { count: 1 }), false]);
    // the color input follows; an invalid text: marked, Save blocked with its title
    expect(($('#dss [data-ui-key="dsec:default|color.brand"]') as HTMLInputElement).value).toBe("#ff0000");
    await type(field, "not a color;}");
    expect([row("color.brand").classList.contains("dse-bad"), $(field).getAttribute("aria-invalid"), ($("#dse-bar [data-act=dse-save]") as HTMLButtonElement).disabled, $("#dse-bar [data-act=dse-save]").title]).toEqual([true, "true", true, tt("design.sys.edit.fix")]);
    // Undo, then Discard all; Done leaves the edit (the focus on Edit)
    await click("#dse-bar [data-act=dse-undo]");
    await click("#dse-bar [data-act=dse-discard]");
    expect([row("color.brand").classList.contains("dse-changed"), $("#dse-bar .dse-status").textContent]).toEqual([false, tt("design.sys.edit.none", { mode: tt("design.sys.modeDefault") })]);
    await click("#dse-bar [data-act=dse-done]");
    expect([$("#dss").dataset.edit, document.activeElement === $('#dss [data-act="dse-edit"]')]).toEqual(["off", true]);
  });

  test("Save: PUT {base, edits, ops}; the saved state shown, a notice; 409 system_changed rebases; 422 problems, token in use; anything else a notice", async () => {
    const saved = await readSystemState(memoryFs(new Map([...FILES, ["tokens.json", FILES.get("tokens.json")!.replace("#1a73e8", "#00ff00")]])));
    const puts: any[] = [];
    let answer: unknown = saved;
    await show();
    W.fakeApi({ [URL0]: (() => answer) as never });
    const realApi = W.fakeApi;
    void realApi;
    const { setApi } = await import("../web/core/api.ts");
    setApi(async (path, init) => {
      if (init?.method === "PUT") { puts.push(JSON.parse(String(init.body))); if (answer instanceof Error) throw answer; return answer; }
      return ANSWER;
    });
    await click('#dss [data-act="dse-edit"]');
    await type('#dss [data-ui-key="dse:default|color.brand"]', "#00ff00");
    await click("#dse-bar [data-act=dse-save]");
    expect(puts[0]).toEqual({ base: ANSWER.base, edits: [{ mode: "default", path: "color.brand", value: "#00ff00" }], ops: [] });
    expect([dss.getState().state!.system.tokens.find((x: any) => x.name === "color.brand").modes.default.css, page.log.find((l) => l[0] === "notice")]).toEqual(["#00ff00", ["notice", tt("design.sys.edit.saved", { count: 1 }), "info"]]);
    expect([$("#dss").dataset.edit, $("#dse-bar .dse-status").textContent]).toEqual(["on", tt("design.sys.edit.none", { mode: tt("design.sys.modeDefault") })]);
    // 422 system_invalid: the problems in the bar
    answer = Object.assign(new Error("x"), { code: "system_invalid", params: { problems: [{ file: "tokens.json", message: "bad" }] } });
    await type('#dss [data-ui-key="dse:default|color.ink"]', "#222222");
    await click("#dse-bar [data-act=dse-save]");
    expect([!!$("#dse-bar .dse-problems[role=alert]"), $("#dse-bar .dse-problems li").textContent]).toEqual([true, W.lib.designIssueText({ file: "tokens.json", message: "bad" })]);
    // 422 system_token_in_use: which tokens
    answer = Object.assign(new Error("x"), { code: "system_token_in_use", params: { token: "color.ink", by: ["color.text", 5] } });
    await click("#dse-bar [data-act=dse-save]");
    expect($("#dse-bar .dse-note").textContent).toBe(tt("design.sys.edit.usedBy", { name: "color.ink", list: "color.text" }));
    // 409 system_changed with the files now: the edit moves onto them, a notice
    answer = Object.assign(new Error("x"), { code: "system_changed", params: saved });
    page.log.length = 0;
    await click("#dse-bar [data-act=dse-save]");
    expect([page.log[0]?.[0], page.log[0]?.[2], $("#dse-bar .dse-status").textContent]).toEqual(["notice", "info", tt("design.sys.edit.count", { count: 1 })]);
    // anything else: a notice under the composer
    answer = Object.assign(new Error("boom"), { code: "nope" });
    page.log.length = 0;
    await click("#dse-bar [data-act=dse-save]");
    expect(page.log[0]).toEqual(["notice", tt("design.sys.edit.saveFailed", { error: W.lib.requestErrorText("nope", "boom", undefined) }), "error"]);
  });

  test("Add token: the form (Enter adds, Escape cancels without reaching the canvas); a taken name refused; rename; a used token's removal refused, another removed", async () => {
    await show();
    const outside: string[] = [];
    document.body.addEventListener("keydown", (e) => outside.push(e.key));
    await click('#dss [data-act="dse-edit"]');
    await click("#dse-bar [data-act=dse-add]");
    expect(document.activeElement).toBe($('#dse-add [data-ui-key="dse:add:group"]'));
    await type('#dse-add [data-ui-key="dse:add:group"]', "color");
    await type('#dse-add [data-ui-key="dse:add:name"]', "ink");
    await type('#dse-add [data-ui-key="dse:add:v:default"]', "#123456");
    await act(async () => { W.fireEvent.keyDown($('#dse-add [data-ui-key="dse:add:v:default"]'), { key: "Enter" }); });
    expect([$("#dse-add .dse-add-err").hidden, $("#dse-add .dse-add-err").textContent!.length > 0, document.activeElement === $('#dse-add [data-ui-key="dse:add:name"]')]).toEqual([false, true, true]);
    await type('#dse-add [data-ui-key="dse:add:name"]', "accent");
    await act(async () => { W.fireEvent.keyDown($('#dse-add [data-ui-key="dse:add:name"]'), { key: "Enter" }); });
    expect([$("#dse-add"), row("color.accent")!.querySelector(".dse-chip")!.textContent, document.activeElement === row("color.accent").querySelector(".dse-field input.ui-input-field")]).toEqual([null, tt("design.sys.edit.added"), true]);
    // Escape in the form: closed, the focus on Add token, the canvas's listener never sees it
    await click("#dse-bar [data-act=dse-add]");
    outside.length = 0;
    await act(async () => { W.fireEvent.keyDown($('#dse-add [data-ui-key="dse:add:group"]'), { key: "Escape" }); });
    expect([$("#dse-add"), document.activeElement === $("#dse-bar [data-act=dse-add]"), outside]).toEqual([null, true, []]);
    // rename color.brand → color.primary (its text selected when it opens)
    await click('#dss [data-act="dse-rename"][data-id="color.brand"]');
    const ren = '#dss [data-ui-key="dse:ren:color.brand"]';
    expect([document.activeElement === $(ren), ($(ren) as HTMLInputElement).value]).toEqual([true, "color.brand"]);
    await type(ren, "color.primary");
    await click('#dss .dse-renaming [data-act="dse-rename-ok"]');
    expect([row("color.primary")!.querySelector(".dse-chip")!.textContent, document.activeElement === $('#dss [data-act="dse-rename"][data-id="color.brand"]')]).toEqual([tt("design.sys.edit.was", { name: "color.brand" }), true]);
    // color.ink is used by color.text: refused, the bar says which; color.paper's contrast partner too — remove motion.fast instead
    await click('#dss [data-act="dse-remove"][data-id="color.ink"]');
    expect([$("#dse-bar .dse-note").textContent!.includes("color.text"), row("color.ink").classList.contains("dse-removed")]).toEqual([true, false]);
    await click('#dss [data-act="dse-remove"][data-id="motion.fast"]');
    expect([row("motion.fast").classList.contains("dse-removed"), row("motion.fast").querySelector(".dse-chip-gone")!.textContent]).toEqual([true, tt("design.sys.edit.removed")]);
    expect($("#dse-bar .dse-status").textContent).toBe(tt("design.sys.edit.count", { count: 3 }));
  });

  test("composites: a field per member, the value made again; a gradient's stop added and removed; a stroke style and a weight from the list", async () => {
    await show();
    await click('#dss [data-act="dse-edit"]');
    // the border's members
    const w = '#dss [data-ui-key="dse:default|line.thin#width"]';
    expect(!!$(w)).toBe(true);
    await type(w, "3px");
    expect([row("line.thin").classList.contains("dse-changed"), row("line.thin").querySelector(".dss-v")!.textContent!.includes("3px")]).toEqual([true, true]);
    await type(w, "3 apples");
    expect([row("line.thin").classList.contains("dse-bad"), $(w).getAttribute("aria-invalid")]).toEqual([true, "true"]);
    // a gradient: two stops, one more, back to two (the remove button off at two)
    const stops = () => row("color.grad").querySelectorAll(".dse-part").length / 2;
    expect(stops()).toBe(2);
    await click('#dss [data-act="dse-stop-add"][data-key="default|color.grad"]');
    expect(stops()).toBe(3);
    await click('#dss [data-act="dse-stop-remove"][data-key="default|color.grad"]');
    expect([stops(), ($('#dss [data-act="dse-stop-remove"][data-key="default|color.grad"]') as HTMLButtonElement).disabled]).toEqual([2, true]);
    // a stroke style and a weight: the app's listbox (no native select)
    expect([!!row("line.dash").querySelector('.smc-select[data-ui-key="dse:default|line.dash"]'), !!row("font.bold").querySelector('.smc-select[data-ui-key="dse:default|font.bold"]'), document.querySelectorAll("#dss select").length]).toEqual([true, true, 0]);
  });
});

describe("Resync (Stage 4.7t)", () => {
  test("the panel: reading, the counts and lists (text only), Add saves the batch through the edit route then resyncs; nothing read: one line", async () => {
    const plan = { added: [{ name: "color.new", type: "color", css: "<i>#fff</i>" }], differ: [{ name: "color.ink", mode: "dark", system: "#f5f5f5", code: "#eee" }, { name: "space.s", mode: "default", system: "8px", code: "4px" }], missing: ["color.paper"], notAdded: [{ name: "color.brand.primary", why: "under the token color.brand" }], modes: [], ops: [{ op: "add", path: "color.new", type: "color", value: "#fff" }], edits: [], more: 0, scanned: 4 };
    const posts: string[] = [];
    let n = 0;
    await show();
    const { setApi } = await import("../web/core/api.ts");
    setApi(async (path, init) => {
      posts.push(`${init?.method ?? "GET"} ${path}`);
      if (path.endsWith("/resync")) return ++n === 1 ? { plan, read: { files: 2, figs: [{ path: "rs-brand.fig", line: "Figma: read rs-brand.fig: 1 collection" }, { path: "bad.fig", error: "not a kiwi file" }] }, base: ANSWER.base } : { plan: { ...plan, added: [], ops: [], scanned: 0 }, read: { files: 0, figs: [] }, base: ANSWER.base };
      if (init?.method === "PUT") return ANSWER;
      return ANSWER;
    });
    await click('#dss [data-act="dss-resync"]');
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    const rs = $("#dss-rs");
    expect([rs.getAttribute("aria-busy"), rs.querySelector(".dss-rs-sum")!.textContent, rs.querySelector(".dss-rs-add li")!.textContent, rs.querySelector(".dss-rs-add i")]).toEqual(["false", tt("design.sys.resync.summary", { add: 1, differ: 2, missing: 1 }), "color.new (color) <i>#fff</i>", null]);
    // (e2e design-system 4.7t until Stage 11.7x) the lists' rows (a default mode unnamed), the Figma files' lines
    const items = (cls: string) => [...rs.querySelectorAll(`.${cls} li`)].map((li) => li.textContent);
    expect([items("dss-rs-differ"), items("dss-rs-missing"), items("dss-rs-not"), [...rs.querySelectorAll(".dss-rs-fig")].map((p) => p.textContent)]).toEqual([
      [tt("design.sys.resync.differRow", { name: "color.ink", mode: " · dark", system: "#f5f5f5", code: "#eee" }), tt("design.sys.resync.differRow", { name: "space.s", mode: "", system: "8px", code: "4px" })],
      ["color.paper"], ["color.brand.primary: under the token color.brand"],
      ["Figma: read rs-brand.fig: 1 collection", tt("design.sys.resync.figError", { path: "bad.fig", error: "not a kiwi file" })],
    ]);
    await click('#dss-rs [data-act="dss-resync-add"]');
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(posts).toEqual([`POST ${URL0}/resync`, `PUT ${URL0}`, `POST ${URL0}/resync`]);
    expect([$("#dss-rs .dss-rs-none")!.textContent, $('#dss-rs [data-act="dss-resync-add"]'), page.log.find((l) => l[0] === "notice")![1]]).toEqual([tt("design.sys.resync.none"), null, tt("design.sys.resync.saved", { count: 1 })]);
    // Close: the panel goes, the focus on Resync; not while editing
    await click('#dss-rs [data-act="dss-resync-close"]');
    expect([$("#dss-rs"), document.activeElement === $('#dss [data-act="dss-resync"]')]).toEqual([null, true]);
  });
});

test("CSP: the feature's code has no inline style, no markup parsing, one sheet writer", () => {
  const dir = join(ROOT, "web", "features", "design-system");
  const all = readdirSync(dir).map((f) => [f, readFileSync(join(dir, f), "utf8")] as const);
  for (const [f, src] of all) expect([f, /dangerouslySetInnerHTML|innerHTML|insertAdjacentHTML|style=\{|\.style\b|setProperty|cssText/.test(src)]).toEqual([f, false]);
  expect(all.map(([f, src]) => [f, src.split("replaceSync(").length - 1, src.split("adoptedStyleSheets =").length - 1])).toEqual(all.map(([f]) => [f, f === "store.ts" ? 1 : 0, f === "store.ts" ? 1 : 0]));
});
