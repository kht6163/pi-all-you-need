#!/usr/bin/env bun
// (Stage 10.6i) The README's seven screenshots (assets/screenshots/*.png), made again from the app as it is, by hand
// (not a test): a stub server (tests/helpers/server.ts startServer: PIAYN_STUB=1, NO_PI_DIR, NO_GH, hostHomeEnv; its
// PIAYN_HOME a temporary folder) and headless Chrome (tests/helpers/browser.ts launchBrowser), as scripts/ui-shots.ts.
//
//   timeout 300 bun scripts/readme-shots.ts [--out <dir>] [--only <name,name>]
//
// Default --out: assets/screenshots (the README's). Names: hero team pip changes files providers-light mobile.
//
// The scene: a project "demo-app" (a small todo API, a git repository in the temporary folder) with sessions made by
// the stub model's directives (tests' STUB_SAY_TOOL / STUB_CALLS, src/stub-models.ts): real tool calls, so the edit
// cards' diffs, the Changes view, the Files tile's git marks, the team and the subagent are the app's own. What the stub
// model says ("stub reply: …", "tool finished: …") and the directives a person "typed" are words no reader should see:
// each shot's transcript is drawn again by the page's own render (window.__piayn.render, as ui-shots' trace scene) with
// those items' words replaced by a conversation's, the stub's model id shown as a model's ("claude-sonnet-4-5"), and
// the TTFT of each answer a plausible one; the stub model's row is named as a model (__piayn.modelRows, as the e2e sets
// it), and two parts the stub alone draws are retouched on the page just before their shot: the held subagent's
// progress line ("stub hold: h1 h2 …") and the stub's own provider row in Settings > Providers (hidden). Session titles
// are set by the app's rename. Nothing of the machine shows:
// the project's folder is never on screen, the CLIProxyAPI address is a loopback fake (/v1/models only), no key is real.
// Desktop shots 1440 x 900 at DPR 2, the phone's 390 x 844 at DPR 2 (two side by side, rounded, one PNG); each written
// as a palette PNG (scripts/png-small.ts) to stay near 250 KB. Chrome, the server and the temporary folder end with it.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { findChrome, launchBrowser, type Page } from "../tests/helpers/browser.ts";
import { cleanEnv } from "../tests/helpers/env.ts";
import { startServer } from "../tests/helpers/server.ts";
import { setValue } from "../tests/helpers/e2e.ts";
import { decodePng, encodeIndexed, type Rgba } from "./png-small.ts";

const arg = (name: string) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const OUT = resolve(arg("--out") ?? join(import.meta.dir, "..", "assets", "screenshots"));
const ONLY = arg("--only")?.split(",");
const want = (name: string) => !ONLY || ONLY.includes(name);

const DESKTOP = { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false };
const PHONE = { width: 390, height: 844, deviceScaleFactor: 2, mobile: true };
const MODEL = "claude-sonnet-4-5";
const BUDGET = 250 * 1024;
const PID = "pdemoapp001";

/** Animations end at once, no transitions, no caret (a devtools stylesheet: the page's CSP allows no inline <style>). */
const FREEZE = `*,*::before,*::after{animation-delay:-1ms!important;animation-duration:1ms!important;animation-iteration-count:1!important;transition-duration:0s!important;transition-delay:0s!important;caret-color:transparent!important}`;

