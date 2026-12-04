// piayn's render frame (Stage 4.7p, D228): Mermaid source in, SVG text out. Runs in public/render/frame.html inside an
// <iframe sandbox="allow-scripts"> that web/features/rich/render.ts makes: an opaque origin, so whatever a diagram's source
// could make Mermaid do here reaches no cookie, storage, API or page of piayn; its CSP (src/vendor.ts FRAME_CSP) allows
// no connection. Messages: the page sends { piaynRender: 1, id, source, theme }, this frame answers { piaynRender: 1,
// id, svg } or { piaynRender: 1, id, error }, one at a time, in order; { piaynRender: 1, ready: true } once loaded. The
// page shows the SVG only as an <img> (data: URL): no script in it runs and it loads nothing.
// Mermaid: securityLevel "strict" (labels are encoded text, click callbacks and links off), no HTML labels (no
// foreignObject), its error diagram not drawn (an error is our answer, and the page shows the source), the dagre layout
// (a diagram that asks for elk fails: that chunk is not served).
const SOURCE_LIMIT = 50_000; // (lib.d/math.js DIAGRAM_LIMIT)
const OUTPUT_LIMIT = 4_000_000;
let loading = null;
let theme = "";
let queue = Promise.resolve();
const loadMermaid = () => (loading ??= import("/vendor/mermaid/mermaid.esm.min.mjs").then((m) => m.default));

/** The SVG with its size as width / height (an <img> needs one) and without event attributes or scripts. */
function sized(svg) {
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  const root = doc.documentElement;
  if (!root || root.nodeName !== "svg") throw new Error("no SVG");
  for (const n of [...doc.querySelectorAll("script")]) n.remove();
  for (const n of doc.querySelectorAll("*")) for (const a of [...n.attributes]) if (/^on/i.test(a.name)) n.removeAttribute(a.name);
  const box = (root.getAttribute("viewBox") || "").trim().split(/[\s,]+/).map(Number);
  if (box.length === 4 && box[2] > 0 && box[3] > 0) {
    root.setAttribute("width", String(Math.ceil(box[2])));
    root.setAttribute("height", String(Math.ceil(box[3])));
    root.removeAttribute("style"); // (Mermaid's max-width; the page sizes the image)
  }
  return new XMLSerializer().serializeToString(root);
}

async function draw(msg) {
  const id = `piayn-m${msg.id}`;
  const reply = (body) => window.parent.postMessage({ piaynRender: 1, id: msg.id, ...body }, "*");
  try {
    if (msg.source.length > SOURCE_LIMIT) throw new Error("too long");
    const mermaid = await loadMermaid();
    const want = msg.theme === "dark" ? "dark" : "default";
    if (want !== theme) {
      mermaid.initialize({
        startOnLoad: false, securityLevel: "strict", theme: want, logLevel: "fatal", suppressErrorRendering: true,
        htmlLabels: false, flowchart: { htmlLabels: false }, maxTextSize: SOURCE_LIMIT, maxEdges: 2000,
        // dagre, not Mermaid 12's default elk: the elk chunk (elkjs, EPL-2.0) is not served (src/vendor.ts)
        layout: "dagre", state: { layout: "dagre" },
      });
      theme = want;
    }
    const { svg } = await mermaid.render(id, msg.source);
    const out = sized(svg);
    if (out.length > OUTPUT_LIMIT) throw new Error("too large");
    reply({ svg: out });
  } catch (e) {
    reply({ error: String((e && e.message) || e).slice(0, 300) });
  } finally {
    for (const left of [id, `d${id}`]) document.getElementById(left)?.remove();
  }
}

window.addEventListener("message", (ev) => {
  if (ev.source !== window.parent) return;
  const d = ev.data;
  if (!d || d.piaynRender !== 1 || !Number.isInteger(d.id) || typeof d.source !== "string") return;
  queue = queue.then(() => draw(d));
});
/**
 * Ready once text has a width: right after the frame loads (its own renderer process: a sandboxed frame is
 * cross-origin) the first measurements can come back 0, and Mermaid would lay every label out as empty (a 16 x 16
 * drawing). Polled every 50 ms, at most 5 s (then ready anyway).
 */
function whenTextMeasures() {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const text = document.createElementNS("http://www.w3.org/2000/svg", "text");
  text.setAttribute("font-family", '"trebuchet ms", verdana, arial, sans-serif');
  text.textContent = "Mermaid";
  svg.append(text);
  document.body.append(svg);
  const end = Date.now() + 5000;
  return new Promise((resolve) => {
    const check = () => {
      if (text.getComputedTextLength() > 0 || Date.now() > end) { svg.remove(); resolve(); } else setTimeout(check, 50);
    };
    check();
  });
}
whenTextMeasures().then(() => window.parent.postMessage({ piaynRender: 1, ready: true }, "*"));
