#!/usr/bin/env bun
// (Stage 9.8b, D457) Screenshots of the app's main scenes, by hand (not a test): a stub server (tests/helpers/server.ts
// startServer: PIAYN_STUB=1, NO_PI_DIR, NO_GH, hostHomeEnv; its PIAYN_HOME a fresh folder under the output folder) and
// headless Chrome (tests/helpers/browser.ts launchBrowser). Twelve shots: dark and light x the new-session view
// ("home"), a session (a tool's edit, a draft), Settings > General, the session's ⋯ menu open, the Changes view and
// the session at 390 x 844 (DPR 2). Each is printed with the design system's checks (the mockup's shots.ts): elements
// with a backdrop-filter ("glass"), their ancestors that would make a backdrop root, the enabled buttons filled with
// --primary — printed only (e2e glass.ts asserts them, 9.8d).
//
//   timeout 180 bun scripts/ui-shots.ts [--out <dir>] [--compare <earlier dir>] [--side-by-side <mockup PNG dir>]
//
// --compare: per shot, how many pixels differ from the same-named PNG of an earlier run (and a <name>.diff.png of the
// differing pixels in red when any do). The shots are made deterministic: animations end at once, transitions are off,
// the caret is hidden and the times on the page (a message's time, a row's time, the working row's clock) are hidden.
// --side-by-side: one PNG (side-by-side.png) of a table, a mockup PNG and the shot of the same name beside it (the
// mockup's compare.ts way), every other mockup PNG on its own row.
//
// (Stage 10.1c) More scenes, the review R100 probe's steps: a run's failure in its session, the commit sheet, the
// board with a card in every column (a question, a failure, a held run, an unseen ended session with the folder's
// changes, a seen one), the working session's sidebar row (an edit, then a run held by a gate file), subagents (the
// transcript's rows, the overview's agents, a child's peek), the login card; with git-http-backend installed, the push
// sheet's preview, the PR sheet (an open PR) and the PR watch sheet on a repository of their own — the fake gh
// (tests/fixtures/fake-gh) and a loopback git-http-backend remote (tests/helpers/git-remote.ts), never GitHub. The
// settings scene picks its theme with the app's own segment (the light shot says Light). The server's home is a
// temporary folder, removed at the end: the output folder holds only the PNGs.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { findChrome, launchBrowser, type Page } from "../tests/helpers/browser.ts";
import { cleanEnv } from "../tests/helpers/env.ts";
import { startServer, TEST_PROJECT } from "../tests/helpers/server.ts";
import { setValue } from "../tests/helpers/e2e.ts";
import { gitHttpRemote, gitIn, HTTP_BACKEND, type GitHttpRemote } from "../tests/helpers/git-remote.ts";

const arg = (name: string) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const OUT = resolve(arg("--out") ?? join(process.env.TMPDIR ?? "/tmp", `piayn-ui-shots-${Date.now()}`));
const COMPARE = arg("--compare") && resolve(arg("--compare")!);
const SIDE = arg("--side-by-side") && resolve(arg("--side-by-side")!);
const THEMES = ["dark", "light"] as const;

const DESKTOP = { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false };
const PHONE = { width: 390, height: 844, deviceScaleFactor: 2, mobile: true };

/** Turns animations, transitions and the caret off and hides the times: a devtools stylesheet (the page's CSP allows no inline <style>). */
const FREEZE = `*,*::before,*::after{animation-delay:-1ms!important;animation-duration:1ms!important;animation-iteration-count:1!important;transition-duration:0s!important;transition-delay:0s!important;caret-color:transparent!important}
.msg-time,.s-time,.msg-speed,.live-time,.live-speed,.live-wait{visibility:hidden!important}`;

/** The design system's checks (mockup shots.ts ROOTS / glass count / FILLED), for the app: glass = a backdrop-filter. */
const CHECKS = `(() => {
  const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth && getComputedStyle(e).visibility !== "hidden"; };
  const glass = [...document.querySelectorAll("body *")].filter((e) => { const s = getComputedStyle(e); return (s.backdropFilter && s.backdropFilter !== "none" || s.webkitBackdropFilter && s.webkitBackdropFilter !== "none") && vis(e); });
  const roots = glass.flatMap((g) => { const out = []; for (let e = g.parentElement; e; e = e.parentElement) { const s = getComputedStyle(e); if (s.opacity !== "1" || s.filter !== "none" || s.maskImage !== "none" || s.clipPath !== "none" || s.mixBlendMode !== "normal" || s.backdropFilter !== "none" || /opacity|filter/.test(s.willChange)) out.push(e.id ? "#" + e.id : String(e.className)); } return out; });
  const probe = document.createElement("i"); probe.style.background = "var(--primary)"; document.body.append(probe); const pc = getComputedStyle(probe).backgroundColor; probe.remove();
  const filled = [...document.querySelectorAll("button:not([disabled])")].filter((b) => vis(b) && getComputedStyle(b).backgroundColor === pc).map((b) => b.getAttribute("aria-label") || b.textContent.trim().slice(0, 30) || b.id);
  return { glass: glass.map((g) => g.id ? "#" + g.id : String(g.className).split(" ")[0]), roots, filled };
})()`;