// ---- the demo project ------------------------------------------------------------------------------------------------
const FILES: Record<string, string> = {
  "package.json": `{\n  "name": "demo-app",\n  "private": true,\n  "scripts": { "start": "bun src/server.ts", "test": "bun test" }\n}\n`,
  "README.md": "# demo-app\n\nA small todo API: `GET /todos`, `POST /todos`.\n",
  ".gitignore": "node_modules\n",
  "src/server.ts": `import { handleTodos } from "./routes/todos.ts";\n\nBun.serve({\n  port: 3000,\n  fetch(req) {\n    const url = new URL(req.url);\n    if (url.pathname === "/todos") return handleTodos(req);\n    return new Response("not found", { status: 404 });\n  },\n});\n`,
  "src/lib/store.ts": `export type Todo = { id: number; title: string; done: boolean; createdAt: string };\n\nconst todos: Todo[] = [];\n\nexport const listTodos = () => todos;\n\nexport function addTodo(title: string): Todo {\n  const todo = { id: todos.length + 1, title, done: false, createdAt: new Date().toISOString() };\n  todos.push(todo);\n  return todo;\n}\n`,
  "src/routes/todos.ts": `import { addTodo, listTodos } from "../lib/store.ts";\n\nexport async function handleTodos(req: Request): Promise<Response> {\n  if (req.method === "GET") return Response.json(listTodos());\n  if (req.method === "POST") {\n    const body = await req.json();\n    const todo = addTodo(body.title);\n    return Response.json(todo, { status: 201 });\n  }\n  return new Response("method not allowed", { status: 405 });\n}\n`,
  "tests/todos.test.ts": `import { expect, test } from "bun:test";\nimport { handleTodos } from "../src/routes/todos.ts";\n\nconst post = (body: unknown) => handleTodos(new Request("http://x/todos", { method: "POST", body: JSON.stringify(body) }));\n\ntest("POST /todos adds a todo", async () => {\n  const res = await post({ title: "Buy milk" });\n  expect(res.status).toBe(201);\n});\n`,
};
const EDIT_ROUTE = { path: "src/routes/todos.ts", edits: [{ oldText: "    const body = await req.json();\n    const todo = addTodo(body.title);", newText: "    const body = await req.json().catch(() => ({}));\n    const title = String(body.title ?? \"\").trim();\n    if (!title) {\n      const error = \"title is required\";\n      return Response.json({ error }, { status: 400 });\n    }\n    const todo = addTodo(title);" }] };
const EDIT_TEST = { path: "tests/todos.test.ts", edits: [{ oldText: "  expect(res.status).toBe(201);\n});\n", newText: "  expect(res.status).toBe(201);\n});\n\ntest(\"POST /todos refuses a blank title\", async () => {\n  for (const title of [\"\", \"   \", undefined]) {\n    const res = await post({ title });\n    expect(res.status).toBe(400);\n  }\n});\n" }] };

function makeDemo(dir: string): void {
  for (const [f, text] of Object.entries(FILES)) { mkdirSync(join(dir, f, ".."), { recursive: true }); writeFileSync(join(dir, f), text); }
  const env = { ...process.env, GIT_AUTHOR_NAME: "demo", GIT_AUTHOR_EMAIL: "demo@example.com", GIT_COMMITTER_NAME: "demo", GIT_COMMITTER_EMAIL: "demo@example.com", GIT_AUTHOR_DATE: "2026-12-01T09:00:00Z", GIT_COMMITTER_DATE: "2026-12-01T09:00:00Z" };
  for (const a of [["init", "-q", "-b", "main"], ["add", "-A"], ["commit", "-qm", "A todo API"]]) {
    const r = Bun.spawnSync(["git", ...a], { cwd: dir, env });
    if (r.exitCode) throw new Error(`git ${a.join(" ")}: ${r.stderr}`);
  }
}

/** CLIProxyAPI as the providers page sees it: only GET /v1/models, on its usual port when free. */
function fakeCliproxy(): { base: string; stop: () => void } {
  const models = ["claude-sonnet-4-5", "claude-opus-4-1", "gpt-5", "gpt-5-codex", "gemini-2.5-pro"].map((id) => ({ id, object: "model", owned_by: "cliproxyapi" }));
  const serve = (port: number) => Bun.serve({ hostname: "127.0.0.1", port, fetch: (req) => new URL(req.url).pathname === "/v1/models" ? Response.json({ object: "list", data: models }) : new Response("not found", { status: 404 }) });
  let s: ReturnType<typeof serve>;
  try { s = serve(8317); } catch { s = serve(0); }
  return { base: `http://127.0.0.1:${s.port}`, stop: () => s.stop(true) };
}

