// Markdown export and the reading conveniences (Stage 2.2f): src/export.ts (fence, clipped, transcriptMarkdown,
// exportFileName), summarize's opts.full, GET /api/sessions/:id/export over HTTP (stub server), lib.js thinkingOpen /
// atBottom / exportFileName / thinkingChoice, and the app.js / index.html / app.css / i18n wiring (source checks).
// Run: bun test tests/export.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as A from "../src/agent.ts";
import { clipped, EXPORT_MAX_OUTPUT, exportFileName, fence, transcriptMarkdown } from "../src/export.ts";
import { registerSecret } from "../src/mask.ts";
import { I18N_LOCALES } from "../src/static.ts";

for (const k of Object.keys(process.env)) if (k.startsWith("PIAYN_") && k !== "PIAYN_BWRAP") delete process.env[k];

const ROOT = join(import.meta.dir, "..");
for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
require("../public/lib.js");
const UI = (globalThis as any).PiaynLib;
const LOCALES = (globalThis as any).PiaynLocales;
const tmp = realpathSync(mkdtempSync(join(tmpdir(), "piayn-export-")));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const SECRET = "export-known-secret-value-5f1c9a2e7b3d40";
registerSecret(SECRET, "export test secret");

describe("src/export.ts", () => {
  test("fence: one backtick longer than the longest run inside, at least three", () => {
    expect(fence("a\n", "sh")).toBe("```sh\na\n```");
    expect(fence("x ``` y")).toBe("````\nx ``` y\n````");
    expect(fence("`````")).toBe("``````\n`````\n``````");
  });

  test("clipped: start and end of a long text with the count left out", () => {
    expect(clipped("short")).toBe("short");
    const long = "a".repeat(EXPORT_MAX_OUTPUT) + "b".repeat(100);
    const c = clipped(long);
    expect(c.startsWith("a".repeat(EXPORT_MAX_OUTPUT / 2))).toBe(true);
    expect(c.endsWith("b".repeat(100))).toBe(true);
    expect(c).toContain("… 100 characters left out …");
  });

  test("transcriptMarkdown: users, one heading per answer, folded tool calls, notes; thinking and queued left out; masked", () => {
    const md = transcriptMarkdown({
      title: "Fix the build",
      cwd: "/work/proj",
      model: "stub/model",
      exportedAt: new Date("2026-10-19T08:30:00Z"),
      items: [
        { type: "user", text: "please fix", attachments: [{ name: "a.png", display: "shot.png" }] },
        { type: "thinking", text: "private reasoning" },
        { type: "assistant", text: "Looking." },
        { type: "tool", id: "c1", name: "bash", args: { command: "cat x" }, status: "done", output: "has ``` inside" },
        { type: "tool", id: "c2", name: "read", args: { path: "a<b>.ts" }, status: "error", output: "no such file" },
        { type: "tool", id: "c3", name: "edit", args: { path: "z.ts", edits: [] }, status: "running", output: "" },
        { type: "assistant", text: `Done, key ${SECRET}.` },
        { type: "note", code: "aborted", text: "Stopped." },
        { type: "note", code: "compaction", text: "Older messages were summarized.", summary: "the summary" },
        { type: "note", code: "reset", text: "Started a fresh context.", handoff: "carry on" },
        { type: "note", code: "goal_failed", text: "`bun test` failed (exit code 1, check 1 of 5).", output: "1 fail" },
        { type: "user", text: "", attachments: [{ name: "f.txt", display: "f.txt" }] },
        { type: "user", text: "queued one", queued: true, id: "9", mode: "followUp" },
      ],
    });
    expect(md.startsWith("# Fix the build\n\n_Exported from piayn on 2026-10-19 08:30 UTC. Folder `/work/proj`, model `stub/model`._")).toBe(true);
    expect(md).toContain("**User**\n\nplease fix\n\nAttached: `shot.png`");
    expect(md.match(/\*\*Assistant\*\*/g)?.length).toBe(1); // text, tools and text again: one heading
    expect(md).toContain("<details><summary>bash: cat x</summary>\n\n```sh\n$ cat x\n```\n\n````\nhas ``` inside\n````\n\n</details>");
    expect(md).toContain("<summary>read: a&#60;b&#62;.ts</summary>\n\nFailed:\n\n```\nno such file\n```");
    expect(md).toContain("_No result: the call did not finish._");
    expect(md).toContain("_Stopped._");
    expect(md).toContain("<details><summary>Older messages were summarized.</summary>\n\n```\nthe summary\n```\n\n</details>");
    expect(md).toContain("<details><summary>`bun test` failed (exit code 1, check 1 of 5).</summary>\n\n```\n1 fail\n```\n\n</details>");
    expect(md).toContain("---\n\n_New context._\n\ncarry on");
    expect(md).toContain("_(files only)_");
    expect(md).not.toContain("private reasoning");
    expect(md).not.toContain("queued one");
    expect(md).not.toContain(SECRET);
    expect(md.endsWith("\n")).toBe(true);
  });

  test("exportFileName: unsafe characters replaced, trimmed, capped; an ASCII form for the header; a fallback", () => {
    expect(exportFileName('a/b: "c"?', "7")).toBe("a-b- -c.md");
    expect(exportFileName("  ..  ", "7")).toBe("session-7.md");
    expect(exportFileName("빌드 고치기", "7")).toBe("빌드 고치기.md");
    expect(exportFileName("빌드 fix", "7", true)).toBe("fix.md");
    expect(exportFileName("x".repeat(200), "7")).toBe(`${"x".repeat(80)}.md`);
    // the UI's rule is the same (and treats the list's "(untitled)" as no title)
    for (const t of ['a/b: "c"?', "  ..  ", "빌드 고치기", "x".repeat(200)]) expect(UI.exportFileName(t, "7")).toBe(exportFileName(t, "7"));
    expect(UI.exportFileName("(untitled)", "3")).toBe("session-3.md");
  });
});