const settle = (p: Page) => p.eval(`document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 350)))))`);

async function freeze(p: Page): Promise<void> {
  await p.send("DOM.enable"); await p.send("CSS.enable");
  const { frameTree } = await p.send("Page.getFrameTree");
  const { styleSheetId } = await p.send("CSS.createStyleSheet", { frameId: frameTree.frame.id });
  await p.send("CSS.setStyleSheetText", { styleSheetId, text: FREEZE });
}

/** Each theme's shot of the page as it is; `pick` sets the theme (default: the root's data-theme). */
async function shoot(p: Page, scene: string, made: string[], pick?: (theme: string) => Promise<void>): Promise<void> {
  for (const theme of THEMES) {
    if (pick) await pick(theme);
    else await p.eval(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`);
    await settle(p);
    const name = `${scene}-${theme}`;
    const r = await p.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(OUT, `${name}.png`), Buffer.from(r.data, "base64"));
    const c = await p.eval<{ glass: string[]; roots: string[]; filled: string[] }>(CHECKS);
    console.log(`${name}.png  glass ${c.glass.length}${c.glass.length ? ` [${c.glass.join(", ")}]` : ""}  backdrop roots [${c.roots.join(", ")}]  filled ${c.filled.length} [${c.filled.join(", ")}]`);
    made.push(name);
  }
}

const idle = (p: Page) => p.until(`window.__piayn && !__piayn.sending && !document.querySelector("#sessions .s-state.busy")`, "the session idle", 20000);

/** A real mouse click at the middle of `sel`'s first element (scrolled into view). */
async function click(p: Page, sel: string): Promise<void> {
  const r = await p.eval<{ x: number; y: number }>(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.scrollIntoView({ block: "center" }); const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
  for (const type of ["mousePressed", "mouseReleased"]) await p.send("Input.dispatchMouseEvent", { type, x: r.x, y: r.y, button: "left", clickCount: 1 });
  await settle(p);
}

async function send(p: Page, text: string): Promise<void> {
  await idle(p);
  await p.eval(`(() => { ${setValue("#text", text)}; document.getElementById("form").requestSubmit(); })()`);
  await p.eval(`new Promise((r) => setTimeout(r, 600))`);
  await idle(p);
}

async function scenes(p: Page, base: string, made: string[], ctx: { home: string; remote?: GitHttpRemote }): Promise<void> {
  const step = async (what: string, f: () => Promise<void>) => { try { await f(); } catch (e: any) { console.log(`${what}: FAILED ${String(e?.message ?? e).slice(0, 300)}`); } };
  await p.send("Emulation.setDeviceMetricsOverride", DESKTOP);
  await p.send("Page.navigate", { url: `${base}/` });
  await p.until(`document.readyState === "complete" && !document.getElementById("app").hidden && !document.getElementById("new").disabled`, "the app", 30000);
  await freeze(p);
  await step("home", () => shoot(p, "home", made));
  await p.eval(`document.getElementById("new").click()`);
  await p.until(`/^#\\d+$/.test(location.hash)`, "a session", 15000);
  await step("session", async () => {
    await send(p, "STUB_READ_EDIT:a.txt");
    await send(p, "이 저장소의 구조를 짧게 설명해 줘 — `src/` 아래 파일들\n\n- 하나 **굵게**\n- 둘 [링크](https://example.com)\n\n```ts\nconst a: number = 1; // 주석\n```\n\n| 열 | 값 |\n|---|---:|\n| a | 1 |\n\n> 인용");
    await p.eval(`(() => { ${setValue("#text", "다음 질문 초안")} })()`);
    await shoot(p, "session", made);
  });
  await step("overview", async () => { // (Stage 9.9a, D464) the ring opens the right panel's Overview tab
    await p.until(`!document.getElementById("meter").hidden`, "the ring", 10000);
    await p.eval(`document.getElementById("meter").click()`);
    await p.until(`!!document.getElementById("ov")`, "the overview", 10000);
    await shoot(p, "overview", made);
    await p.eval(`document.getElementById("meter").click()`);
    await p.until(`document.getElementById("aside").hidden`, "the overview closed", 5000);
  });
  // (Stage 9.9d) a Trace: a made-up state drawn by the app's own render (nothing sent): thinking, an open group of steps, an answer with code
  await step("trace", async () => {
    await p.eval(`(() => { const T = (id, name, args, status, output, x) => ({ type: "tool", id, name, args, status, output, entryId: 900 + id.length, ...(x || {}) });
      const items = [{ type: "user", text: "로그인 폼을 react-hook-form + zod로 바꾸고 테스트도 고쳐줘", entryId: 801 }, { type: "thinking", text: "폼 상태를 먼저 본다.", entryId: 802 },
        T("r1", "read", { path: "src/login.tsx" }, "done", "…"), T("e1", "edit", { path: "src/login.tsx", oldText: "a\\nb\\nc", newText: "a\\nB\\nC\\nD" }, "done", "ok"),
        T("w1", "write", { path: "src/schema.ts", content: "export const s = 1;\\nexport const t = 2;\\n" }, "done", "ok"), T("b1", "bash", { command: "bun test src/login" }, "error", "✗ LoginForm › 잘못된 이메일\\n✗ LoginForm › 제출 중"),
        T("e2", "edit", { path: "src/login.test.tsx", oldText: "x", newText: "y" }, "done", "ok"), T("b2", "bash", { command: "bun test src/login" }, "done", "14 pass"),
        { type: "assistant", text: "로그인 폼을 옮겼어요. 테스트 14개가 모두 통과해요.\\n\\n- 검증 규칙을 \`src/schema.ts\` 한 곳에\\n\\n\`\`\`ts\\nexport const loginSchema = z.object({ email: z.string() }); // 주석\\n\`\`\`", entryId: 820 },
        T("b3", "bash", { command: "bun run lint" }, "running", "")];
      __piayn.render({ ...__piayn.lastState, items, busy: false, live: null }); })()`);
    await p.until(`!!document.querySelector("#col > .tool-group")`, "the group", 5000);
    await p.eval(`(() => { const u = [...document.querySelectorAll("#col .msg-user")].pop(); const log = document.getElementById("log"); log.scrollTop += u.getBoundingClientRect().top - 80; })()`);
    await shoot(p, "trace", made);
  });
  await step("menu", async () => {
    await p.eval(`document.querySelector("#sessions .s-row.active .s-more").click()`);
    await p.until(`[...document.querySelectorAll(".menu")].some((m) => !m.hidden && m.getClientRects().length)`, "a menu open", 5000);
    await shoot(p, "menu", made);
    await p.key("Escape", "Escape", 27);
  });
  await step("top-menu", async () => { // (Stage 9.9a3, D464, F6) the top bar's ⋯ open: Overview, the session's entries
    await p.eval(`document.getElementById("top-more").click()`);
    await p.until(`!document.getElementById("session-menu").hidden && document.getElementById("session-menu").getClientRects().length`, "the ⋯ menu open", 5000);
    await shoot(p, "top-menu", made);
    await p.key("Escape", "Escape", 27);
  });
  await step("confirm", async () => { // (Stage 10.2e, D482) the confirmation (the session's Delete) over the session, then cancelled
    await p.eval(`document.querySelector("#sessions .s-row.active .s-more").click()`);
    await p.until(`!document.getElementById("session-menu").hidden`, "the session menu", 5000);
    await p.eval(`document.querySelector('#session-menu [data-act="delete"]').click()`);
    await p.until(`!document.getElementById("confirm").hidden`, "the confirmation", 5000);
    await shoot(p, "confirm", made);
    await p.key("Escape", "Escape", 27);
    await p.until(`document.getElementById("confirm").hidden`, "the confirmation cancelled", 5000);
  });
  await step("palette", async () => { // (Stage 10.1b, D473; sheet s5 .pal) the command palette open, a query typed
    await p.eval(`document.getElementById("launch-btn").click()`);
    await p.until(`!document.getElementById("launcher").hidden && !!document.querySelector("#ln-list .ln-opt")`, "the palette", 5000);
    await p.eval(`(() => { ${setValue("#ln-q", "se")}; })()`);
    await p.until(`!!document.querySelector("#ln-list .ln-opt mark")`, "its rows for the query", 5000);
    await shoot(p, "palette", made);
    await p.key("Escape", "Escape", 27);
  });
  await step("changes", async () => {
    await p.until(`(() => { const b = document.getElementById("changes-btn"); return b && !b.hidden; })()`, "the Changes button", 10000);
    await p.eval(`document.getElementById("changes-btn").click()`);
    await p.until(`(() => { const c = document.querySelector(".ch-panel"); return c && c.getClientRects().length && document.querySelector(".ch-row"); })()`, "the Changes view with a file", 10000);
    await shoot(p, "changes", made);
    // (Stage 10.1c) the band's Commit: the commit sheet over the tab (its message drafted)
    await step("commit-sheet", async () => {
      await p.eval(`document.getElementById("cmt-open").click()`);
      await p.until(`(() => { const m = document.getElementById("cmt-message"); return !!m && m.getClientRects().length > 0 && !!document.getElementById("cmt-go"); })()`, "the commit sheet", 10000);
      await p.eval(`new Promise((r) => setTimeout(r, 800))`);
      await shoot(p, "commit-sheet", made);
      await p.key("Escape", "Escape", 27);
      await p.until(`!document.getElementById("cmt-message") || !document.getElementById("cmt-message").getClientRects().length`, "the commit sheet closed", 5000);
    });
    await p.key("Escape", "Escape", 27);
    await p.until(`!document.querySelector(".ch-panel") || !document.querySelector(".ch-panel").getClientRects().length`, "the Changes view closed", 5000);
  });
  await step("comments", async () => { // (Stage 9.9g, D479; mockup d4) a file's diff with a line comment, the band's "Send 1 comment"
    await p.eval(`document.getElementById("changes-btn").click()`);
    await p.until(`!!document.querySelector("#ch-body .ch-row")`, "the Changes tab", 10000);
    await p.eval(`document.querySelector("#ch-body .ch-row").click()`);
    await p.until(`!!document.querySelector("#ch-body .no.cc-cell")`, "a diff taking comments", 10000);
    await p.eval(`[...document.querySelectorAll("#ch-body .no.cc-cell")].pop().click()`);
    await p.until(`!!document.querySelector(".cc-box textarea")`, "the box", 5000);
    await p.eval(`(() => { ${setValue(".cc-box textarea", "비밀번호 확인 칸이 생기면 zod `refine`으로 두 칸을 같이 검사해 줘.")}; document.querySelector(".cc-box .cc-go").click(); })()`);
    await p.until(`!!document.querySelector(".cc-note") && !!document.getElementById("cc-send")`, "the comment and the band", 5000);
    await shoot(p, "comments", made);
    await p.key("Escape", "Escape", 27);
  });
  await step("changes-pr", async () => { // (Stage 9.9f) the Changes band with "Create PR" (the switch pr-create on for the scene)
    const sw = (on: boolean) => p.eval(`fetch("/api/extensions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: "pr-create", on: ${on} }) }).then((r) => r.status)`);
    await sw(true);
    await p.eval(`document.getElementById("changes-btn").click()`);
    await p.until(`!!document.getElementById("pcr-open")`, "the band's Create PR", 10000);
    await shoot(p, "changes-pr", made);
    await p.key("Escape", "Escape", 27);
    await p.until(`!document.querySelector(".ch-panel") || !document.querySelector(".ch-panel").getClientRects().length`, "the Changes view closed", 5000);
    await sw(false);
  });
  await step("settings", async () => {
    await p.eval(`document.getElementById("settings-btn").click()`);
    await p.until(`(() => { const s = document.querySelector(".st-panel"); return s && s.getClientRects().length && document.querySelector(".st-pane"); })()`, "Settings", 10000);
    await p.eval(`document.getElementById("st-tab-general").click()`);
    await p.until(`document.getElementById("st-tab-general").getAttribute("aria-selected") === "true" && location.hash === "#settings/general"`, "Settings > General", 10000);
    // (Stage 10.1c, review R98 small 14 / R100 small 19) the theme picked with the page's own segment: each shot's segment says its theme
    const theme = (v: string) => p.eval(`(() => { const b = document.querySelector('#sg-theme [data-theme-opt="${v}"]'); b.click(); return b.getAttribute("aria-checked"); })()`).then(() => undefined);
    try {
      await p.until(`!!document.querySelector('#sg-theme [data-theme-opt="light"]')`, "the theme segment", 10000);
      await shoot(p, "settings", made, theme);
      await theme("system");
    } finally { await p.key("Escape", "Escape", 27); }
    await p.until(`!document.querySelector(".st-panel") || !document.querySelector(".st-panel").getClientRects().length`, "Settings closed", 5000);
  });
  await step("queue", async () => { // (Stage 9.9c, D466) the agent at work, a queued message as a chip in the composer, its mode menu open
    const sid = await p.eval<string>(`location.hash.slice(1)`);
    const post = (body: object) => p.eval(`fetch("/api/sessions/${sid}/messages", { method: "POST", headers: { "content-type": "application/json" }, body: ${JSON.stringify(JSON.stringify(body))} }).then((r) => r.status)`);
    await post({ text: `STUB_HOLD:/nonexistent/piayn-ui-shots-${process.pid}`, requestId: `shots-${sid}-hold` });
    await p.until(`__piayn.busy`, "at work", 10000);
    await post({ text: "PR 설명도 써줘", whenBusy: "followUp", requestId: `shots-${sid}-q1` });
    await p.until(`document.querySelectorAll("#queue-chips .q-chip").length === 1`, "the chip", 10000);
    await p.eval(`document.querySelector("#queue-chips .q-mode").click()`);
    await shoot(p, "queue", made);
    await p.key("Escape", "Escape", 27);
    await p.eval(`fetch("/api/sessions/${sid}/queue", { method: "DELETE", headers: { "content-type": "application/json" } }).then((r) => r.status)`);
    await p.eval(`fetch("/api/sessions/${sid}/abort", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })`);
    await p.until(`!__piayn.busy`, "stopped", 10000);
  });
  await step("phone", async () => {
    await p.send("Emulation.setDeviceMetricsOverride", PHONE);
    await p.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await p.eval(`new Promise((r) => setTimeout(r, 400))`);
    await shoot(p, "phone", made);
    // (Stage 10.1a, D472) the drawer open on the phone
    await p.eval(`document.getElementById("menu").click()`);
    await p.until(`document.body.classList.contains("drawer-open") && !document.getElementById("sidebar").inert`, "the drawer", 5000);
    await p.eval(`new Promise((r) => setTimeout(r, 400))`);
    await shoot(p, "drawer-phone", made);
    await p.key("Escape", "Escape", 27);
    await p.until(`!document.body.classList.contains("drawer-open")`, "the drawer closed", 5000);
    await p.send("Emulation.setTouchEmulationEnabled", { enabled: false });
    await p.send("Emulation.setDeviceMetricsOverride", DESKTOP);
  });
  await step("inbox", async () => { // (Stage 10.0b, D469; mock d2 / p2) the home with a question waiting, a failed run and the sessions above; then at 390 px
    const fresh = async (what: string) => { const was = await p.eval<string>(`location.hash`); await p.eval(`document.getElementById("new").click()`); await p.until(`/^#\\d+$/.test(location.hash) && location.hash !== ${JSON.stringify(was)} && __piayn.current === location.hash.slice(1)`, what, 15000); await idle(p); };
    await fresh("a session to fail");
    await send(p, `STUB_LIMIT:${JSON.stringify({ until: Date.now() + 3000, status: 400, text: "400 context_length_exceeded: 203418 / 200000 tokens" })}`);
    await p.until(`!!document.querySelector("#col .run-failure")`, "the failure", 15000);
    await shoot(p, "failure", made); // (Stage 10.1c) the failure in its session
    await p.eval(`new Promise((r) => setTimeout(r, 3500))`); // (the stub refuses every request until then)
    await fresh("a session to ask");
    await p.eval(`(() => { ${setValue("#text", `STUB_TOOL:ask ${JSON.stringify({ questions: [{ header: "재시도", question: "재시도 간격을 지수 백오프로 할까요, 고정 30초로 할까요?", options: [{ label: "지수 백오프" }, { label: "고정 30초" }] }] })}`)}; document.getElementById("form").requestSubmit(); })()`);
    await p.until(`!!document.querySelector("#ask-dock .ask-card")`, "the question", 15000);
    await p.eval(`__piayn.App.emit("sessionClose", __piayn.current); __piayn.syncHash(); __piayn.syncHeader(null)`);
    await p.until(`!!document.querySelector("#home .hm-ask .ask-card") && !!document.querySelector("#home .hm-fail")`, "the home", 15000);
    await settle(p);
    await shoot(p, "inbox", made);
    await p.send("Emulation.setDeviceMetricsOverride", PHONE);
    await p.eval(`new Promise((r) => setTimeout(r, 400))`);
    await shoot(p, "inbox-phone", made);
    await p.send("Emulation.setDeviceMetricsOverride", DESKTOP);
  });
  const H = `{ method: "POST", headers: { "content-type": "application/json" }, body: `;
  const api = <T = any>(path: string, body: object = {}) => p.eval<T>(`fetch(${JSON.stringify(path)}, ${H}${JSON.stringify(JSON.stringify(body))} }).then((r) => r.json().catch(() => r.status))`);
  const openSession = async (sid: string) => {
    await p.eval(`location.hash = ${JSON.stringify(`#${sid}`)}`);
    await p.until(`__piayn.current === ${JSON.stringify(sid)} && !document.getElementById("text").disabled`, `session ${sid} open`, 15000);
  };
  // (Stage 10.1c) a session ended while unseen with the folder's changes (To review) and one at work (an edit, then a
  // run held by a gate file): the board with every column, then the working session's sidebar row
  const flag = join(ctx.home, "gates", "working");
  let working = "";
  await step("board", async () => {
    mkdirSync(join(ctx.home, "gates"), { recursive: true });
    const review = String((await api("/api/sessions", { projectId: TEST_PROJECT })).id);
    await api(`/api/sessions/${review}/messages`, { text: "README의 설치 절을 다듬어 줘" });
    working = String((await api("/api/sessions", { projectId: TEST_PROJECT })).id);
    await api(`/api/sessions/${working}/messages`, { text: "STUB_READ_EDIT:a.txt" });
    await p.eval(`new Promise((r) => setTimeout(r, 1500))`);
    const ended = `fetch("/api/sessions").then((r) => r.json()).then((j) => [${review}, ${working}].every((id) => j.sessions.some((s) => s.id === String(id) && s.endedAt && !s.busy)))`;
    await p.until(ended, "both ended", 20000);
    await api(`/api/sessions/${working}/messages`, { text: `STUB_HOLD:${flag}` });
    await p.eval(`__piayn.refreshSessions()`);
    await p.until(`!!document.querySelector('#sessions .s-row[data-id="${working}"][data-state="busy"]')`, "the held run", 10000);
    await p.eval(`document.getElementById("bv-board").click()`);
    // (Stage 10.1c: a question's and a failure's cards are the home's, data-for)
    const n = (c: string) => `document.querySelectorAll('#board-view .bv-col[data-col="${c}"] :is([data-id], .hm-ask[data-for], .hm-fail[data-for])').length`;
    await p.until(`!!document.getElementById("board-view") && ${n("needs")} >= 2 && ${n("running")} >= 1 && ${n("review")} >= 1 && ${n("done")} >= 1`, "the board's four columns", 15000);
    await p.eval(`new Promise((r) => setTimeout(r, 1500))`); // (the running row's mini log)
    await shoot(p, "board", made);
    await p.eval(`document.getElementById("bv-list").click()`);
    await p.until(`!document.getElementById("board-view")`, "the list back", 5000);
  });
  await step("working", async () => {
    await openSession(working);
    await p.until(`/\\+\\d/.test(document.querySelector('#sessions .s-row[data-id="${working}"]').textContent)`, "the row's second line with its changes", 10000);
    await shoot(p, "working", made);
  });
  writeFileSync(flag, "");
  await step("agents", async () => { // (Stage 10.1c) two subagents: one held, one answered; the overview's agents; a child's peek
    const sid = String((await api("/api/sessions", { projectId: TEST_PROJECT })).id);
    await openSession(sid);
    const calls = [["subagent", { action: "spawn", name: "a11y-check", message: `STUB_HOLD:${flag}-agent` }], ["subagent", { action: "spawn", name: "copy-review", message: "안내 문구를 해요체로 맞춰 줘" }]];
    await api(`/api/sessions/${sid}/messages`, { text: `STUB_CALLS:${JSON.stringify(calls)}` });
    await p.until(`document.querySelectorAll("#col .sa-card").length >= 2 && !!document.querySelector('#col .sa-card[data-status="idle"] .sa-open')`, "the agent rows", 20000);
    await p.eval(`new Promise((r) => setTimeout(r, 1000))`);
    await shoot(p, "agents", made);
    await p.until(`!document.getElementById("meter").hidden`, "the ring", 10000);
    await p.eval(`document.getElementById("meter").click()`);
    await p.until(`!!document.getElementById("ov")`, "the overview", 10000);
    await shoot(p, "agents-overview", made);
    await p.eval(`document.getElementById("meter").click()`);
    await p.until(`document.getElementById("aside").hidden`, "the overview closed", 5000);
    await p.eval(`document.querySelector('#col .sa-card[data-status="idle"] .sa-open').click()`);
    await p.until(`!document.getElementById("peek").hidden && !!document.querySelector("#peek-log .peek-from")`, "the peek", 10000);
    await shoot(p, "peek", made);
    await p.key("Escape", "Escape", 27);
    await p.until(`document.getElementById("peek").hidden`, "the peek closed", 5000);
  });
  writeFileSync(`${flag}-agent`, "");
  if (ctx.remote) await step("push / pr / pr-watch", () => github(p, ctx.remote!, ctx.home, api, openSession, made));
  await step("login", async () => { // (Stage 10.1c) the sign-in card (shown by the page's own showLogin; the app back after)
    await p.eval(`__piayn.showLogin()`);
    await p.until(`!document.getElementById("login").hidden && document.getElementById("app").hidden`, "the login card", 5000);
    await shoot(p, "login", made);
    await p.eval(`__piayn.showApp()`);
    await p.until(`document.getElementById("login").hidden && !document.getElementById("app").hidden`, "the app back", 10000);
  });
}

/**
 * (Stage 10.1c) The push sheet's preview, the PR sheet and the PR watch sheet, as tests/e2e.d/pr-create.ts and
 * pr-watch.ts make them: a repository of its own (main pushed to the loopback remote as acme/api, origin named GitHub's,
 * branch feat/login with one commit, a file not committed) as a project with one session; the fake gh answers PR #7.
 */
async function github(p: Page, remote: GitHttpRemote, home: string, api: (path: string, body?: object) => Promise<any>, openSession: (sid: string) => Promise<void>, made: string[]): Promise<void> {
  remote.repo("acme/api");
  const repo = join(home, "api");
  mkdirSync(repo, { recursive: true });
  gitIn(repo, ["init", "-q", "-b", "main"]);
  writeFileSync(join(repo, "README"), "api\n");
  gitIn(repo, ["add", "README"]); gitIn(repo, ["commit", "-qm", "base"]);
  gitIn(repo, ["push", "-q", remote.path("acme/api"), "main"]);
  gitIn(repo, ["remote", "add", "origin", "https://github.com/acme/api.git"]);
  gitIn(repo, ["checkout", "-qb", "feat/login"]);
  writeFileSync(join(repo, "login.ts"), "export const login = (email: string) => email.trim();\n");
  gitIn(repo, ["add", "login.ts"]); gitIn(repo, ["commit", "-qm", "Add the login form"]);
  writeFileSync(join(repo, "notes.txt"), "not committed\n");
  const pr = await api("/api/projects", { path: repo });
  const pid = String(pr.project?.id ?? pr.id);
  const sid = String((await api("/api/sessions", { projectId: pid })).id);
  const sw = async (id: string, on: boolean) => { await api("/api/extensions", { id, on }); };
  await sw("push", true); await sw("pr-create", true);
  try {
    await openSession(sid);
    await p.until(`!document.getElementById("changes-btn").hidden`, "the Changes button", 10000);
    await p.eval(`document.getElementById("changes-btn").click()`);
    await p.until(`!!document.querySelector("#ch-panel .ch-foot #pcr-open")`, "the band's Create PR", 20000);
    await p.eval(`document.getElementById("pcr-open").click()`);
    const psh = (a: string) => `document.querySelector('#psh-body [data-psh-act="${a}"]')`;
    await p.until(`!document.getElementById("psh-dialog").hidden && document.getElementById("psh-body").dataset.phase === "target"`, "the push sheet", 20000);
    await p.eval(setValue('#psh-body [data-ui-key="psh-retype"]', "acme/api", { focus: true }));
    await p.eval(`${psh("continue")}.click()`);
    await p.until(`document.getElementById("psh-body").dataset.phase === "ready" && !${psh("push")}.disabled`, "the push preview", 30000);
    await shoot(p, "push-sheet", made);
    await p.eval(`${psh("push")}.click()`);
    await p.until(`document.getElementById("psh-dialog").hidden && !!document.getElementById("pcr-dialog") && !document.getElementById("pcr-dialog").hidden && document.getElementById("pcr-body").dataset.phase === "existing"`, "the PR sheet", 30000);
    await shoot(p, "pr-sheet", made);
    await p.key("Escape", "Escape", 27);
    await p.until(`document.getElementById("pcr-dialog").hidden`, "the PR sheet closed", 5000);
    await p.eval(`document.getElementById("aside-tab-changes").focus()`);
    await p.key("Escape", "Escape", 27);
    await p.until(`document.getElementById("changes").hidden`, "the Changes tab closed", 5000);
    // PR watch: /watch, then its sheet (the pill is the overview's; its click is code's)
    await sw("pr-watch", true);
    await send(p, "/watch");
    await p.until(`!document.getElementById("prw-chip").hidden && document.getElementById("prw-chip").textContent.includes("PR #7")`, "the watch", 15000);
    await p.eval(`document.getElementById("prw-chip").click()`);
    await p.until(`!document.getElementById("prw-dialog").hidden && !!document.querySelector("#prw-body .prw-link")`, "the PR watch sheet", 10000);
    await shoot(p, "pr-watch", made);
    await p.key("Escape", "Escape", 27);
    await p.until(`document.getElementById("prw-dialog").hidden`, "the PR watch sheet closed", 5000);
  } finally {
    await sw("pr-watch", false); await sw("pr-create", false); await sw("push", false);
  }
}

/** Pixels that differ between two PNGs, counted in the page (a canvas each); the differing ones drawn red on a dim copy. */
const DIFF = (a: string, b: string) => `(async () => {
  const load = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error("image")); i.src = src; });
  const [x, y] = await Promise.all([load(${JSON.stringify(a)}), load(${JSON.stringify(b)})]);
  if (x.width !== y.width || x.height !== y.height) return { size: [x.width, x.height, y.width, y.height] };
  const data = (i) => { const c = document.createElement("canvas"); c.width = i.width; c.height = i.height; const g = c.getContext("2d"); g.drawImage(i, 0, 0); return [c, g, g.getImageData(0, 0, i.width, i.height)]; };
  const [, , dx] = data(x); const [cy, gy, dy] = data(y);
  let n = 0, x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
  const out = gy.createImageData(y.width, y.height);
  for (let i = 0; i < dx.data.length; i += 4) {
    const same = dx.data[i] === dy.data[i] && dx.data[i + 1] === dy.data[i + 1] && dx.data[i + 2] === dy.data[i + 2] && dx.data[i + 3] === dy.data[i + 3];
    const p = i / 4, px = p % y.width, py = (p / y.width) | 0;
    if (!same) { n++; if (px < x0) x0 = px; if (py < y0) y0 = py; if (px > x1) x1 = px; if (py > y1) y1 = py; out.data.set([255, 0, 0, 255], i); }
    else out.data.set([dy.data[i] >> 2, dy.data[i + 1] >> 2, dy.data[i + 2] >> 2, 255], i);
  }
  gy.putImageData(out, 0, 0);
  return { n, box: n ? [x0, y0, x1, y1] : null, diff: n ? cy.toDataURL("image/png") : null };
})()`;

const dataUrl = (f: string) => `data:image/png;base64,${readFileSync(f).toString("base64")}`;

async function compare(p: Page, made: string[]): Promise<void> {
  await p.send("Page.navigate", { url: "about:blank" });
  let total = 0;
  for (const name of made) {
    const before = join(COMPARE!, `${name}.png`);
    if (!existsSync(before)) { console.log(`compare ${name}: no ${before}`); continue; }
    const r = await p.eval<{ n?: number; box?: number[] | null; diff?: string | null; size?: number[] }>(DIFF(dataUrl(before), dataUrl(join(OUT, `${name}.png`))));
    if (r.size) { console.log(`compare ${name}: sizes differ ${r.size.join(" ")}`); total++; continue; }
    total += r.n!;
    if (r.diff) writeFileSync(join(OUT, `${name}.diff.png`), Buffer.from(r.diff.split(",")[1]!, "base64"));
    console.log(`compare ${name}: ${r.n} pixels differ${r.box ? ` in [${r.box.join(", ")}]` : ""}`);
  }
  console.log(`compare: ${total} differing pixels in all (${made.length} shots, against ${COMPARE})`);
}

async function sideBySide(p: Page, made: string[]): Promise<void> {
  const mocks = readdirSync(SIDE!).filter((f) => f.endsWith(".png")).sort();
  const rows: [string, string | undefined, string | undefined][] = [];
  for (const m of mocks) { const n = m.slice(0, -4); rows.push([n, join(SIDE!, m), made.includes(n) ? join(OUT, `${m}`) : undefined]); }
  for (const n of made) if (!mocks.includes(`${n}.png`)) rows.push([n, undefined, join(OUT, `${n}.png`)]);
  const cell = (f?: string) => (f ? `<td><img src="${dataUrl(f)}"></td>` : "<td></td>");
  const html = `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#888;font:14px system-ui}td{vertical-align:top;padding:6px}img{width:640px;display:block}th{text-align:left;padding:6px}</style><table><tr><th>mockup</th><th>app</th></tr>${rows.map(([n, a, b]) => `<tr><th colspan="2">${n}</th></tr><tr>${cell(a)}${cell(b)}</tr>`).join("")}</table>`;
  const file = join(OUT, "side-by-side.html");
  writeFileSync(file, html);
  await p.send("Emulation.setDeviceMetricsOverride", { width: 1320, height: 900, deviceScaleFactor: 1, mobile: false });
  await p.send("Page.navigate", { url: `file://${file}` });
  await p.until(`document.readyState === "complete" && [...document.images].every((i) => i.complete)`, "the table", 20000);
  const h = await p.eval<number>(`document.documentElement.scrollHeight`);
  const r = await p.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width: 1320, height: h, scale: 1 } });
  writeFileSync(join(OUT, "side-by-side.png"), Buffer.from(r.data, "base64"));
  console.log(`side-by-side.png (${rows.length} rows, ${mocks.length} mockup PNGs)`);
}