// ---- the page --------------------------------------------------------------------------------------------------------
const settle = (p: Page, ms = 400) => p.eval(`document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, ${ms})))))`);

async function freeze(p: Page): Promise<void> {
  await p.send("DOM.enable"); await p.send("CSS.enable");
  const { frameTree } = await p.send("Page.getFrameTree");
  const { styleSheetId } = await p.send("CSS.createStyleSheet", { frameId: frameTree.frame.id });
  await p.send("CSS.setStyleSheetText", { styleSheetId, text: FREEZE });
}

async function capture(p: Page): Promise<Rgba> {
  await settle(p);
  const r = await p.send("Page.captureScreenshot", { format: "png" });
  return decodePng(Buffer.from(r.data, "base64"));
}

const sizes: [string, number][] = [];
/** Written with 256 colors, or fewer while that is over the README's budget (a blurred backdrop has many). */
function save(name: string, img: Rgba): void {
  let png = encodeIndexed(img);
  for (const most of [192, 128, 96, 64, 48]) if (png.length > BUDGET) png = encodeIndexed(img, most);
  writeFileSync(join(OUT, `${name}.png`), png);
  sizes.push([name, png.length]);
  console.log(`${name}.png  ${img.width}x${img.height}  ${(png.length / 1024).toFixed(0)} KB`);
}

/** The phone shots side by side with a gap, their corners rounded (transparent around). */
function pair(a: Rgba, b: Rgba, gap = 64, radius = 56): Rgba {
  const width = a.width + gap + b.width, height = Math.max(a.height, b.height), data = new Uint8Array(width * height * 4);
  const put = (img: Rgba, x0: number) => {
    for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
      const cx = x < radius ? radius - x : x >= img.width - radius ? x - (img.width - radius - 1) : 0;
      const cy = y < radius ? radius - y : y >= img.height - radius ? y - (img.height - radius - 1) : 0;
      if (cx && cy && cx * cx + cy * cy > radius * radius) continue;
      data.set(img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4), (y * width + x0 + x) * 4);
    }
  };
  put(a, 0); put(b, a.width + gap);
  return { width, height, data };
}

// ---- the conversation the shots show --------------------------------------------------------------------------------
const say = (text: string, words: string) => `STUB_SAY_TOOL:${text}\n${words}`;
const HERO_ASK = "POST /todos saves a todo with a blank title. Reject a blank or missing title with a 400, and add a test.";
/** The hero's last answer: short, so the shot scrolled to the end still shows the diff. */
const HERO_SHORT = "Done: a blank or missing title now gets **400** `{ \"error\": \"title is required\" }`, and `bun test` passes (2 tests).";
const HERO_DONE = [
  "Done: blank titles are rejected now.",
  "",
  "### What changed",
  "",
  "- `src/routes/todos.ts`: the title is trimmed; an empty or missing one gets **400** `{ \"error\": \"title is required\" }`. A body that is not JSON gets the same answer instead of a 500.",
  "- `tests/todos.test.ts`: a new test posts `\"\"`, `\"   \"` and no title at all.",
  "",
  "`bun test` passes (2 tests). To try it by hand:",
  "",
  "```sh",
  "curl -i -X POST localhost:3000/todos -d '{\"title\":\"  \"}'",
  "# HTTP/1.1 400 Bad Request",
  "```",
].join("\n");
const LEAD_ASK = "Prepare the v1.2 release: the docs, a final check and the changelog.";
const LEAD_ASKED: Record<string, string> = {
  "docs-writer": "Update README.md for v1.2: POST /todos now answers 400 for a blank title.",
  "release-check": "Before the v1.2 tag: run the tests and bump package.json to 1.2.0.",
  "changelog-scan": "List the commits since v1.1 as changelog bullets, grouped by area.",
};
/** What a team member answered (the lead's team-message cards). */
const LEAD_ANSWERS: Record<string, string> = {
  "docs-writer": "README.md now documents the 400 for a blank title, with a curl example.",
  "release-check": "All tests pass; package.json is at 1.2.0. Ready to tag.",
};
/** The subagent held at work (its flag never made: it works until the server ends). */
const HOLD = "STUB_HOLD:/nonexistent/piayn-readme-shots/changelog-scan";
const LEAD_DONE = [
  "Both teammates reported back:",
  "",
  "| Who | Task | |",
  "|---|---|---|",
  "| **docs-writer** | README for the new 400 answer | done |",
  "| **release-check** | tests and the version bump | done |",
  "| *changelog-scan* (subagent) | changelog bullets | working |",
  "",
  "I'll write the release notes when changelog-scan is done.",
].join("\n");

