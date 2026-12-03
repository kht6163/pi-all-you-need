// Settings > MCP in the UI (Stage 3.7h, D142; docs/mcp-design.md §6, §7.3): lib.d/mcp.js (the tab between extensions and
// memory, every MCP error code with a text, the pure helpers: mcpView's whitelist, mcpStatus's order, mcpMerge on rev /
// boot, the approve dialog's rows for every leaf of the spec, the ack dialog, an edit's body by the three secret rules
// and whether it needs a new approval, the paste's secret move), the texts in every language (plurals too), index.html
// (the tab, its panel, the server icon), the registrations of app.d/mcp.js (relocalize 287, headMenu 27, SSE mcp 77 /
// extensions 87 / open 97 on both streams, the listbox overlay on the spares), and app.d/mcp.js itself run on a fake DOM:
// no secret value in what it draws, a server's text stays text (stderr's <img onerror> is not an element), a tool's
// description clipped at 300, loadMcp sends nothing while a draft or a change is open, the stream-open handler sends
// nothing while the tab is hidden, an event of the same revision updates states with no request, and the approve flow
// opens the dialog again on a stale hash. Stage 3.7i: a session's MCP tool card (toolCard 57: the server icon, the server's
// own tool name, the badge "MCP · <server> · host" / "MCP · <server>" from item.mcp only — mcpToolBadge), an install that
// ended loads the list again (mcpMerge), docker has no "check for updates". Stage 3.7m: a closed row (its connection
// closed while it ran; GET and event: mcp) reads "reconnects on next use", a docker image no registry served says it must
// be pullable from a registry (mcp_install_failed {pull}). Browser-less; tests/e2e.d/mcp.ts adds,
// approves, edits and deletes a server in a real page, tests a running one, calls its tool and installs a pinned package.
// Stage 3.7s: the fake DOM runs app.js's own uiSeg / uiCheck / uiInput (the shared form controls, moved from this fragment)
// with the fragment; a change in flight (mcpBusy) disables every control they draw.
// Run: bun test tests/ui-mcp.test.ts
import { describe, expect, test } from "bun:test";
import { MCP_ERRORS, MCP_LIMIT_RANGES } from "../src/mcp/types.ts";
import { NPM_EXACT, PEP440_EXACT } from "../src/mcp/config.ts";
import { fragmentFiles, I18N_LOCALES } from "../src/static.ts";
import { FakeEl, FakeNode, fakeDoc, ser } from "./helpers/fakedom.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { appSource, between, cssSource, extSwitchSource, fnBody, hookFns, htmlSource, libSource, loadLib, menuEntry, missingFrom, overlayRegs, publicSource, sseRegs, uiHelperSource, withLocale } from "./helpers/source.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const I18N = (globalThis as any).PiaynI18n;
const UI = loadLib();
const SECRET = "SENTINELsecret-37h-" + "q".repeat(20);
const HASH = "ab12cd34ef56" + "0".repeat(52);
const ID = "mabcdefghij", PID = "pabcdefghij";

/** A McpView as the server sends it (src/features/mcp.ts view), with overrides. */
const view = (o: Record<string, any> = {}) => ({
  id: ID, name: "e2e", scope: "global", projectId: null, projectName: null, transport: "stdio", enabled: false,
  launch: { kind: "command", display: "/opt/fake-mcp.ts --name e2e", package: null, version: null, image: null, args: ["--name", "e2e"], cwd: "neutral", flags: [] },
  secrets: { env: [{ name: "API_TOKEN", set: true, short: false }], headers: [] }, env: [{ name: "DEBUG", value: "1" }], passEnv: [],
  opts: { allowInstallScripts: false, allowBuild: false, allowRepoHooks: false, reachesHome: false }, warnings: ["shared_global"],
  approval: { state: "needed", hash12: HASH.slice(0, 12) }, status: { config: "needs_approval" },
  install: { state: "none", version: null, digest12: null, at: null, error: null, check: null }, projectsOff: [], instances: [],
  tools: { list: [], at: null }, unattended: false, instructions: true, maskPatterns: true, limits: { startSec: 30, callSec: 120, callMaxMin: 30, idleMin: 10, outputKiB: 64 }, rev: 3,
  ...o,
});
const list = (servers: any[], o: Record<string, any> = {}) => UI.mcpView({ enabled: true, auth: "off", rev: 5, boot: "b1", runtimes: {}, servers, ...o });

describe("lib.d/mcp.js: the tab, the error codes, the texts", () => {
  test("the tab sits between extensions and memory, before general, and opens by its URL", () => {
    expect(missingFrom(UI.SETTINGS_TABS, ["extensions", "mcp", "memory", "general"])).toEqual([]);
    expect(UI.settingsRoute("settings/mcp")).toBe("mcp");
  });

  test("every MCP_ERRORS code (but the server's too_large) has a text of its own in every language, params kept", () => {
    const codes = Object.keys(MCP_ERRORS).filter((c) => c !== "too_large").sort();
    expect([...UI.MCP_ERROR_CODES].sort()).toEqual(codes);
    for (const l of I18N_LOCALES) withLocale(l, () => {
      for (const c of [...codes, "secret_in_args", "client_install_line"]) {
        const text = UI.requestErrorText(c, "server words", { name: "X_NAME", names: ["A", "B"], max: 7, index: 2, field: "f", min: 1, status: 503, retryInSec: 9, runtime: "node", what: "w", project: "P1", reason: "ssh_off" });
        expect([l, c, text === "server words" || text.startsWith("err.")]).toEqual([l, c, false]);
        for (const p of (MCP_ERRORS as any)[c]?.params ?? []) if (p !== "signal" && p !== "code") expect([l, c, p, /\{\w+\}/.test(text)]).toEqual([l, c, p, false]);
      }
    });
    // the server's too_large keeps the message text it had (registering it would change every other request's)
    withLocale("en", () => expect(UI.requestErrorText("too_large", "x")).toBe(I18N.t("send.err.message_too_large")));
  });

  test("plurals in every language: tools, changed tools, the parse, the add", () => {
    for (const l of I18N_LOCALES) withLocale(l, () => {
      for (const k of ["mcp.tools", "mcp.toolsChanged", "mcp.parsedN", "mcp.resultN", "mcp.addedN", "mcp.parsedBlocked", "mcp.addedNOff", "mcp.rt.changed"]) {
        expect([l, k, I18N.t(k, { count: 1 }).includes("1"), I18N.t(k, { count: 21 }).includes("21")]).toEqual([l, k, true, true]);
      }
    });
    withLocale("en", () => expect([I18N.t("mcp.tools", { count: 1 }), I18N.t("mcp.tools", { count: 2 })]).toEqual(["1 tool", "2 tools"]));
    withLocale("ko", () => expect(I18N.t("mcp.tools", { count: 21 })).toBe("도구 21개"));
  });
});

