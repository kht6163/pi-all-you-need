// Design mode's self-check runner (Stage 4.0e, D189; spec §12). Runs with bun on the host (Stage 6.3h, D349; until then
// in a bwrap sandbox: src/design/check.ts), in the session's design work/ folder, and is given only a copy of the page
// (the server put the canvas's CSP into it as a <meta>). No dependencies: Chrome is driven over --remote-debugging-pipe
// (fd 3 / 4, as Archify's browser-check, vendor/archify/bin/visual-check.mjs). Chrome (DESIGN_CHROME: the server's
// wrapper, src/host-chrome.ts, no network) gets every request it makes paused (CDP Fetch on the browser, its every
// target): the page's own file:// URL goes on, anything else fails (another file, an address; a popup's or a worker's
// too, were one let open: headless Chrome's popup blocker stops a popup no one clicked); no Fetch, no check (skipped).
// A page whose main frame goes anywhere else (the error page of a blocked navigation, a blob: or about: document) is
// not measured or shot: a blocked item says where it went (its scheme).
//
//   bun /run/piayn/design/check-runner.mjs --page <run>/page.html --out <run>/out --viewports 390x844,1280x800
//
// Prints one JSON object: {status: "pass" | "fail" | "skipped", reason?, viewports: [{size, shot?, errors, blocked,
// overflow, pids, duplicatePids, lowContrast, height, system?: {colors, offColors, first}}]} (system: Stage 4.2c, a page
// that carries the project's design system: its color count and the colors shown that are none of them). pass: no console error or uncaught exception, no blocked
// request, nothing wider than the viewport; fail otherwise; skipped: no browser (DESIGN_CHROME unset or missing) or the
// browser could not run. Each viewport's screenshot (PNG, the page's full height up to 4000 px) goes to <out>/<size>.png.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const MAX_HEIGHT = 4000;
const LIST_MAX = 20;
const TEXT_MAX = 300;

function args(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--page" || a === "--out" || a === "--viewports") o[a.slice(2)] = argv[++i];
  }
  return o;
}
const cut = (s) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, TEXT_MAX);
const print = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);

class Cdp {
  constructor(child) {
    this.next = 1; this.pending = new Map(); this.buffer = ""; this.listeners = new Set(); this.dead = undefined;
    this.w = child.stdio[3]; this.r = child.stdio[4];
    this.r.setEncoding("utf8");
    this.r.on("data", (c) => this.consume(c));
    const fail = (e) => { this.dead ??= e; for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(e); } this.pending.clear(); };
    this.r.on("error", fail); this.w.on("error", fail);
    this.r.once("end", () => fail(new Error("the browser closed its pipe")));
    child.once("exit", () => fail(new Error("the browser exited")));
    child.once("error", fail);
  }
  consume(chunk) {
    this.buffer += chunk;
    let at;
    while ((at = this.buffer.indexOf("\0")) >= 0) {
      const raw = this.buffer.slice(0, at);
      this.buffer = this.buffer.slice(at + 1);
      if (!raw) continue;
      let m;
      try { m = JSON.parse(raw); } catch { continue; }
      if (m.id) {
        const p = this.pending.get(m.id);
        if (!p) continue;
        clearTimeout(p.timer); this.pending.delete(m.id);
        if (m.error) p.reject(new Error(`${p.method}: ${m.error.message}`)); else p.resolve(m.result ?? {});
      } else for (const l of this.listeners) l(m);
    }
  }
  send(method, params = {}, sessionId, timeoutMs = 15000) {
    if (this.dead) return Promise.reject(this.dead);
    const id = this.next++;
    return new Promise((res, rej) => {
      const timer = setTimeout(() => { this.pending.delete(id); rej(new Error(`${method}: timed out`)); }, timeoutMs);
      this.pending.set(id, { method, resolve: res, reject: rej, timer });
      this.w.write(`${JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })}\0`);
    });
  }
  on(f) { this.listeners.add(f); return () => this.listeners.delete(f); }
}