/** A session's items with the stub's words replaced: `ask` the person's first message (the others dropped), the
 * model's words kept where a directive said them (a "tool finished: …" or "stub reply: …" text dropped, the last text
 * becoming `done`), a member's answer from LEAD_ANSWERS, `asked` what each subagent or member was asked. */
function dress(items: any[], o: { ask: string; done: string; asked?: Record<string, string> }): any[] {
  const out: any[] = [];
  let users = 0, n = 0;
  const lastModel = items.map((it, i) => (it.type === "assistant" ? i : -1)).filter((i) => i >= 0).pop();
  items.forEach((it, i) => {
    if (it.type === "user") { if (users++ === 0) out.push({ ...it, text: o.ask }); return; }
    if (it.type === "assistant") {
      const stub = /^(tool finished|stub reply)/.test(it.text);
      if (i === lastModel) out.push({ ...it, text: o.done, speed: { ttftMs: 640 + 97 * n++, output: it.speed?.output ?? 300 } });
      else if (!stub) out.push({ ...it, speed: { ttftMs: 640 + 97 * n++, output: it.speed?.output ?? 120 } });
      return;
    }
    if (it.type === "subagent-report") return;
    if (it.type === "team-message" && LEAD_ANSWERS[it.from]) { out.push({ ...it, text: LEAD_ANSWERS[it.from] }); return; }
    if (it.type === "tool" && o.asked && it.args?.name in o.asked) { out.push({ ...it, args: { ...it.args, message: o.asked[it.args.name] } }); return; }
    out.push(it);
  });
  return out;
}

