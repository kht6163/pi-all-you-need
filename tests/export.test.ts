// Markdown export and the reading conveniences (Stage 2.2f): src/export.ts (fence, clipped, transcriptMarkdown,
// exportFileName), summarize's opts.full, GET /api/sessions/:id/export over HTTP (stub server), lib.js thinkingOpen /
// atBottom / exportFileName / thinkingChoice, and the app.js / index.html / app.css / i18n wiring (source checks).
// Run: bun test tests/export.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import * as A from "../src/agent.ts";
import { attachmentDisposition, clipped, EXPORT_MAX_OUTPUT, exportFileName, fence, rfc5987, transcriptMarkdown } from "../src/export.ts";
import { registerSecret } from "../src/mask.ts";
import { I18N_LOCALES } from "../src/static.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { startServer } from "./helpers/server.ts";
import { appSource, cssSource, fnBody, hookFns, htmlSource, loadLib, menuEntry } from "./helpers/source.ts";

cleanEnv();

const ROOT = join(import.meta.dir, "..");
for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const UI = loadLib();
const LOCALES = (globalThis as any).PiaynLocales;
const tmp = tmpHome("piayn-export-");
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

  test("transcriptMarkdown: a parent agent's message in a subagent (Stage 4.7n) is its own section, not the user's", () => {
    const md = transcriptMarkdown({ title: "t", cwd: "/w", exportedAt: new Date(0), items: [{ type: "subagent-message", fromId: "4", text: "check a.txt" }] } as any);
    expect(md).toContain("**Message from the parent session** _(session 4)_\n\n```\ncheck a.txt\n```");
    expect(md).not.toContain("**You**");
  });

  test("(Stage 5.0p, D269) Content-Disposition: filename* as RFC 5987 (' ( ) * too), an ASCII fallback without quote or backslash", () => {
    expect(rfc5987("it's (1)*.md")).toBe("it%27s%20%281%29%2A.md");
    expect(rfc5987(`résumé #1 "draft".zip`)).toBe("r%C3%A9sum%C3%A9%20%231%20%22draft%22.zip");
    expect(attachmentDisposition(`résumé #1 "draft".zip`)).toBe(`attachment; filename="r_sum_ #1 _draft_.zip"; filename*=UTF-8''r%C3%A9sum%C3%A9%20%231%20%22draft%22.zip`);
    expect(attachmentDisposition("빌드.md", "fix.md")).toBe(`attachment; filename="fix.md"; filename*=UTF-8''%EB%B9%8C%EB%93%9C.md`);
    expect(attachmentDisposition("한", "")).toBe(`attachment; filename="download"; filename*=UTF-8''%ED%95%9C`);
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
  const html = htmlSource();
  const app = appSource();
  const css = cssSource();

  test("index.html: the menu entry, the jump button in the composer area, the thinking setting", () => {
    expect(menuEntry(app, "sessionMenu", "export")).toBe('(menu) => menu.item({ act: "export", icon: "download", label: "menu.export", run: (s) => exportSession(s) })'); // (Stage 3.0o)
    for (const s of ['<symbol id="i-download"', '<symbol id="i-arrow-down"']) expect(html).toContain(s);
    const wrap = html.slice(html.indexOf('<div class="composer-wrap">'));
    expect(wrap.slice(0, 600)).toContain('<button id="jump-latest" class="jump-latest" type="button"');
    expect(html).toContain('<div id="sg-think" class="seg st-seg" role="radiogroup" aria-labelledby="sg-think-h">');
    for (const o of ["show", "hide"]) expect(html).toContain(`data-think-opt="${o}"`);
  });

  test("app.js: export, answer copy, jump to latest, foldable thinking and its setting", () => {
    const ex = fnBody(app, "exportSession");
    for (const s of ["/api/sessions/${s.id}/export", "URL.createObjectURL", "a.download = exportFileName(s.title, s.id)", "URL.revokeObjectURL", 't("export.failed"']) expect(ex).toContain(s);
    const ans = fnBody(app, "fillAnswer");
    for (const s of ['el("div", "md")', "fillMarkdown(body, item.text, current)", "n.__text = item.text", '"ans-copy"', 'if (item.live) { if (bar) bar.remove(); return; }']) expect(ans).toContain(s);
    expect(app).toContain('const ok = await copyText(a.closest(".msg-assistant").__text || "");');
    const th = fnBody(app, "fillThinking");
    for (const s of ["if (!n.dataset.user) n.open = thinkingShown(item.open, foldActivity)", '"thinking.live" : "thinking.label"', '"reasoning-text"']) expect(th).toContain(s);
    expect(app).toContain('\nApp.itemType("thinking", { make: makeFoldCard, fill: fillThinking });\n'); // a <details> like a tool card (Stage 3.0n)
    expect(fnBody(app, "render")).toContain("thinkingOpen(state.items, i)");
    expect(hookFns(app, "state")).toContain("syncJump");
    expect(fnBody(app, "syncJump")).toContain('!stick && root.dataset.view === "chat" && !!current');
    expect(app).toContain("stick = atBottom(log.scrollHeight, log.scrollTop, log.clientHeight); syncJump();");
    expect(fnBody(app, "setShowThinking")).toContain('localStorage.setItem("piayn.showThinking"');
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
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
const STUB_SECRET = "export-http-stub-secret-0123456789abcdef";
const SERVER_ENV = { HOME: testHome, PIAYN_STUB_SECRET: STUB_SECRET };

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
    srv = await startServer({ home: join(tmp, "home"), env: SERVER_ENV });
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
  }, 30_000); // (a server start and three sandboxed runs: over 5 s under a parallel full run)

  test("a cross-site request is refused; an unknown session is 404; POST is not an export", async () => {
    expect((await fetch(`${base}/api/sessions/${sid}/export`, { headers: { "sec-fetch-site": "cross-site" } })).status).toBe(403);
    expect((await fetch(`${base}/api/sessions/${sid}/export`, { headers: { "sec-fetch-site": "same-origin" } })).status).toBe(200);
    expect((await fetch(`${base}/api/sessions/999999/export`)).status).toBe(404);
    expect((await post(`/api/sessions/${sid}/export`, {})).status).not.toBe(200);
    // (Stage 5.0p, D269) a title with ' ( ) *: filename* encodes them (encodeURIComponent alone left them)
    const was = (await (await fetch(`${base}/api/sessions/${sid}/state`)).json() as any).title;
    expect((await post(`/api/sessions/${sid}/rename`, { title: "it's (draft)*" })).status).toBe(200);
    const cd = (await fetch(`${base}/api/sessions/${sid}/export`)).headers.get("content-disposition");
    expect(cd).toBe(`attachment; filename="it's (draft).md"; filename*=UTF-8''it%27s%20%28draft%29.md`);
    if (typeof was === "string" && was) await post(`/api/sessions/${sid}/rename`, { title: was });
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
