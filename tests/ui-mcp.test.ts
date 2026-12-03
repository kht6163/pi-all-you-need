// Settings > MCP in the UI (Stage 3.7h, D142; docs/mcp-design.md §6, §7.3): lib.d/mcp.js (the tab between extensions and
// memory, every MCP error code with a text, the pure helpers: mcpView's whitelist, mcpStatus's order, mcpMerge on rev /
// boot, the approve dialog's rows for every leaf of the spec, the ack dialog, an edit's body by the three secret rules
// and whether it needs a new approval, the paste's secret move, the tool filters, the limits), the texts in every
// language (plurals too), index.html (the tab, its empty panel, the server icon), the vanilla parts that stay
// (app.d/mcp.js: headMenu 27, SSE mcp 77 / extensions 87 / open 97 forwarded to the React store, a session's MCP tool
// card — toolCard 57: the server icon, the server's own tool name, the badge "MCP · <server> · host" / "MCP · <server>"
// from item.mcp only; app.d/mcp-listbox.js's overlay) and the CSS. The tab itself is React since Stage 8.2c:
// tests/web-mcp.test.tsx (what this file ran on a fake DOM until then); tests/e2e.d/mcp.ts adds, approves, edits and
// deletes a server in a real page, tests a running one, calls its tool and installs a pinned package.
// Run: bun test tests/ui-mcp.test.ts
import { describe, expect, test } from "bun:test";
import { MCP_ERRORS, MCP_LIMIT_RANGES } from "../src/mcp/types.ts";
import { NPM_EXACT, PEP440_EXACT } from "../src/mcp/config.ts";
import { I18N_LOCALES } from "../src/static.ts";
import { ROOT } from "./helpers/env.ts";
import { FakeEl, ser } from "./helpers/fakedom.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { appSource, between, cssSource, fnBody, hookFns, htmlSource, libSource, loadLib, menuEntry, missingFrom, overlayRegs, publicSource, sseRegs, withLocale } from "./helpers/source.ts";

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