// The page's measurements, evaluated in it (no page value is trusted beyond being shown as text).
const MEASURE = `(() => {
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

// (mobile: false — laid out as the canvas's frame of that width is, not as a phone's 980 px default viewport)
async function checkViewport(cdp, url, size, out) {
  const [w, h] = size.split("x").map(Number);
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  const errors = [], blocked = [], urls = new Map();
  // (Stage 6.3h) where the page's main frame went: anything but the page itself (Chrome's error page for a blocked
  // navigation, a blob: or about: document) is neither measured nor shot
  let away;
  const add = (list, v) => { if (list.length < LIST_MAX) list.push(v); };
  const off = cdp.on((m) => {
    if (m.sessionId !== sessionId) return;
    const p = m.params ?? {};
    if (m.method === "Page.frameNavigated" && !p.frame?.parentId) {
      const to = String(p.frame?.unreachableUrl || p.frame?.url || "");
      if (to !== url && !away) away = /^[a-z][a-z0-9+.-]*:/i.exec(to)?.[0] ?? "another address";
    } else if (m.method === "Runtime.exceptionThrown") add(errors, `uncaught: ${cut(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text)}`);
    else if (m.method === "Runtime.consoleAPICalled" && (p.type === "error" || p.type === "assert")) add(errors, `console.${p.type}: ${cut((p.args ?? []).map((a) => a.value ?? a.description ?? "").join(" "))}`);
    else if (m.method === "Log.entryAdded" && p.entry?.level === "error" && p.entry.source !== "network") {
      // a CSP violation is a blocked load: the canvas blocks it the same way
      // ("Fetch API cannot load …" repeats the CSP line before it)
      if (/^Fetch API cannot load/.test(p.entry.text ?? "")) return;
      if (/Content Security Policy/i.test(p.entry.text ?? "")) add(blocked, cut(p.entry.text)); else add(errors, cut(p.entry.text));
    } else if (m.method === "Network.requestWillBeSent") urls.set(p.requestId, p.request?.url);
    // (a load the CSP refused is already its Log line)
    else if (m.method === "Network.loadingFailed" && !p.canceled && p.blockedReason !== "csp") add(blocked, cut(`${urls.get(p.requestId) ?? "a request"}: ${p.blockedReason ?? p.errorText ?? "failed"}`));
  });
  try {
    for (const d of ["Page.enable", "Runtime.enable", "Log.enable", "Network.enable"]) await cdp.send(d, {}, sessionId);
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: false }, sessionId);
    const loaded = new Promise((res) => { const o = cdp.on((m) => { if (m.sessionId === sessionId && m.method === "Page.loadEventFired") { o(); res(); } }); setTimeout(() => { o(); res(); }, 15000); });
    await cdp.send("Page.navigate", { url }, sessionId);
    await loaded;
    await new Promise((r) => setTimeout(r, 300)); // (errors of the first timers)
    if (away) {
      add(blocked, `the page went away from itself (${away})`);
      return { size, errors, blocked, overflow: [], pids: 0, duplicatePids: [], lowContrast: 0, height: h };
    }
    const ev = await cdp.send("Runtime.evaluate", { expression: MEASURE, returnByValue: true }, sessionId);
    const m = ev.result?.value ?? {};
    const height = Math.min(MAX_HEIGHT, Math.max(h, Math.ceil(Number(m.height) || h)));
    let shot;
    try {
      const png = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width: w, height, scale: 1 } }, sessionId, 30000);
      if (typeof png.data === "string") { shot = `${size}.png`; writeFileSync(join(out, shot), Buffer.from(png.data, "base64")); }
    } catch (e) { add(errors, `screenshot: ${cut(e?.message)}`); }
    return {
      size, ...(shot ? { shot } : {}), errors, blocked,
      overflow: Array.isArray(m.overflow) ? m.overflow.map(cut).slice(0, 5) : [],
      pids: Number(m.pids) || 0, duplicatePids: Array.isArray(m.duplicatePids) ? m.duplicatePids.map(cut) : [],
      lowContrast: Number(m.lowContrast) || 0, height,
      ...(m.system && typeof m.system === "object" ? { system: { colors: Number(m.system.colors) || 0, offColors: Number(m.system.offColors) || 0, first: Array.isArray(m.system.first) ? m.system.first.map(cut).slice(0, 5) : [] } } : {}),
    };
  } finally {
    off();
    await cdp.send("Target.closeTarget", { targetId }).catch(() => {});
  }
}

// (Stage 5.8f) Chrome is started as the leader of its own process group (detached: setsid), and its processes (the
// zygotes, the GPU process, the network and storage services, the renderers) stay in that group: the profile is removed
// once the whole group is gone. Killing the browser process alone and removing the profile at once left it behind,
// Default/ written again by the processes still shutting down, and Chrome's singleton folder ($TMPDIR/.com.google.Chrome.*)
// with it. (The crash handlers make their own sessions; they write under $HOME, not into the profile.) When the runner
// itself is killed (Stage 6.3h: the server's launcher kills the runner's group on its time limit or an abort), Chrome,
// in a group of its own, goes with it by its parent-death signal (the server's wrapper starts it under setpriv).
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const groupAlive = (pgid) => { try { process.kill(-pgid, 0); return true; } catch (e) { return e?.code === "EPERM"; } };
/** Waits up to `ms` for the browser process to have exited and its group to be empty; true when it is. */
async function groupGone(child, ms) {
  const end = Date.now() + ms;
  while ((child.exitCode === null && child.signalCode === null) || groupAlive(child.pid)) {
    if (Date.now() > end) return false;
    await sleep(20);
  }
  return true;
}
/** Browser.close, then (not gone within 5 s) SIGKILL to the group; true when every process of it ended. */
async function stopBrowser(cdp, child) {
  if (!child.pid) return true; // (never started)
  try { await cdp.send("Browser.close", {}, undefined, 3000); } catch {}
  if (await groupGone(child, 5000)) return true;
  try { process.kill(-child.pid, "SIGKILL"); } catch {}
  return groupGone(child, 3000);
}
/** Removes the profile; once more when something wrote into it again meanwhile. */
async function removeProfile(profile) {
  for (let i = 0; i < 2; i++) {
    try { rmSync(profile, { recursive: true, force: true }); } catch {}
    await sleep(100);
    if (!existsSync(profile)) return;
  }
}

async function main() {
  const o = args(process.argv.slice(2));
  const sizes = String(o.viewports ?? "").split(",").filter((s) => /^\d{2,4}x\d{2,4}$/.test(s));
  if (!o.page || !o.out || !sizes.length) { print({ status: "skipped", reason: "bad arguments", viewports: [] }); process.exit(2); }
  const page = resolve(o.page), out = resolve(o.out);
  const chrome = process.env.DESIGN_CHROME;
  if (!chrome || !existsSync(chrome)) { print({ status: "skipped", reason: "no browser", viewports: [] }); return; }
  mkdirSync(out, { recursive: true });
  const profile = mkdtempSync(join(tmpdir(), "piayn-design-check-"));
  const flags = [
    "--headless=new", "--remote-debugging-pipe", "--disable-gpu", "--hide-scrollbars", "--disable-background-networking",
    "--disable-component-update", "--disable-default-apps", "--disable-sync", "--metrics-recording-only", "--no-first-run",
    "--no-default-browser-check", "--disable-background-timer-throttling", "--disable-renderer-backgrounding",
    "--force-device-scale-factor=1", `--user-data-dir=${profile}`, "about:blank",
  ];
  if (process.env.DESIGN_CHROME_NO_SANDBOX === "1") flags.unshift("--no-sandbox");
  const child = spawn(chrome, flags, { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"], detached: true });
  const cdp = new Cdp(child);
  const pageUrl = pathToFileURL(page).href;
  // (Stage 6.3h) the browser's every request: the page's own goes on, any other fails
  cdp.on((m) => {
    if (m.method !== "Fetch.requestPaused" || m.sessionId) return;
    const p = m.params ?? {};
    const own = p.request?.url === pageUrl;
    cdp.send(own ? "Fetch.continueRequest" : "Fetch.failRequest", own ? { requestId: p.requestId } : { requestId: p.requestId, errorReason: "BlockedByClient" }).catch(() => {});
  });
  const viewports = [];
  let reason;
  try {
    await cdp.send("Target.getTargets", {}, undefined, 30000);
    await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
    for (const s of sizes) viewports.push(await checkViewport(cdp, pageUrl, s, out));
  } catch (e) { reason = `the browser could not check the page: ${cut(e?.message)}`; }
  await stopBrowser(cdp, child);
  await removeProfile(profile);
  if (reason) { print({ status: "skipped", reason, viewports }); return; }
  const bad = viewports.some((v) => v.errors.length || v.blocked.length || v.overflow.length);
  print({ status: bad ? "fail" : "pass", viewports });
}

main().then(() => process.exit(0), (e) => { print({ status: "skipped", reason: cut(e?.message ?? e), viewports: [] }); process.exit(1); });
