// (Stage 9.8d, D461; design 9.8 §4c, glass level 3) The glass's edge refraction, Chromium on a real screen only: each
// glass (the composer, the top bar's pill, the desktop sidebar) gets an SVG filter whose feImage is a displacement map
// of its rounded box (a signed distance field: in the bezel, near the edge, the backdrop is sampled further inside),
// and html[data-refract] makes web/styles/glass.css use it: backdrop-filter: blur() url(#lg-…) saturate(). Off: other
// engines (no SVG backdrop filters), headless Chrome and automation (headless Chrome skips a backdrop filter that holds
// feDisplacementMap altogether, its blur too — the mockups' ?refr=0, ui-2026 GL), reduced transparency or more contrast
// (the OS's or Settings'). A size change draws the map again under a new id (a filter id reused can keep its old map).
// The SVG is made with createElementNS (no markup strings); the map is a data: URL (the CSP's img-src allows data:).
const BEZEL = 14, SCALE = 36;
const TARGETS: [string, string][] = [["composer", "#form.glass"], ["top", ".topbar.glass"], ["side", ".sidebar.glass"]];
const NS = "http://www.w3.org/2000/svg";

type Nav = Navigator & { userAgentData?: { brands?: { brand: string }[] } };

/** Whether this browser draws the refraction (see the file's head). */
export function refractable(nav: Nav = navigator, mm: (q: string) => boolean = (q) => matchMedia(q).matches): boolean {
  const chromium = !!nav.userAgentData?.brands?.some((b) => /Chromium/.test(b.brand));
  const html = document.documentElement;
  return chromium && !nav.webdriver && !/HeadlessChrome/.test(nav.userAgent) && !html.dataset.transparency && !html.dataset.contrast
    && !mm("(prefers-reduced-transparency: reduce)") && !mm("(prefers-contrast: more)") && !mm("(forced-colors: active)");
}

/** A w x h displacement map (R = x, G = y; 128 = none) of a box with corner radius r: PNG data URL. */
export function displacementMap(w: number, h: number, r: number): string {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const g = c.getContext("2d");
  if (!g) return "";
  const img = g.createImageData(w, h), d = img.data;
  const sd = (x: number, y: number) => { // the rounded box's signed distance (negative inside)
    const qx = Math.abs(x - w / 2) - (w / 2 - r), qy = Math.abs(y - h / 2) - (h / 2 - r);
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, s = -sd(x + 0.5, y + 0.5);
    let dx = 0, dy = 0;
    if (s > 0 && s < BEZEL) {
      const nx = sd(x + 1.5, y + 0.5) - sd(x - 0.5, y + 0.5), ny = sd(x + 0.5, y + 1.5) - sd(x + 0.5, y - 0.5), n = Math.hypot(nx, ny) || 1;
      const k = (1 - s / BEZEL) ** 2;
      dx = (nx / n) * k; dy = (ny / n) * k; // toward the edge: the sample comes from further inside
    }
    d[i] = 128 + Math.round(dx * 127); d[i + 1] = 128 + Math.round(dy * 127); d[i + 2] = 128; d[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return c.toDataURL("image/png");
}

let svg: SVGSVGElement | null = null;
let seq = 0;

function filterFor(el: HTMLElement, name: string): void {
  const b = el.getBoundingClientRect(), w = Math.round(b.width), h = Math.round(b.height);
  if (!svg || w < 8 || h < 8) return;
  const r = Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, w / 2, h / 2);
  const id = `lg-${name}-${++seq}`;
  const f = document.createElementNS(NS, "filter");
  for (const [k, v] of [["id", id], ["x", "0"], ["y", "0"], ["width", String(w)], ["height", String(h)], ["filterUnits", "userSpaceOnUse"], ["color-interpolation-filters", "sRGB"]]) f.setAttribute(k, v);
  const im = document.createElementNS(NS, "feImage");
  for (const [k, v] of [["href", displacementMap(w, h, r)], ["x", "0"], ["y", "0"], ["width", String(w)], ["height", String(h)], ["preserveAspectRatio", "none"], ["result", "map"]]) im.setAttribute(k, v);
  const dm = document.createElementNS(NS, "feDisplacementMap");
  for (const [k, v] of [["in", "SourceGraphic"], ["in2", "map"], ["scale", String(SCALE)], ["xChannelSelector", "R"], ["yChannelSelector", "G"]]) dm.setAttribute(k, v);
  f.append(im, dm);
  for (const old of svg.querySelectorAll(`filter[id^="lg-${name}-"]`)) old.remove();
  svg.append(f);
  el.style.setProperty("--lg", `url(#${id})`);
}

/** Starts the refraction where it is drawn (once). Returns whether it did. */
export function startRefraction(): boolean {
  if (svg || !refractable()) return false;
  svg = document.createElementNS(NS, "svg");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("width", "0"); svg.setAttribute("height", "0");
  svg.classList.add("lg-defs");
  document.body.append(svg);
  const ro = new ResizeObserver((es) => { for (const e of es) { const t = TARGETS.find(([, s]) => (e.target as Element).matches(s)); if (t) filterFor(e.target as HTMLElement, t[0]); } });
  for (const [, sel] of TARGETS) { const el = document.querySelector<HTMLElement>(sel); if (el) ro.observe(el); }
  document.documentElement.dataset.refract = "";
  return true;
}
