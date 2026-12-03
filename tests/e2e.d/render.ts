// Stage 4.7p (D228): math and Mermaid diagrams in an answer (public/app.d/render.js). The stub model echoes the message,
// so its answer holds inline math, display math on lines of its own, a ```math fence, a price that stays text, a
// ```mermaid fence, a broken one and one that asks for the elk layout (not served: src/vendor.ts). KaTeX loads from
// /vendor/katex/ and sets the math in the page (no console error: the page's CSP refuses style attributes; KaTeX sets
// sizes through CSSOM, its one style attribute is left out); the diagram is drawn in the
// sandboxed render frame and shown as an <img> of SVG; the other two stay their code blocks. The head's button
// switches a drawing to its source and back; the answer's Copy source and the code block's text are the source.
// (Stage 5.7t4, D310) A diagram drawn for a session's log is kept on the device: a reload shows it as the same image
// without making the render frame; its head's button still switches to the source.
import { expect } from "bun:test";
import { freshSession, leave, submit, tr, type E2EStep } from "../helpers/e2e.ts";
import { poll } from "../helpers/poll.ts";

const MESSAGE = [
  "inline $x^2+1$ and \\(a_b\\), a price $5 and $10 stays text",
  "",
  "$$",
  "\\left( \\frac{a}{b} \\right)^{2} = \\sum_{i=1}^{n} i",
  "$$",
  "",
  "```math",
  "E = mc^2",
  "```",
  "",
  "```mermaid",
  "graph TD",
  "  A[start] --> B{ok?}",
  "  B -->|yes| C[done]",
  "```",
  "",
  "```mermaid",
  "this is not a diagram ((",
  "```",
  "",
  "```mermaid",
  "---",
  "config:",
  "  layout: elk",
  "---",
  "flowchart LR",
  "  A --> B",
  "```",
].join("\n");
const ANSWER = `[...document.querySelectorAll("#col .msg-assistant")].find((n) => n.textContent.includes("a price"))`;

