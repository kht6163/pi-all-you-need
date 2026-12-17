// The design tool (Stage 4.0e, D189; src/design/tool.ts, check.ts, mounts.ts): installed in every session while the
// switch "design" is on (not while it is off), with a fixed description (two sessions and a fork keep the same system
// prompt); it runs only in a session where design mode was opened (/skill:design sets meta.design, as POST /design/open
// does), elsewhere it refuses before anything is written (NOT_OPENED). save: a new version of the HTML design on the
// server, checked right away by the design check (phone and desktop: a page that throws, fetches outside or is too
// wide fails with each item — Stage 10.5h, D521: measured in a piayn tab, so here, with no tab on the session's stream,
// "Not checked"; the measuring is tests/design-check.test.ts's and the e2e's); the same page again is not saved again; check: a saved version again; the card's item.design. Plan mode:
// save blocked, check allowed. The routes: POST <did>/check, GET v/<n>/check and its screenshots, open {design}.
// The built-in /skill:design is listed while the switch is on. Stub server; no piayn tab, so every check is skipped.
// Run: bun test tests/design-tool.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { NOT_OPENED } from "../src/design/tool.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, newSession, runTools, stubTools, waitReply } from "./helpers/http.ts";
import { startServer, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-design-tool-");
const P = join(tmp, "proj"), HOME = join(tmp, "home");
const GOOD = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Plans</title><style>body{margin:0;font:16px sans-serif;color:#111;background:#fff}</style></head><body><h1 data-pid="hero-title">Plans</h1><p data-pid="hero-text">Pick one.</p></body></html>`;
const BAD = `<!doctype html><html><head><title>Bad</title><style>body{margin:0}.wide{width:900px;height:20px;background:#eee}</style></head><body><h1 data-pid="t">Bad</h1><div class="wide" data-pid="wide">wide</div><img src="https://example.com/x.png" alt=""><script>fetch("https://example.com/").catch(()=>{});throw new Error("boom")</script></body></html>`;

describe("the design tool over HTTP", () => {
  let s: Srv, c: ReturnType<typeof client>, pid = "", sid = "";
  // (Stage 7.9e) a second server (no piayn tab: every check skipped at once, Stage 10.5h), same project
  // folder, design on and its session opened: the steps that assert no check's outcome (plan mode's check, the design
  // system's save, a save from a file) run there
  let s2: Srv, c2: ReturnType<typeof client>, sid2 = "";
  const HOME2 = join(tmp, "home-2");
  const folderOf = (id: string, home = HOME) => join(home, "data", "design", id);
  const call2 = async (args: unknown) => (await runTools(c2, sid2, `STUB_TOOL:design ${JSON.stringify(args)}`, 120_000))[0];
  const ext = (on: boolean | null) => c.post("/api/extensions", { id: "design", on });
  const tools = async (id: string) => { await c.post(`/api/sessions/${id}/messages`, { text: "STUB_TOOLS" }); return stubTools((await waitReply(c, id, "tools=")).text).names; };
  const ask = async (id: string, text: string, want: string) => { await c.post(`/api/sessions/${id}/messages`, { text }); return (await waitReply(c, id, want)).text; };
  const call = async (id: string, args: unknown, skill = false) => (await runTools(c, id, `${skill ? "/skill:design " : ""}STUB_TOOL:design ${JSON.stringify(args)}`, 120_000))[0];
  beforeAll(async () => {
    mkdirSync(join(P, "pages"), { recursive: true });
    writeFileSync(join(P, "pages", "good.html"), GOOD);
    [s, s2] = await Promise.all([
      startServer({ home: HOME, env: { HOME: join(tmp, "fake-home") } }),
      startServer({ home: HOME2, env: { HOME: join(tmp, "fake-home2") } }),
    ]);
    c = client(s.base);
    c2 = client(s2.base);
    const p = await c.post("/api/projects", { path: P });
    pid = p.j.project?.id ?? p.j.id;
    sid = await newSession(c, { projectId: pid });
    const p2 = await c2.post("/api/projects", { path: P });
    sid2 = await newSession(c2, { projectId: p2.j.project?.id ?? p2.j.id });
    expect((await c2.post("/api/extensions", { id: "design", on: true })).status).toBe(200);
    expect((await c2.post(`/api/sessions/${sid2}/design/open`, {})).status).toBe(200);
    const v1 = await call2({ action: "save", name: "plans", html: GOOD });
    expect([v1.status, v1.design?.check?.status]).toEqual(["done", "skipped"]);
  }, 60_000);
  afterAll(async () => { await Promise.all([s?.stop(), s2?.stop()]); });

  test("offered while the switch is on, in every session, with the same system prompt; /skill:design listed only then", async () => {
    expect(await tools(sid)).not.toContain("design");
    const names = (await c.get(`/api/sessions/${sid}/commands`)).j.commands.map((x: any) => x.name);
    expect(names).not.toContain("skill:design");
    expect((await ext(true)).status).toBe(200);
    const other = await newSession(c, { projectId: pid });
    expect(await tools(sid)).toContain("design");
    expect(await tools(other)).toContain("design");
    const cmd = (await c.get(`/api/sessions/${sid}/commands`)).j.commands.find((x: any) => x.name === "skill:design");
    expect(cmd).toEqual({ name: "skill:design", kind: "skill", description: expect.stringContaining("design canvas"), source: "builtin", mode: "manual" });
    // the skill is by command only: not in the system prompt's list, and the prompt is the same for both sessions
    expect(await ask(sid, "STUB_SECTION:skills", "skills=")).not.toContain("design canvas");
    const h = await ask(sid, "STUB_SYSTEM", "system=");
    expect(await ask(other, "STUB_SYSTEM", "system=")).toBe(h);
    // a fork (Resend) too
    const st = (await c.get(`/api/sessions/${sid}/state`)).j;
    const entryId = [...st.items].reverse().find((x: any) => x.type === "user" && x.text === "STUB_SYSTEM").entryId;
    const f = await c.post(`/api/sessions/${sid}/resend`, { entryId });
    expect(f.status).toBe(201);
    expect((await waitReply(c, String(f.j.id), "system=")).text).toBe(h);
  }, 60000);

  test("refused before anything is written in a session where design mode was not opened; /skill:design opens it", async () => {
    const r = await call(sid, { action: "save", name: "plans", html: GOOD });
    expect([r.status, r.output, r.design]).toEqual(["error", NOT_OPENED, undefined]);
    expect(existsSync(folderOf(sid))).toBe(false);
    const [t] = await runTools(c, sid, `/skill:design STUB_TOOL:design ${JSON.stringify({ action: "save", name: "plans", title: "Plans", html: GOOD })}`, 120_000);
    expect(t.status).toBe("done");
    expect(t.output).toStartWith(`Saved design "plans" v1 (`);
    expect(t.output).toContain("Not checked: no piayn tab has this session open");
    expect(t.design).toEqual({ action: "save", design: "h-plans", name: "plans", version: 1, added: true, check: { status: "skipped", errors: 0, blocked: 0, overflow: 0 } });
    expect(t.images ?? 0).toBe(0); // (no screenshots since Stage 10.5h)
    expect(readFileSync(join(folderOf(sid), "html", "plans", "v1.html"), "utf8")).toBe(GOOD);
    const l = (await c.get(`/api/sessions/${sid}/design`)).j;
    expect([l.designs[0].id, l.designs[0].title, l.designs[0].versions[0].origin, l.designs[0].versions[0].check?.status]).toEqual(["h-plans", "Plans", "pi", "skipped"]);
    expect(existsSync(join(folderOf(sid), "work", "run"))).toBe(false); // (the run folder is emptied)
    // the design skill's references read at its mount (Stage 6.3h, moved from tests/host-launch.test.ts in Stage 7.8e)
    const [ref] = await runTools(c, sid, `STUB_TOOL:read ${JSON.stringify({ path: "/run/piayn/design-skill/references/design-system.md" })}`);
    expect([ref.status, String(ref.output).length > 100]).toEqual(["done", true]);
    // another session has not opened it
    const other = await newSession(c, { projectId: pid });
    expect((await call(other, { action: "check", name: "plans" })).output).toBe(NOT_OPENED);
    // (Stage 12.7b, D659) /skill:design in the middle of a message opens it too
    expect((await ask(other, "sketch it /skill:design", "sketch it /skill:design")).startsWith("stub reply:")).toBe(true);
    expect((await call(other, { action: "check", name: "plans" })).output).toStartWith(`Not run: no design "plans" in this session`);
  }, 200000);

  test("the same page again is not saved again; check: a version again; htmlPath; a bad page's outside addresses; no screenshot route (Stage 10.5h)", async () => {
    const same = await call(sid, { action: "save", name: "plans", html: GOOD });
    expect([same.status, same.output.split("\n")[0], same.design?.added]).toEqual(["done", `The page is the same as v1 of design "plans": not saved again.`, false]);
    const again = await call(sid, { action: "check", name: "plans", version: 1, viewports: ["tablet"] });
    expect([again.status, again.output.split("\n")[0], again.design?.action]).toEqual(["done", `Design "plans" v1:`, "check"]);
    const fromFile = await call2({ action: "save", name: "from-file", htmlPath: "pages/good.html" }); // (what is asserted is the file read)
    expect([fromFile.status, fromFile.design?.version]).toEqual(["done", 1]);
    expect(readFileSync(join(folderOf(sid2, HOME2), "html", "from-file", "v1.html"), "utf8")).toBe(GOOD);
    const bad = await call(sid, { action: "save", name: "plans", html: BAD });
    expect([bad.status, bad.design?.version, bad.design?.added]).toEqual(["done", 2, true]);
    expect(bad.output).toContain("Outside addresses: 1 blocked in the canvas (https://example.com/x.png).");
    expect((await fetch(`${s.base}/api/sessions/${sid}/design/h-plans/v/9/check`)).status).toBe(404);
    expect((await fetch(`${s.base}/api/sessions/${sid}/design/h-plans/v/2/check/100x100`)).status).toBe(404);
    expect((await fetch(`${s.base}/api/sessions/${sid}/design/h-plans/v/2/check/390x844`)).status).toBe(404);
  }, 300000);

  test("bad arguments: refused before anything is written", async () => {
    for (const [args, want] of [
      [{ action: "save", name: "../up", html: GOOD }, "Not run: name is lower-case"],
      [{ action: "save", name: "x" }, "Not run: save needs html"],
      [{ action: "save", name: "x", html: GOOD, htmlPath: "a.html" }, "Not run: pass html or htmlPath, not both."],
      [{ action: "save", name: "x", htmlPath: "--x" }, "Not run: htmlPath is a path"],
      [{ action: "check", name: "nothere" }, `Not run: no design "nothere" in this session`],
      [{ action: "check", name: "plans", version: 0 }, "Not run: version is a version number"],
    ] as const) {
      const r = await call(sid, args);
      expect([r.status, String(r.output).slice(0, want.length)]).toEqual(["error", want]);
    }
    expect(existsSync(join(folderOf(sid), "html", "x"))).toBe(false);
  }, 120000);

  test("plan mode: save is blocked, check runs", async () => {
    // (Stage 7.9e: on the second server: the check's outcome is not this test's)
    expect((await c2.post(`/api/sessions/${sid2}/plan`, { on: true })).status).toBe(200);
    const blocked = await call2({ action: "save", name: "planned", html: GOOD });
    expect([blocked.status, String(blocked.output)]).toEqual(["error", expect.stringContaining("Plan mode is on: The design tool can change things")]);
    expect(existsSync(join(folderOf(sid2, HOME2), "html", "planned"))).toBe(false);
    const checked = await call2({ action: "check", name: "plans", version: 1 });
    expect([checked.status, checked.design?.action, checked.design?.check?.status]).toEqual(["done", "check", "skipped"]);
    expect((await c2.post(`/api/sessions/${sid2}/plan`, { on: false })).status).toBe(200);
  }, 120000);

  test("the design system (Stage 4.2b, D200): action system reads .pi/design/ of the session's folder; a page linking ds/tokens.css gets its CSS when saved", async () => {
    // (Stage 7.9e: on the second server, the same project folder: the save's check is not this test's)
    const call = (_: string, args: unknown) => call2(args), sid = sid2, c = c2, folderOf = (id: string) => join(HOME2, "data", "design", id);
    const none = await call(sid, { action: "system" });
    expect([none.status, String(none.output)]).toEqual(["done", expect.stringContaining("No design system: .pi/design/tokens.json is not in this session's folder.")]);
    const linked = GOOD.replace("<style>", '<link rel="stylesheet" href="ds/tokens.css"><style>').replace("color:#111", "color:var(--color-text)");
    const refused = await call(sid, { action: "save", name: "themed", html: linked });
    expect([refused.status, String(refused.output)]).toEqual(["error", expect.stringContaining("links ds/tokens.css, but .pi/design/tokens.json is not")]);
    mkdirSync(join(P, ".pi", "design"), { recursive: true });
    writeFileSync(join(P, ".pi", "design", "tokens.json"), JSON.stringify({ color: { $type: "color", text: { $value: "#111111" }, bg: { $value: "url(x)" } } }));
    writeFileSync(join(P, ".pi", "design", "tokens.dark.json"), JSON.stringify({ color: { text: { $value: "#eeeeee" } } }));
    const sys = await call(sid, { action: "system" });
    expect(String(sys.output)).toStartWith("Design system (.pi/design/): 1 tokens; modes: default, dark.");
    expect(String(sys.output)).toContain("- tokens.json color.bg: a color is");
    expect(String(sys.output)).toContain("- --color-text (color) #111111 [dark: #eeeeee]");
    const saved = await call(sid, { action: "save", name: "themed", html: linked });
    expect([saved.status, String(saved.output).split("\n")[0]]).toEqual(["done", expect.stringContaining("ds/tokens.css: the design system's 1 tokens put in (1 errors in the system: call action system).")]);
    const html = readFileSync(join(folderOf(sid), "html", "themed", "v1.html"), "utf8");
    expect(html).toContain('<style data-ds="tokens">\n/* piayn design system: .pi/design/ (generated) */\n\n:root {\n  --color-text: #111111;\n}\n\n[data-theme="dark"] {\n  --color-text: #eeeeee;\n}');
    expect(html).not.toContain("ds/tokens.css");
    // plan mode: system runs (it changes nothing)
    expect((await c.post(`/api/sessions/${sid}/plan`, { on: true })).status).toBe(200);
    expect((await call(sid, { action: "system" })).status).toBe("done");
    expect((await c.post(`/api/sessions/${sid}/plan`, { on: false })).status).toBe(200);
  }, 120000);

  test("action scan (Stage 4.4a, D207): a draft from the project's stylesheets through the session's env, nothing written; plan mode allows it", async () => {
    // (the folder: pages/good.html with its <style>, the system of the steps above, and a stylesheet with a dark mode)
    mkdirSync(join(P, "src"), { recursive: true });
    mkdirSync(join(P, "node_modules", "x"), { recursive: true });
    writeFileSync(join(P, "src", "app.css"), ":root {\n  --color-surface: #fafafa;\n  --space-2: 8px;\n}\n[data-theme=dark] { --color-surface: #101010; }\n");
    writeFileSync(join(P, "node_modules", "x", "a.css"), ":root { --vendor: #123456; }");
    const before = readFileSync(join(P, ".pi", "design", "tokens.json"), "utf8");
    expect((await c.post(`/api/sessions/${sid}/plan`, { on: true })).status).toBe(200);
    const r = await call(sid, { action: "scan" });
    expect((await c.post(`/api/sessions/${sid}/plan`, { on: false })).status).toBe(200);
    const text = String(r.output);
    expect(r.status).toBe("done");
    expect(text).toContain("Read: 2 files (1 .css, 1 .html), ");
    expect(text).toContain("Note: .pi/design/tokens.json already exists");
    expect(text).toContain('    "surface": {"$type":"color","$value":"#fafafa"},');
    expect(text).toContain('.pi/design/tokens.dark.json:\n```json\n{\n  "color": {\n    "surface": {"$value":"#101010"}\n  }\n}\n```');
    expect(text).not.toContain("vendor");
    // nothing written into the project
    expect([readFileSync(join(P, ".pi", "design", "tokens.json"), "utf8"), existsSync(join(P, ".pi", "design", "tokens.dark.json")) && readFileSync(join(P, ".pi", "design", "tokens.dark.json"), "utf8")])
      .toEqual([before, JSON.stringify({ color: { text: { $value: "#eeeeee" } } })]);
  }, 120000);

  test("routes: POST <did>/check (off: 409), open {design} marks the session and answers the newest version", async () => {
    const r = await c.post(`/api/sessions/${sid}/design/h-plans/check`, { version: 1, viewports: ["phone"] });
    expect([r.status, r.j.version, r.j.check.status]).toEqual([200, 1, "skipped"]);
    expect((await c.post(`/api/sessions/${sid}/design/h-plans/check`, { version: 7 })).status).toBe(404);
    expect((await c.post(`/api/sessions/${sid}/design/h-plans/check`, { viewports: ["watch"] })).status).toBe(400);
    expect((await c.post(`/api/sessions/${sid}/design/a-plans/check`, {})).status).toBe(404); // (an Archify diagram: not this route)
    const other = await newSession(c, { projectId: pid });
    expect((await c.post(`/api/sessions/${other}/design/open`, { design: "h-plans" })).j.code).toBe("no_such_design");
    expect((await c.post(`/api/sessions/${sid}/design/open`, { design: "h-plans" })).j).toEqual({ design: "h-plans", version: 2 });
    expect((await c.post(`/api/sessions/${sid}/design/open`, { design: "x", path: "a.html" })).j.code).toBe("bad_design");
    // open marked the other session: its tool runs now (nothing of its own to check)
    await c.post(`/api/sessions/${other}/design/open`, {});
    expect((await call(other, { action: "check", name: "plans" })).output).toStartWith(`Not run: no design "plans" in this session`);
    expect((await ext(false)).status).toBe(200);
    expect((await c.post(`/api/sessions/${sid}/design/h-plans/check`, {})).j.code).toBe("design_off");
    expect(await tools(sid)).not.toContain("design");
  }, 120000);
});
