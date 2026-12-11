// (Stage 9.1h, D442) The highlighting grammars are a lazy chunk (web/lib/core-highlight-langs.ts, imported by
// web/core/highlight.ts right after the first draw): code drawn before they are here is plain and marked
// (data-hl-wait), and the same nodes are colored when they come. webEnv loads every web/lib module (the grammars
// with them: tests/helpers/web-lib.ts libObject), so this file takes them away first (setLexer(null)) and brings them back through the page's own path.
// Chrome: tests/e2e.d/render.ts (code blocks), the files step of tests/e2e.test.ts (the viewer).
// Run: bun run t tests/web-highlight.test.tsx
import { describe, expect, test } from "bun:test";
import { cssSelectors, cssValues } from "./helpers/css-rules.ts";
import { webEnv } from "./helpers/web.ts";

const W = await webEnv();
const HL = await import("../web/lib/core-highlight.ts");
const { codeBlock } = await import("../web/lib/core-markdown.ts");
const { toolHunks } = await import("../web/lib/core-tools.ts");
const { GRAMMARS } = await import("../web/lib/core-highlight-langs.ts");
const { loadHighlight } = await import("../web/core/highlight.ts");

const spans = (n: Element) => [...n.querySelectorAll("span[class^='hl-']")].map((s) => [s.className, s.textContent]);

describe("highlighting before and after its grammars", () => {
  test("(Stage 11.7g) the stylesheet gives the hl tokens in all three theme blocks (light, dark, dark by the system); no rule targets an inline style", () => {
    // (Stage 11.7g, D585: was unit-ui-lib.test.ts's count of "--hl-kw:" in the stylesheet's text)
    const blocks: [string | null, string][] = [[null, ":root"], [null, ":root[data-theme=dark]"], ["(prefers-color-scheme: dark)", ":root:not([data-theme=light])"]];
    expect(blocks.map(([m, s]) => [s, ["--hl-kw", "--hl-str", "--hl-com", "--hl-num", "--hl-fn", "--hl-type"].filter((p) => cssValues(m, s, p).length === 0)])).toEqual(blocks.map(([, s]) => [s, []]));
    expect(cssValues(null, ":root", "--hl-kw")).not.toEqual(cssValues(null, ":root[data-theme=dark]", "--hl-kw")); // (each theme its own)
    expect(cssSelectors().filter((s) => /\[style\b/.test(s))).toEqual([]);
  });

  test("hlLang names exactly the grammars' languages", () => {
    expect(GRAMMARS.filter((id: string) => HL.hlLang(id) !== id)).toEqual([]);
    for (const id of ["ts", "TSX", "python", "Makefile", "c#", "patch"]) expect(GRAMMARS).toContain(HL.hlLang(id));
    expect([HL.hlLang("brainfuck"), HL.hlLang("constructor"), HL.hlLang("__proto__")]).toEqual(["", "", ""]);
  });

  test("code drawn before the grammars is plain and marked; when they come, the same nodes are colored and unmarked", async () => {
    HL.setLexer(null); // (webEnv's index.ts installed them)
    expect([HL.hlReady(), HL.hlPending("ts"), HL.hlPending("nope"), HL.highlight("ts", "const a = 1")]).toEqual([false, true, false, null]);
    const log = document.createElement("div");
    document.body.append(log);
    const cb = codeBlock(document, "ts", "const a = \"x\"; // c", false);
    const plainBlock = codeBlock(document, "text", "const a", false); // (no language: nothing to wait for)
    const [w] = toolHunks("write", { path: "a.py", content: "def f():\n    return 'x'" });
    const diff = HL.diffDom(document, [w]);
    log.append(cb, plainBlock, diff);
    const code = cb.querySelector("pre > code")!, bodies = [...diff.querySelectorAll(".ln > span:last-child")];
    expect([code.textContent, spans(code), code.getAttribute("data-hl-wait")]).toEqual(["const a = \"x\"; // c", [], "ts"]);
    expect([plainBlock.querySelector("code")!.hasAttribute("data-hl-wait"), bodies.map((b) => [b.textContent, b.getAttribute("data-hl-wait")])])
      .toEqual([false, [["def f():", "py"], ["    return 'x'", "py"]]]);
    await loadHighlight();
    expect([HL.hlReady(), log.querySelectorAll("[data-hl-wait]").length]).toEqual([true, 0]);
    expect(cb.querySelector("pre > code")).toBe(code); // (the same node, colored in place)
    expect([code.textContent, spans(code)]).toEqual(["const a = \"x\"; // c", [["hl-kw", "const"], ["hl-str", "\"x\""], ["hl-com", "// c"]]]);
    expect(bodies.map((b) => [b.isConnected, b.textContent, spans(b)])).toEqual([
      [true, "def f():", [["hl-kw", "def"], ["hl-fn", "f"]]],
      [true, "    return 'x'", [["hl-kw", "return"], ["hl-str", "'x'"]]],
    ]);
    // from now on drawn colored at once, nothing marked
    const now = codeBlock(document, "ts", "let b", false);
    expect([spans(now.querySelector("code")!), now.querySelector("[data-hl-wait]")]).toEqual([[["hl-kw", "let"]], null]);
    log.remove();
    expect(W.calls).toEqual([]);
  });
});