async function scenes(p: Page, base: string, cliproxy: string): Promise<void> {
  const H = `{ method: "POST", headers: { "content-type": "application/json" }, body: `;
  const api = <T = any>(path: string, body: object = {}) => p.eval<T>(`fetch(${JSON.stringify(path)}, ${H}${JSON.stringify(JSON.stringify(body))} }).then((r) => r.json().catch(() => r.status))`);
  const wait = (ms: number) => p.eval(`new Promise((r) => setTimeout(r, ${ms}))`);
  const idle = (id: string) => p.until(`fetch("/api/sessions").then((r) => r.json()).then((j) => j.sessions.some((s) => s.id === ${JSON.stringify(id)} && !s.busy))`, `session ${id} idle`, 60000);
  const session = async () => String((await api("/api/sessions", { projectId: PID })).id);
  const send = async (id: string, text: string, done = true) => { await api(`/api/sessions/${id}/messages`, { text }); await wait(400); if (done) await idle(id); };
  const rename = (id: string, title: string) => api(`/api/sessions/${id}/rename`, { title });
  const open = async (id: string) => {
    await p.eval(`location.hash = ${JSON.stringify(`#${id}`)}`);
    await p.until(`__piayn.current === ${JSON.stringify(id)} && !document.getElementById("text").disabled && !!__piayn.lastState`, `session ${id} open`, 15000);
    await settle(p, 800);
  };
  /** The open session drawn again with its words dressed, its model a model's. */
  const draw = async (o: { ask: string; done: string; asked?: Record<string, string> }) => {
    const st = await p.eval<any>(`__piayn.lastState`);
    // what a member or subagent was asked, wherever the state holds it (the team's and the subagents' lists too)
    const lists = [...(st.subagents ?? []), ...(st.team?.members ?? [])];
    let js = JSON.stringify({ ...st, items: dress(st.items, o) });
    for (const m of lists) if (o.asked?.[m.name] && m.asked) js = js.split(JSON.stringify(m.asked).slice(1, -1)).join(JSON.stringify(o.asked[m.name]).slice(1, -1));
    await p.eval(`__piayn.render(${js})`);
    await settle(p);
  };
  /** What the held subagent streams ("stub hold: h1 h2 …", its progress line) as a subagent's step reads. */
  const retouch = () => p.eval(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); for (let n; (n = w.nextNode());) if (/^stub hold: h1\\b/.test(n.nodeValue)) n.nodeValue = ${JSON.stringify("Reading git log v1.1..HEAD")}; document.querySelectorAll("[title^='stub hold: h1']").forEach((e) => { e.title = ""; }); })()`);

  await p.send("Emulation.setDeviceMetricsOverride", DESKTOP);
  await p.send("Page.navigate", { url: `${base}/` });
  await p.until(`document.readyState === "complete" && !document.getElementById("app").hidden && !document.getElementById("new").disabled`, "the app", 30000);
  await freeze(p);
  for (const id of ["teams", "pip"]) await api("/api/extensions", { id, on: true });

  // the sidebar's other sessions, oldest first
  for (const [title, text] of [["Move the store to SQLite", "Move the todo store from memory to bun:sqlite."], ["Flaky createdAt test on CI", "The createdAt test fails on CI now and then."], ["Rate limit for the API", "Add a simple rate limit: 60 requests a minute per IP."], ["Dark mode for the settings page", "Give the settings page a dark mode."]] as const) {
    const id = await session(); await send(id, text); await rename(id, title);
  }
  // the lead: two team members (one still at work, held until the end) and a subagent
  const lead = await session();
  const calls = [["team", { action: "start", name: "docs-writer", message: LEAD_ASKED["docs-writer"] }], ["team", { action: "start", name: "release-check", message: LEAD_ASKED["release-check"] }], ["subagent", { action: "spawn", name: "changelog-scan", message: HOLD }]];
  await send(lead, `STUB_CALLS:${JSON.stringify(calls)}`);
  await wait(2500);
  await idle(lead);
  await rename(lead, "Release v1.2");
  // the hero session: read, edit, a test, the run
  const hero = await session();
  await send(hero, say(`read {"path":"src/routes/todos.ts"}`, "I'll read the handler first."));
  await send(hero, say(`edit ${JSON.stringify(EDIT_ROUTE)}`, "The handler hands `body.title` straight to the store. I'll trim it and reject a blank one with a 400:"));
  await send(hero, say(`edit ${JSON.stringify(EDIT_TEST)}`, "Now a test that covers the blank cases:"));
  await send(hero, say(`bash {"command":"bun test 2>&1 | tail -4","timeout":60}`, "And the tests:"));
  await rename(hero, "Validate todo titles");
  await open(hero);
  // every ended session read (the sidebar's "Done" group gone: one "Today" list)
  await p.eval(`__piayn.refreshSessions()`);
  await p.until(`[...document.querySelectorAll("#sessions button, #sessions a")].some((b) => /mark all read/i.test(b.textContent))`, "Mark all read", 10000).catch(() => {});
  await p.eval(`(() => { const b = [...document.querySelectorAll("#sessions button, #sessions a")].find((b) => /mark all read/i.test(b.textContent)); if (b) b.click(); })()`);
  // the stub model's row named as a model (the chip and the menus read the rows: the e2e's __piayn.modelRows)
  await p.eval(`(() => { __piayn.modelRows = __piayn.modelRows.map((m) => m.provider === "piayn-stub" ? { ...m, name: ${JSON.stringify(MODEL)} } : m); __piayn.renderChip(); })()`);
  const heroWords = { ask: HERO_ASK, done: HERO_DONE };
  const routeEdit = `[...document.querySelectorAll("#col details.tool")].find((d) => d.querySelector('[data-path="src/routes/todos.ts"]') && /Edited/.test(d.textContent))`;

  if (want("hero")) {
    await open(hero);
    await draw({ ask: HERO_ASK, done: HERO_SHORT });
    await p.eval(`${routeEdit}.open = true`);
    await settle(p);
    await p.eval(`(() => { const log = document.getElementById("log"); log.scrollTop = log.scrollHeight; })()`);
    save("hero", await capture(p));
  }
  if (want("team")) {
    await open(lead);
    await draw({ ask: LEAD_ASK, done: LEAD_DONE, asked: { ...LEAD_ASKED } });
    // the start calls' group folded (its rows print the calls' arguments)
    await p.eval(`document.querySelectorAll('#col .tool-group-head[aria-expanded="true"]').forEach((b) => b.click())`);
    // the third column "Running" (#lp: the session's subagents and members)
    await p.until(`(() => { const l = document.getElementById("lp"); return !!l && !l.hidden && !!l.querySelector("#sa-rows"); })()`, "the Running column", 10000);
    await retouch();
    save("team", await capture(p));
  }
  if (want("pip")) {
    await open(hero);
    await draw(heroWords);
    await p.eval(`document.getElementById("pip-btn").click()`);
    await p.until(`!document.getElementById("pip").hidden && !!document.getElementById("pip-text")`, "PiP", 10000);
    await p.eval(`(() => { ${setValue("#pip-text", "What is everyone working on?")}; document.getElementById("pip-form").requestSubmit(); })()`);
    await p.until(`(() => { const l = PiaynBridge.provided.pip.store.getState().last; return l && !l.busy && l.items.some((i) => i.type === "assistant"); })()`, "PiP's answer", 20000);
    const ids = { hero, lead };
    const answer = [
      "Three things are moving in **demo-app**:",
      "",
      `- [Validate todo titles](#${ids.hero}): finished, blank titles answer 400 and the tests pass.`,
      `- [Release v1.2](#${ids.lead}): the lead started **docs-writer** and **release-check**; both reported back; a subagent is still collecting the changelog.`,
      "- Dark mode for the settings page: waiting for your answer on the color tokens.",
      "",
      "Want me to ask the release lead for the notes once changelog-scan is done?",
    ].join("\n");
    await p.eval(`(() => { const s = PiaynBridge.provided.pip.store; const l = s.getState().last; s.setState({ last: { ...l, model: ${JSON.stringify(`cliproxyapi/${MODEL}`)}, items: l.items.map((i) => i.type === "assistant" ? { ...i, text: ${JSON.stringify(answer)}, speed: { ttftMs: 910, output: 160 } } : i) } }); })()`);
    save("pip", await capture(p));
    await p.eval(`document.getElementById("pip-close").click()`);
    await p.until(`document.getElementById("pip").hidden`, "PiP closed", 5000);
  }
  if (want("changes")) {
    await open(hero);
    await draw(heroWords);
    await p.until(`(() => { const b = document.getElementById("changes-btn"); return b && !b.hidden; })()`, "the Changes button", 10000);
    await p.eval(`document.getElementById("changes-btn").click()`);
    await p.until(`!!document.querySelector("#ch-body .ch-row")`, "the Changes tab", 10000);
    await p.eval(`document.querySelector("#ch-body .ch-row").click()`);
    await p.until(`!!document.querySelector("#ch-body .diff")`, "a diff", 10000);
    save("changes", await capture(p));
    await p.key("Escape", "Escape", 27);
    await p.key("Escape", "Escape", 27);
  }
  if (want("files")) {
    await open(hero);
    await draw(heroWords);
    await p.eval(`PiaynBridge.provided.filesOpen()`);
    await p.until(`!document.getElementById("files").hidden && document.querySelectorAll("#files [role=treeitem]").length > 2`, "the Files tile", 10000);
    // the changed files' folders open (their git marks)
    for (const path of ["src", "src/routes", "tests"]) {
      const item = `document.querySelector('#files .ft-row.dir[data-path="${path}"]')`;
      await p.until(`!!${item}`, `the folder ${path}`, 10000);
      await p.eval(`${item}.click()`);
      await p.until(`${item}.getAttribute("aria-expanded") === "true"`, `the folder ${path} open`, 10000);
    }
    await p.eval(`(() => { const log = document.getElementById("log"); log.scrollTop = log.scrollHeight; })()`);
    save("files", await capture(p));
    await p.eval(`PiaynBridge.provided.filesClose()`);
  }
  if (want("mobile")) {
    await open(hero);
    await p.send("Emulation.setDeviceMetricsOverride", PHONE);
    await p.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await settle(p, 600);
    await draw(heroWords);
    await p.eval(`(() => { const log = document.getElementById("log"); log.scrollTop = log.scrollHeight; })()`);
    const answer = await capture(p);
    await p.eval(`document.getElementById("menu").click()`);
    await p.until(`document.body.classList.contains("drawer-open") && !document.getElementById("sidebar").inert`, "the drawer", 5000);
    const drawer = await capture(p);
    save("mobile", pair(answer, drawer));
    await p.key("Escape", "Escape", 27);
    await p.send("Emulation.setTouchEmulationEnabled", { enabled: false });
    await p.send("Emulation.setDeviceMetricsOverride", DESKTOP);
  }
  if (want("providers-light")) {
    // CLIProxyAPI set up by the providers page's own request (the fake's five models)
    await api("/api/provider", { baseUrl: cliproxy, apiKey: "demo-key-not-real" });
    await p.eval(`document.documentElement.dataset.theme = "light"`);
    // over the home, not a session (a quieter backdrop behind the glass: a smaller PNG)
    await p.eval(`__piayn.App.emit("sessionClose", __piayn.current); __piayn.syncHash(); __piayn.syncHeader(null)`);
    await settle(p, 600);
    await p.eval(`document.getElementById("settings-btn").click()`);
    await p.until(`!!document.querySelector(".st-panel .st-pane")`, "Settings", 10000);
    await p.eval(`document.getElementById("st-tab-providers").click()`);
    await p.until(`!!document.querySelector("#prov-list [role=listitem]") && !document.getElementById("pv-card").hidden`, "Settings > Providers", 10000);
    // the stub's own provider (PIAYN_STUB) is no provider a reader has
    await p.eval(`document.querySelectorAll("#prov-list [role=listitem]").forEach((e) => { if (/piayn-stub/.test(e.textContent)) e.style.display = "none"; })`);
    save("providers-light", await capture(p));
    await p.key("Escape", "Escape", 27);
  }
}