describe("index.html, CSS and the vanilla parts (Stage 8.2c: the tab is React's, tests/web-mcp.test.tsx)", () => {
  const html = htmlSource(), app = appSource(), css = cssSource();
  test("the tab button between extensions and memory, its empty panel (React draws it), the sprite's server icon; no native select, no markup from text", () => {
    const tab = '<button id="st-tab-mcp" class="st-tab" type="button" role="tab" data-tab="mcp" aria-controls="st-mcp" aria-selected="false" tabindex="-1"><svg class="i"><use href="#i-server"/></svg><span data-i18n="settings.mcp"></span></button>';
    expect(html).toContain(tab);
    expect(html.indexOf('id="st-tab-extensions"')).toBeLessThan(html.indexOf('id="st-tab-mcp"'));
    expect(html.indexOf('id="st-tab-mcp"')).toBeLessThan(html.indexOf('id="st-tab-memory"'));
    expect(html.indexOf('<section id="st-extensions"')).toBeLessThan(html.indexOf('<section id="st-mcp"'));
    expect(html.indexOf('<section id="st-mcp"')).toBeLessThan(html.indexOf('<section id="st-memory"'));
    expect(html).toContain('<section id="st-mcp" class="st-pane" role="tabpanel" aria-labelledby="st-tab-mcp" tabindex="-1" hidden></section>');
    expect((html.match(/<symbol id="i-server"/g) ?? []).length).toBe(1);
    for (const f of ["McpPane.tsx", "Card.tsx", "AddCard.tsx", "Listbox.tsx", "parts.tsx", "actions.ts", "store.ts"]) {
      const src = readFileSync(join(ROOT, "web/features/mcp", f), "utf8");
      expect([f, /<select|innerHTML|insertAdjacentHTML|dangerouslySetInnerHTML|style=\{/.test(src), /sessionStorage|localStorage\.setItem\("(?!piayn\.mcp\.scope")/.test(src)]).toEqual([f, false, false]);
    }
  });

  test("registrations: headMenu 27, SSE mcp 77 / extensions 87 / open 97 on both streams (forwarded to the React store), the listbox overlay, toolCard 57; no relocalize, no settingsPane", () => {
    expect(hookFns(app, "toolCard")).toContain("mcpToolCard");
    expect(app).toContain('App.on("toolCard", mcpToolCard, 57);');
    expect(app).not.toContain("mcpRelocalized");
    expect(app).not.toContain('App.settingsPane("mcp"');
    expect(menuEntry(app, "headMenu", "mcp")).toContain('label: "mcp.open", run: (p) => openMcp(p.id)');
    expect(app).toMatch(/^App\.on\("headMenu", \(menu, p\) => menu\.item\(\{ act: "mcp", .*\), 27\);$/m);
    expect(fnBody(app, "openMcp")).toContain('bridgeCall("mcpOpen", pid);\n  openSettings("mcp");');
    const sse = sseRegs(app).filter((r) => /^onMcp/.test(r.fn)).map((r) => [r.event, r.fn, r.stream, r.order]);
    expect(sse).toEqual([["mcp", "onMcpEvent", "both", 77], ["extensions", "onMcpSwitch", "both", 87], ["open", "onMcpStreamOpen", "both", 97]]);
    for (const [fn, call] of [["onMcpEvent", 'bridgeCall("mcpEvent", ev)'], ["onMcpSwitch", 'bridgeCall("mcpSwitch", body)'], ["onMcpStreamOpen", 'bridgeCall("mcpStreamOpen")']]) expect([fn, fnBody(app, fn).includes(call)]).toEqual([fn, true]);
    // the vanilla fragments' listbox stays (app.d/mcp-listbox.js); its overlay closes the React one too
    const lb = overlayRegs(app).find((r) => r.name === "mcp-listbox");
    expect(lb?.closeOn).toEqual({ login: 77, hashchange: 37, "open:overlay": 27, settings: 47, "open:settings": 57 });
    expect(publicSource("app.d/mcp-listbox.js")).toContain('close: () => { mcpListboxClose(false); bridgeCall("mcpListboxClose"); }');
    for (const n of ["mcpSelect", "mcpListboxTake", "mcpListboxKeep"]) expect([n, publicSource("app.d/mcp-listbox.js").includes(`function ${n}(`)]).toEqual([n, true]);
    for (const s of [".tool summary .smc-tc{ font-size:11px;", ".menu.smc-listbox{ position:absolute;", ".ui-check-input{ position:absolute; width:1px; height:1px; opacity:0;", ".cf-body:has(> .smc-ap-k){ display:grid;"]) expect([s, css.includes(s)]).toEqual([s, true]);
  });

  test("the shared form controls (Stage 3.7s): app.js keeps uiSeg / uiCheck / uiInput for the vanilla fragments; their styles are app.css's, none left in mcp.css; CSS for MCP's touch and listbox", () => {
    const mcpCss = publicSource("css.d/mcp.css"), appCss = publicSource("app.css");
    for (const n of ["uiSeg", "uiCheck", "uiInput"]) expect([n, app.includes(`\nfunction ${n}(`)]).toEqual([n, true]);
    expect(mcpCss).not.toMatch(/\.smc-(input|check|eye|seg)\b/);
    for (const s of [".ui-input{ display:flex;", ".ui-input-mono, .ui-input-mono .ui-input-field{", ".ui-check-box{ flex:none;", ".ui-eye{ flex:none;", "  .ui-eye{ width:44px; height:44px; }", "  .ui-check{ min-height:44px; }"]) expect([s, appCss.includes(s)]).toEqual([s, true]);
    expect(css).not.toContain("#st-mcp .ui-seg .seg-btn");
    expect(css.indexOf("  .st-seg .seg-btn{ min-height:40px; }")).toBeGreaterThan(0);
    expect(css.indexOf("  .st-seg .seg-btn{ min-height:44px; }")).toBeGreaterThan(css.indexOf("  .st-seg .seg-btn{ min-height:40px; }"));
    for (const rule of [".tool summary .smc-tc-b{ flex:none; white-space:pre; }", "@media (pointer: coarse){\n  #st-close{ width:44px; height:44px; }\n  .st-seg .seg-btn{ min-height:44px; }\n}", "max-width:min(440px, calc(100vw - 32px))", ".smc-option-hint{ flex:0 100 auto; min-width:0;"]) expect([rule, css.includes(rule)]).toEqual([rule, true]);
    expect(between(css, ".menu.smc-listbox{", "}")).not.toContain("right:0");
  });
});

describe("lib.d/mcp.js: what the tab's checks also asked of the lib (Stage 3.7k, 3.7r)", () => {
  test("mcpToolPlain / mcpToolList; mcpVersionExact; MCP_LIMIT_RANGES is the server's, mcpLimitError; the version patterns are config.ts's", () => {
    expect([UI.mcpToolPlain("re*"), UI.mcpToolPlain("a b"), UI.mcpToolPlain("c.x-1_"), UI.mcpToolList(["b"], "re*", true), UI.mcpToolList(["re*"], "re*", false)]).toEqual([false, false, true, ["b"], ["re*"]]);
    expect([UI.mcpVersionExact("npm", "0.0.83"), UI.mcpVersionExact("npm", "latest"), UI.mcpVersionExact("npm", "^1.2.0"), UI.mcpVersionExact("pypi", "1.0rc1"), UI.mcpVersionExact("pypi", ">=1"), UI.mcpVersionExact("docker", "1")]).toEqual([true, false, false, true, false, false]);
    expect(UI.MCP_LIMIT_RANGES).toEqual(MCP_LIMIT_RANGES);
    expect([UI.mcpLimitError("idleMin", "0"), UI.mcpLimitError("idleMin", ""), UI.mcpLimitError("callSec", "1.5"), UI.mcpLimitError("outputKiB", "513")]).toEqual([null, null, { field: "callSec", min: 1, max: 1800 }, { field: "outputKiB", min: 8, max: 512 }]);
    const lib = libSource();
    for (const [name, re] of [["NPM_EXACT", NPM_EXACT], ["PEP440_EXACT", PEP440_EXACT]] as const) expect(lib).toContain(`const ${name} = ${re.toString()};`);
  });

  test("Stage 3.7u: the approve dialog says a server that is on starts (or connects) once now to list its tools", () => {
    for (const l of I18N_LOCALES) withLocale(l, () => {
      const host = UI.mcpApprovalBody({ transport: "stdio", scope: "global", projectId: null, install: { seq: 0 } }, {}, HASH);
      const remote = UI.mcpApprovalBody({ transport: "http", scope: "global", projectId: null, install: { seq: 0 }, http: { origin: "http://10.0.0.5", net: "private" } }, {}, HASH);
      expect([l, host[1], remote[1]]).toEqual([l, ["cf-note smc-ap-w", I18N.t("mcp.ap.listsNow")], ["cf-note smc-ap-w", I18N.t("mcp.ap.listsNowRemote")]]);
      expect([l, /\{|mcp\.ap/.test(host[1][1] + remote[1][1])]).toEqual([l, false]);
    });
  });
});

// ---- app.d/mcp.js's session tool card (toolCard 57) on a fake DOM: the fragment's own text run with stubs
function harness(): Record<string, any> {
  const env: Record<string, unknown> = {
    window: { PiaynLib: UI }, t: I18N.t, App: { on() {}, onSse() {} },
    el: (tag: string, cls?: string, text?: string) => { const n: any = new FakeEl(tag.toUpperCase()); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; },
    icon: (name: string) => { const n: any = new FakeEl("svg"); n.setAttribute("data-icon", name); return n; },
  };
  const keys = Object.keys(env);
  return new Function(...keys, `${publicSource("app.d/mcp.js")}\nreturn { mcpToolCard };`)(...keys.map((k) => env[k]));
}

describe("app.d/mcp.js: a session's MCP tool card", () => {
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
});
