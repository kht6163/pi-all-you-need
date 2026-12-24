// The composer's @ mentions (Stage 8.7b; was public/app.d/mentions.js, Stage 2.4c, and app.d/agent-defs.js's @ list,
// Stage 3.9l — the source pins of tests/ui-mention.test.ts's app.js describe came here): web/features/composer/mentions.ts
// over the `composer` store with Popups.tsx's MentionPopup, and web/features/agent-defs/mentions.ts's items. The list
// from /files (asked once, again with ?since= after a while), ↑/↓ wrapping, Enter / Tab pick, Esc closes until that @ is
// gone, nothing while an IME composes, a folder keeps the popup on its files, a click picks (mousedown only keeps the
// focus), the box's aria, the / popup first, no session no popup, the agent definitions above the files wherever the @
// is (Stage 12.7a, D658). The lib helpers (mentionAt, suggestFiles, insertMention): tests/ui-mention.test.ts. Browser flow:
// tests/e2e.d/agent-defs.ts, tests/e2e.test.ts.
// Run: bun test tests/web-mentions.test.tsx
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { setPage } from "../web/core/page-ref.ts";
import { webEnv } from "./helpers/web.ts";

const W = await webEnv();
const { act, render } = W;
const g = globalThis as any;
const { stores } = await import("../web/core/store.ts");
const M = await import("../web/features/composer/mentions.ts");
const { setPageComposer } = await import("../web/core/composer.ts");
const AG = await import("../web/features/agent-defs/mentions.ts");
const { MentionPopup } = await import("../web/features/composer/Popups.tsx");
const T = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);

const FILES = ["src/main.ts", "src/map.ts", "docs/manual.md", "README.md"];
let asked: string[], clock: number, agents: unknown[] | null;
beforeEach(() => { asked = []; clock = 1000; agents = null; M.resetMentions(); AG.agMentionsClear(); document.body.replaceChildren(); });
afterEach(() => { setPage(null); });

function page(sid: string | null = "1") {
  W.stores();
  act(() => { stores().session.setState({ sid }); });
  M.setNow(() => clock); AG.setAgNow(() => clock);
  setPage({
    api: async (path: string) => { asked.push(path); return path.endsWith("/agents") ? { agents: agents ?? [] } : { files: FILES, version: "v1" }; },
    first: (name: string, arg: any) => (name === "mentionItems" && agents ? AG.agMentionItems(arg) : undefined),
  });
  const form = document.createElement("form"), ta = document.createElement("textarea"), host = document.createElement("span");
  ta.id = "text";
  form.append(ta);
  document.body.append(host, form);
  M.install(form);
  render(<MentionPopup />, { container: host });
  const settle = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); });
  /** Types `v` with the caret at its end, then the popup follows (the composer's input: env.typed). */
  const type = async (v: string) => { await act(async () => { ta.value = v; ta.setSelectionRange(v.length, v.length); M.update(); }); await settle(); };
  const key = async (k: string, o: { isComposing?: boolean; keyCode?: number; shiftKey?: boolean } = {}) => {
    const e = new KeyboardEvent("keydown", { key: k, shiftKey: !!o.shiftKey, bubbles: true, cancelable: true });
    Object.defineProperty(e, "isComposing", { value: !!o.isComposing });
    Object.defineProperty(e, "keyCode", { value: o.keyCode ?? 0 });
    let took = false;
    await act(async () => { took = M.key(e); });
    await settle();
    return took;
  };
  const box = () => document.getElementById("mention")!;
  const rows = () => [...box().querySelectorAll(".mn-opt, .cmd-head, .mn-note")].map((n) => (n.classList.contains("mn-opt") ? `${n.getAttribute("aria-selected") === "true" ? ">" : ""}${n.querySelector(".mn-name")!.textContent}` : `[${n.textContent}]`));
  return { ta, form, box, rows, type, key, settle };
}

