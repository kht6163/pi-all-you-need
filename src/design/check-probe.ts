// The design check's measuring script (Stage 10.5h, D521; until then the server's own runner evaluated MEASURE over
// CDP in a Chrome of the server's). The check now runs in the user's piayn tab
// (web/features/design/check-run.ts): the tab frames GET …/design/<did>/v/<n>/check-page in a hidden
// sandbox="allow-scripts" iframe (an opaque origin, the canvas's headers: src/design/inspector.ts DESIGN_PAGE_HEADERS),
// and the server puts probeScript first in that page (withCheckProbe). The probe collects console.error /
// console.assert, uncaught errors and rejections and the loads the CSP blocked (securitypolicyviolation: what the canvas
// blocks), then — after load, the fonts, 300 ms and the frame at the asked width — runs MEASURE and posts it all to the
// parent with the claim's key and the width it measured at.
// (Stage 10.5s, SR5 O6) The key is the claim's own (not the token of the page's URL, which the page's scripts can read
// in location): it is only in the probe's script, and the script removes its own element before anything else runs, so
// the key lives only in the probe's closure (no page script finds it in document.scripts or the markup).
// (Stage 10.5o) The frame is out of process (an opaque origin): its size comes from the tab's renderer, and while the
// tab's main thread is busy (a tab just loaded) the page loads and its 300 ms pass at 0×0 — innerWidth and scrollWidth 0,
// so nothing was wider than the viewport and a 900 px page passed (the Mac smoke's step 16, a first check). So the probe
// waits (WAIT_MS at most) until innerWidth is the asked width, and src/design/check.ts takes no result measured at another.
// Nothing of it is trusted: the page's own scripts run in the same document and could change any of it (a quality
// check the model reads, not a boundary; src/design/check.ts readTabResult types, cuts and masks what comes back).

// The page's measurements, evaluated in it (no page value is trusted beyond being shown as text).
export const MEASURE = `(() => {
  const W = window.innerWidth, de = document.documentElement, body = document.body;
  const desc = (el) => {
    let s = el.tagName.toLowerCase();
    const pid = el.getAttribute("data-pid");
    if (pid) s += '[data-pid="' + pid.slice(0, 60) + '"]';
    else if (el.id) s += "#" + el.id.slice(0, 60);
    else if (typeof el.className === "string" && el.className.trim()) s += "." + el.className.trim().split(/\\s+/)[0].slice(0, 60);
    return s;
  };
  const sw = Math.max(de.scrollWidth, body ? body.scrollWidth : 0);
  const over = [];
  if (sw > W + 1 && body) {
    for (const el of body.querySelectorAll("*")) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.right > W + 1) {
        // the outermost too-wide element of a chain, not each of its children
        if (!over.some((o) => o.el.contains(el))) over.push({ el, right: Math.round(r.right) });
        if (over.length >= 5) break;
      }
    }
  }
  const pids = new Map();
  for (const el of document.querySelectorAll("[data-pid]")) { const p = el.getAttribute("data-pid"); pids.set(p, (pids.get(p) || 0) + 1); }
  const rgb = (c) => { const m = /rgba?\\(([^)]+)\\)/.exec(c || ""); if (!m) return null; const v = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); return { r: v[0], g: v[1], b: v[2], a: v.length > 3 ? v[3] : 1 }; };
  const lum = (c) => { const f = (x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const bgOf = (el) => { for (let e = el; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c && c.a > 0.5) return c; if (getComputedStyle(e).backgroundImage !== "none") return null; } return { r: 255, g: 255, b: 255, a: 1 }; };
  let low = 0, seen = 0;
  if (body) for (const el of body.querySelectorAll("*")) {
    if (seen >= 2000) break;
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
    const st = getComputedStyle(el);
    if (st.visibility === "hidden" || st.display === "none") continue;
    seen++;
    const fg = rgb(st.color), bg = bgOf(el);
    if (!fg || !bg) continue;
    const a = lum(fg), b = lum(bg), ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    const size = parseFloat(st.fontSize) || 16, bold = Number(st.fontWeight) >= 700;
    if (ratio < (size >= 24 || (bold && size >= 18.66) ? 3 : 4.5)) low++;
  }
  // (Stage 4.2c, D202) a page that carries the project's design system (the save put it in as <style data-ds="tokens">):
  // the colors its elements show that are none of the system's colors
  // (Stage 4.6d, D215) the system's colors include those inside its composites (a border's color, a gradient's stops, a
  // shadow's colors: each variable tried as border-top, background-image and box-shadow too), and a shown gradient's
  // stops count as shown colors
  const colorsIn = (v) => (v && v !== "none" ? v.match(/rgba?\\([^)]*\\)/g) || [] : []);
  let system = null;
  const ds = document.querySelector('style[data-ds="tokens"]');
  if (ds && body) {
    const names = [...new Set((ds.textContent.match(/--[A-Za-z0-9_-]+(?=\s*:)/g) || []))].slice(0, 3000);
    const a = document.createElement("div"), b = document.createElement("div"), pa = document.createElement("span"), pb = document.createElement("span");
    a.style.color = "rgb(1, 2, 3)"; b.style.color = "rgb(4, 5, 6)"; a.append(pa); b.append(pb);
    a.hidden = b.hidden = true; de.append(a, b);
    const palette = new Set();
    // (a value that is not one of the property's computes as the property's initial or inherited value: currentcolor or
    // the two different parents' colors, so the two probes differ; a variable of another kind does the same)
    const probe = (prop, read, n) => {
      pa.style[prop] = pb.style[prop] = "var(" + n + ")";
      const x = getComputedStyle(pa)[read], y = getComputedStyle(pb)[read];
      pa.style[prop] = pb.style[prop] = "";
      return x === y ? x : "";
    };
    for (const n of names) {
      const c = probe("color", "color", n);
      if (c) { palette.add(c); continue; }
      const bc = probe("borderTop", "borderTopColor", n);
      if (bc) palette.add(bc);
      for (const x of colorsIn(probe("backgroundImage", "backgroundImage", n))) palette.add(x);
      for (const x of colorsIn(probe("boxShadow", "boxShadow", n))) palette.add(x);
    }
    a.remove(); b.remove();
    const seenColors = new Map();
    let n = 0;
    for (const el of [body, ...body.querySelectorAll("*")]) {
      if (n >= 2000) break;
      const st = getComputedStyle(el);
      if (st.display === "none" || st.visibility === "hidden") continue;
      n++;
      const text = [...el.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim());
      const props = [...(text ? ["color"] : []), "background-color", ...(parseFloat(st.borderTopWidth) > 0 ? ["border-top-color"] : [])];
      const shown = props.map((p) => [p, st.getPropertyValue(p)]);
      for (const v of colorsIn(st.backgroundImage)) shown.push(["background-image", v]);
      for (const [p, v] of shown) {
        const c = rgb(v);
        if (!c || c.a === 0 || palette.has(v)) continue;
        if (!seenColors.has(v)) seenColors.set(v, { count: 0, at: desc(el) + " " + p });
        seenColors.get(v).count++;
      }
    }
    const list = [...seenColors].sort((x, y) => y[1].count - x[1].count);
    system = { colors: palette.size, offColors: list.length, first: list.slice(0, 5).map(([v, o]) => v + " (" + o.count + "×, e.g. " + o.at + ")") };
  }
  return {
    width: W, scrollWidth: sw, system,
    height: Math.max(de.scrollHeight, body ? body.scrollHeight : 0, window.innerHeight),
    overflow: over.map((o) => desc(o.el) + " (right edge " + o.right + " px)"),
    pids: pids.size, duplicatePids: [...pids].filter(([, n]) => n > 1).map(([p]) => p).slice(0, 20),
    lowContrast: low,
  };
})()`;