describe("summarize opts.full", () => {
  const entries: any[] = [];
  for (let i = 0; i < 450; i++) entries.push({ kind: "pi.user", model: [{ role: "user", content: `m${i}` }] });
  entries.push({ kind: "pi.assistant", model: [{ role: "assistant", content: [{ type: "toolCall", id: "t1", name: "bash", arguments: { command: "x" } }], stopReason: "toolUse" }] });
  entries.push({ kind: "pi.tool-result", model: [{ role: "toolResult", toolCallId: "t1", content: [{ type: "text", text: "o".repeat(9000) }], isError: false }] });
  const value = { entries, docs: { "pi.live": {}, "pi.agent": {} } };

  test("the state keeps its window and cuts; full keeps every item and the whole output", () => {
    const cut = A.summarize(value);
    expect(cut.items.length).toBe(400);
    expect(cut.items.at(-1).output.length).toBe(8000);
    const full = A.summarize(value, { full: true });
    expect(full.items.length).toBe(451);
    expect(full.items[0].text).toBe("m0");
    expect(full.items.at(-1).output.length).toBe(9000);
  });
});

describe("lib.js reading helpers", () => {
  test("thinkingOpen: live and nothing after it but queued inputs", () => {
    const th = { type: "thinking", text: "x", live: true };
    expect(UI.thinkingOpen([th], 0)).toBe(true);
    expect(UI.thinkingOpen([th, { type: "user", queued: true }], 0)).toBe(true);
    expect(UI.thinkingOpen([th, { type: "assistant", text: "a", live: true }], 0)).toBe(false);
    expect(UI.thinkingOpen([{ ...th, live: false }], 0)).toBe(false);
    expect(UI.thinkingOpen([{ type: "assistant", live: true }], 0)).toBe(false);
    expect(UI.thinkingOpen([], 0)).toBe(false);
  });
  test("atBottom: within 80 px of the end", () => {
    expect(UI.atBottom(1000, 500, 450)).toBe(true);
    expect(UI.atBottom(1000, 400, 450)).toBe(false);
  });
  test("thinkingChoice: shown unless \"0\" is stored", () => {
    expect(UI.thinkingChoice(null)).toBe(true);
    expect(UI.thinkingChoice("1")).toBe(true);
    expect(UI.thinkingChoice("junk")).toBe(true);
    expect(UI.thinkingChoice("0")).toBe(false);
  });
});