const chrome = findChrome();
if (!chrome) { console.error("readme-shots: no Chrome (CHROME_BIN)"); process.exit(2); }
cleanEnv();
mkdirSync(OUT, { recursive: true });
const root = realpathSync(mkdtempSync(join(tmpdir(), "piayn-readme-shots-")));
const home = join(root, "home");
const demo = join(root, "demo-app");
makeDemo(demo);
mkdirSync(join(home, "data"), { recursive: true, mode: 0o700 });
writeFileSync(join(home, "data", "projects.json"), JSON.stringify({ v: 1, projects: [{ id: PID, path: demo, name: "", color: "blue", createdAt: 1, lastUsed: 1 }] }), { mode: 0o600 });
const cliproxy = fakeCliproxy();
const srv = await startServer({ home });
const b = await launchBrowser(chrome, ["--lang=en-US", "--accept-lang=en-US", "--force-color-profile=srgb", "--hide-scrollbars", "--font-render-hinting=none"]);
try {
  await scenes(b.page, srv.base, cliproxy.base);
  if (b.page.errors.length) console.log("page errors:", JSON.stringify(b.page.errors.slice(0, 5)));
  console.log(`${sizes.length} shots, ${(sizes.reduce((a, [, n]) => a + n, 0) / 1024).toFixed(0)} KB in all: ${OUT}`);
} finally {
  await b.close();
  await srv.stop();
  cliproxy.stop();
  rmSync(root, { recursive: true, force: true });
}