const chrome = findChrome();
if (!chrome) { console.error("ui-shots: no Chrome (CHROME_BIN)"); process.exit(2); }
cleanEnv();
mkdirSync(OUT, { recursive: true });
// (Stage 10.1c, review R100 small 19) the server's home a temporary folder, removed at the end (not left in the output folder)
const home = mkdtempSync(join(tmpdir(), "piayn-ui-shots-home-"));
// the fake gh (never GitHub) and, with git-http-backend, a loopback remote as GitHub for push's host git
const remote = HTTP_BACKEND ? gitHttpRemote(join(home, "remote")) : undefined;
if (!remote) console.log("no git-http-backend: no push, PR or PR watch scenes");
const srv = await startServer({ home, seedProject: true, env: {
  PIAYN_GH: join(import.meta.dir, "..", "tests", "fixtures", "fake-gh"), GH_CONFIG_DIR: "/nonexistent/piayn-ui-shots-gh", PIAYN_PRWATCH_MS: "200",
  ...(remote ? { PIAYN_PUSH_REMOTE: remote.base } : {}),
} });
// the project a git repository with one file the session edits (the Changes view's row)
const ws = join(home, "workspace");
writeFileSync(join(ws, "a.txt"), "alpha\nbeta\ngamma\n");
const git = (...a: string[]) => { const r = Bun.spawnSync(["git", ...a], { cwd: ws, env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", GIT_AUTHOR_DATE: "2026-01-01T00:00:00Z", GIT_COMMITTER_DATE: "2026-01-01T00:00:00Z" } }); if (r.exitCode) throw new Error(`git ${a.join(" ")}: ${r.stderr}`); };
git("init", "-q", "-b", "main"); git("add", "a.txt"); git("commit", "-q", "-m", "init");
const b = await launchBrowser(chrome, ["--lang=ko", "--accept-lang=ko", "--force-color-profile=srgb", "--hide-scrollbars", "--font-render-hinting=none"]);
const made: string[] = [];
try {
  await scenes(b.page, srv.base, made, { home, remote });
  if (b.page.errors.length) console.log("page errors:", JSON.stringify(b.page.errors.slice(0, 5)));
  if (COMPARE) await compare(b.page, made);
  if (SIDE) await sideBySide(b.page, made);
  console.log(`shots: ${OUT}`);
} finally {
  await b.close();
  await srv.stop();
  remote?.stop();
  rmSync(home, { recursive: true, force: true });
}