export default [
  {
    name: "render (Stage 4.7p): an answer's math is set by KaTeX and its Mermaid diagram drawn as an image; a broken one stays code",
    timeout: 60_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      // nothing loads before an answer has math or a diagram (a fresh page: freshSession navigates)
      expect(await page.eval<boolean[]>(`[!!window.katex, !!document.querySelector('link[href^="/vendor/"], script[src^="/vendor/"], iframe.render-frame')]`)).toEqual([false, false]);
      await submit(page, MESSAGE);
      await page.until(`!__piayn.busy && ${ANSWER}`, "the answer");
      await page.until(`(() => { const a = ${ANSWER}; return a && a.querySelectorAll(".md-math-on").length === 4; })()`, "the math set", 20_000);
      const math = await page.eval<any>(`(() => {
        const a = ${ANSWER};
        return { labels: [...a.querySelectorAll(".md-math-on")].map((n) => n.getAttribute("aria-label")),
          katex: a.querySelectorAll(".md-math-on .katex").length, price: a.textContent.includes("$5 and $10"),
          css: !!document.querySelector('link[href="/vendor/katex/katex.min.css"]'),
          fenceView: a.querySelector('.codeblock[data-render="math"]').dataset.view };
      })()`);
      expect(math.labels).toEqual(["x^2+1", "a_b", "\\left( \\frac{a}{b} \\right)^{2} = \\sum_{i=1}^{n} i", "E = mc^2"]);
      expect(math.katex).toBe(4);
      expect([math.price, math.css, math.fenceView]).toEqual([true, true, "render"]);
      // the diagram: an image of SVG in place of the code; the broken one: its code block, marked
      await page.until(`(() => { const a = ${ANSWER}; const img = a && a.querySelector('.codeblock[data-render="mermaid"] .cb-render img'); return img && img.complete && img.naturalWidth > 100 && img.naturalHeight > 50; })()`, "the diagram drawn (laid out: not an empty 16 x 16)", 40_000);
      await page.until(`(() => { const a = ${ANSWER}; return a.querySelectorAll('.codeblock[data-render="mermaid"][data-render-failed]').length === 2; })()`, "the broken diagram and the elk one failed", 40_000);
      const d = await page.eval<any>(`(() => {
        const a = ${ANSWER};
        const [good, bad] = a.querySelectorAll('.codeblock[data-render="mermaid"]');
        const img = good.querySelector(".cb-render img");
        return { src: img.getAttribute("src").startsWith("data:image/svg+xml;charset=utf-8,%3Csvg"), alt: img.alt, view: good.dataset.view, pre: getComputedStyle(good.querySelector("pre")).display,
          code: good.querySelector("pre code").textContent, badView: bad.dataset.view || "", badPre: getComputedStyle(bad.querySelector("pre")).display,
          frame: [...document.querySelectorAll("iframe.render-frame")].map((f) => f.getAttribute("sandbox")) };
      })()`);
      expect(d.src).toBe(true);
      expect(d.alt).toBe(await tr(page, "render.diagram"));
      expect([d.view, d.pre, d.badView, d.badPre]).toEqual(["render", "none", "", "block"]);
      expect(d.code).toBe("graph TD\n  A[start] --> B{ok?}\n  B -->|yes| C[done]");
      expect(d.frame).toEqual(["allow-scripts"]);
      // the head's button: the source, then the drawing again
      const label = () => page.eval<string>(`${ANSWER}.querySelector('.codeblock[data-render="mermaid"] .cb-view').textContent`);
      expect(await label()).toBe(await tr(page, "render.showSource"));
      await page.eval(`${ANSWER}.querySelector('.codeblock[data-render="mermaid"] .cb-view').click()`);
      expect(await page.eval<string[]>(`(() => { const w = ${ANSWER}.querySelector('.codeblock[data-render="mermaid"]'); return [w.dataset.view, getComputedStyle(w.querySelector("pre")).display, getComputedStyle(w.querySelector(".cb-render")).display]; })()`)).toEqual(["source", "block", "none"]);
      expect(await label()).toBe(await tr(page, "render.showDiagram"));
      await page.eval(`${ANSWER}.querySelector('.codeblock[data-render="mermaid"] .cb-view').click()`);
      expect(await page.eval<string>(`${ANSWER}.querySelector('.codeblock[data-render="mermaid"]').dataset.view`)).toBe("render");
      // the answer's own text (Copy, export) is still the Markdown source
      expect(await page.eval<boolean>(`${ANSWER}.__text.includes("$$\\n\\\\left(") && ${ANSWER}.__text.includes("\`\`\`mermaid\\ngraph TD")`)).toBe(true);
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "render (Stage 5.7t4, D310): a drawn diagram is kept on the device; a reload shows it without the render frame, its source button still works",
    timeout: 60_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      const source = "graph LR\n  K[kept] --> R[reload]";
      await submit(page, `a diagram to keep\n\n\`\`\`mermaid\n${source}\n\`\`\``); // (the stub's echo starts with its own words: the fence on a line of its own)
      const IMG = `(() => { const a = [...document.querySelectorAll("#col .msg-assistant")].at(-1); const img = a && a.querySelector('.codeblock[data-render="mermaid"] .cb-render img'); return img && img.complete && img.naturalWidth > 100 ? img : null; })()`;
      await page.until(`!__piayn.busy && ${IMG}`, "the diagram drawn", 40_000);
      const key = JSON.stringify(`${await page.eval<string>("__piayn.renderTheme()")}\n${source}`);
      await poll("the diagram kept on the device", () => page.eval<boolean>(`__piayn.dcDiagram(${key}).then((s) => typeof s === "string" && s.startsWith("<svg"))`), { ms: 10_000 });
      const src = await page.eval<string>(`${IMG}.getAttribute("src")`);
      await page.eval(`window.__e2eRenderStale = true`);
      await leave(page);
      await page.until(`!window.__e2eRenderStale && document.readyState === "complete" && __piayn.current === ${JSON.stringify(sid)} && __piayn.lastState && ${IMG}`, "the diagram again after the reload", 20_000);
      expect(await page.eval<[boolean, string]>(`[!!document.querySelector("iframe.render-frame"), ${IMG}.getAttribute("src")]`)).toEqual([false, src]);
      const wrap = `[...document.querySelectorAll("#col .msg-assistant")].at(-1).querySelector('.codeblock[data-render="mermaid"]')`;
      await page.eval(`${wrap}.querySelector(".cb-view").click()`);
      expect(await page.eval<[string, string]>(`[${wrap}.dataset.view, getComputedStyle(${wrap}.querySelector("pre")).display]`)).toEqual(["source", "block"]);
      expect(await page.eval<boolean>(`!!document.querySelector("iframe.render-frame")`)).toBe(false);
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