describe("UI wiring (source checks)", () => {
  const html = readFileSync(join(ROOT, "public/index.html"), "utf8");
  const app = readFileSync(join(ROOT, "public/app.js"), "utf8");
  const css = readFileSync(join(ROOT, "public/app.css"), "utf8");
  const fn = (name: string) => { const i = app.indexOf(`function ${name}(`); expect(i).toBeGreaterThan(-1); return app.slice(i, app.indexOf("\n}\n", i)); };

  test("index.html: the menu entry, the jump button in the composer area, the thinking setting", () => {
    expect(html).toContain('data-act="export"><svg class="i"><use href="#i-download"/></svg><span data-i18n="menu.export"></span>');
    for (const s of ['<symbol id="i-download"', '<symbol id="i-arrow-down"']) expect(html).toContain(s);
    const wrap = html.slice(html.indexOf('<div class="composer-wrap">'));
    expect(wrap.slice(0, 600)).toContain('<button id="jump-latest" class="jump-latest" type="button"');
    expect(html).toContain('<div id="sg-think" class="seg st-seg" role="radiogroup" aria-labelledby="sg-think-h">');
    for (const o of ["show", "hide"]) expect(html).toContain(`data-think-opt="${o}"`);
  });

  test("app.js: export, answer copy, jump to latest, foldable thinking and its setting", () => {
    expect(app).toContain('else if (b.dataset.act === "export") exportSession(s);');
    const ex = fn("exportSession");
    for (const s of ["/api/sessions/${s.id}/export", "URL.createObjectURL", "a.download = exportFileName(s.title, s.id)", "URL.revokeObjectURL", 't("export.failed"']) expect(ex).toContain(s);
    const ans = fn("fillAnswer");
    for (const s of ['el("div", "md")', "fillMarkdown(body, item.text, current)", "n.__text = item.text", '"ans-copy"', 'if (item.live) { if (bar) bar.remove(); return; }']) expect(ans).toContain(s);
    expect(app).toContain('const ok = await copyText(a.closest(".msg-assistant").__text || "");');
    const th = fn("fillThinking");
    for (const s of ["if (!n.dataset.user) n.open = !!item.open", '"thinking.live" : "thinking.label"', '"reasoning-text"']) expect(th).toContain(s);
    expect(app).toContain('const n = item.type === "tool" || item.type === "thinking" ? el("details") : el("div");');
    expect(fn("render")).toContain("thinkingOpen(state.items, i)");
    expect(fn("render")).toContain("syncJump();");
    expect(fn("syncJump")).toContain('!stick && root.dataset.view === "chat" && !!current');
    expect(app).toContain("stick = atBottom(log.scrollHeight, log.scrollTop, log.clientHeight); syncJump();");
    expect(fn("setShowThinking")).toContain('localStorage.setItem("piayn.showThinking"');
    expect(app).toContain('root.classList.toggle("hide-thinking", !showThinking);');
    expect(app).toContain('radioGroup($("sg-think"), (b) => setShowThinking(b.dataset.thinkOpt === "show"));');
  });

  test("app.css: hidden thinking, the jump button's [hidden], the answer actions", () => {
    for (const s of [".hide-thinking .reasoning{ display:none; }", ".jump-latest[hidden]{ display:none; }", ".answer-actions{", ".reasoning[open] > summary .chev{"]) expect(css).toContain(s);
  });

  test("i18n: every new key in every locale", () => {
    const keys = ["menu.export", "export.failed", "answer.copy", "thinking.label", "thinking.live", "log.jumpLatest", "log.jumpLatestShort", "settings.thinking", "settings.thinkingHint", "settings.thinkingShow", "settings.thinkingHide"];
    for (const l of I18N_LOCALES) for (const k of keys) expect(typeof LOCALES[l][k] === "string" && LOCALES[l][k] !== "").toBe(true);
    for (const l of I18N_LOCALES) expect(LOCALES[l]["export.failed"]).toContain("{error}");
  });
});

// ---- over HTTP (a stub server on a random port, temp home) ----
const freePort = () => { const l = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } }); const p = l.port; l.stop(true); return p; };
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
const STUB_SECRET = "export-http-stub-secret-0123456789abcdef";
async function startServer(home: string) {
  const port = freePort();
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...process.env, HOME: testHome, PIAYN_STUB: "1", PIAYN_STUB_SECRET: STUB_SECRET })) if (v !== undefined) e[k] = v;
  const p = Bun.spawn([process.execPath, join(ROOT, "bin/piayn.ts"), "serve", "--home", home, "--host", "127.0.0.1", "--port", String(port)], { env: e, stdout: "pipe", stderr: "pipe" });
  let out = "";
  const dec = new TextDecoder();
  const reader = (p.stdout as ReadableStream<Uint8Array>).getReader();
  const until = Date.now() + 30000;
  // one read at a time: a read left pending when the timer wins gets the next chunk, so it is awaited again,
  // never replaced (a new read() would drop that chunk: the "listening" line lost, the server alive but unseen)
  let pending: Promise<any> | undefined;
  while (!out.includes("piayn listening") && Date.now() < until) {
    const got = await Promise.race([(pending ??= reader.read()), Bun.sleep(500).then(() => null)]) as any;
    if (got === null) continue;
    pending = undefined;
    const { value, done } = got;
    if (done) break;
    if (value) out += dec.decode(value);
  }
  (async () => { try { for (;;) { const { value, done } = await (pending ?? reader.read()); pending = undefined; if (done) break; out += dec.decode(value); } } catch {} })();
  if (!out.includes("piayn listening")) { p.kill("SIGKILL"); await p.exited; throw new Error(`server did not start: ${out.slice(-600)}`); }
  return { base: `http://127.0.0.1:${port}`, stop: async () => { p.kill("SIGTERM"); await p.exited; } };
}