/** How long the probe waits for the frame to be the asked width (the tab gives a viewport 12 s). */
export const WAIT_MS = 5000;

/**
 * The probe of a claim whose message key is `key` (hex only: it goes into the script as it is), measuring at `width` px
 * (it waits for the frame to be that wide). The script removes its own element first.
 */
export function probeScript(key: string, width: number): string {
  if (!/^[0-9a-f]{16,64}$/.test(key)) throw new Error("a check key is hex");
  if (!Number.isSafeInteger(width) || width < 1 || width > 9999) throw new Error("a check width is a count of px");
  return `<script>(() => {
  const me = document.currentScript;
  if (me) me.remove();
  const T = "${key}", WANT = ${width}, P = window.parent, errors = [], blocked = [];
  const cut = (s) => String(s ?? "").replace(/\\s+/g, " ").trim().slice(0, 300);
  const add = (l, v) => { if (l.length < 20) l.push(cut(v)); };
  const str = (a) => { try { return typeof a === "string" ? a : a instanceof Error ? String(a) : (JSON.stringify(a) ?? String(a)); } catch { return String(a); } };
  const ce = console.error, ca = console.assert;
  console.error = function (...a) { add(errors, "console.error: " + a.map(str).join(" ")); return ce.apply(this, a); };
  console.assert = function (c, ...a) { if (!c) add(errors, "console.assert: " + a.map(str).join(" ")); return ca.apply(this, [c, ...a]); };
  addEventListener("error", (e) => { if (e instanceof ErrorEvent) add(errors, "uncaught: " + (e.error ? str(e.error) : e.message)); }, true);
  addEventListener("unhandledrejection", (e) => add(errors, "uncaught (in promise): " + str(e.reason)));
  document.addEventListener("securitypolicyviolation", (e) => add(blocked, (e.blockedURI || "inline") + ": blocked (" + e.effectiveDirective + ")"), true);
  const sized = (then) => {
    const t0 = Date.now();
    const go = () => { if (window.innerWidth === WANT || Date.now() - t0 >= ${WAIT_MS}) then(); else setTimeout(go, 25); };
    go();
  };
  const done = () => {
    let m = {};
    try { m = ${MEASURE}; } catch (e) { add(errors, "measure: " + str(e)); }
    P.postMessage({ ...m, piaynCheck: T, errors, blocked }, "*");
  };
  addEventListener("load", () => { const f = document.fonts ? document.fonts.ready : Promise.resolve(); const later = () => setTimeout(() => sized(done), 300); f.then(later, later); }, { once: true });
})();</script>`;
}

/** The page with the probe first (placed as src/design/inspector.ts withInspector places the inspector). */
export function withCheckProbe(html: string, key: string, width: number): string {
  const tag = probeScript(key, width);
  let done = false;
  return new HTMLRewriter()
    .on("*", { element(e) { if (done) return; done = true; if (e.tagName === "html") e.prepend(tag, { html: true }); else e.before(tag, { html: true }); } })
    .onDocument({ end(d) { if (!done) d.append(tag, { html: true }); } })
    .transform(html);
}