describe("lib.d/mcp.js: pure helpers", () => {
  test("mcpView: only known fields — a value, secret, token or URL the server should never send is dropped; malformed servers out", () => {
    const leak = { value: SECRET, secret: SECRET, token: SECRET, url: `https://x/${SECRET}` };
    const v = list([
      view({ ...leak, secrets: { env: [{ name: "API_TOKEN", set: true, short: false, ...leak }], headers: [{ name: "X-Key", set: false, short: false, value: SECRET }], bearer: { name: "bearer", set: true, short: true, value: SECRET } },
        http: { origin: "https://h", net: "public", cleartext: false, auth: "bearer", url: `https://h/${SECRET}` }, launch: { ...view().launch, url: SECRET }, tools: { list: [{ name: "echo", description: "d", token: SECRET }], at: 1 } }),
      { id: "bad", name: "x" }, null, { id: ID },
    ], { ...leak });
    expect(JSON.stringify(v)).not.toContain(SECRET);
    expect(v.servers.length).toBe(1);
    expect(v.servers[0].secrets).toEqual({ env: [{ name: "API_TOKEN", set: true, short: false }], headers: [{ name: "X-Key", set: false, short: false }], bearer: { name: "bearer", set: true, short: true } });
    expect(v.servers[0].env).toEqual([{ name: "DEBUG", value: "1" }]); // plain values stay (they are in mcp.json and the hash)
    for (const b of [null, {}, { servers: "x" }]) expect(UI.mcpView(b)).toMatchObject({ enabled: false, servers: [], configChanged: null });
    expect(UI.mcpView({ configChanged: { at: 7 }, fileProblem: "newer", unsafe: { project: "p", what: "home" } })).toMatchObject({ configChanged: { at: 7 }, fileProblem: "newer" });
    expect("unsafe" in UI.mcpView({ unsafe: { project: "p", what: "home" } })).toBe(false); // (Stage 6.6q: no server sends it since 6.5k)
  });

  test("mcpStatus: design §6.2's order — switch, off, off here, shadowed, config states, install, then the instance", () => {
    withLocale("en", () => {
      const s = (o: Record<string, any>) => list([view({ enabled: true, status: { config: "ok" }, approval: { state: "approved", hash12: "x" }, tools: { list: [], at: 1 }, ...o })]).servers[0];
      const st = (o: Record<string, any>, inst: any = null, on = true) => UI.mcpStatus(s(o), inst, on).id;
      expect(st({}, null, false)).toBe("switch_off");
      expect(st({ enabled: false, effective: "shadowed" })).toBe("off");
      expect(st({ effective: "off-here", status: { config: "needs_approval" } })).toBe("off_here");
      expect(st({ effective: "shadowed", status: { config: "needs_approval" } })).toBe("shadowed");
      const order = ["file_unusable", "config_changed", "needs_value", "needs_approval", "unsafe_arg", "command_moved", "needs_install", "pin_changed"];
      for (const c of order) expect(st({ status: { config: c, params: { names: ["A"], project: "P", index: 0, what: "x" } } })).toBe(c);
      // installing / failed come before "needs install" and the pin
      expect(st({ status: { config: "needs_install" }, install: { state: "installing" } })).toBe("installing");
      expect(st({ status: { config: "needs_install" }, install: { state: "failed", error: "boom" } })).toBe("install_failed");
      // config ok: the instance
      const i = (state: string, o: Record<string, any> = {}) => ({ project: null, state, since: 1, ...o });
      expect([st({}), st({ transport: "http", http: { origin: "https://h", net: "public" } })]).toEqual(["stopped", "idle"]);
      // (Stage 3.7r) never listed (no tools, no list time): "not reached yet · Test", warn — until an instance runs or fails
      const never = { tools: { list: [], at: null } };
      expect([st(never), st({ ...never, transport: "http", http: { origin: "https://h" } }), st(never, i("ready")), st(never, i("error", { error: { code: "mcp_exited", text: "", at: 1 } })), st({ ...never, status: { config: "needs_approval" } }), st({ ...never, enabled: false })])
        .toEqual(["not_listed", "not_listed", "running", "error", "needs_approval", "off"]);
      expect(UI.mcpStatus(s(never), null, true)).toMatchObject({ tone: "warn", text: I18N.t("mcp.st.not_listed") });
      expect(["broken", "error", "backoff", "starting", "stopping"].map((x) => st({}, i(x, { error: { code: "mcp_exited", text: "", at: 1 }, retryInSec: 5 })))).toEqual(["broken", "error", "backoff", "starting", "stopping"]);
      expect([st({}, i("ready")), st({}, i("ready", { idleStopAt: Date.UTC(2026, 9, 22, 5, 32) })), st({ transport: "http", http: { origin: "https://h" } }, i("ready"))]).toEqual(["running", "running_idle", "connected"]);
      expect(UI.mcpStatus(s({ status: { config: "needs_value", params: { names: ["A", "B"] } } }), null, true).text).toBe("values needed: A, B");
      expect(UI.mcpStatus(s({}), i("backoff", { retryInSec: 7 }), true)).toMatchObject({ tone: "warn", text: "restarts in 7 s" });
      expect(UI.mcpStatus(s({}), i("error", { error: { code: "mcp_start_timeout" } }), true).text).toBe(`error: ${I18N.t("err.mcp_start_timeout")}`);
      expect(UI.mcpStatus(s({}), i("ready", { stale: true }), true).stale).toBe(true);
    });
    // an instance's error carries only its code: no "{status}", "{runtime}" or "{retryInSec}" shows, in any language
    for (const l of I18N_LOCALES) withLocale(l, () => {
      const srv = list([view({ enabled: true, status: { config: "ok" }, approval: { state: "approved", hash12: "x" }, launch: { ...view().launch, kind: "npm" } })]).servers[0];
      for (const code of ["mcp_http_error", "mcp_runtime_missing", "mcp_backoff", "mcp_exited"]) {
        const inst = { project: null, state: "error", since: 1, error: { code, text: "", at: 1 } };
        const text = UI.mcpStatus(srv, inst, true).text;
        expect([l, code, text.includes("{"), UI.mcpErrorText(code, srv, inst).includes("{")]).toEqual([l, code, false, false]);
      }
      expect(UI.mcpErrorText("mcp_runtime_missing", srv, null)).toBe(I18N.t("err.mcp_runtime_missing", { runtime: "node" }));
      expect(UI.mcpErrorText("mcp_backoff", srv, { retryInSec: 4 })).toBe(I18N.t("err.mcp_backoff", { retryInSec: 4 }));
    });
  });

  test("Stage 3.7k: the stored tool filters, the approval's \"changed\" and an instance error's params pass the whitelist; the params win over the guesses", () => {
    const v = list([view({
      approval: { state: "changed", hash12: HASH.slice(0, 12) },
      tools: { list: [], at: null, disabled: ["a", "x*", 7, null], readOnly: "b" },
      instances: [{ project: null, state: "error", since: 1, error: { code: "mcp_exited", text: "", at: 1, params: { code: 2, signal: { evil: SECRET }, "bad key": 1, long: "s".repeat(300) } } }],
    }), view({ id: "mzzzzzzzzzz", approval: { state: "bogus", hash12: "x" } })]);
    const [a, b] = v.servers;
    expect([a.approval.state, b.approval.state]).toEqual(["changed", "needed"]);
    expect([a.tools.disabled, a.tools.readOnly, b.tools.disabled, b.tools.readOnly]).toEqual([["a", "x*"], [], [], []]);
    expect(a.instances[0].error.params).toEqual({ code: 2, long: "s".repeat(100) });
    expect(JSON.stringify(v)).not.toContain(SECRET);
    // the pattern that covers a tool (as src/mcp/tools.ts matchesTool), and the raw list a toggle sends
    expect([UI.mcpToolPattern(["a", "x*"], "xy"), UI.mcpToolPattern(["a", "x*"], "a"), UI.mcpToolPattern(["*"], "any"), UI.mcpToolPattern([], "a")]).toEqual(["x*", null, "*", null]);
    expect([UI.mcpToolList(["gone", "x*"], "b", true), UI.mcpToolList(["gone", "x*", "b"], "b", false), UI.mcpToolList(["b"], "b", true), UI.mcpToolList(["x*"], "xy", false)]).toEqual([["gone", "x*", "b"], ["gone", "x*"], ["b"], ["x*"]]);
    for (const l of I18N_LOCALES) withLocale(l, () => {
      // the approval line: "changed" says approve again, with the Approve state ("needed": the icon, the button)
      expect(UI.mcpApprovalLine(a)).toEqual({ state: "needed", text: I18N.t("mcp.ap.again"), hash: HASH.slice(0, 12) });
      expect(UI.mcpApprovalLine(b).text).toBe(I18N.t("mcp.ap.needed"));
      expect([UI.mcpApprovalPending(a), UI.mcpApprovalPending(b), UI.mcpApprovalPending({ approval: { state: "approved" } })]).toEqual([true, true, false]);
      // the instance's own params win over the launch kind's guess; a command server's "command" is its program
      const npm = list([view({ launch: { ...view().launch, kind: "npm" } })]).servers[0];
      const cmd = list([view({ launch: { ...view().launch, kind: "command", display: "'/opt/my tool/srv'\\''s' --x" } })]).servers[0];
      const err = (code: string, params?: Record<string, unknown>) => ({ project: null, state: "error", since: 1, error: { code, text: "", at: 1, ...(params ? { params } : {}) } });
      expect(UI.mcpErrorText("mcp_runtime_missing", npm, err("mcp_runtime_missing", { runtime: "uv" }))).toBe(I18N.t("err.mcp_runtime_missing", { runtime: "uv" }));
      expect(UI.mcpErrorText("mcp_runtime_missing", npm, err("mcp_runtime_missing"))).toBe(I18N.t("err.mcp_runtime_missing", { runtime: "node" }));
      // stdio.ts's "command" for an npm server's spawn ENOENT: the launch kind's runtime, never an unfilled placeholder
      expect(UI.mcpErrorText("mcp_runtime_missing", npm, err("mcp_runtime_missing", { runtime: "command" }))).toBe(I18N.t("err.mcp_runtime_missing", { runtime: "node" }));
      expect(UI.mcpErrorText("mcp_runtime_missing", cmd, err("mcp_runtime_missing", { runtime: "command" }))).toBe(I18N.t("err.mcp_runtime_missing", { runtime: "/opt/my tool/srv's" }));
      expect(UI.mcpErrorText("mcp_exited", cmd, err("mcp_exited", { code: 1 }))).toBe(I18N.t("mcp.exit.code", { code: 1 }));
      expect(UI.mcpErrorText("mcp_exited", cmd, err("mcp_exited", { signal: "SIGKILL" }))).toBe(I18N.t("mcp.exit.signal", { signal: "SIGKILL" }));
      expect(UI.mcpErrorText("mcp_exited", cmd, err("mcp_exited"))).toBe(I18N.t("err.mcp_exited"));
      expect(UI.mcpErrorText("mcp_http_error", cmd, err("mcp_http_error", { status: 502 }))).toBe(I18N.t("err.mcp_http_error", { status: 502 }));
      // another code's params are not this code's (an event changed the code: no stale params)
      expect(UI.mcpErrorText("mcp_http_error", cmd, err("mcp_exited", { status: 502 })).includes("502")).toBe(false);
    });
    // an event of the same revision with the same code keeps the params GET gave (a new code drops them)
    const base = list([view({ instances: [{ project: null, state: "error", since: 1, error: { code: "mcp_exited", text: "t", at: 1, params: { code: 1 } } }] })]);
    const ev = (code: string) => JSON.stringify({ rev: 5, boot: "b1", config: false, instances: [{ id: ID, project: null, state: "error", tools: 0, error: code }], install: [] });
    expect(UI.mcpMerge(base, ev("mcp_exited")).view.servers[0].instances[0].error).toMatchObject({ code: "mcp_exited", params: { code: 1 } });
    expect(UI.mcpMerge(base, ev("mcp_protocol")).view.servers[0].instances[0].error.params).toBeUndefined();
  });

  test("Stage 3.7m: a closed row (GET and event: mcp) says it reconnects on the next use; a docker image no registry served says why", () => {
    // (Stage 3.7u: listed servers — a never-listed one's event with tools loads the list, tested below)
    const ok = { enabled: true, status: { config: "ok" }, approval: { state: "approved", hash12: "x" }, tools: { list: [], at: 1 } };
    const closedRow = { project: null, state: "error", since: 1, closed: true, error: { code: "mcp_reconnect_budget", text: "", at: 1 } };
    const v = list([view({ ...ok, instances: [closedRow] }), view({ ...ok, id: "mzzzzzzzzzz", instances: [{ ...closedRow, state: "ready" }] })]);
    const [a, b] = v.servers;
    expect([a.instances[0].closed, Object.hasOwn(b.instances[0], "closed")]).toEqual([true, false]); // (an "error" row only)
    for (const l of I18N_LOCALES) withLocale(l, () => {
      const st = UI.mcpStatus(a, a.instances[0], true);
      expect([l, st.id, st.tone, st.text]).toEqual([l, "closed", "warn", I18N.t("mcp.st.closed", { error: I18N.t("err.mcp_reconnect_budget") })]);
      expect([l, st.text.includes("{")]).toEqual([l, false]);
      const plain = UI.mcpStatus(a, { ...a.instances[0], closed: undefined }, true);
      expect([l, plain.id, plain.tone]).toEqual([l, "error", "danger"]);
      // no error code: the sentence without its "(…)" part
      const bare = UI.mcpStatus(a, { ...a.instances[0], error: null }, true);
      expect([l, bare.id, bare.tone, bare.text]).toEqual([l, "closed", "warn", I18N.t("mcp.st.closedPlain")]);
      expect([l, /[()（）{]/.test(bare.text)]).toEqual([l, false]);
    });
    // the event carries closed: an error row's closed comes and goes with it (a later ready, or a plain error, has none)
    const ready = list([view({ ...ok, instances: [{ project: null, state: "ready", since: 1, error: null }] })]);
    const ev = (state: string, closed?: boolean) => JSON.stringify({ rev: 5, boot: "b1", config: false, instances: [{ id: ID, project: null, state, tools: 1, error: state === "error" ? "mcp_session_expired" : null, ...(closed ? { closed: true } : {}) }], install: [] });
    const closed = UI.mcpMerge(ready, ev("error", true));
    expect([closed.reload, closed.view.servers[0].instances[0].closed]).toEqual([false, true]);
    withLocale("en", () => expect(UI.mcpStatus(closed.view.servers[0], closed.view.servers[0].instances[0], true).text).toContain("reconnects on next use"));
    expect(Object.hasOwn(UI.mcpMerge(closed.view, ev("ready")).view.servers[0].instances[0], "closed")).toBe(false);
    expect(Object.hasOwn(UI.mcpMerge(closed.view, ev("error")).view.servers[0].instances[0], "closed")).toBe(false);
    // (user decision 2026-10-22) a docker install whose image no registry served: the install line and the error text
    // say it must be pullable from a registry, in the reader's language; the image shown as text (control characters too)
    const dk = (params?: Record<string, unknown>) => list([view({ launch: { ...view().launch, kind: "docker", image: "local/x" }, install: { state: "failed", version: null, digest12: null, at: null, error: "docker could not pull local/x:1: …", check: null, ...(params ? { params } : {}) } })]).servers[0];
    for (const l of I18N_LOCALES) withLocale(l, () => {
      const pulled = I18N.t("mcp.inst.notPullable", { image: "local/x:1" });
      expect([l, UI.mcpInstallLine(dk({ pull: "local/x:1" })).text]).toEqual([l, I18N.t("mcp.inst.failed", { error: pulled })]);
      expect([l, pulled.includes("local/x:1"), pulled.includes("{")]).toEqual([l, true, false]);
      expect([l, UI.mcpInstallLine(dk()).text]).toEqual([l, I18N.t("mcp.inst.failed", { error: "docker could not pull local/x:1: …" })]);
      const inst = { project: null, state: "install_failed", since: 1, error: { code: "mcp_install_failed", text: "", at: 1, params: { pull: "local/x:1" } } };
      expect([l, UI.mcpErrorText("mcp_install_failed", dk(), inst)]).toEqual([l, pulled]);
      expect([l, UI.mcpErrorText("mcp_install_failed", dk(), { ...inst, error: { ...inst.error, params: undefined } })]).toEqual([l, I18N.t("err.mcp_install_failed")]);
    });
    withLocale("en", () => expect(UI.mcpInstallLine(dk({ pull: "evil\u202e/x:1" })).text).toContain("evil\\u{202e}/x:1"));
  });

  test("MUST_BE_PLAIN in lib.d/mcp.js is src/mcp/config.ts's list, entry for entry (the paste never moves a plain-only name into a secret field)", () => {
    const regexes = (src: string) => between(src, "const MUST_BE_PLAIN", "];").match(/\/(?:\\.|[^/\\\n])+\/[a-z]*/g) ?? [];
    const server = regexes(readFileSync(join(import.meta.dir, "..", "src", "mcp", "config.ts"), "utf8"));
    const lib = regexes(libSource());
    expect(server.length).toBeGreaterThan(30);
    expect(lib).toEqual(server);
  });

  test("mcpMerge: another boot or a newer revision reloads; a same-revision instance event updates states with no request", () => {
    const v = list([view({ status: { config: "ok" }, tools: { list: [], at: 1 } })]); // (a listed server: Stage 3.7u)
    const ev = (o: Record<string, any>) => JSON.stringify({ rev: 5, boot: "b1", config: false, instances: [], install: [], ...o });
    expect(UI.mcpMerge(v, ev({ boot: "b2" })).reload).toBe(true);
    expect(UI.mcpMerge(v, ev({ rev: 6 })).reload).toBe(true);
    expect(UI.mcpMerge(v, ev({ rev: 6, config: true })).reload).toBe(true);
    expect(UI.mcpMerge(v, ev({ config: true }))).toEqual({ view: v, reload: false }); // this tab's own change, seen already
    expect(UI.mcpMerge(v, ev({ rev: 4 }))).toEqual({ view: v, reload: false });
    expect(UI.mcpMerge(v, "not json")).toEqual({ view: v, reload: false });
    expect(UI.mcpMerge(null, ev({})).reload).toBe(true);
    const m = UI.mcpMerge(v, ev({ instances: [{ id: ID, project: null, state: "ready", tools: 4, error: null }, { id: "mzzzzzzzzzz", project: null, state: "ready", tools: 1, error: null }], install: [{ id: ID, state: "installing", version: "1.2.3" }] }));
    expect(m.reload).toBe(false);
    expect(m.view.servers[0].instances).toMatchObject([{ project: null, state: "ready", tools: 4, error: null }]);
    expect(m.view.servers[0].install).toMatchObject({ state: "installing", version: "1.2.3" });
    const e = UI.mcpMerge(m.view, ev({ instances: [{ id: ID, project: null, state: "backoff", tools: 4, error: "mcp_exited", retryInSec: 8 }], install: [{ id: ID, state: "installing", version: "1.2.3" }] })).view.servers[0].instances[0];
    expect(e).toMatchObject({ state: "backoff", retryInSec: 8, error: { code: "mcp_exited" } });
  });

  test("mcpMerge (Stage 3.7i): an install that ended — its pseudo-instance gone or changed, or an end state in the event — loads the list", () => {
    const ev = (o: Record<string, any>) => JSON.stringify({ rev: 5, boot: "b1", config: false, instances: [], install: [], ...o });
    const npm = { ...view().launch, kind: "npm", package: "@x/y", version: "0.0.1" };
    const installing = list([view({ status: { config: "needs_install" }, launch: npm, install: { ...view().install, state: "installing" }, instances: [{ project: null, state: "installing", since: 1 }] })]);
    const pseudo = (state: string) => ({ id: ID, project: null, state, tools: 0, error: state === "install_failed" ? "mcp_install_failed" : null });
    expect(UI.mcpMerge(installing, ev({ instances: [pseudo("installing")] })).reload).toBe(false); // still installing
    expect(UI.mcpMerge(installing, ev({})).reload).toBe(true); // the job ended well: the pseudo-instance went
    expect(UI.mcpMerge(installing, ev({ instances: [pseudo("install_failed")] })).reload).toBe(true);
    expect(UI.mcpMerge(installing, ev({ instances: [pseudo("installing"), { id: "mzzzzzzzzzz", project: null, state: "ready", tools: 1, error: null }] })).reload).toBe(false); // another server's
    // an update's install while the old version still runs (or after a crash record): the manager shows the real row, not
    // the pseudo-instance (src/mcp/manager.ts views()), so "installing" on the card with none in the event loads the list
    for (const row of [{ state: "ready", stale: true }, { state: "broken", error: { code: "mcp_exited", text: "", at: 1 } }, { state: "backoff", retryInSec: 3, error: { code: "mcp_exited", text: "", at: 1 } }]) {
      const live = list([view({ status: { config: "ok" }, launch: npm, install: { ...view().install, state: "installing" }, instances: [{ project: null, since: 1, ...row }], tools: { list: [], at: 1 } })]);
      const same = { id: ID, project: null, state: row.state, tools: 1, error: row.error ? "mcp_exited" : null };
      expect([row.state, UI.mcpMerge(live, ev({ instances: [same] })).reload]).toEqual([row.state, true]);
      // the install list says it still runs (the server's install list when it sends one): merged, no request
      expect([row.state, UI.mcpMerge(live, ev({ instances: [same], install: [{ id: ID, state: "installing", version: "0.0.2" }] })).reload]).toEqual([row.state, false]);
    }
    // an install list in the event (when the server sends one): an end state the card does not show reloads; "installing" does not
    const needed = list([view({ status: { config: "needs_install" }, launch: npm, install: { ...view().install, state: "needed" } })]);
    expect(UI.mcpMerge(needed, ev({ install: [{ id: ID, state: "installing", version: null }] })).reload).toBe(false);
    for (const state of ["installed", "failed"]) expect([state, UI.mcpMerge(needed, ev({ install: [{ id: ID, state, version: "0.0.1" }] })).reload]).toEqual([state, true]);
    expect(UI.mcpMerge(needed, ev({ install: [{ id: ID, state: "needed", version: null }] })).reload).toBe(false); // what it shows
    // an instance event of a server with no install keeps updating in place (no request)
    expect(UI.mcpMerge(list([view({ status: { config: "ok" }, tools: { list: [], at: 1 } })]), ev({ instances: [{ id: ID, project: null, state: "ready", tools: 2, error: null }] })).reload).toBe(false);
  });

  test("mcpMerge (Stage 3.7u): a server never listed loads the list when a row of it has tools or its running row went; starting, ready and a failure merge", () => {
    const ev = (instances: unknown[]) => JSON.stringify({ rev: 5, boot: "b1", config: false, instances, install: [] });
    const row = (state: string, tools = 0, error: string | null = null) => ({ id: ID, project: null, state, tools, error });
    const never = list([view({ enabled: true, status: { config: "ok" }, approval: { state: "approved", hash12: "x" } })]);
    // the auto-list after on / approve: starting, then ready before its list — merged in place (the card says so)
    const starting = UI.mcpMerge(never, ev([row("starting")]));
    expect([starting.reload, starting.view.servers[0].instances.map((i: any) => i.state)]).toEqual([false, ["starting"]]);
    const ready = UI.mcpMerge(starting.view, ev([row("ready")]));
    expect([ready.reload, ready.view.servers[0].instances.map((i: any) => i.state)]).toEqual([false, ["ready"]]);
    // its list came: the tools (and that it is listed) are GET's
    expect(UI.mcpMerge(ready.view, ev([row("ready", 8)])).reload).toBe(true);
    // a list of no tool, then the idle stop: the running row went — GET says it is listed now
    expect(UI.mcpMerge(ready.view, ev([])).reload).toBe(true);
    // a failure (the auto-list's error row, a backoff) merges: the card shows it with the not-listed hint
    const failed = UI.mcpMerge(ready.view, ev([row("error", 0, "mcp_protocol")]));
    expect([failed.reload, failed.view.servers[0].instances[0].error.code]).toEqual([false, "mcp_protocol"]);
    expect(UI.mcpMerge(starting.view, ev([row("backoff", 0, "mcp_spawn_failed")])).reload).toBe(false);
    // another server's tools do not load this one
    expect(UI.mcpMerge(never, ev([{ ...row("ready", 3), id: "mzzzzzzzzzz" }])).reload).toBe(false);
    // the same events for a server listed once (with no tool): merged
    const listed = list([view({ enabled: true, status: { config: "ok" }, approval: { state: "approved", hash12: "x" }, tools: { list: [], at: 1 }, instances: [{ project: null, state: "ready", since: 1 }] })]);
    expect([UI.mcpMerge(listed, ev([row("ready", 8)])).reload, UI.mcpMerge(listed, ev([])).reload]).toEqual([false, false]);
  });

  test("mcpToolBadge (Stage 3.7i): item.mcp only — host for stdio, none for HTTP; the server's tool name; control characters shown; anything else null", () => {
    for (const l of I18N_LOCALES) withLocale(l, () => {
      const host = UI.mcpToolBadge({ type: "tool", name: "mcp__e2e__echo", mcp: { server: "e2e", transport: "stdio", scope: "global", tool: "echo" } });
      expect([l, host.text, host.title, host.tool, host.host]).toEqual([l, I18N.t("mcp.card.host", { server: "e2e" }), I18N.t("mcp.card.hostTitle", { server: "e2e" }), "echo", true]);
      expect([l, host.text.startsWith("MCP · e2e"), host.text === I18N.t("mcp.card.remote", { server: "e2e" }), /\{/.test(host.text + host.title)]).toEqual([l, true, false, false]);
      const remote = UI.mcpToolBadge({ mcp: { server: "github", transport: "http", tool: "search_issues" } });
      expect([l, remote.text, remote.host]).toEqual([l, "MCP · github", false]);
    });
    // no transport (a refusal before the server was known): no "host" claim
    for (const l of I18N_LOCALES) withLocale(l, () => {
      const none = UI.mcpToolBadge({ mcp: { server: "gone" } });
      expect([l, none]).toEqual([l, { text: I18N.t("mcp.card.name", { server: "gone" }), head: I18N.t("mcp.card.name", { server: "gone" }), tail: "", title: I18N.t("mcp.card.title", { server: "gone" }), tool: "", host: false }]);
      expect([l, none.title === I18N.t("mcp.card.remoteTitle", { server: "gone" }), none.title === I18N.t("mcp.card.hostTitle", { server: "gone" })]).toEqual([l, false, false]);
      // stdio: cut after "MCP · <server>" (the card ellipsizes the head, never the "· host" tail); HTTP: no tail
      const h = UI.mcpToolBadge({ mcp: { server: "playwright", transport: "stdio" } });
      expect([l, h.head, h.head + h.tail, h.tail.length > 0]).toEqual([l, I18N.t("mcp.card.name", { server: "playwright" }), h.text, true]);
      expect([l, UI.mcpToolBadge({ mcp: { server: "gh", transport: "http" } }).tail]).toEqual([l, ""]);
    });
    // never from the name; nothing for a non-MCP card or a malformed one
    for (const item of [{ name: "mcp__e2e__echo" }, { mcp: null }, { mcp: "e2e" }, { mcp: { server: "" } }, { mcp: { server: 5 } }, null, undefined]) expect(UI.mcpToolBadge(item)).toBeNull();
    // the server's strings: clipped, a bidi override or line break shown as \u{…}
    const b = UI.mcpToolBadge({ mcp: { server: "s".repeat(60), transport: "stdio", tool: `x\u202Ey\n${"t".repeat(200)}` } });
    expect(b.tool.startsWith("x\\u{202e}y\\u{a}")).toBe(true);
    expect(b.tool.length).toBeLessThan(140);
    expect(b.text).toContain(`${"s".repeat(39)}…`);
    expect(b.text).not.toContain("s".repeat(40));
  });

  test("mcpApprovalBody: every leaf of the spec on a row (each launch kind and http), reachesHome a warning row, the hash's 12 characters last", () => {
    // every leaf's text (the enumerations transport / scope / cwd / net are shown translated, booleans as allowed / blocked)
    const ENUMS = new Set(["transport", "scope", "cwd", "net"]);
    const leaves = (x: unknown): string[] => (Array.isArray(x) ? x.flatMap(leaves) : x && typeof x === "object" ? Object.entries(x).flatMap(([k, v]) => (ENUMS.has(k) ? [] : leaves(v))) : x === null || typeof x === "boolean" ? [] : [String(x)]);
    const base = { transport: "stdio", scope: "global", projectId: null, install: { seq: 4 } };
    const std = (launch: Record<string, unknown>, more: Record<string, unknown> = {}) => ({ ...base, stdio: {
      launch, env: [{ name: "API_TOKEN", secret: true }, { name: "DEBUG", secret: false, value: "verbose-1" }], passEnv: ["LANG", "TZ"], cwd: "neutral",
      allowInstallScripts: false, allowBuild: true, allowRepoHooks: false, reachesHome: false, resolved: { node: "/usr/bin/node-22", npm: "/usr/lib/npm-cli.js" }, ...more } });
    const specs = [
      std({ kind: "npm", package: "@scope/pkg", version: "1.2.3", bin: "pkg-bin", args: ["--flag", "a b"] }),
      std({ kind: "pypi", package: "mcp-x", version: "2.0.1", bin: null, with: ["extra==1"], python: "3.12", args: ["--db", "/tmp/x.db"] }),
      std({ kind: "docker", image: "ghcr.io/o/i", tag: "v9", digest: "sha256:abc", flags: ["-i", "--rm", "-e", "API_TOKEN"], args: ["serve"] }),
      std({ kind: "command", command: "/opt/bin/srv", args: ["--port", "0"] }, { reachesHome: true, cwd: "project" }),
      { ...base, scope: "project", projectId: PID, transport: "http", stdio: undefined, http: { origin: "http://10.0.0.5:8080", net: "private" } },
      { ...std({ kind: "command", command: "/x", args: [], futureField: "zz-unknown" }), novel: { deep: ["zz-novel"] } },
    ];
    withLocale("en", () => {
      for (const spec of specs) {
        const sent = JSON.parse(JSON.stringify(spec));
        const rows = UI.mcpApprovalBody(sent, { projectName: "Proj", warnings: ["cleartext", "shared_global"], needed: true }, HASH);
        const text = rows.map(([, t]: string[]) => t);
        for (const leaf of leaves(sent)) {
          expect([spec.transport, leaf, text.some((t: string) => t.includes(leaf))]).toEqual([spec.transport, leaf, true]);
        }
        expect(rows.at(-1)).toEqual(["smc-ap-v smc-mono", HASH.slice(0, 12)]);
        expect(rows.at(-2)).toEqual(["smc-ap-k", "Check code"]);
        expect(rows[0][0]).toContain("cf-warn"); // where it runs, first
        expect(text.join("\n")).not.toContain(SECRET);
        if ((spec as any).stdio?.reachesHome) expect(rows.some(([c, t]: string[]) => c.includes("cf-warn") && t === I18N.t("mcp.ap.reachesHomeYes"))).toBe(true);
        if ((spec as any).stdio) expect(text).toContain("API_TOKEN (value not shown)");
        if (spec.scope === "project") expect(text).toContain("project Proj");
      }
    });
    // an empty or broken spec still ends with the hash
    expect(UI.mcpApprovalBody(null, null, HASH).at(-1)[1]).toBe(HASH.slice(0, 12));
    // control and format characters (a bidi override, a line break, a zero-width space) show as \u{…}: what is seen is what is hashed
    const tricky = std({ kind: "command", command: "/opt/srv", args: ["--allow \u202Eexe.txt", "a\nb", "z\u200Bw"] }, { env: [{ name: "MODE", secret: false, value: "x\u2066y" }] });
    const rows = UI.mcpApprovalBody(tricky, {}, HASH).map((r: string[]) => r[1]).join("|");
    expect(/[\u202E\n\u200B\u2066]/.test(rows)).toBe(false);
    for (const x of ["--allow \\u{202e}exe.txt", "a\\u{a}b", "z\\u{200b}w", "MODE=x\\u{2066}y"]) expect([x, rows.includes(x)]).toEqual([x, true]);
    expect(UI.mcpVisible("plain é 한글")).toBe("plain é 한글");
  });

  test("mcpAckBody: the servers on disk, then that every approval goes", () => {
    withLocale("en", () => {
      const rows = UI.mcpAckBody(list([view(), view({ id: "mzzzzzzzzzz", name: "remote", transport: "http", launch: undefined, http: { origin: "https://r.example", net: "public" } })]));
      expect(rows.map((r: string[]) => r[1])).toEqual([I18N.t("mcp.ack.lede"), "e2e", "Global · stdio · host · /opt/fake-mcp.ts --name e2e", "remote", "Global · HTTP · https://r.example", I18N.t("mcp.ack.clears")]);
      expect(rows.at(-1)[0]).toContain("cf-warn");
      expect(UI.mcpAckBody(list([])).map((r: string[]) => r[1])).toEqual([I18N.t("mcp.ack.lede"), I18N.t("mcp.ack.none"), I18N.t("mcp.ack.clears")]);
    });
  });

  test("mcpDraftBody: only what changed (with rev); secrets by the three rules; mcpNeedsReapproval on hashed fields only", () => {
    const s = list([view({ secrets: { env: [{ name: "API_TOKEN", set: true, short: false }, { name: "OTHER_KEY", set: true, short: false }], headers: [] } })]).servers[0];
    const d = () => UI.mcpDraftOf(s);
    expect(UI.mcpDraftBody(d(), s)).toEqual({ rev: 3 });
    // a name: no new approval; a typed secret: set (the others keep: no value key); a cleared one: null
    const a = d();
    a.name = "e2e-renamed";
    a.env.find((e: any) => e.name === "API_TOKEN").value = SECRET;
    a.env.find((e: any) => e.name === "OTHER_KEY").clear = true;
    expect(UI.mcpDraftBody(a, s)).toEqual({ rev: 3, name: "e2e-renamed", stdio: { env: [{ name: "DEBUG", secret: false, value: "1" }, { name: "API_TOKEN", secret: true, value: SECRET }, { name: "OTHER_KEY", secret: true, value: null }] } });
    expect(UI.mcpNeedsReapproval(s, a)).toBe(false);
    // an empty secret field keeps (no value key), and nothing else changed: no env in the body
    const k = d();
    expect(k.env.filter((e: any) => e.secret).every((e: any) => e.value === "")).toBe(true);
    expect(UI.mcpDraftBody(k, s).stdio).toBeUndefined();
    // the command line, a plain value, passEnv, an opt-in, cwd: a new approval
    for (const f of [(x: any) => { x.line = "/opt/fake-mcp.ts --name other"; }, (x: any) => { x.env[0].value = "2"; }, (x: any) => { x.passEnv = "LANG"; }, (x: any) => { x.opts.allowRepoHooks = true; }, (x: any) => { x.cwd = "project"; }, (x: any) => { x.env.push({ name: "NEW_KEY", secret: true, value: "v", clear: false }); }]) {
      const x = d();
      f(x);
      expect(UI.mcpNeedsReapproval(s, x)).toBe(true);
    }
    // the switches and limits: in the body, no new approval
    const sw = d();
    Object.assign(sw, { unattended: true, maskPatterns: false });
    sw.limits.idleMin = "0";
    expect(UI.mcpDraftBody(sw, s)).toEqual({ rev: 3, unattended: true, maskPatterns: false, limits: { startSec: 30, callSec: 120, callMaxMin: 30, idleMin: 0, outputKiB: 64 } });
    expect(UI.mcpNeedsReapproval(s, sw)).toBe(false);
    // a limit field left blank (or not a number) keeps its value: never 0 ("never stop" for idleMin)
    for (const v of ["", "  ", "abc"]) {
      const bl = d();
      bl.limits.idleMin = v;
      expect([v, UI.mcpDraftBody(bl, s)]).toEqual([v, { rev: 3 }]);
    }
    // http: a header's value typed sets it, empty keeps, cleared null; an address on another origin needs approval, the same origin does not
    const h = list([view({ transport: "http", launch: undefined, env: [], http: { origin: "https://h.example", net: "public", auth: "bearer" }, secrets: { env: [], headers: [{ name: "X-Key", set: true, short: false }, { name: "X-Org", set: true, short: false }], bearer: { name: "bearer", set: true, short: false } } })]).servers[0];
    const hd = UI.mcpDraftOf(h);
    hd.headers[0].value = SECRET;
    hd.bearer.clear = true;
    // (Stage 3.7r) clearing the bearer turns bearer auth off; typing one on a server without one turns it on
    expect(UI.mcpDraftBody(hd, h)).toEqual({ rev: 3, http: { headers: [{ name: "X-Key", value: SECRET }, { name: "X-Org" }], auth: "none" } });
    const none = list([view({ transport: "http", launch: undefined, env: [], http: { origin: "https://h.example", net: "public", auth: "none" }, secrets: { env: [], headers: [] } })]).servers[0];
    const nd = UI.mcpDraftOf(none);
    expect([nd.bearer, UI.mcpDraftBody(nd, none)]).toEqual([{ value: "", clear: false, set: false, had: false }, { rev: 3 }]);
    nd.bearer.value = SECRET;
    expect(UI.mcpDraftBody(nd, none)).toEqual({ rev: 3, http: { auth: "bearer", bearer: SECRET } });
    expect([UI.mcpNeedsReapproval(none, nd), UI.mcpDraftOf(list([view()]).servers[0]).bearer]).toEqual([false, null]);
    const kept = UI.mcpDraftOf(h);
    kept.bearer.value = `${SECRET}-2`;
    expect(UI.mcpDraftBody(kept, h)).toEqual({ rev: 3, http: { bearer: `${SECRET}-2` } });
    hd.url = "https://h.example/other?k=1";
    expect(UI.mcpNeedsReapproval(h, hd)).toBe(false);
    hd.url = "https://evil.example/mcp";
    expect(UI.mcpNeedsReapproval(h, hd)).toBe(true);
  });

  test("mcpPastedSecrets: credential values move out of the text (JSON env and headers, a line's K=V and docker -e), the rest stays", () => {
    const json = JSON.stringify({ mcpServers: {
      a: { command: "npx", args: ["-y", "@s/a@1.0.0"], env: { GITHUB_TOKEN: SECRET, DEBUG: "1", NODE_OPTIONS: "--x", OTHER_KEY: "<YOUR_KEY>", PLAIN: "ghp_" + "a".repeat(30) } },
      b: { url: "https://h.example/mcp", headers: { Authorization: `Bearer ${SECRET}`, "X-Org": "org-secret-value" } },
    } });
    const r = UI.mcpPastedSecrets(json);
    expect(r.text).not.toContain(SECRET);
    expect(r.text).not.toContain("a".repeat(30));
    expect(r.moved).toEqual([{ env: { GITHUB_TOKEN: SECRET, PLAIN: "ghp_" + "a".repeat(30) }, headers: {} }, { env: {}, headers: { "X-Org": "org-secret-value" }, bearer: SECRET }]);
    const back = JSON.parse(r.text).mcpServers;
    expect(back.a.env).toEqual({ GITHUB_TOKEN: "", DEBUG: "1", NODE_OPTIONS: "--x", OTHER_KEY: "<YOUR_KEY>", PLAIN: "" });
    expect(back.b.headers).toEqual({ Authorization: "Bearer ", "X-Org": "" });
    const line = UI.mcpPastedSecrets(`API_TOKEN=${SECRET} DEBUG=1 /opt/fake-mcp.ts --name e2e`);
    expect(line).toEqual({ text: "API_TOKEN= DEBUG=1 /opt/fake-mcp.ts --name e2e", moved: [{ env: { API_TOKEN: SECRET }, headers: {} }] });
    expect(UI.mcpPastedSecrets(`docker run -i -e API_KEY=${SECRET} -e LEVEL=2 img:1 serve`).text).toBe("docker run -i -e API_KEY= -e LEVEL=2 img:1 serve");
    // nothing to move: the same text; a later K=V (an argument) is not touched
    expect(UI.mcpPastedSecrets("npx @s/a@1.0.0 --token-file x TOKEN=keep").text).toBe("npx @s/a@1.0.0 --token-file x TOKEN=keep");
    expect(UI.mcpPastedSecrets("{ not json").text).toBe("{ not json");
    // names the server keeps plain (src/mcp/config.ts envMustBePlain: UV_*, NODE_*, GIT_*, *_PROXY, ...) never move, whatever they hold
    const plain = UI.mcpPastedSecrets(JSON.stringify({ env: { UV_INDEX_URL: "https://pypi.example/simple", NODE_AUTH_TOKEN: "npm_" + "b".repeat(30), https_proxy: "http://p:8080", API_TOKEN: SECRET } }));
    expect(plain.moved).toEqual([{ env: { API_TOKEN: SECRET }, headers: {} }]);
    expect(JSON.parse(plain.text).env).toEqual({ UV_INDEX_URL: "https://pypi.example/simple", NODE_AUTH_TOKEN: "npm_" + "b".repeat(30), https_proxy: "http://p:8080", API_TOKEN: "" });
    expect(UI.mcpPastedSecrets(`UV_INDEX_URL=https://pypi.example/simple uvx srv==1.0`).moved).toEqual([{ env: {}, headers: {} }]);
    // (Stage 3.7r) a README fragment is read as import reads it (its secrets move; the box gets the braced JSON), and a
    // client line's `-H 'Authorization: Bearer <token>'` gives its token as the bearer (the box keeps `Bearer '`)
    const frag = UI.mcpPastedSecrets(`"stripe": {"command": "npx", "args": ["pkg@1.0.0"], "env": {"FOO_CONFIG": "rk_live_${"c".repeat(24)}", "LEVEL": "2"}},`);
    expect([frag.moved, JSON.parse(frag.text).stripe.env]).toEqual([[{ env: { FOO_CONFIG: `rk_live_${"c".repeat(24)}` }, headers: {} }], { FOO_CONFIG: "", LEVEL: "2" }]);
    const two = UI.mcpPastedSecrets(`"a": {"url": "https://a.example/mcp", "headers": {"Authorization": "Bearer ${SECRET}"}}, "b": {"command": "/bin/x", "env": {"API_KEY": "${SECRET}"}}`);
    expect(two.moved).toEqual([{ env: {}, headers: {}, bearer: SECRET }, { env: { API_KEY: SECRET }, headers: {} }]);
    const hb = UI.mcpPastedSecrets(`claude mcp add --transport http corp https://mcp.example.com/mcp -H 'Authorization: Bearer ${SECRET}' -H 'X-Org: o1'`);
    expect(hb).toEqual({ text: "claude mcp add --transport http corp https://mcp.example.com/mcp -H 'Authorization: Bearer ' -H 'X-Org: o1'", moved: [{ env: {}, headers: {}, bearer: SECRET }] });
    expect(UI.mcpPastedSecrets("claude mcp add x -H 'Authorization: Bearer <YOUR_TOKEN>' https://a.example/").moved).toEqual([{ env: {}, headers: {} }]);
  });

  test("mcpClip, mcpStderrLines, mcpSecretsLine, mcpEffectiveText, mcpInstallLine", () => {
    expect(UI.mcpClip("x".repeat(400)).length).toBe(300);
    expect(UI.mcpStderrLines({ stderr: [...Array(50)].map((_, i) => `l${i}`).concat([5 as any]), install: 7 })).toEqual({ stderr: [...Array(40)].map((_, i) => `l${i + 10}`), install: "" });
    withLocale("en", () => {
      const s = list([view({ secrets: { env: [{ name: "A_KEY", set: true, short: false }, { name: "B_KEY", set: true, short: true }, { name: "C_KEY", set: false, short: false }], headers: [] } })]).servers[0];
      expect(UI.mcpSecretsLine(s)).toMatchObject({ missing: ["C_KEY"], text: "Secrets: A_KEY set, B_KEY set (too short to be masked in output), C_KEY value needed" });
      const all = list([view({ id: "mprojectsrv", scope: "project", projectId: PID, name: "fs" }), view({ effective: "shadowed", shadowedBy: "mprojectsrv" })]).servers;
      expect(UI.mcpEffectiveText(all[1], all)).toBe("shadowed — the project server fs is used");
      expect(UI.mcpEffectiveText({ effective: "off-here" }, [])).toBe("off in this project");
      expect(UI.mcpEffectiveText({ effective: "on" }, [])).toBe("");
      const npm = (o: any) => list([view({ launch: { ...view().launch, kind: "npm", package: "@s/p", version: "1.2.3" }, ...o })]).servers[0];
      expect(UI.mcpInstallLine(npm({ install: { state: "needed" } })).text).toBe("Install needed");
      expect(UI.mcpInstallLine(npm({ install: { state: "installed", version: "1.2.3", check: { latest: "1.3.0", at: 1, error: null } } }))).toEqual({ text: "Pinned to 1.2.3 · latest 1.3.0", latest: "1.3.0", update: true });
      expect(UI.mcpInstallLine(npm({ install: { state: "installed", version: "1.2.3", check: { latest: "1.2.3", at: 1, error: null } } })).text).toBe("Pinned to 1.2.3 · up to date");
      expect(UI.mcpInstallLine(npm({ install: { state: "failed", error: "E404" } })).text).toBe("Install failed: E404");
    });
  });
});

describe("index.html, CSS and the registrations", () => {
  const html = htmlSource(), app = appSource(), css = cssSource();
  test("the tab button between extensions and memory, its panel, the sprite's server icon; no native select in the tab", () => {
    const tab = '<button id="st-tab-mcp" class="st-tab" type="button" role="tab" data-tab="mcp" aria-controls="st-mcp" aria-selected="false" tabindex="-1"><svg class="i"><use href="#i-server"/></svg><span data-i18n="settings.mcp"></span></button>';
    expect(html).toContain(tab);
    expect(html.indexOf('id="st-tab-extensions"')).toBeLessThan(html.indexOf('id="st-tab-mcp"'));
    expect(html.indexOf('id="st-tab-mcp"')).toBeLessThan(html.indexOf('id="st-tab-memory"'));
    expect(html.indexOf('<section id="st-extensions"')).toBeLessThan(html.indexOf('<section id="st-mcp"'));
    expect(html.indexOf('<section id="st-mcp"')).toBeLessThan(html.indexOf('<section id="st-memory"'));
    expect((html.match(/<symbol id="i-server"/g) ?? []).length).toBe(1);
    const pane = html.slice(html.indexOf('<section id="st-mcp"'), html.indexOf("</section>", html.indexOf('<section id="st-mcp"')));
    for (const id of ["smc-title", "smc-lede", "smc-scope-wrap", "smc-add-btn", "smc-off", "smc-changed", "smc-file", "smc-runtimes", "smc-msg", "smc-add", "smc-list"]) expect(html).toContain(`id="${id}"`);
    expect(pane).not.toContain("<select");
    const frag = publicSource("app.d/mcp.js");
    expect(frag).not.toMatch(/el\("select"|createElement\("select"|innerHTML|insertAdjacentHTML|fillMarkdown|\.style\./);
    expect(frag).not.toMatch(/sessionStorage|localStorage\.setItem\("(?!piayn\.mcp\.scope")/);
  });

  test("registrations: settingsPane, relocalize 287, headMenu 27, SSE mcp 77 / extensions 87 / open 97 on both streams, the listbox overlay, toolCard 57", () => {
    expect(app).toContain('App.settingsPane("mcp", { load: loadMcp });');
    expect(hookFns(app, "toolCard")).toContain("mcpToolCard");
    expect(app).toContain('App.on("toolCard", mcpToolCard, 57);');
    expect(hookFns(app, "relocalize")).toContain("mcpRelocalized");
    expect(app).toContain('App.on("relocalize", mcpRelocalized, 287);');
    expect(menuEntry(app, "headMenu", "mcp")).toContain('label: "mcp.open", run: (p) => openMcp(p.id)');
    expect(app).toMatch(/^App\.on\("headMenu", \(menu, p\) => menu\.item\(\{ act: "mcp", .*\), 27\);$/m);
    const sse = sseRegs(app).filter((r) => /^onMcp/.test(r.fn)).map((r) => [r.event, r.fn, r.stream, r.order]);
    expect(sse).toEqual([["mcp", "onMcpEvent", "both", 77], ["extensions", "onMcpSwitch", "both", 87], ["open", "onMcpStreamOpen", "both", 97]]);
    expect(overlayRegs(app).find((r) => r.name === "mcp-listbox")?.closeOn).toEqual({ login: 77, hashchange: 37, "open:overlay": 27, settings: 47, "open:settings": 57 });
    for (const s of [".tool summary .smc-tc{ font-size:11px;", ".menu.smc-listbox{ position:absolute;", ".ui-check-input{ position:absolute; width:1px; height:1px; opacity:0;", ".cf-body:has(> .smc-ap-k){ display:grid;"]) expect([s, css.includes(s)]).toEqual([s, true]);
  });
});

describe("the shared form controls (Stage 3.7s)", () => {
  test("app.js has uiSeg / uiCheck / uiInput, app.d/mcp.js only calls them; their styles are app.css's, none left in mcp.css", () => {
    const app = appSource(), frag = publicSource("app.d/mcp.js"), mcpCss = publicSource("css.d/mcp.css"), appCss = publicSource("app.css");
    // public/app.js alone: appSource is the served asset, app.js followed by its app.d fragments (src/static.ts assetBody)
    const frags = fragmentFiles(join(import.meta.dir, "../public"), "app.js");
    const base = app.slice(0, app.indexOf(publicSource(frags[0]!)));
    for (const n of ["uiSeg", "uiCheck", "uiInput"]) {
      expect([n, base.includes(`\nfunction ${n}(`), frags.filter((f) => publicSource(f).includes(`function ${n}(`))]).toEqual([n, true, []]);
      expect([n, frag.includes(`function ${n}(`), frag.includes(`${n}(`)]).toEqual([n, false, true]);
    }
    expect(frag).not.toMatch(/function mcp(Seg|Check|Input)\(|\bmcp(Seg|Input)\(|\bmcpCheck\(/);
    expect(app).not.toMatch(/smc-key|smcKey|"smc-(input|check|eye|seg)\b/);
    expect(mcpCss).not.toMatch(/\.smc-(input|check|eye|seg)\b/);
    for (const s of [".ui-input{ display:flex;", ".ui-input-mono, .ui-input-mono .ui-input-field{", ".ui-check-box{ flex:none;", ".ui-eye{ flex:none;", "  .ui-eye{ width:44px; height:44px; }", "  .ui-check{ min-height:44px; }"]) expect([s, appCss.includes(s)]).toEqual([s, true]);
    expect(fnBody(app, "uiInput")).toContain('t(shown ? "ui.hideValue" : "ui.showValue")');
  });

  test("every uiSeg / uiCheck / uiInput call in app.d/mcp.js passes mcpBusy (the helpers no longer read it)", () => {
    const src = publicSource("app.d/mcp.js"), calls: string[] = [];
    for (const m of src.matchAll(/\bui(Seg|Check|Input)\(/g)) {
      let depth = 0, i = m.index! + m[0].length - 1, q = "";
      for (; i < src.length; i++) {
        const c = src[i];
        if (q) { if (c === "\\") i++; else if (c === q) q = ""; continue; }
        if (c === '"' || c === "'" || c === "`") q = c;
        else if (c === "(") depth++;
        else if (c === ")" && --depth === 0) break;
      }
      calls.push(src.slice(m.index!, i + 1));
    }
    expect(calls.length).toBeGreaterThan(30);
    expect(calls.filter((c) => !/\bmcpBusy\b/.test(c))).toEqual([]);
  });
});

// ---- app.d/mcp.js on a fake DOM: the fragment's own text run with stubs for what app.js gives it, and app.js's own
// form controls (uiSeg / uiCheck / uiInput, Stage 3.7s) run as they are
const CONTROLS = ["uiSeg", "uiCheck", "uiInput"].map((n) => `${fnBody(appSource(), n)}\n}\n`).join("");
type Harness = Record<string, any>;
function harness(answer: (path: string, opts?: { method?: string; body?: string }) => unknown, opts: { page?: string; tab?: string; projects?: any[] } = {}): Harness {
  const els = new Map<string, any>();
  const node = (tag: string) => {
    const e: any = new FakeEl(tag.toUpperCase());
    e.querySelector = () => null;
    e.querySelectorAll = () => [];
    e.contains = () => false;
    e.focus = () => {};
    e.remove = FakeNode.prototype.remove;
    return e;
  };
  const $ = (id: string) => { if (!els.has(id)) { const e = node("div"); e.id = id; els.set(id, e); } return els.get(id); };
  const calls: { path: string; method: string; body: any }[] = [];
  const confirms: any[] = [];
  const env: Record<string, unknown> = {
    window: { PiaynLib: UI }, $, calls, confirms,
    document: { ...fakeDoc, createElement: node, activeElement: null },
    App: { on() {}, onSse() {}, overlay() {}, settingsPane() {}, closeOverlays() {} },
    t: I18N.t, I18N: { dateTime: () => "Oct 22" }, fullTime: (ts: number) => (ts ? "Oct 22" : ""), requestErrorText: UI.requestErrorText, projects: opts.projects ?? [{ id: PID, name: "piayn", path: "/w/piayn" }], projectPlace: UI.projectPlace,
    projectLabel: (p: any) => p.name, displayPath: (p: string) => p, el: (tag: string, cls?: string, text?: string) => { const n = node(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; },
    icon: (name: string) => { const n = node("svg"); n.setAttribute("data-icon", name); return n; },
    radioGroup: () => {}, setRadio: (b: any, on: boolean) => b.setAttribute("aria-checked", String(on)), stepIndex: UI.stepIndex,
    backStack: { open() {}, close() {} }, openSettings: () => {}, CSS: { escape: (x: string) => x }, openExtension: (id: string) => calls.push({ path: `openExtension:${id}`, method: "UI", body: undefined }),
    addEventListener: () => {}, removeEventListener: () => {}, localStorage: undefined,
    confirmDanger: async (o: any) => { confirms.push({ title: o.title(), body: o.body(), ok: o.ok() }); return true; },
    api: async (path: string, o: { method?: string; body?: string } = {}) => { calls.push({ path, method: o.method || "GET", body: o.body ? JSON.parse(o.body) : undefined }); return answer(path, o); },
    page: opts.page ?? "settings", settingsTab: opts.tab ?? "mcp",
  };
  const keys = Object.keys(env);
  const src = publicSource("app.d/mcp.js");
  return new Function(...keys, `${CONTROLS}${extSwitchSource()}${uiHelperSource()}${src}
return { renderMcp, mcpCard, mcpToolCard, loadMcp, onMcpEvent, onMcpStreamOpen, onMcpSwitch, mcpApprove, mcpToolRow, mcpToolFilter, mcpLogDetails, mcpEditForm, mcpStartEdit, mcpSaveEdit, mcpAddOpen, mcpAddParse, mcpAddSubmit, mcpRevoke, mcpAck, calls, confirms, $,
  mcpAddClose, mcpSetScope, mcpFindLatest, get mcpMsg() { return mcpMsg; },
  set mcpScope(v) { mcpScope = v; },
  get mcpData() { return mcpData; }, set mcpData(v) { mcpData = v; }, set mcpDraft(v) { mcpDraft = v; }, get mcpDraft() { return mcpDraft; },
  set mcpAddDraft(v) { mcpAddDraft = v; }, get mcpAddDraft() { return mcpAddDraft; }, set mcpBusy(v) { mcpBusy = v; }, mcpLogs, mcpOpen, mcpDetails, mcpDiffs };`)(...keys.map((k) => env[k]));
}
/** Everything a fake tree shows or holds: its markup and every input's value, placeholder and title. */
const dump = (n: any): string => {
  const parts = [ser(n)];
  const walk = (x: any) => { for (const k of ["value", "placeholder", "title"]) if (typeof x[k] === "string") parts.push(x[k]); for (const c of x.childNodes || []) walk(c); };
  walk(n);
  return parts.join("\n");
};
const flush = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)); };

describe("app.d/mcp.js on a fake DOM", () => {
  test("a card, its ⋯ part and its edit form hold no secret value; a server's text stays text; a description is clipped at 300", async () => {
    const evil = `<img src=x onerror=alert(1)> ${SECRET.length}`;
    const s = view({ enabled: true, status: { config: "ok" }, approval: { state: "approved", at: 1, hash12: HASH.slice(0, 12) },
      instances: [{ project: null, state: "error", since: 1, error: { code: "mcp_exited", text: evil, at: 1 }, serverInfo: { name: evil, version: "1", protocol: "x" }, stale: false }],
      tools: { list: [{ name: "mcp__e2e__echo", original: "echo", title: "", description: "d".repeat(400) + evil, readOnlyHint: true, destructiveHint: false, openWorldHint: false, disabled: false, readOnly: false, state: "changed", previous: { description: evil, schemaChanged: true } }], at: 1 } });
    const h = harness((path) => (path.endsWith("/log") ? { stderr: [evil, "fine line"], install: evil } : list([s])));
    await h.loadMcp();
    h.mcpOpen.add(ID);
    h.mcpDetails.add(`${ID}:tools`);
    h.mcpDetails.add(`${ID}:log`);
    h.mcpDiffs.add(`${ID}:mcp__e2e__echo`);
    h.mcpLogs.set(ID, UI.mcpStderrLines({ stderr: [evil], install: evil }));
    h.renderMcp();
    const out = dump(h.$("smc-list"));
    expect(out).not.toContain(SECRET);
    expect(out).toContain("&lt;img src=x onerror=alert(1)>"); // drawn as characters (ser escapes & and <)
    expect(out).not.toMatch(/<img/);
    expect(out).toContain("d".repeat(299) + "…");
    expect(out).not.toContain("d".repeat(300));
    // the edit form: a secret's field is empty (placeholder "set, type to change"), never a value
    h.mcpStartEdit(h.mcpData.servers[0]);
    const form = dump(h.$("smc-list"));
    expect(form).not.toContain(SECRET);
    withLocale("ko", () => expect(form).toContain(I18N.t("mcp.secretKeep")));
    // every secret field is "new-password" (a browser fills a saved login into "off" password fields), the others "off";
    // the edit card is no <form> (no login-form heuristics)
    const inputs: any[] = [];
    const walk = (x: any) => { if (x.nodeName === "INPUT") inputs.push(x); for (const c of x.childNodes || []) walk(c); };
    walk(h.$("smc-list"));
    const pw = inputs.filter((x) => x.type === "password");
    expect(pw.length).toBeGreaterThan(0);
    expect([...new Set(pw.map((x) => x.autocomplete))]).toEqual(["new-password"]);
    expect([...new Set(inputs.filter((x) => x.type === "text").map((x) => x.autocomplete))]).toEqual(["off"]);
    expect(ser(h.$("smc-list"))).not.toContain("<form");
  });

  test("a tool's switches send only the list they change — the stored list with the exact name added or removed, its patterns kept; a badge's ack names the tool by its exposed name", async () => {
    const tool = (name: string, original: string, o: Record<string, any> = {}) => ({ name, original, title: "", description: "d", readOnlyHint: false, destructiveHint: false, openWorldHint: false, disabled: false, readOnly: false, state: "ok", ...o });
    const s = view({ enabled: true, status: { config: "ok" }, approval: { state: "approved", hash12: "x" },
      tools: { list: [tool("mcp__e2e__a", "a", { disabled: true }), tool("mcp__e2e__b", "b", { readOnly: true }), tool("mcp__e2e__c_x", "c.x", { state: "new" })], at: 1, disabled: ["a"], readOnly: ["b"] } });
    const h = harness((path) => (path === "/api/mcp" ? list([s]) : { ok: true }));
    await h.loadMcp();
    const srv = h.mcpData.servers[0];
    await h.mcpToolFilter(srv, srv.tools.list[2], "readOnly", true);
    await h.mcpToolFilter(srv, srv.tools.list[0], "disabled", false);
    const posts = h.calls.filter((c: any) => c.method === "POST").map((c: any) => c.body);
    expect(posts).toEqual([{ rev: 3, tools: { readOnly: ["b", "c.x"] } }, { rev: 3, tools: { disabled: [] } }]);
    // (Stage 3.7k) stored entries the list does not show stay: a prefix pattern and a tool not listed now. A tool the
    // pattern covers: its box is off-limits and says which pattern decides it
    const s2 = view({ enabled: true, status: { config: "ok" }, approval: { state: "approved", hash12: "x" },
      tools: { list: [tool("mcp__e2e__x1", "x1", { disabled: true, readOnly: true }), tool("mcp__e2e__b", "b")], at: 1, disabled: ["gone", "x*"], readOnly: ["x*"] } });
    const h2 = harness((path) => (path === "/api/mcp" ? list([s2]) : { ok: true }));
    await h2.loadMcp();
    const srv2 = h2.mcpData.servers[0];
    await h2.mcpToolFilter(srv2, srv2.tools.list[1], "disabled", true);
    await h2.mcpToolFilter(srv2, srv2.tools.list[1], "readOnly", true);
    expect(h2.calls.filter((c: any) => c.method === "POST").map((c: any) => c.body)).toEqual([{ rev: 3, tools: { disabled: ["gone", "x*", "b"] } }, { rev: 3, tools: { readOnly: ["x*", "b"] } }]);
    const boxes = (row: any) => { const out: any[] = []; const walk = (x: any) => { if (x.nodeName === "INPUT") out.push(x); for (const c of x.childNodes || []) walk(c); }; walk(row); return out.map((x) => [x.dataset.uiKey.split(":")[0], x.checked, x.disabled]); };
    expect(boxes(h2.mcpToolRow(srv2, srv2.tools.list[0]))).toEqual([["ro", true, true], ["use", false, true]]);
    expect(boxes(h2.mcpToolRow(srv2, srv2.tools.list[1]))).toEqual([["ro", false, false], ["use", true, false]]);
    withLocale("en", () => {
      const row = ser(h2.mcpToolRow(srv2, srv2.tools.list[0]));
      expect([row.includes(I18N.t("mcp.tool.offByPattern", { pattern: "x*" })), row.includes(I18N.t("mcp.tool.planByPattern", { pattern: "x*" }))]).toEqual([true, true]);
      // one full-width note under the row (not inside a disabled label, which dims it), and each box is described by it
      const r0 = h2.mcpToolRow(srv2, srv2.tools.list[0]), found: any[] = [];
      const walk = (x: any) => { if (x.nodeName === "INPUT" || x.className === "field-hint smc-tool-note") found.push(x); for (const c of x.childNodes || []) walk(c); };
      walk(r0);
      expect(found.map((x) => (x.nodeName === "INPUT" ? x.getAttribute("aria-describedby") : x.id))).toEqual([`smc-tool-${ID}-0 smc-tool-${ID}-0-note`, `smc-tool-${ID}-0 smc-tool-${ID}-0-note`, `smc-tool-${ID}-0-note`]);
      expect(row).not.toMatch(/<label[^]*field-hint[^]*<\/label>/);
      expect(ser(h2.mcpToolRow(srv2, srv2.tools.list[1]))).not.toContain("smc-tool-note");
    });
    // a tool whose own name is not a plain name (`re*` stored as it is would be a prefix pattern for `remove_all`): its
    // boxes are off-limits with a note, and a switch stores nothing
    const s3 = view({ enabled: true, status: { config: "ok" }, approval: { state: "approved", hash12: "x" },
      tools: { list: [tool("mcp__e2e__re_", "re*"), tool("mcp__e2e__remove_all", "remove_all")], at: 1, disabled: [], readOnly: [] } });
    const h3 = harness((path) => (path === "/api/mcp" ? list([s3]) : { ok: true }));
    await h3.loadMcp();
    const srv3 = h3.mcpData.servers[0];
    expect(boxes(h3.mcpToolRow(srv3, srv3.tools.list[0]))).toEqual([["ro", false, true], ["use", true, true]]);
    expect(boxes(h3.mcpToolRow(srv3, srv3.tools.list[1]))).toEqual([["ro", false, false], ["use", true, false]]);
    withLocale("en", () => expect(ser(h3.mcpToolRow(srv3, srv3.tools.list[0]))).toContain(I18N.t("mcp.tool.notPlain")));
    await h3.mcpToolFilter(srv3, srv3.tools.list[0], "readOnly", true);
    await h3.mcpToolFilter(srv3, srv3.tools.list[0], "disabled", true);
    expect(h3.calls.filter((c: any) => c.method === "POST")).toEqual([]);
    expect([UI.mcpToolPlain("re*"), UI.mcpToolPlain("a b"), UI.mcpToolPlain("c.x-1_"), UI.mcpToolList(["b"], "re*", true), UI.mcpToolList(["re*"], "re*", false)]).toEqual([false, false, true, ["b"], ["re*"]]);
    // the "new" badge's acknowledge button posts the exposed name (the route's TOOL_NAME; original names may not fit it)
    const row = h.mcpToolRow(srv, srv.tools.list[2]);
    const btns: any[] = [];
    const walk = (x: any) => { if (x.nodeName === "BUTTON" && x.dataset?.uiKey?.startsWith("ack:")) btns.push(x); for (const c of x.childNodes || []) walk(c); };
    walk(row);
    btns[0].onclick();
    await flush();
    expect(h.calls.at(-2)).toEqual({ path: `/api/mcp/${ID}/tools/ack`, method: "POST", body: { names: ["mcp__e2e__c_x"] } });
  });

  test("revoke: the card says needs approval (not changed); accept reads every server, also from a project's view; on / off always shows", async () => {
    let approved = true;
    const glob = view({ enabled: true, status: { config: "ok" } });
    const own = view({ id: "mzzzzzzzzzz", name: "e2e", scope: "project", projectId: PID, projectName: "piayn", enabled: true });
    const other = view({ id: "myyyyyyyyyy", name: "elsewhere", scope: "project", projectId: "pzzzzzzzzzz", projectName: "other" });
    const h = harness((path, o) => {
      if (path.endsWith("/approve") && o?.method === "POST") { approved = false; return { ok: true }; }
      if (path === "/api/mcp/ack") return { ok: true };
      const ap = approved ? { approval: { state: "approved", hash12: HASH.slice(0, 12) } } : {};
      const g = { ...glob, ...ap };
      if (path === "/api/mcp") return list([g, own, other], { configChanged: { at: 42 } });
      if (path === `/api/mcp?project=${PID}`) return list([g, own], { configChanged: { at: 42 }, enabled: false });
      return { ok: true };
    });
    await h.loadMcp();
    await h.mcpRevoke(h.mcpData.servers[0]);
    withLocale("ko", () => {
      const card = ser(h.$("smc-list"));
      expect(card).toContain(I18N.t("mcp.ap.needed"));
      expect(card).not.toContain(I18N.t("mcp.ap.again"));
      expect(card).toContain(`role="radiogroup" aria-label="${I18N.t("mcp.onOff", { name: "e2e" })}"`); // on / off although it needs approval
    });
    // a project's view: a global server shadowed by the project's own of that name shows so, also with the switch off
    h.mcpScope = PID;
    h.mcpData = null;
    await h.loadMcp();
    withLocale("ko", () => expect(ser(h.$("smc-list"))).toContain(`<span class="smc-grow-note">${I18N.t("mcp.eff.shadowed", { name: "e2e" })}</span></div>`));
    // (Stage 3.7r) the project's server of that name turned off hides nothing: the global row keeps its on / off here
    own.enabled = false;
    h.mcpData = null;
    await h.loadMcp();
    withLocale("ko", () => {
      const out = ser(h.$("smc-list"));
      expect([out.includes(I18N.t("mcp.eff.shadowed", { name: "e2e" })), out.includes(`aria-label="${I18N.t("mcp.here", { name: "e2e" })}"`), out.includes('data-effective="shadowed"')]).toEqual([false, true, false]);
    });
    // accept: the dialog lists every server on disk (GET /api/mcp, no project), then POSTs its time
    await h.mcpAck();
    expect(h.confirms.at(-1).body.map((r: string[]) => r[1])).toContain("elsewhere");
    expect(h.calls.filter((c: any) => c.method === "POST").at(-1)).toEqual({ path: "/api/mcp/ack", method: "POST", body: { at: 42 } });
  });

  test("Stage 3.7k: a server approved and then changed says \"approve again\" from the first load (the server's \"changed\"), with its Approve button", async () => {
    const h = harness((path) => (path === "/api/mcp" ? list([view({ enabled: true, approval: { state: "changed", hash12: HASH.slice(0, 12) } })]) : { ok: true }));
    await h.loadMcp();
    withLocale("ko", () => {
      h.renderMcp();
      const all: any[] = [];
      const walk = (x: any) => { all.push(x); for (const c of x.childNodes || []) walk(c); };
      walk(h.$("smc-list"));
      const card = all.find((x) => x.dataset?.mcpId === ID);
      const ap = all.find((x) => /\bsmc-ap\b/.test(x.className || ""));
      expect([ap.dataset.state, ap.textContent.includes(I18N.t("mcp.ap.again")), "attn" in card.dataset, all.some((x) => x.dataset?.uiKey === `approve:${ID}`)]).toEqual(["needed", true, true, true]);
    });
    expect(appSource()).not.toContain("mcpSeenApproved"); // no page-local memory of approvals: a reload says the same
  });

  test("loadMcp sends nothing while an edit draft, a dirty add form or a change is open; the stream-open handler only while the tab shows", async () => {
    const h = harness(() => list([view()]));
    h.mcpDraft = { id: ID };
    await h.loadMcp();
    h.mcpDraft = null;
    h.mcpAddDraft = { dirty: true };
    await h.loadMcp();
    h.mcpAddDraft = null;
    h.mcpBusy = true;
    await h.loadMcp();
    expect(h.calls).toEqual([]);
    h.mcpBusy = false;
    await h.loadMcp();
    expect(h.calls.map((c: any) => c.path)).toEqual(["/api/mcp"]);
    for (const [page, tab] of [["chat", "mcp"], ["settings", "extensions"]]) {
      const hid = harness(() => list([]), { page, tab });
      hid.onMcpStreamOpen();
      hid.onMcpEvent({ data: JSON.stringify({ rev: 9, boot: "b1", config: true, instances: [], install: [] }) });
      await flush();
      expect([page, tab, hid.calls]).toEqual([page, tab, []]);
    }
    h.onMcpStreamOpen();
    await flush();
    expect(h.calls.length).toBe(2);
  });

  test("(Stage 4.8g, D243) an `mcp` event heard while GET /api/mcp is on its way is merged into its answer (the same revision)", async () => {
    const body = () => list([view({ enabled: true, status: { config: "ok" }, approval: { state: "approved", hash12: "x" }, tools: { list: [], at: 1 } })]);
    let held: (() => void)[] | null = null;
    const h = harness(() => (held ? new Promise((go) => held!.push(() => go(body()))) : body()));
    await h.loadMcp();
    held = [];
    const p = h.loadMcp();
    await flush();
    h.onMcpEvent({ data: JSON.stringify({ rev: 5, boot: "b1", config: false, instances: [{ id: ID, project: null, state: "ready", tools: 3, error: null }], install: [] }) });
    held.shift()!(); // the answer the server made before the server was running
    await p;
    withLocale("ko", () => expect(ser(h.$("smc-list"))).toContain(`${I18N.t("mcp.st.running")} · ${I18N.t("mcp.tools", { count: 3 })}`)); // (the old code: not running)
  });

  test("event: mcp — the same revision updates a card's state with no request; a newer one loads the list; the switch event follows", async () => {
    const h = harness(() => list([view({ enabled: true, status: { config: "ok" }, approval: { state: "approved", hash12: "x" }, tools: { list: [], at: 1 } })])); // (listed: Stage 3.7u)
    await h.loadMcp();
    const n = h.calls.length;
    h.onMcpEvent({ data: JSON.stringify({ rev: 5, boot: "b1", config: false, instances: [{ id: ID, project: null, state: "ready", tools: 3, error: null }], install: [] }) });
    await flush();
    expect(h.calls.length).toBe(n);
    withLocale("ko", () => expect(ser(h.$("smc-list"))).toContain(`${I18N.t("mcp.st.running")} · ${I18N.t("mcp.tools", { count: 3 })}`));
    h.onMcpEvent({ data: JSON.stringify({ rev: 6, boot: "b1", config: true, instances: [], install: [] }) });
    await flush();
    expect(h.calls.length).toBe(n + 1);
    h.onMcpSwitch({ data: JSON.stringify({ extensions: [{ id: "mcp", on: false }] }) });
    await flush();
    expect(h.calls.length).toBe(n + 2);
    h.onMcpSwitch({ data: JSON.stringify({ extensions: [{ id: "spend", on: true }] }) });
    await flush();
    expect(h.calls.length).toBe(n + 2);
  });

  test("approve: GET the spec, the dialog shows it, POST the hash; a stale hash opens the dialog again on the new spec; then turns it on", async () => {
    let posts = 0;
    const spec = { transport: "stdio", scope: "global", projectId: null, install: { seq: 0 }, stdio: { launch: { kind: "command", command: "/opt/fake-mcp.ts", args: ["--name", "e2e"] }, env: [{ name: "API_TOKEN", secret: true }], passEnv: [], cwd: "neutral", allowInstallScripts: false, allowBuild: false, allowRepoHooks: false, reachesHome: false, resolved: { command: "/opt/fake-mcp.ts" } } };
    const h = harness((path, o) => {
      if (path.endsWith("/approve") && (!o || !o.method)) return { hash: posts ? HASH.replace("ab", "cd") : HASH, spec, notes: { projectName: null, warnings: [], needed: true } };
      if (path.endsWith("/approve")) { posts++; if (posts === 1) throw Object.assign(new Error("stale"), { code: "mcp_approval_stale" }); return { ok: true }; }
      return path === "/api/mcp" ? list([view()]) : { ok: true };
    });
    await h.loadMcp();
    await h.mcpApprove(h.mcpData.servers[0], true);
    expect(h.confirms.length).toBe(2);
    const shown = h.confirms[0].body.map((r: string[]) => r[1]);
    expect(shown).toContain("/opt/fake-mcp.ts");
    expect(shown.at(-1)).toBe(HASH.slice(0, 12));
    const writes = h.calls.filter((c: any) => c.method === "POST").map((c: any) => [c.path, c.body]);
    expect(writes).toEqual([[`/api/mcp/${ID}/approve`, { hash: HASH }], [`/api/mcp/${ID}/approve`, { hash: HASH.replace("ab", "cd") }], [`/api/mcp/${ID}/enable`, { on: true }]]);
  });

  test("a session's MCP tool card (toolCard 57): the server icon, the server's tool name, the badge after it, all text; nothing without item.mcp", () => {
    const h = harness(() => list([]));
    // a tool card's summary as fillTool builds it (app.js): status icon, tool icon, verb, target, chevron
    const mk = (tag: string, cls: string, text?: string) => { const e: any = new FakeEl(tag); e.className = cls; if (text !== undefined) e.textContent = text; return e; };
    const card = (name: string) => {
      const n: any = mk("DETAILS", "tool"), s: any = mk("SUMMARY", "");
      s.append(mk("svg", "i st"), mk("svg", "i ti"), mk("SPAN", "verb", name), mk("CODE", "target", '{"text":"e2e"}'), mk("svg", "i chev"));
      n.append(s);
      const all = (x: any): any[] => [x, ...x.childNodes.flatMap(all)];
      n.querySelector = (sel: string) => all(n).find((x) => (sel.startsWith(".") ? String(x.className).split(" ").includes(sel.slice(1)) : x.nodeName === sel.toUpperCase())) ?? null;
      s.querySelector = n.querySelector;
      for (const x of all(n)) {
        x.replaceWith = (y: any) => { x.parentNode.insertBefore(y, x); x.remove(); };
        x.after = (y: any) => x.parentNode.insertBefore(y, x.nextSibling);
        x.prepend = (y: any) => x.insertBefore(y, x.firstChild);
        x.classList = { add: (c: string) => { if (!String(x.className).split(" ").includes(c)) x.className = `${x.className} ${c}`.trim(); } };
      }
      return { n, s };
    };
    const evil = "<img src=x onerror=alert(1)>";
    withLocale("ko", () => {
      const { n, s } = card("mcp__e2e__echo");
      h.mcpToolCard(n, { type: "tool", name: "mcp__e2e__echo", status: "done", mcp: { server: "e2e", transport: "stdio", scope: "global", tool: `echo${evil}` } });
      const kids = s.childNodes.map((x: any) => x.className);
      expect(kids).toEqual(["i st", "", "verb smc-tc-verb", "pill smc-tc", "target", "i chev"]);
      expect(s.childNodes[1].getAttribute("data-icon")).toBe("server");
      expect(s.childNodes[2].textContent).toBe(`echo${evil}`); // text, not markup
      expect(ser(s)).not.toMatch(/<img/);
      expect(s.childNodes[3].textContent).toBe(I18N.t("mcp.card.host", { server: "e2e" }));
      expect(s.childNodes[3].childNodes.map((x: any) => [x.className, x.textContent])).toEqual([["smc-tc-a", I18N.t("mcp.card.name", { server: "e2e" })], ["smc-tc-b", I18N.t("mcp.card.host", { server: "e2e" }).slice(I18N.t("mcp.card.name", { server: "e2e" }).length)]]);
      expect([s.childNodes[3].title, s.childNodes[3].dataset.host]).toEqual([I18N.t("mcp.card.hostTitle", { server: "e2e" }), "1"]);
      // a second emit on the same summary (fillTool rebuilds it first; if not): no second badge
      h.mcpToolCard(n, { type: "tool", name: "mcp__e2e__echo", mcp: { server: "e2e", transport: "stdio" } });
      expect(s.childNodes.filter((x: any) => /smc-tc\b/.test(x.className) && x.className.includes("pill")).length).toBe(1);
      // HTTP: no "host"; no tool name: the verb stays
      const r = card("mcp__gh__search");
      h.mcpToolCard(r.n, { type: "tool", name: "mcp__gh__search", mcp: { server: "gh", transport: "http" } });
      expect([r.s.childNodes[2].textContent, r.s.childNodes[3].textContent, r.s.childNodes[3].dataset.host]).toEqual(["mcp__gh__search", "MCP · gh", "0"]);
      // no item.mcp: no badge, icon or name change (a running call, a blocked or interrupted one); an mcp__ name's verb
      // only gets the layout class that lets it give way on a phone; any other tool: untouched
      const run = card("mcp__playwright__browser_take_screenshot");
      h.mcpToolCard(run.n, { name: "mcp__playwright__browser_take_screenshot", status: "running" });
      expect(run.s.childNodes.map((x: any) => x.className)).toEqual(["i st", "i ti", "verb smc-tc-verb", "target", "i chev"]);
      expect(run.s.childNodes[2].textContent).toBe("mcp__playwright__browser_take_screenshot");
      const rd = card("read");
      const before = ser(rd.s);
      h.mcpToolCard(rd.n, { name: "read", args: { path: "a" } });
      expect(ser(rd.s)).toBe(before);
    });
  });

  test("a change in flight (mcpBusy) disables every control the shared helpers draw, in a card, its edit form and the add card", async () => {
    const s = view({ enabled: true, status: { config: "ok" }, approval: { state: "approved", hash12: "x" } });
    const h = harness(() => list([s]));
    await h.loadMcp();
    h.mcpOpen.add(ID);
    h.mcpStartEdit(h.mcpData.servers[0]);
    h.mcpAddOpen();
    const controls = () => {
      const out: any[] = [];
      const walk = (x: any) => { if (x.dataset?.uiKey && ["INPUT", "BUTTON"].includes(x.nodeName)) out.push(x); for (const c of x.childNodes || []) walk(c); };
      walk(h.$("smc-list"));
      walk(h.$("smc-add"));
      return out;
    };
    h.mcpBusy = true;
    h.renderMcp();
    const busy = controls();
    // a segment's radios, checkboxes, text and password inputs (and the fragment's own buttons) are all there, all disabled
    expect([...new Set(busy.map((x) => x.className.split(" ")[0]).filter((c) => ["seg-btn", "ui-check-input", "ui-input-field"].includes(c)))].sort()).toEqual(["seg-btn", "ui-check-input", "ui-input-field"]);
    expect(busy.some((x) => x.className === "ui-input-field" && x.type === "password")).toBe(true);
    expect(busy.filter((x) => !x.disabled).map((x) => x.dataset.uiKey)).toEqual([]);
    h.mcpBusy = false;
    h.renderMcp();
    const idle = controls();
    expect(["e:name", "e:mask:true", "a:mode:direct"].map((k) => idle.find((x) => x.dataset.uiKey === k)?.disabled)).toEqual([false, false, false]);
  });

  test("a docker server's card has no \"check for updates\" (no registry lookup for images); npm's has", async () => {
    const ok = { enabled: true, status: { config: "ok" }, approval: { state: "approved", hash12: "x" } };
    const npm = view({ ...ok, launch: { ...view().launch, kind: "npm", package: "@x/y", version: "1.0.0" }, install: { ...view().install, state: "installed", version: "1.0.0" } });
    const docker = view({ ...ok, id: "mzzzzzzzzzz", name: "dock", launch: { ...view().launch, kind: "docker", image: "mcp/x", tag: "1" }, install: { ...view().install, state: "installed" } });
    const h = harness(() => list([npm, docker]));
    await h.loadMcp();
    const keys: string[] = [];
    const walk = (x: any) => { if (x.dataset?.uiKey) keys.push(x.dataset.uiKey); for (const c of x.childNodes || []) walk(c); };
    walk(h.$("smc-list"));
    expect(keys).toContain(`check:${ID}`);
    expect(keys).not.toContain("check:mzzzzzzzzzz");
    expect(keys).toContain("edit:mzzzzzzzzzz");
  });

  test("add by paste: the secret leaves the text before it is sent, comes back only as the apply's value; a renamed server gets an edit", async () => {
    const created = view({ name: "e2e" });
    const h = harness((path, o) => {
      const body = o && o.body ? JSON.parse(o.body) : null;
      if (path === "/api/mcp/import" && body && !body.apply) return { ok: true, candidates: [{ name: "fake-mcp", transport: "stdio", launch: { kind: "command", display: "/opt/fake-mcp.ts --name e2e", package: null, version: null, image: null }, env: [{ name: "API_TOKEN", secret: true, set: false }], headers: [], versionNeeded: false, issues: [], warnings: [] }] };
      if (path === "/api/mcp/import") return { ok: true, created: [created], skipped: [], rev: 6 };
      return path === "/api/mcp" ? list([created]) : { ok: true };
    });
    await h.loadMcp();
    h.mcpAddOpen();
    h.mcpAddDraft.text = `API_TOKEN=${SECRET} /opt/fake-mcp.ts --name e2e`;
    await h.mcpAddParse();
    expect(dump(h.$("smc-add"))).toContain("API_TOKEN"); // the field, filled
    h.mcpAddDraft.parsed.picks[0].name = "e2e";
    h.mcpAddDraft.parsed.picks[0].unattended = true;
    await h.mcpAddSubmit();
    const posts = h.calls.filter((c: any) => c.method === "POST");
    expect(posts[0]).toEqual({ path: "/api/mcp/import", method: "POST", body: { text: "API_TOKEN= /opt/fake-mcp.ts --name e2e", scope: "global", apply: false } });
    // (Stage 3.7r) the name typed goes with the create (a text name taken here is then no refusal); the switches after,
    // on the server created under that name
    expect(posts[1].body).toEqual({ text: "API_TOKEN= /opt/fake-mcp.ts --name e2e", scope: "global", apply: true, pick: ["fake-mcp"], values: { "fake-mcp": { env: { API_TOKEN: SECRET }, name: "e2e" } } });
    expect(posts.slice(2)).toEqual([{ path: `/api/mcp/${ID}`, method: "POST", body: { rev: 3, unattended: true } }]);
    expect(h.mcpAddDraft).toBeNull();
    expect(dump(h.$("smc-add"))).not.toContain(SECRET);
  });

  // ---- Stage 3.7r: the live check's UI findings
  /** Every element under `n` (depth first). */
  const all = (n: any): any[] => { const out: any[] = []; const walk = (x: any) => { out.push(x); for (const c of x.childNodes || []) walk(c); }; walk(n); return out; };
  const keyed = (n: any, key: string) => all(n).find((x) => x.dataset?.uiKey === key);
  const keysOf = (n: any) => all(n).map((x) => x.dataset?.uiKey).filter(Boolean);
  const fail = (code: string, params?: Record<string, unknown>) => { throw Object.assign(new Error(code), { code, ...(params ? { params } : {}) }); };
  const ready = { enabled: true, status: { config: "ok" }, approval: { state: "approved", hash12: "x" }, tools: { list: [], at: 1 } };

  test("Stage 3.7r: an install that failed offers [Retry install] (no test / start); an HTTP card starts, stops and restarts; never listed says [Test]", async () => {
    const failed = view({ ...ready, status: { config: "needs_install" }, launch: { ...view().launch, kind: "npm", package: "@x/y", version: "1.0.0" },
      install: { ...view().install, state: "failed", error: "npm failed (exit 1)" }, instances: [{ project: null, state: "install_failed", since: 1, error: { code: "mcp_install_failed", text: "npm failed", at: 1 } }] });
    const remote = view({ ...ready, id: "mzzzzzzzzzz", name: "wiki", transport: "http", launch: undefined, env: [], http: { origin: "https://8.8.8.8", net: "public", auth: "none" }, secrets: { env: [], headers: [] }, approval: { state: "not_needed", hash12: "x" },
      instances: [{ project: null, state: "ready", since: 1, serverInfo: { name: "wiki", version: "1", protocol: "2025-11-25" } }] });
    const fresh = view({ ...ready, id: "myyyyyyyyyy", name: "fresh", tools: { list: [], at: null } });
    const h = harness((path) => (path === "/api/mcp" ? list([failed, remote, fresh]) : { ok: true }));
    await h.loadMcp();
    h.mcpOpen.add("mzzzzzzzzzz");
    withLocale("ko", () => {
      h.renderMcp();
      const keys = keysOf(h.$("smc-list"));
      expect([keys.includes(`install:${ID}`), keys.includes(`test:${ID}`), keys.includes(`start:${ID}`)]).toEqual([true, false, false]);
      expect(keyed(h.$("smc-list"), `install:${ID}`).textContent).toBe(I18N.t("mcp.installRetry"));
      expect(["stop:mzzzzzzzzzz", "restart:mzzzzzzzzzz", "test:mzzzzzzzzzz", "test:myyyyyyyyyy", "start:myyyyyyyyyy"].map((k) => keys.includes(k))).toEqual([true, true, true, true, true]);
      const card = all(h.$("smc-list")).find((x) => x.dataset?.mcpId === "myyyyyyyyyy");
      expect([card.dataset.tone, card.textContent.includes(I18N.t("mcp.st.not_listed")), card.textContent.includes(I18N.t("mcp.hint.notListed"))]).toEqual(["warn", true, true]);
    });
    // [Retry install]: the same install route (no new approval)
    keyed(h.$("smc-list"), `install:${ID}`).onclick();
    await flush();
    expect(h.calls.filter((c: any) => c.method === "POST").map((c: any) => c.path)).toEqual([`/api/mcp/${ID}/install`]);
  });

  test("Stage 3.7u: an auto-list that failed on a server never listed shows its error with the not-listed hint (shadowsEmpty for a twin); a listed one only the error", async () => {
    const err = (code: string, text = "t") => ({ project: null, state: "error", since: 1, error: { code, text, at: 1 } });
    const never = { ...ready, tools: { list: [], at: null } };
    const failed = view({ ...never, instances: [err("mcp_protocol")] });
    const backoff = view({ ...never, id: "mxxxxxxxxxx", name: "slow", instances: [{ project: null, state: "backoff", since: 1, retryInSec: 2, error: { code: "mcp_spawn_failed", text: "t", at: 1 } }] });
    const listed = view({ ...ready, id: "mwwwwwwwwww", name: "known", instances: [err("mcp_protocol")] });
    const twin = view({ ...never, id: "myyyyyyyyyy", name: "e2e", scope: "project", projectId: PID, projectName: "P", instances: [err("mcp_spawn_failed")] });
    // a public remote server's own sentence comes first, then the hint
    const remote = view({ ...never, id: "mzzzzzzzzzz", name: "wiki", transport: "http", launch: undefined, env: [], http: { origin: "https://8.8.8.8", net: "public", auth: "none" }, secrets: { env: [], headers: [] }, approval: { state: "not_needed", hash12: "x" }, instances: [err("mcp_http_error", "upstream said no")] });
    const h = harness((path) => (path.startsWith("/api/mcp") ? list([failed, backoff, listed, twin, remote], { effective: [{ id: "myyyyyyyyyy", source: "project", shadows: ID }] }) : { ok: true }));
    await h.loadMcp();
    withLocale("ko", () => {
      h.renderMcp();
      const hintOf = (id: string) => { const card = all(h.$("smc-list")).find((x) => x.dataset?.mcpId === id); return all(card).find((x: any) => /smc-card-hint/.test(x.className || ""))?.textContent ?? ""; };
      const cardText = (id: string) => all(h.$("smc-list")).find((x) => x.dataset?.mcpId === id).textContent;
      expect([cardText(ID).includes(I18N.t("err.mcp_protocol")), hintOf(ID)]).toEqual([true, I18N.t("mcp.hint.notListed")]);
      expect(hintOf("mxxxxxxxxxx")).toBe(I18N.t("mcp.hint.notListed"));
      expect(hintOf("mwwwwwwwwww")).toBe("");
      expect(hintOf("myyyyyyyyyy")).toBe(I18N.t("mcp.hint.shadowsEmpty"));
      expect(hintOf("mzzzzzzzzzz")).toBe(`upstream said no ${I18N.t("mcp.hint.notListed")}`);
    });
  });

  test("Stage 3.7u: the approve dialog says a server that is on starts (or connects) once now to list its tools", () => {
    for (const l of I18N_LOCALES) withLocale(l, () => {
      const host = UI.mcpApprovalBody({ transport: "stdio", scope: "global", projectId: null, install: { seq: 0 } }, {}, HASH);
      const remote = UI.mcpApprovalBody({ transport: "http", scope: "global", projectId: null, install: { seq: 0 }, http: { origin: "http://10.0.0.5", net: "private" } }, {}, HASH);
      expect([l, host[1], remote[1]]).toEqual([l, ["cf-note smc-ap-w", I18N.t("mcp.ap.listsNow")], ["cf-note smc-ap-w", I18N.t("mcp.ap.listsNowRemote")]]);
      expect([l, /\{|mcp\.ap/.test(host[1][1] + remote[1][1])]).toEqual([l, false]);
    });
  });

  test("Stage 3.7r: the parse's line warns when nothing can be added, goes with [Cancel] and a view switch; the added line says \"needs approval\" only when one does", async () => {
    let answer: any = null;
    const created = (state: string) => view({ id: "mzzzzzzzzzz", name: "wiki", transport: "http", launch: undefined, approval: { state, hash12: "x" } });
    const h = harness((path, o) => {
      const body = o && o.body ? JSON.parse(o.body) : null;
      if (path === "/api/mcp/import" && body && !body.apply) return answer;
      if (path === "/api/mcp/import") return { ok: true, created: [created(body.values?.wiki?.state ?? "not_needed")], skipped: [], rev: 6 };
      if (path === "/api/mcp" && o?.method === "POST") return { ok: true, server: created(body.name === "pub" ? "not_needed" : "needed"), rev: 6 };
      return list([]);
    });
    await h.loadMcp();
    h.mcpAddOpen();
    h.mcpAddDraft.text = "claude mcp list";
    answer = { ok: true, candidates: [{ name: "claude", transport: "stdio", env: [], headers: [], versionNeeded: false, issues: [{ code: "client_install_line", params: { client: "claude" } }], warnings: [] }] };
    await h.mcpAddParse();
    withLocale("ko", () => {
      expect([h.$("smc-msg").className, h.$("smc-msg").textContent]).toEqual(["pv-meta warn", I18N.t("mcp.parsedBlocked", { count: 1 })]);
      expect(dump(h.$("smc-add"))).toContain(I18N.t("err.mcp_client_install_line", { client: "claude" }));
    });
    h.mcpAddClose();
    expect([h.mcpMsg, h.$("smc-msg").hidden, h.$("smc-msg").textContent]).toEqual([null, true, ""]);
    // a public https server needs no approval: "added (off)"; an import of one likewise
    h.mcpAddOpen();
    Object.assign(h.mcpAddDraft, { mode: "direct" });
    Object.assign(h.mcpAddDraft.direct, { transport: "http", name: "pub", url: "https://8.8.8.8/mcp" });
    await h.mcpAddSubmit();
    withLocale("ko", () => expect(h.$("smc-msg").textContent).toBe(I18N.t("mcp.addedOff", { name: "pub" })));
    h.mcpAddOpen();
    Object.assign(h.mcpAddDraft, { mode: "direct" });
    Object.assign(h.mcpAddDraft.direct, { transport: "http", name: "priv", url: "http://10.0.0.1/mcp" });
    await h.mcpAddSubmit();
    withLocale("ko", () => expect(h.$("smc-msg").textContent).toBe(I18N.t("mcp.added", { name: "priv" })));
    h.mcpAddOpen();
    h.mcpAddDraft.text = "https://mcp.example.com/mcp";
    answer = { ok: true, candidates: [{ name: "wiki", transport: "http", origin: "https://mcp.example.com", env: [], headers: [], versionNeeded: false, issues: [], warnings: [] }] };
    await h.mcpAddParse();
    expect(h.$("smc-msg").className).toBe("pv-meta ok");
    await h.mcpAddSubmit();
    withLocale("ko", () => expect(h.$("smc-msg").textContent).toBe(I18N.t("mcp.addedNOff", { count: 1 })));
    // a view switch: the line about the other view goes
    h.mcpSetScope(PID);
    expect([h.mcpMsg, h.$("smc-msg").hidden]).toEqual([null, true]);
  });

  test("Stage 3.7r: the add preview — the name's hint follows the typing and says when a server here has it; the version's warning goes once exact; [Find latest version] fills it", async () => {
    const h = harness((path, o) => {
      const body = o && o.body ? JSON.parse(o.body) : null;
      if (path === "/api/mcp/import") return { ok: true, candidates: [{ name: "playwright", transport: "stdio", launch: { kind: "npm", display: "npx @playwright/mcp@?", package: "@playwright/mcp", version: null, image: null }, env: [], headers: [], versionNeeded: true, issues: [], warnings: [] }] };
      if (path === "/api/mcp/latest") return body.package === "@playwright/mcp" ? { ok: true, latest: "0.0.83" } : fail("bad_mcp");
      return list([view({ name: "taken" })]);
    });
    await h.loadMcp();
    h.mcpAddOpen();
    h.mcpAddDraft.text = "npx @playwright/mcp@latest --headless";
    await h.mcpAddParse();
    withLocale("ko", () => {
      const add = h.$("smc-add");
      const nameIn = keyed(add, "a:0:name"), verIn = keyed(add, "a:0:version");
      const hintOf = (inp: any) => { let f = inp.parentNode; while (f && !/\bsmc-field\b/.test(f.className)) f = f.parentNode; return all(f).find((x) => x.nodeName === "P"); };
      const boxOf = (inp: any) => inp.parentNode;
      expect([hintOf(nameIn).textContent, hintOf(verIn).textContent, /ui-input-warn/.test(boxOf(verIn).className)]).toEqual([I18N.t("mcp.nameHint", { name: "playwright" }), I18N.t("mcp.versionNeeded"), true]);
      nameIn.value = "taken";
      nameIn.oninput();
      expect([hintOf(nameIn).textContent, hintOf(nameIn).className, /ui-input-warn/.test(boxOf(nameIn).className)]).toEqual([I18N.t("mcp.nameTaken"), "field-hint smc-hint-warn", true]);
      nameIn.value = "pw-x";
      nameIn.oninput();
      expect([hintOf(nameIn).textContent, /ui-input-warn/.test(boxOf(nameIn).className)]).toEqual([I18N.t("mcp.nameHint", { name: "pw_x" }), false]);
      verIn.value = "0.0.82";
      verIn.oninput();
      expect([hintOf(verIn).textContent, /ui-input-warn/.test(boxOf(verIn).className)]).toEqual([I18N.t("mcp.versionHint"), false]);
    });
    keyed(h.$("smc-add"), "a:0:latest").onclick();
    await flush();
    expect(h.calls.filter((c: any) => c.method === "POST").at(-1)).toEqual({ path: "/api/mcp/latest", method: "POST", body: { kind: "npm", package: "@playwright/mcp" } });
    expect([h.mcpAddDraft.parsed.picks[0].version, keyed(h.$("smc-add"), "a:0:version").value]).toEqual(["0.0.83", "0.0.83"]);
    withLocale("ko", () => expect(h.$("smc-msg").textContent).toBe(I18N.t("mcp.latestFilled", { version: "0.0.83" })));
    expect([UI.mcpVersionExact("npm", "0.0.83"), UI.mcpVersionExact("npm", "latest"), UI.mcpVersionExact("npm", "^1.2.0"), UI.mcpVersionExact("pypi", "1.0rc1"), UI.mcpVersionExact("pypi", ">=1"), UI.mcpVersionExact("docker", "1")]).toEqual([true, false, false, true, false, false]);
  });

  test("Stage 3.7r: a refused direct line is said under the line (the field marked); a limit out of range is said under its field and nothing is sent; the limits carry their range", async () => {
    const h = harness((path, o) => {
      if (path === "/api/mcp" && o?.method === "POST") return fail("mcp_version_needed");
      if (path === `/api/mcp/${ID}` && o?.method === "POST") return fail("mcp_bad_limits", { field: "callSec", min: 1, max: 1800 });
      return list([view({ ...ready })]);
    });
    await h.loadMcp();
    h.mcpAddOpen();
    Object.assign(h.mcpAddDraft, { mode: "direct" });
    Object.assign(h.mcpAddDraft.direct, { name: "pw", line: "npx @playwright/mcp@latest" });
    await h.mcpAddSubmit();
    withLocale("ko", () => {
      const line = keyed(h.$("smc-add"), "a:d:line");
      const f = line.parentNode.parentNode;
      expect([line.getAttribute("aria-invalid"), all(f).find((x: any) => x.nodeName === "P").textContent, all(f).find((x: any) => x.nodeName === "P").className]).toEqual(["true", I18N.t("err.mcp_version_needed"), "field-hint smc-hint-error"]);
    });
    // the edit form: every limit input has its range; 4 for outputKiB: nothing sent, the field marked with its label
    h.mcpAddClose();
    h.mcpStartEdit(h.mcpData.servers[0]);
    const lim = (k: string) => keyed(h.$("smc-list"), `e:lim:${k}`);
    expect(["startSec", "callSec", "callMaxMin", "idleMin", "outputKiB"].map((k) => [k, lim(k).min, lim(k).max])).toEqual([["startSec", "1", "180"], ["callSec", "1", "1800"], ["callMaxMin", "1", "30"], ["idleMin", "0", "1440"], ["outputKiB", "8", "512"]]);
    const posts = () => h.calls.filter((c: any) => c.method === "POST").length;
    const before = posts();
    h.mcpDraft.limits.outputKiB = "4";
    await h.mcpSaveEdit(h.mcpData.servers[0]);
    expect(posts()).toBe(before);
    withLocale("ko", () => {
      const text = I18N.t("err.mcp_bad_limits", { field: I18N.t("mcp.lim.outputKiB"), min: 8, max: 512 });
      expect([lim("outputKiB").getAttribute("aria-invalid"), h.$("smc-msg").textContent, dump(h.$("smc-list")).includes(text), h.mcpDetails.has(`${ID}:limits`)]).toEqual(["true", text, true, true]);
    });
    // the server's refusal of another limit: under that field too
    h.mcpDraft.limits.outputKiB = "64";
    h.mcpDraft.limits.callSec = "120";
    h.mcpDraft.unattended = true;
    await h.mcpSaveEdit(h.mcpData.servers[0]);
    expect([posts(), lim("callSec").getAttribute("aria-invalid")]).toEqual([before + 1, "true"]);
    expect(UI.MCP_LIMIT_RANGES).toEqual(MCP_LIMIT_RANGES);
    expect([UI.mcpLimitError("idleMin", "0"), UI.mcpLimitError("idleMin", ""), UI.mcpLimitError("callSec", "1.5"), UI.mcpLimitError("outputKiB", "513")]).toEqual([null, null, { field: "callSec", min: 1, max: 1800 }, { field: "outputKiB", min: 8, max: 512 }]);
    // the version patterns are config.ts's
    const lib = libSource();
    for (const [name, re] of [["NPM_EXACT", NPM_EXACT], ["PEP440_EXACT", PEP440_EXACT]] as const) expect(lib).toContain(`const ${name} = ${re.toString()};`);
  });

  test("Stage 3.7r: an http server's edit form has a bearer field (optional without one, clearable with one); an open log box loads again after a reload and an install's end, not when closed", async () => {
    let logText = "A";
    const none = view({ ...ready, transport: "http", launch: undefined, env: [], http: { origin: "https://8.8.8.8", net: "public", auth: "none" }, secrets: { env: [], headers: [] } });
    const withB = view({ ...ready, id: "mzzzzzzzzzz", name: "b", transport: "http", launch: undefined, env: [], http: { origin: "https://8.8.8.8", net: "public", auth: "bearer" }, secrets: { env: [], headers: [], bearer: { name: "bearer", set: true, short: false } } });
    const h = harness((path) => (path.endsWith("/log") ? { stderr: [], install: `install ${logText}` } : list([none, withB])));
    await h.loadMcp();
    withLocale("ko", () => {
      h.mcpStartEdit(h.mcpData.servers[0]);
      const b = keyed(h.$("smc-list"), "e:bearer");
      expect([!!b, b.placeholder, keyed(h.$("smc-list"), "e:bearer:clear")]).toEqual([true, I18N.t("mcp.optional"), undefined]);
      h.mcpDraft = null;
      h.mcpStartEdit(h.mcpData.servers[1]);
      expect([keyed(h.$("smc-list"), "e:bearer").placeholder, !!keyed(h.$("smc-list"), "e:bearer:clear")]).toEqual([I18N.t("mcp.secretKeep"), true]);
      h.mcpDraft = null;
    });
    // the log: open once (A), then a reload (B), then an event where the install ends (C); closed: no request
    h.mcpDetails.add(`${ID}:log`);
    await h.loadMcp();
    await flush();
    expect(h.mcpLogs.get(ID).install).toBe("install A");
    logText = "B";
    await h.loadMcp();
    await flush();
    expect(h.mcpLogs.get(ID).install).toBe("install B");
    logText = "C";
    const logs = () => h.calls.filter((c: any) => c.path.endsWith("/log")).length;
    const n = logs();
    h.onMcpEvent({ data: JSON.stringify({ rev: 5, boot: "b1", config: false, instances: [{ id: ID, project: null, state: "ready", tools: 0, error: null }], install: [] }) });
    await flush();
    expect([logs(), h.mcpLogs.get(ID).install]).toEqual([n + 1, "install C"]);
    h.onMcpEvent({ data: JSON.stringify({ rev: 5, boot: "b1", config: false, instances: [{ id: ID, project: null, state: "ready", tools: 0, error: null }], install: [] }) });
    await flush();
    expect(logs()).toBe(n + 1); // (the same states: no request)
    h.mcpDetails.delete(`${ID}:log`);
    await h.loadMcp();
    await flush();
    expect(logs()).toBe(n + 1);
  });

  test("Stage 3.7r: the off banner's link opens the MCP card of Settings > Extensions; CSS — the badge keeps its space, MCP's segments are 44px on touch (Stage 3.7w: app.css's shared rule), the listbox may outgrow its trigger with the name first", async () => {
    const h = harness(() => list([], { enabled: false }));
    await h.loadMcp();
    const go = all(h.$("smc-off")).find((x) => x.nodeName === "BUTTON");
    go.onclick();
    expect(h.calls.at(-1).path).toBe("openExtension:mcp");
    expect(publicSource("app.d/extensions.js")).toContain("function openExtension(id) {");
    const css = cssSource();
    expect(fnBody(appSource(), "uiSeg")).toContain('el("div", "seg st-seg ui-seg")'); // (so app.css's touch rule for .st-seg .seg-btn is MCP's too)
    expect(css).not.toContain("#st-mcp .ui-seg .seg-btn");
    // after the 899px block's 40px (same specificity: the later rule wins on a phone)
    expect(css.indexOf("  .st-seg .seg-btn{ min-height:40px; }")).toBeGreaterThan(0);
    expect(css.indexOf("  .st-seg .seg-btn{ min-height:44px; }")).toBeGreaterThan(css.indexOf("  .st-seg .seg-btn{ min-height:40px; }"));
    for (const rule of [".tool summary .smc-tc-b{ flex:none; white-space:pre; }", "@media (pointer: coarse){\n  #st-close{ width:44px; height:44px; }\n  .st-seg .seg-btn{ min-height:44px; }\n}", "max-width:min(440px, calc(100vw - 32px))", ".smc-option-hint{ flex:0 100 auto; min-width:0;"]) expect([rule, css.includes(rule)]).toEqual([rule, true]);
    expect(between(css, ".menu.smc-listbox{", "}")).not.toContain("right:0");
  });
});

// ---- (wave 7.6, Stage 7.6f) servers of SSH hosts: the view's hosts, the scope picker's three groups, a host's view, a
// remote project's three sections, the cards' pills and host state, the add card's notes and body, the approve dialog's
// host rows, a session's tool card naming the host
describe("servers of SSH hosts (wave 7.6)", () => {
  const HID = "hdevboxaaaa", RPID = "premoteaaaa";
  const hosts = [{ id: HID, name: "devbox", dest: "u@devbox", os: "linux", state: "ready" }, { id: "hbrokenaaaa", name: "broken", dest: "broken", os: null, state: "latched", reason: "config_changed" }];
  const hostView = (o: Record<string, any> = {}) => view({ id: "mhostaaaaaa", name: "fs", scope: "host", host: { id: HID, name: "devbox", dest: "u@devbox" }, warnings: ["shared_host"], ...o });
  const keys = (n: any): string[] => { const out: string[] = []; const walk = (x: any) => { if (x.dataset?.uiKey) out.push(x.dataset.uiKey); for (const c of x.childNodes || []) walk(c); }; walk(n); return out; };
  const remoteProjects = [{ id: PID, name: "piayn", path: "/w/piayn" }, { id: RPID, name: "remote", path: "/home/u/proj", display: "~/proj", host: { id: HID, name: "devbox" } }];

  test("lib: mcpView keeps ssh, the hosts and a host's source; a server's host passes the whitelist; mcpWhere; the SSH states' status lines", () => {
    const v = list([hostView(), view({ host: { id: "not-a-host", name: "x" } })], { ssh: true, hosts: [...hosts, { id: "bad" }], effective: [{ id: "mhostaaaaaa", source: "host", shadows: ID }], secret: SECRET });
    expect([v.ssh, v.hosts.map((h: any) => [h.id, h.state, h.reason]), v.effective]).toEqual([true, [[HID, "ready", null], ["hbrokenaaaa", "latched", "config_changed"]], [{ id: "mhostaaaaaa", source: "host", shadows: ID }]]);
    expect([v.servers[0].scope, v.servers[0].host, v.servers[1].host, JSON.stringify(v)]).toEqual(["host", { id: HID, name: "devbox", dest: "u@devbox" }, null, expect.not.stringContaining(SECRET)]);
    expect([list([]).ssh, list([]).hosts]).toEqual([false, []]);
    expect(UI.mcpWhere(v.servers[0], v.hosts)).toEqual({ host: "devbox", state: null, reason: null });
    expect(UI.mcpWhere({ ...v.servers[0], host: { id: "hbrokenaaaa", name: null, dest: "broken" } }, v.hosts)).toEqual({ host: "broken", state: "latched", reason: "config_changed" });
    expect(UI.mcpWhere(v.servers[1], v.hosts)).toBeNull();
    for (const l of I18N_LOCALES) withLocale(l, () => {
      const st = (config: string, params?: any) => UI.mcpStatus(UI.mcpView({ servers: [hostView({ enabled: true, status: { config, params } })] }).servers[0], null, true);
      expect([l, st("ssh_off").id, st("ssh_off").tone, st("no_host").tone, st("remote_unsupported", { what: "windows" }).text]).toEqual([l, "ssh_off", "muted", "danger", I18N.t("mcp.st.remote_unsupported", { what: "windows" })]);
      expect([l, /\{/.test(st("remote_unsupported", { what: "windows" }).text)]).toEqual([l, false]);
    });
    // shadowed by the host's server, or by the project's; a host's server off
    withLocale("en", () => {
      const servers = UI.mcpView({ servers: [view(), hostView(), view({ id: "mprojaaaaaa", scope: "project", projectId: RPID, name: "e2e" })] }).servers;
      expect(UI.mcpEffectiveText({ ...servers[0], effective: "shadowed", shadowedBy: "mhostaaaaaa" }, servers)).toBe(I18N.t("mcp.eff.shadowedHost", { name: "fs" }));
      expect(UI.mcpEffectiveText({ ...servers[0], effective: "shadowed", shadowedBy: "mprojaaaaaa" }, servers)).toBe(I18N.t("mcp.eff.shadowed", { name: "e2e" }));
      expect(UI.mcpEffectiveText({ ...servers[1], effective: "off" }, servers)).toBe(I18N.t("mcp.eff.offHost"));
    });
  });

  test("lib: the approve dialog says which machine (its name and destination), the scope host, no lock for a package; a tool card names the host", () => {
    for (const l of I18N_LOCALES) withLocale(l, () => {
      const spec = { transport: "stdio", scope: "host", projectId: null, remote: { hostId: HID, dest: "u@devbox" }, install: { seq: 0 }, stdio: { launch: { kind: "npm", package: "@x/mcp", version: "1.2.3", bin: null, args: [] }, resolved: { npx: "/usr/bin/npx" }, env: [], passEnv: [], cwd: "neutral", allowInstallScripts: false, allowBuild: false, allowRepoHooks: false, reachesHome: false } };
      const rows = UI.mcpApprovalBody(spec, { host: { name: "devbox", dest: "u@devbox" }, warnings: ["shared_host"] }, HASH).map((r: string[]) => r[1]);
      const hn = { name: "devbox", dest: "u@devbox" };
      expect([l, rows[0], rows[1]]).toEqual([l, I18N.t("mcp.approve.remoteStdio", hn), I18N.t("mcp.approve.remoteNoLock", hn)]);
      expect([l, rows.includes(I18N.t("mcp.ap.host")), rows.includes(I18N.t("mcp.ap.scopeHost", hn)), rows.includes("devbox (u@devbox)"), rows.includes(HID), rows.includes("/usr/bin/npx")]).toEqual([l, false, true, true, true, true]);
      expect([l, rows.includes(I18N.t("mcp.warn.shared_host")), rows.some((r: string) => /\{\w+\}/.test(r))]).toEqual([l, true, false]);
      const http = UI.mcpApprovalBody({ transport: "http", scope: "project", projectId: RPID, remote: { hostId: HID, dest: "u@devbox" }, install: { seq: 0 }, http: { origin: "http://localhost:9000", net: "loopback" } }, { projectName: "remote", host: { name: "devbox", dest: "u@devbox" } }, HASH).map((r: string[]) => r[1]);
      expect([l, http[0]]).toEqual([l, I18N.t("mcp.approve.remoteHttp", hn)]);
      // (Stage 7.7e, D407) a docker image: the host's docker (its path there) and the image pinned at the install; no lock line
      const dk = { ...spec, stdio: { ...spec.stdio, launch: { kind: "docker", image: "mcp/x", tag: "1", digest: null, flags: ["-i"], args: [] }, resolved: { docker: "/usr/local/bin/docker" } } };
      const drows = UI.mcpApprovalBody(dk, { host: hn }, HASH).map((r: string[]) => r[1]);
      expect([l, drows[0], drows[1], drows.includes(I18N.t("mcp.approve.remoteNoLock", hn)), /\{\w+\}/.test(drows[1])]).toEqual([l, I18N.t("mcp.approve.remoteStdio", hn), I18N.t("mcp.approve.remoteDocker", { ...hn, docker: "/usr/local/bin/docker" }), false, false]);
      expect([l, drows[1].includes("/usr/local/bin/docker")]).toEqual([l, true]);
      const b = UI.mcpToolBadge({ mcp: { server: "fs", transport: "stdio", scope: "host", tool: "read", host: "devbox" } });
      expect([l, b.text, b.head + b.tail, b.tail.includes("devbox"), b.title, b.host]).toEqual([l, I18N.t("mcp.card.ssh", { server: "fs", host: "devbox" }), b.text, true, I18N.t("mcp.card.sshTitle", { server: "fs", host: "devbox" }), false]);
    });
    // a host's name a server never sends here as markup: clipped, control characters shown
    expect(UI.mcpToolBadge({ mcp: { server: "fs", transport: "http", host: `d\u202Eb${"x".repeat(60)}` } }).text).toContain("d\\u{202e}b");
  });

  test("the scope picker: global, the SSH hosts, the local then the remote projects; a host's view and a remote project's sections", async () => {
    const g = view({ id: "mglobalaaaa", name: "web", enabled: true, projectsOff: [RPID] });
    const h = hostView({ enabled: true, status: { config: "ok" }, approval: { state: "approved", hash12: "x" } });
    const own = view({ id: "mprojaaaaaa", name: "own", scope: "project", projectId: RPID, projectName: "remote", host: { id: HID, name: "devbox", dest: "u@devbox" } });
    const h0 = harness((path) => (path.startsWith("/api/mcp?host=") ? list([g, h], { ssh: true, hosts }) : path.startsWith("/api/mcp?project=") ? list([g, h, own], { ssh: true, hosts }) : list([g, h, own], { ssh: true, hosts })), { projects: remoteProjects });
    await h0.loadMcp();
    const picker = withLocale("en", () => { h0.renderMcp(); return dump(h0.$("smc-scope-wrap")); });
    // the trigger keeps its options (b.__lb): their order
    const trigger = (n: any): any => (n.__lb ? n : (n.childNodes || []).map(trigger).find(Boolean));
    const opts = trigger(h0.$("smc-scope-wrap")).__lb.options.map((o: any) => o.value ?? (o.caption ? `[${o.caption}]` : "--"));
    withLocale("en", () => expect(opts).toEqual(["", "--", `[${I18N.t("mcp.scope.hosts")}]`, HID, "hbrokenaaaa", "--", `[${I18N.t("mcp.scope.projects")}]`, PID, RPID]));
    withLocale("en", () => expect([picker.includes("Global"), trigger(h0.$("smc-scope-wrap")).__lb.options[0].hint]).toEqual([true, I18N.t("mcp.scope.globalHint")]));
    // the global view's cards: the host's server says where it runs
    withLocale("en", () => {
      h0.renderMcp();
      const out = dump(h0.$("smc-list"));
      for (const s of [I18N.t("mcp.scope.host", { host: "devbox" }), I18N.t("mcp.tr.stdioOn", { host: "devbox" }), I18N.t("mcp.scope.remoteProject", { name: "remote", host: "devbox" }), I18N.t("mcp.warnShort.shared_host")]) expect([s, out.includes(s)]).toEqual([s, true]);
    });
    // a host's view: GET ?host=, its servers as cards, this computer's global ones to read (no toggle)
    h0.mcpSetScope(HID);
    await flush();
    expect(h0.calls.at(-1).path).toBe(`/api/mcp?host=${HID}`);
    withLocale("en", () => {
      h0.renderMcp();
      const out = dump(h0.$("smc-list"));
      expect([out.includes(I18N.t("mcp.group.hostServers", { host: "devbox" })), out.includes(I18N.t("mcp.group.globalsHere")), out.includes(I18N.t("mcp.thisComputer")), keys(h0.$("smc-list")).some((k) => k.startsWith("here:"))]).toEqual([true, true, true, false]);
      expect(ser(h0.$("smc-add-label"))).toContain(I18N.t("mcp.addHost"));
    });
    // a remote project's view: its own, its host's (on / off here) and this computer's (off here)
    h0.mcpSetScope(RPID);
    await flush();
    expect(h0.calls.at(-1).path).toBe(`/api/mcp?project=${RPID}`);
    withLocale("en", () => {
      h0.renderMcp();
      const out = dump(h0.$("smc-list"));
      const at = (s: string) => out.indexOf(s);
      expect([at(I18N.t("mcp.group.project")) < at(I18N.t("mcp.group.hostServers", { host: "devbox" })), at(I18N.t("mcp.group.hostServers", { host: "devbox" })) < at(I18N.t("mcp.group.globalsHere"))]).toEqual([true, true]);
      const k = keys(h0.$("smc-list"));
      expect([k.includes("here:mhostaaaaaa:true"), k.includes("here:mglobalaaaa:false")]).toEqual([true, true]);
      expect(ser(h0.$("smc-lede"))).toContain(I18N.t("mcp.ledeRemoteProject", { host: "devbox" }).slice(0, 20));
    });
    // a host that is gone: the global view
    const h1 = harness((path) => { if (path.startsWith("/api/mcp?host=")) { const e: any = new Error("no such SSH host"); e.code = "mcp_no_host"; throw e; } return list([g], { ssh: true, hosts }); }, { projects: remoteProjects });
    h1.mcpScope = "hgoneaaaaaa";
    await h1.loadMcp();
    await flush();
    expect(h1.calls.map((c: any) => c.path)).toEqual(["/api/mcp?host=hgoneaaaaaa", "/api/mcp"]);
  });

  test("a card on a failed host says so; nothing is installed on a host (no install, no reinstall; trust for a missing or changed pin); the add card says where it runs and sends the host", async () => {
    const broken = hostView({ id: "mbrokenaaaa", host: { id: "hbrokenaaaa", name: "broken", dest: "broken" }, enabled: true, status: { config: "needs_install" }, approval: { state: "approved", hash12: "x" },
      launch: { kind: "npm", display: "npx @x/mcp@1.2.3", package: "@x/mcp", version: "1.2.3", image: null, args: [], cwd: "neutral", flags: [] } });
    const h0 = harness(() => list([broken], { ssh: true, hosts }), { projects: remoteProjects });
    await h0.loadMcp();
    h0.mcpOpen.add("mbrokenaaaa");
    withLocale("en", () => {
      h0.renderMcp();
      const out = dump(h0.$("smc-list"));
      expect(out).toContain(I18N.t("mcp.hostState", { state: I18N.t("mcp.hostSt.latched") }));
      expect(out).toContain(I18N.t("mcp.hint.remotePin"));
      const k = keys(h0.$("smc-list"));
      expect([k.includes("install:mbrokenaaaa"), k.includes("reinstall:mbrokenaaaa"), k.includes("trust:mbrokenaaaa"), k.includes("test:mbrokenaaaa")]).toEqual([false, false, true, true]);
    });
    // the add card on a host: the note names it, a docker candidate is refused, the create goes to the host
    const h1 = harness((path, o) => (o?.method === "POST" ? { ok: true, server: hostView(), rev: 6 } : list([], { ssh: true, hosts })), { projects: remoteProjects });
    h1.mcpScope = HID;
    await h1.loadMcp();
    h1.mcpAddOpen();
    h1.mcpAddDraft.mode = "direct";
    Object.assign(h1.mcpAddDraft.direct, { name: "fs", line: "/usr/bin/fs-mcp" });
    withLocale("en", () => { h1.renderMcp(); expect(dump(h1.$("smc-add"))).toContain(I18N.t("mcp.hostNoteRemote", { host: "devbox" })); });
    await h1.mcpAddSubmit();
    const post = h1.calls.find((c: any) => c.method === "POST");
    expect([post.path, post.body.scope, post.body.hostId, post.body.projectId]).toEqual(["/api/mcp", "host", HID, undefined]);
    // a remote project's add card: scope project (the server fills its host)
    const h2 = harness((path, o) => (o?.method === "POST" ? { ok: true, server: hostView(), rev: 6 } : list([], { ssh: true, hosts })), { projects: remoteProjects });
    h2.mcpScope = RPID;
    await h2.loadMcp();
    h2.mcpAddOpen();
    h2.mcpAddDraft.mode = "direct";
    Object.assign(h2.mcpAddDraft.direct, { name: "fs", line: "/usr/bin/fs-mcp" });
    withLocale("en", () => { h2.renderMcp(); expect(dump(h2.$("smc-add"))).toContain(I18N.t("mcp.hostNoteRemote", { host: "devbox" })); });
    await h2.mcpAddSubmit();
    const p2 = h2.calls.find((c: any) => c.method === "POST");
    expect([p2.body.scope, p2.body.projectId, p2.body.hostId]).toEqual(["project", RPID, undefined]);
  });
});