describe("the @ popup", () => {
  test("the list from /files once (loading first), matches as typed; ↓/↑ wrap; Enter picks (@path and a space), the box's aria follows", async () => {
    const p = page();
    act(() => { p.ta.value = "see @ma"; p.ta.setSelectionRange(7, 7); M.update(); });
    expect([p.box().hidden, p.rows()]).toEqual([false, [`[${T("mention.loading")}]`]]);
    await p.settle();
    expect(asked).toEqual(["/api/sessions/1/files"]);
    const first = p.rows();
    expect(first[0]!.startsWith(">")).toBe(true);
    expect([p.ta.getAttribute("aria-expanded"), p.ta.getAttribute("aria-activedescendant")]).toEqual(["true", "mn-0"]);
    expect(await p.key("ArrowUp")).toBe(true); // (wraps to the last)
    expect(p.rows().at(-1)!.startsWith(">")).toBe(true);
    expect(await p.key("ArrowDown")).toBe(true);
    expect(p.ta.getAttribute("aria-activedescendant")).toBe("mn-0");
    const name = first[0]!.slice(1);
    let stored = 0; // (Stage 13.2m) a pick is stored as typed words are
    setPageComposer({ autosize() {}, sync() {}, scheduleDraft: () => { stored++; } } as never);
    try { expect(await p.key("Enter")).toBe(true); } finally { setPageComposer(undefined); }
    expect(stored).toBe(1);
    expect([p.ta.value.startsWith(`see @`), p.ta.value.includes(name), p.box().hidden, p.ta.getAttribute("aria-expanded")]).toEqual([true, true, true, "false"]);
    // another @ soon after: the same list; after a while: asked again with ?since=
    await p.type(`${p.ta.value}@REA`);
    expect([asked.length, p.rows()]).toEqual([1, [">README.md"]]);
    clock += 6000;
    await p.type(`${p.ta.value} @doc`);
    expect(asked).toEqual(["/api/sessions/1/files", "/api/sessions/1/files?since=v1"]);
  });

  test("Esc closes it until that @ is gone; an IME's keys and modified ones are not the popup's; Tab picks; a folder stays open on its files", async () => {
    const p = page();
    await p.type("@ma");
    expect(await p.key("Enter", { isComposing: true })).toBe(false);
    expect(await p.key("ArrowDown", { keyCode: 229 })).toBe(false);
    expect(await p.key("Escape")).toBe(true);
    expect(p.box().hidden).toBe(true);
    await p.type("@man");
    expect(p.box().hidden).toBe(true); // (the same @ typed on)
    await p.type("");
    await p.type("@sr");
    expect(p.box().hidden).toBe(false);
    const dir = p.rows().findIndex((r) => r.replace(">", "") === "src/");
    expect(dir).toBeGreaterThan(-1);
    for (let i = 0; i < dir; i++) await p.key("ArrowDown");
    expect(await p.key("Tab")).toBe(true);
    expect([p.ta.value.startsWith("@src/"), p.box().hidden, p.rows().some((r) => r.includes("main.ts"))]).toEqual([true, false, true]);
  });

  test("a click picks (mousedown only keeps the focus); no session: no popup; the / popup first", async () => {
    const p = page();
    await p.type("@READ");
    const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    p.box().querySelector(".mn-opt")!.dispatchEvent(down);
    expect([down.defaultPrevented, p.box().hidden]).toEqual([true, false]);
    await act(async () => { (p.box().querySelector(".mn-opt") as HTMLElement).click(); });
    expect(p.ta.value).toBe("@README.md ");
    await p.type("/sto"); // (the / popup's, Stage 8.7c: web/features/composer/commands.ts)
    expect([p.box().hidden, stores().composer.getState().cmd!.items[0].name]).toEqual([true, "stop"]);
    act(() => { stores().session.setState({ sid: null }); });
    await p.type("@ma");
    expect(p.box().hidden).toBe(true);
  });

  test("agent definitions (Stage 3.9l; 12.7a, D658: anywhere in the text): above the files under their own head; a pick writes @name and a space; another after it", async () => {
    agents = [{ name: "reviewer", description: "reviews code", scope: "global" }, { name: "mapper", description: "maps", scope: "project" }];
    const p = page();
    await p.type("@ma");
    await p.type("@ma"); // (the definitions arrived: asked again)
    expect(p.rows().slice(0, 3)).toEqual([`[${T("mention.agents")}]`, ">mapper", `[${T("mention.files")}]`]);
    expect(p.box().querySelector(".ag-mn .cmd-kind")!.textContent).toBe(T("agents.scope.project"));
    expect(await p.key("Enter")).toBe(true);
    expect(p.ta.value).toBe("@mapper ");
    // (12.7a, D658) a second @ after the picked one, after a file and an image's mark, in the middle of a line: the
    // definitions still come first, and a pick writes there
    await p.type("@mapper @rev");
    expect(p.rows()).toEqual([`[${T("mention.agents")}]`, ">reviewer"]); // (no file holds "rev")
    expect(await p.key("Enter")).toBe(true);
    expect(p.ta.value).toBe("@mapper @reviewer ");
    for (const before of ["see @src/main.ts ", "[Image#1] ", "go on, ", "first line\nthen "]) {
      await p.type(`${before}@ma`);
      expect([before, p.rows().slice(0, 2)]).toEqual([before, [`[${T("mention.agents")}]`, ">mapper"]]);
    }
    expect(await p.key("Enter")).toBe(true);
    expect(p.ta.value).toBe("first line\nthen @mapper ");
  });

  test("another session: closed, only its list kept", async () => {
    const p = page();
    await p.type("@ma");
    act(() => { stores().session.setState({ sid: "2" }); M.opened("2"); });
    expect([p.box().hidden, stores().composer.getState().mention]).toEqual([true, null]);
    await p.type("@ma");
    act(() => { stores().session.setState({ sid: "1" }); M.opened("1"); });
    await p.type("@ma"); // (1's list went when 2 opened)
    expect(asked).toEqual(["/api/sessions/1/files", "/api/sessions/2/files", "/api/sessions/1/files"]);
  });
});