describe("GET /api/sessions/:id/export", () => {
  const P = join(tmp, "proj");
  mkdirSync(P, { recursive: true });
  let srv: Awaited<ReturnType<typeof startServer>>;
  let base = "", sid = "";
  const post = (path: string, body: unknown) => fetch(`${base}${path}`, { method: "POST", headers: { origin: base, "content-type": "application/json" }, body: JSON.stringify(body) });
  const idle = async () => {
    for (let i = 0; i < 200; i++) {
      const st: any = await (await fetch(`${base}/api/sessions/${sid}/state`)).json();
      if (!st.busy && !(st.items ?? []).some((x: any) => x.queued)) return st;
      await Bun.sleep(50);
    }
    throw new Error("session did not settle");
  };
  afterAll(async () => { await srv?.stop(); });

  test("a session with a tool call, thinking and a secret exports as masked Markdown", async () => {
    srv = await startServer(join(tmp, "home"));
    base = srv.base;
    const p: any = await (await post("/api/projects", { path: P })).json();
    sid = (await (await post("/api/sessions", { projectId: p.id })).json() as any).id;
    for (const text of ["STUB_BASH:echo export-ok", "STUB_THINK_PLAIN", "STUB_SECRET"]) {
      expect((await post(`/api/sessions/${sid}/messages`, { text })).status).toBe(202);
      await idle();
    }
    const r = await fetch(`${base}/api/sessions/${sid}/export`);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(r.headers.get("cache-control")).toBe("private, no-store");
    expect(r.headers.get("content-disposition")).toMatch(/^attachment; filename="[\x20-\x7e]+\.md"; filename\*=UTF-8''.+\.md$/);
    const md = await r.text();
    expect(md.startsWith("# STUB_BASH:echo export-ok\n")).toBe(true); // the first message's title
    expect(md).toContain(`Folder \`${P}\``);
    expect(md).toContain("**User**\n\nSTUB_BASH:echo export-ok");
    expect(md).toContain("$ echo export-ok");
    expect(md).toContain("export-ok\n```");
    expect(md).toContain("STUB_THINK_PLAIN");
    expect(md).not.toContain("planning the next step"); // thinking left out
    expect(md).not.toContain(STUB_SECRET);
  });

  test("a cross-site request is refused; an unknown session is 404; POST is not an export", async () => {
    expect((await fetch(`${base}/api/sessions/${sid}/export`, { headers: { "sec-fetch-site": "cross-site" } })).status).toBe(403);
    expect((await fetch(`${base}/api/sessions/${sid}/export`, { headers: { "sec-fetch-site": "same-origin" } })).status).toBe(200);
    expect((await fetch(`${base}/api/sessions/999999/export`)).status).toBe(404);
    expect((await post(`/api/sessions/${sid}/export`, {})).status).not.toBe(200);
  });

  test("after a compaction and a reset the export still holds the earlier messages, with both as inline notes", async () => {
    for (const text of [`STUB_BIG:${"lorem ipsum ".repeat(8000)}`, `STUB_BIG:${"dolor sit amet ".repeat(7000)}`, "short one"]) {
      expect((await post(`/api/sessions/${sid}/messages`, { text })).status).toBe(202);
      await idle();
    }
    const r = await post(`/api/sessions/${sid}/compact`, {});
    expect(["done", "started"]).toContain((await r.json() as any).outcome);
    let st: any = await idle();
    for (let i = 0; i < 100 && st.compacting; i++) { await Bun.sleep(50); st = await idle(); }
    expect(st.items.some((i: any) => i.code === "compaction")).toBe(true);
    // the compacted view no longer starts with the first message
    expect(st.items.some((i: any) => i.type === "user" && i.text === "STUB_BASH:echo export-ok")).toBe(false);
    let md = await (await fetch(`${base}/api/sessions/${sid}/export`)).text();
    expect(md).toContain("**User**\n\nSTUB_BASH:echo export-ok");
    expect(md).toContain("lorem ipsum lorem ipsum");
    expect(md).toContain("<details><summary>");
    expect(md.indexOf("STUB_BASH:echo export-ok")).toBeLessThan(md.indexOf("short one"));
    await post(`/api/sessions/${sid}/messages`, { text: "remember walrus" });
    await idle();
    expect((await post(`/api/sessions/${sid}/reset`, { handoff: "carry on" })).status).toBe(200);
    await idle();
    md = await (await fetch(`${base}/api/sessions/${sid}/export`)).text();
    expect(md).toContain("**User**\n\nSTUB_BASH:echo export-ok");
    expect(md).toContain("remember walrus");
    expect(md).toContain("_New context._\n\ncarry on");
    expect(md.indexOf("remember walrus")).toBeLessThan(md.indexOf("_New context._"));
  }, 90000);
});
