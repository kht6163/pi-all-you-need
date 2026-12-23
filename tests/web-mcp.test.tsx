// Settings > MCP as a React settings tab (Stage 3.7h–3.7u, 4.8g, wave 7.6; React since Stage 8.2c, D417):
// web/features/mcp's store, changes and pane in happy-dom with a fake api and a fake vanilla side (projects,
// confirmDanger — the #confirm dialog —, openExtension). Replaces tests/ui-mcp.test.ts's "app.d/mcp.js on a fake DOM"
// tests (the fragment run with stubs) and its source checks of the fragment (no select / innerHTML, every control
// given mcpBusy): no secret value in what it draws, a server's text stays text, the tool filters, approve / revoke /
// accept with their dialogs, the list's loads (never while something is typed or in flight; an event of the same
// revision merged, D243), the add card (the paste's secrets, the preview's hints, a refused line), the edit form (limits,
// bearer), the logs, the SSH hosts' views; and the listbox (keys, its close from the vanilla overlay).
// tests/e2e.d/mcp.ts and mcp-remote.ts click it in Chrome. Run: bun test tests/web-mcp.test.tsx
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { webEnv } from "./helpers/web.ts";
import { decls } from "./helpers/sheet.ts";
import { cssValues } from "./helpers/css-rules.ts";
import { setPage } from "../web/core/page-ref.ts";
import { setOpenExtensionStandIn, setSwitchesStandIn } from "../web/features/extensions/shared.ts";

const W = await webEnv();
const { act, render, fireEvent } = W;
const S = await import("../web/features/mcp/store.ts");
const A = await import("../web/features/mcp/actions.ts");
const { default: McpPane } = await import("../web/features/mcp/McpPane.tsx");
const { stores } = await import("../web/core/store.ts");
const { setApi } = await import("../web/core/api.ts");
const UI = W.lib;
const T = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p) as string;

const SECRET = "SENTINELsecret-37h-" + "q".repeat(20);
const HASH = "ab12cd34ef56" + "0".repeat(52);
const ID = "mabcdefghij", PID = "pabcdefghij";
const HID = "hdevboxaaaa", RPID = "premoteaaaa";
/** A McpView as the server sends it (src/features/mcp.ts view), with overrides. */
const view = (o: Record<string, any> = {}) => ({
  id: ID, name: "e2e", scope: "global", projectId: null, projectName: null, transport: "stdio", enabled: false,
  launch: { kind: "command", display: "/opt/fake-mcp.ts --name e2e", package: null, version: null, image: null, args: ["--name", "e2e"], cwd: "neutral", flags: [] },
  secrets: { env: [{ name: "API_TOKEN", set: true, short: false }], headers: [] }, env: [{ name: "DEBUG", value: "1" }], passEnv: [],
  opts: { allowInstallScripts: false, allowBuild: false, allowRepoHooks: false, reachesHome: false }, warnings: ["shared_global"],
  approval: { state: "needed", hash12: HASH.slice(0, 12) }, status: { config: "needs_approval" },
  install: { state: "none", version: null, digest12: null, at: null, error: null, check: null }, projectsOff: [], instances: [],
  tools: { list: [], at: null }, instructions: true, maskPatterns: true, limits: { startSec: 30, callSec: 120, callMaxMin: 30, idleMin: 10, outputKiB: 64 }, rev: 3,
  ...o,
});
const list = (servers: any[], o: Record<string, any> = {}) => ({ enabled: true, masking: true, auth: "off", rev: 5, boot: "b1", runtimes: {}, servers, ...o });
const ready = { enabled: true, status: { config: "ok" }, approval: { state: "approved", hash12: "x" }, tools: { list: [], at: 1 } };
const tool = (name: string, original: string, o: Record<string, any> = {}) => ({ name, original, title: "", description: "d", readOnlyHint: false, destructiveHint: false, openWorldHint: false, disabled: false, state: "ok", ...o });
const fail = (code: string, params?: Record<string, unknown>) => { throw Object.assign(new Error(code), { code, ...(params ? { params } : {}) }); };
const hosts = [{ id: HID, name: "devbox", dest: "u@devbox", os: "linux", state: "ready" }, { id: "hbrokenaaaa", name: "broken", dest: "broken", os: null, state: "latched", reason: "config_changed" }];
const hostView = (o: Record<string, any> = {}) => view({ id: "mhostaaaaaa", name: "fs", scope: "host", host: { id: HID, name: "devbox", dest: "u@devbox" }, warnings: ["shared_host"], ...o });
const remoteProjects = [{ id: PID, name: "piayn", path: "/w/piayn" }, { id: RPID, name: "remote", path: "/home/u/proj", display: "~/proj", host: { id: HID, name: "devbox" } }];

type Call = { path: string; method: string; body: any };
/** The fake api (`answer` by path and init, may throw or return a promise), the fake vanilla side, the ui store on the tab. */
function setup(answer: (path: string, init: { method?: string; body?: string }) => unknown, o: { projects?: any[]; page?: "chat" | "settings"; tab?: string } = {}) {
  const calls: Call[] = [], confirms: { title: string; body: any; ok: string }[] = [], opened: string[] = [], closed: string[] = [];
  setPage({
    projects: () => o.projects ?? [{ id: PID, name: "piayn", path: "/w/piayn" }],
    confirmDanger: async (x: any) => { confirms.push({ title: x.title(), body: x.body(), ok: x.ok() }); return true; },
    closeOverlays: (occasion: string) => closed.push(occasion),
  });
  setOpenExtensionStandIn((id: string) => opened.push(id)); // (web/features/extensions/shared.ts, imported since Stage 9.0b)
  setApi(async (path, init = {}) => {
    calls.push({ path, method: (init as any).method || "GET", body: (init as any).body ? JSON.parse(String((init as any).body)) : undefined });
    return answer(path, init as any);
  });
  act(() => stores().ui.setState({ page: o.page ?? "settings", settingsTab: o.tab ?? "mcp", tabShown: 0 }));
  return { calls, confirms, opened, closed, posts: () => calls.filter((c) => c.method === "POST") };
}
function pane() {
  const sec = document.createElement("section");
  sec.id = "st-mcp";
  document.body.append(sec);
  return render(<McpPane />, { container: sec });
}
const flush = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)); });
const run = (f: () => unknown) => act(async () => { await f(); });
const $ = (id: string) => document.getElementById(id)!;
const key = (k: string, root: ParentNode = document) => root.querySelector<HTMLElement>(`[data-ui-key=${JSON.stringify(k)}]`);
const has = (k: string, root: ParentNode = document) => !!key(k, root);
const keys = (root: ParentNode) => [...root.querySelectorAll<HTMLElement>("[data-ui-key]")].map((n) => n.dataset.uiKey!);
const card = (id: string) => document.querySelector<HTMLElement>(`#smc-list [data-mcp-id="${id}"]`)!;
const click = async (k: string) => { await act(async () => { key(k)!.click(); }); await flush(); };
const type = (k: string, v: string) => fireEvent.change(key(k)!, { target: { value: v } });
/** The hint under a field's control. */
const hintOf = (n: HTMLElement) => n.closest(".smc-field")!.querySelector("p")!;
/** Everything the pane shows or holds: its markup and every field's value. */
const dump = () => [$("st-mcp").innerHTML, ...[...$("st-mcp").querySelectorAll<HTMLInputElement>("input, textarea")].map((x) => x.value)].join("\n");

beforeEach(() => { S.mcpStore.setState(S.mcpInitial()); setPage(null); setOpenExtensionStandIn(null); });
afterAll(() => { setOpenExtensionStandIn(null); });

describe("Stage 8.2c: Settings > MCP (React)", () => {
  test("the head, the banners' places, the line and the list in index.html's old order; 'loading' before the tab shows; the first showing loads", async () => {
    const h = setup(() => list([]));
    pane();
    const col = document.querySelector("#st-mcp > .pv-col.smc-col")!;
    expect([...col.children].map((n) => `${n.tagName}${n.id ? `#${n.id}` : ""}.${n.className}`)).toEqual([
      "DIV.smc-head", "P#smc-off.pv-banner", "DIV#smc-changed.pv-banner smc-changed", "P#smc-file.pv-banner error", "DIV#smc-runtimes.smc-runtimes", "P#smc-msg.pv-meta", "SECTION#smc-add.card st-card smc-add", "DIV#smc-list.smc-list"]);
    expect([$("smc-off").hidden, $("smc-changed").hidden, $("smc-file").hidden, $("smc-file").getAttribute("role"), $("smc-msg").hidden, $("smc-msg").getAttribute("role"), $("smc-add").hidden]).toEqual([true, true, true, "alert", true, "status", true]);
    expect([$("smc-list").textContent, $("smc-title").textContent, $("smc-add-btn").getAttribute("aria-controls"), $("smc-add-btn").getAttribute("aria-expanded")]).toEqual([T("mcp.loading"), T("mcp.title"), "smc-add", "false"]);
    await flush();
    expect(h.calls).toEqual([]);
    act(() => { stores().ui.setState((u) => ({ tabShown: u.tabShown + 1 })); });
    await flush();
    expect([h.calls.map((c) => c.path), !!document.querySelector("#smc-list .smc-empty")]).toEqual([["/api/mcp"], true]);
  });

  test("a card, its ⋯ part and its edit form hold no secret value; a server's text stays text; a description is clipped at 300", async () => {
    const evil = `<img src=x onerror=alert(1)> ${SECRET.length}`;
    const s = view({ enabled: true, status: { config: "ok" }, approval: { state: "approved", at: 1, hash12: HASH.slice(0, 12) },
      instances: [{ project: null, state: "error", since: 1, error: { code: "mcp_exited", text: evil, at: 1 }, serverInfo: { name: evil, version: "1", protocol: "x" }, stale: false }],
      tools: { list: [tool("mcp__e2e__echo", "echo", { description: "d".repeat(400) + evil, readOnlyHint: true, state: "changed", previous: { description: evil, schemaChanged: true } })], at: 1 } });
    setup((path) => (path.endsWith("/log") ? { stderr: [evil, "fine line"], install: evil } : list([s])));
    pane();
    const st = S.get();
    st.open.add(ID); st.details.add(`${ID}:tools`); st.details.add(`${ID}:log`); st.diffs.add(`${ID}:mcp__e2e__echo`);
    st.logs.set(ID, UI.mcpStderrLines({ stderr: [evil], install: evil }));
    await run(() => S.load());
    await flush();
    const out = dump();
    expect(out).not.toContain(SECRET);
    expect($("st-mcp").textContent).toContain("<img src=x onerror=alert(1)>"); // drawn as characters
    expect(!!$("st-mcp").querySelector("img")).toBe(false);
    expect($("st-mcp").textContent).toContain("d".repeat(299) + "…");
    expect($("st-mcp").textContent).not.toContain("d".repeat(300));
    // the edit form: a secret's field is empty (placeholder "set, type to change"), never a value
    await click(`edit:${ID}`);
    const form = dump();
    expect(form).not.toContain(SECRET);
    expect(form).toContain(T("mcp.secretKeep"));
    expect(document.activeElement).toBe(key("e:name"));
    // every secret field is "new-password", the others "off"; the edit card is no <form> (no login-form heuristics)
    const inputs = [...$("smc-list").querySelectorAll<HTMLInputElement>("input")];
    const pw = inputs.filter((x) => x.type === "password");
    expect(pw.length).toBeGreaterThan(0);
    expect([...new Set(pw.map((x) => x.autocomplete))]).toEqual(["new-password"]);
    expect([...new Set(inputs.filter((x) => x.type === "text").map((x) => x.autocomplete))]).toEqual(["off"]);
    expect(!!$("smc-list").querySelector("form")).toBe(false);
  });

  test("a tool's use switch sends only tools.disabled — the stored list with the exact name added or removed, its patterns kept (no \"allowed in plan\" switch, D618); a badge's ack names the tool by its exposed name", async () => {
    const s = view({ ...ready, tools: { list: [tool("mcp__e2e__a", "a", { disabled: true }), tool("mcp__e2e__b", "b"), tool("mcp__e2e__c_x", "c.x", { state: "new" })], at: 1, disabled: ["a"] } });
    const h = setup((path) => (path === "/api/mcp" ? list([s]) : { ok: true }));
    pane();
    S.get().open.add(ID); S.get().details.add(`${ID}:tools`);
    await run(() => S.load());
    await click(`use:${ID}:mcp__e2e__a`);
    await click(`use:${ID}:mcp__e2e__c_x`);
    expect(h.posts().map((c) => c.body)).toEqual([{ rev: 3, tools: { disabled: [] } }, { rev: 3, tools: { disabled: ["a", "c.x"] } }]);
    // the "new" badge's acknowledge button posts the exposed name
    await click(`ack:${ID}:mcp__e2e__c_x`);
    expect(h.posts().at(-1)).toEqual({ path: `/api/mcp/${ID}/tools/ack`, method: "POST", body: { names: ["mcp__e2e__c_x"] } });
    // (Stage 3.7k) stored entries the list does not show stay: a prefix pattern and a tool not listed now; a tool the
    // pattern covers: its box is off-limits and says which pattern decides it
    act(() => S.mcpStore.setState(S.mcpInitial()));
    const s2 = view({ ...ready, tools: { list: [tool("mcp__e2e__x1", "x1", { disabled: true }), tool("mcp__e2e__b", "b")], at: 1, disabled: ["gone", "x*"] } });
    const h2 = setup((path) => (path === "/api/mcp" ? list([s2]) : { ok: true }));
    S.get().open.add(ID); S.get().details.add(`${ID}:tools`);
    await run(() => S.load());
    await click(`use:${ID}:mcp__e2e__b`);
    expect(h2.posts().map((c) => c.body)).toEqual([{ rev: 3, tools: { disabled: ["gone", "x*", "b"] } }]);
    const rows = () => [...card(ID).querySelectorAll<HTMLElement>(".smc-tool")];
    const boxes = (row: HTMLElement) => [...row.querySelectorAll<HTMLInputElement>("input.ui-check-input")].map((x) => [x.dataset.uiKey!.split(":")[0], x.checked, x.disabled]);
    expect(boxes(rows()[0]!)).toEqual([["use", false, true]]);
    expect(boxes(rows()[1]!)).toEqual([["use", true, false]]);
    expect(rows()[0]!.querySelector(".smc-tool-note")!.textContent).toBe(T("mcp.tool.offByPattern", { pattern: "x*" }));
    // one full-width note under the row (not inside a label), each box described by the tool's name and it
    const found = [...rows()[0]!.querySelectorAll<HTMLElement>("input, .smc-tool-note")].map((x) => (x.tagName === "INPUT" ? x.getAttribute("aria-describedby") : x.id));
    expect(found).toEqual([`smc-tool-${ID}-0 smc-tool-${ID}-0-note`, `smc-tool-${ID}-0-note`]);
    expect(!!rows()[0]!.querySelector("label .smc-tool-note")).toBe(false);
    expect([!!rows()[1]!.querySelector(".smc-tool-note"), rows()[1]!.querySelector("input")!.getAttribute("aria-describedby")]).toEqual([false, `smc-tool-${ID}-1`]);
    // a tool whose own name is not a plain name: its boxes are off-limits with a note, a switch stores nothing
    act(() => S.mcpStore.setState(S.mcpInitial()));
    const s3 = view({ ...ready, tools: { list: [tool("mcp__e2e__re_", "re*"), tool("mcp__e2e__remove_all", "remove_all")], at: 1, disabled: [] } });
    const h3 = setup((path) => (path === "/api/mcp" ? list([s3]) : { ok: true }));
    S.get().open.add(ID); S.get().details.add(`${ID}:tools`);
    await run(() => S.load());
    expect([boxes(rows()[0]!), boxes(rows()[1]!)]).toEqual([[["use", true, true]], [["use", true, false]]]);
    expect(rows()[0]!.textContent).toContain(T("mcp.tool.notPlain"));
    const srv = S.get().data.servers[0];
    await run(() => A.toolFilter(srv, srv.tools.list[0], true));
    expect(h3.posts()).toEqual([]);
  });

  test("Stage 11.0f (D556): a tool with a property name providers refuse: a scripts-only badge and the reason with the name; its switches stay; other rows: none", async () => {
    const s = view({ ...ready, tools: { list: [tool("mcp__e2e__vs", "vs", { scriptOnly: { property: "$vectorSearch" } }), tool("mcp__e2e__b", "b", { scriptOnly: "junk" })], at: 1, disabled: [] } });
    setup((path) => (path === "/api/mcp" ? list([s]) : { ok: true }));
    pane();
    S.get().open.add(ID); S.get().details.add(`${ID}:tools`);
    await run(() => S.load());
    const rows = [...card(ID).querySelectorAll<HTMLElement>(".smc-tool")];
    expect(rows.map((r) => [r.textContent!.includes(T("mcp.tool.scriptOnly")), r.querySelector(".smc-tool-scripts")?.textContent ?? null, r.querySelectorAll("input.ui-check-input").length])).toEqual([
      [true, T("mcp.tool.scriptOnlyWhy", { property: "$vectorSearch" }), 1], [false, null, 1],
    ]);
  });

  test("Stage 9.6f (D453): the protocol switch shows auto for a server without the field and posts only `protocol`; a forced one shows 2026-07-28", async () => {
    const h = setup((path) => (path === "/api/mcp" ? list([view({ ...ready })]) : { ok: true }));
    pane();
    S.get().open.add(ID);
    await run(() => S.load());
    expect([key(`proto:${ID}:auto`)!.getAttribute("aria-checked"), key(`proto:${ID}:2026-07-28`)!.getAttribute("aria-checked")]).toEqual(["true", "false"]);
    // (the tools' line: when they were listed, as fullTime)
    expect([...card(ID).querySelectorAll(".smc-tools .field-hint")].map((p) => p.textContent)).toContain(T("mcp.toolsAt", { when: UI.fullTime(1) }));
    await click(`proto:${ID}:2026-07-28`);
    expect(h.posts().map((c) => c.body)).toEqual([{ rev: 3, protocol: "2026-07-28" }]);
    act(() => S.mcpStore.setState(S.mcpInitial()));
    setup((path) => (path === "/api/mcp" ? list([view({ ...ready, protocol: "2026-07-28" })]) : { ok: true }));
    S.get().open.add(ID);
    await run(() => S.load());
    expect(key(`proto:${ID}:2026-07-28`)!.getAttribute("aria-checked")).toBe("true");
  });

  test("Stage 12.5b (D644): how the tools reach the model — auto for a server without the field; the ⋯ switch and the edit form post only tools.exposure (the filters stay on the server), a saved one shows again; the add form sends a picked one", async () => {
    const checked = (k: string) => ["auto", "inline", "deferred"].filter((v) => key(`${k}:${v}`)!.getAttribute("aria-checked") === "true");
    let s = view({ ...ready, tools: { list: [tool("mcp__e2e__a", "a", { disabled: true })], at: 1, disabled: ["a", "x*"] } });
    let rev = 5;
    const h = setup((path, o) => (path === "/api/mcp" && (o.method ?? "GET") === "GET" ? list([s], { rev: rev++ }) : path === "/api/mcp" ? { server: { id: "mnewnewnewn", approval: { state: "needed" } } } : { ok: true }));
    pane();
    S.get().open.add(ID);
    await run(() => S.load());
    expect(checked(`expose:${ID}`)).toEqual(["auto"]);
    expect(card(ID).textContent).toContain(T("mcp.exposeHint"));
    await click(`expose:${ID}:inline`);
    expect(h.posts().map((c) => c.body)).toEqual([{ rev: 3, tools: { exposure: "inline" } }]);
    // the edit form: the stored choice, a change saved as tools.exposure only (no disabled: the server keeps the list)
    s = view({ ...ready, tools: { list: [tool("mcp__e2e__a", "a", { disabled: true })], at: 1, disabled: ["a", "x*"], exposure: "inline" } });
    await run(() => S.load());
    expect(checked(`expose:${ID}`)).toEqual(["inline"]);
    await click(`edit:${ID}`);
    expect(checked("e:expose")).toEqual(["inline"]);
    await click("e:save"); // (nothing changed: nothing sent)
    expect(h.posts().length).toBe(1);
    await click(`edit:${ID}`);
    await click("e:expose:deferred");
    await click("e:save");
    expect(h.posts().map((c) => c.body).at(-1)).toEqual({ rev: 3, tools: { exposure: "deferred" } });
    s = view({ ...ready, tools: { list: [], at: 1, disabled: ["a", "x*"], exposure: "deferred" } });
    await run(() => S.load());
    await click(`edit:${ID}`);
    expect(checked("e:expose")).toEqual(["deferred"]);
    await click("e:cancel");
    // the add form: auto sends nothing, another choice goes with the create
    act(() => A.addOpen());
    await click("a:mode:direct");
    expect(checked("a:expose")).toEqual(["auto"]);
    type("a:d:name", "pw");
    type("a:d:line", "npx @playwright/mcp@1.0.0");
    await click("a:expose:inline");
    await click("a:ok");
    expect(h.posts().at(-1)!.body).toMatchObject({ name: "pw", transport: "stdio", tools: { exposure: "inline" } });
  });

  test("revoke: the card says needs approval (not changed); a project's view: shadowed rows; accept reads every server, also from a project's view; on / off always shows", async () => {
    let approved = true;
    const glob = view({ enabled: true, status: { config: "ok" } });
    const own = view({ id: "mzzzzzzzzzz", name: "e2e", scope: "project", projectId: PID, projectName: "piayn", enabled: true });
    const other = view({ id: "myyyyyyyyyy", name: "elsewhere", scope: "project", projectId: "pzzzzzzzzzz", projectName: "other" });
    const h = setup((path, o) => {
      if (path.endsWith("/approve") && o?.method === "POST") { approved = false; return { ok: true }; }
      if (path === "/api/mcp/ack") return { ok: true };
      const g = { ...glob, ...(approved ? { approval: { state: "approved", hash12: HASH.slice(0, 12) } } : {}) };
      if (path === "/api/mcp") return list([g, own, other], { configChanged: { at: 42 } });
      if (path === `/api/mcp?project=${PID}`) return list([g, own], { configChanged: { at: 42 }, enabled: false });
      return { ok: true };
    });
    pane();
    await run(() => S.load());
    S.get().open.add(ID);
    await run(() => A.revoke(S.get().data.servers[0]));
    const c = card(ID);
    expect([c.textContent!.includes(T("mcp.ap.needed")), c.textContent!.includes(T("mcp.ap.again"))]).toEqual([true, false]);
    expect(c.querySelector(`[role="radiogroup"][aria-label="${T("mcp.onOff", { name: "e2e" })}"]`)).toBeTruthy(); // on / off although it needs approval
    // a project's view: a global server shadowed by the project's own of that name shows so, also with the switch off
    await run(() => { S.set({ scope: PID, data: null }); return S.load(); });
    const row = () => document.querySelector<HTMLElement>(`.smc-grow[data-mcp-id="${ID}"]`)!;
    expect([row().dataset.effective, row().querySelector(".smc-grow-note")!.textContent]).toEqual(["shadowed", T("mcp.eff.shadowed", { name: "e2e" })]);
    // (Stage 3.7r) the project's server of that name turned off hides nothing: the global row keeps its on / off here
    own.enabled = false;
    await run(() => { S.set({ data: null }); return S.load(); });
    expect([row().dataset.effective, !!row().querySelector(`[aria-label="${T("mcp.here", { name: "e2e" })}"]`)]).toEqual(["on", true]);
    // accept: the dialog lists every server on disk (GET /api/mcp, no project), then POSTs its time
    await click("ack");
    expect(h.confirms.at(-1)!.body.map((r: string[]) => r[1])).toContain("elsewhere");
    expect(h.posts().at(-1)).toEqual({ path: "/api/mcp/ack", method: "POST", body: { at: 42 } });
  });

  test("Stage 3.7k: a server approved and then changed says \"approve again\" from the first load, with its Approve button; data-attn", async () => {
    setup((path) => (path === "/api/mcp" ? list([view({ enabled: true, approval: { state: "changed", hash12: HASH.slice(0, 12) } })]) : { ok: true }));
    pane();
    await run(() => S.load());
    const ap = card(ID).querySelector<HTMLElement>(".smc-ap")!;
    expect([ap.dataset.state, ap.textContent!.includes(T("mcp.ap.again")), card(ID).hasAttribute("data-attn"), has(`approve:${ID}`)]).toEqual(["needed", true, true, true]);
  });

  test("load sends nothing while an edit draft, a dirty add form or a change is open; the stream-open handler and an event only while the tab shows", async () => {
    const h = setup(() => list([view()]));
    S.set({ draft: { id: ID } });
    await run(() => S.load());
    S.set({ draft: null, add: { dirty: true } });
    await run(() => S.load());
    S.set({ add: null, busy: true });
    await run(() => S.load());
    expect(h.calls).toEqual([]);
    S.set({ busy: false });
    await run(() => S.load());
    expect(h.calls.map((c) => c.path)).toEqual(["/api/mcp"]);
    for (const [page, tab] of [["chat", "mcp"], ["settings", "extensions"]] as const) {
      const hid = setup(() => list([]), { page, tab });
      S.onStreamOpen();
      S.onEvent({ data: JSON.stringify({ rev: 9, boot: "b1", config: true, instances: [], install: [] }) });
      await flush();
      expect([page, tab, hid.calls]).toEqual([page, tab, []]);
    }
    const h2 = setup(() => list([view()]));
    S.onStreamOpen();
    await flush();
    expect(h2.calls.length).toBe(1);
  });

  test("(Stage 4.8g, D243) an `mcp` event heard while GET /api/mcp is on its way is merged into its answer (the same revision)", async () => {
    const body = () => list([view({ ...ready })]);
    let held: (() => void)[] | null = null;
    setup(() => (held ? new Promise((go) => held!.push(() => go(body()))) : body()));
    pane();
    await run(() => S.load());
    held = [];
    let p!: Promise<void>;
    act(() => { p = S.load(); });
    await flush();
    S.onEvent({ data: JSON.stringify({ rev: 5, boot: "b1", config: false, instances: [{ id: ID, project: null, state: "ready", tools: 3, error: null }], install: [] }) });
    held.shift()!(); // the answer the server made before the server was running
    await act(async () => { await p; });
    expect(card(ID).querySelector(".smc-status-text")!.textContent).toBe(`${T("mcp.st.running")} · ${T("mcp.tools", { count: 3 })}`);
  });

  test("event: mcp — the same revision updates a card's state with no request; a newer one loads the list; the switch event follows", async () => {
    const h = setup(() => list([view({ ...ready })]));
    pane();
    await run(() => S.load());
    const n = h.calls.length;
    act(() => S.onEvent({ data: JSON.stringify({ rev: 5, boot: "b1", config: false, instances: [{ id: ID, project: null, state: "ready", tools: 3, error: null }], install: [] }) }));
    await flush();
    expect(h.calls.length).toBe(n);
    expect(card(ID).querySelector(".smc-status-text")!.textContent).toBe(`${T("mcp.st.running")} · ${T("mcp.tools", { count: 3 })}`);
    act(() => S.onEvent({ data: JSON.stringify({ rev: 6, boot: "b1", config: true, instances: [], install: [] }) }));
    await flush();
    expect(h.calls.length).toBe(n + 1);
    act(() => S.onSwitch({ extensions: [{ id: "mcp", on: false }] }));
    await flush();
    expect(h.calls.length).toBe(n + 2);
    act(() => S.onSwitch({ extensions: [{ id: "spend", on: true }] }));
    await flush();
    expect(h.calls.length).toBe(n + 2);
    // (Stage 13.0g, D669) the card's and the edit form's masking switch only while "secret-masking" is on, with no request
    act(() => { S.get().open.add(ID); S.redraw(); });
    const shown = () => $("st-mcp").textContent!.includes(T("mcp.mask"));
    const turn = async (on: boolean) => { act(() => S.onSwitch({ extensions: [{ id: "secret-masking", on }] })); await flush(); };
    expect(shown()).toBe(true);
    await turn(false);
    expect(shown()).toBe(false);
    await click(`edit:${ID}`);
    expect(shown()).toBe(false);
    await turn(true);
    expect([shown(), h.calls.length]).toEqual([true, n + 2]);
  });

  test("index.ts: the `extensions` event's body, parsed once through extensions/shared.ts extEventBody, reaches the switch (no body: nothing)", async () => {
    const fns: Record<string, (ev: { data: unknown }) => unknown> = {};
    setPage({ on: () => {}, onSse: (event: string, fn: any) => { fns[event] = fn; } });
    await act(async () => { await import("../web/features/mcp/index.ts"); });
    const h = setup(() => list([view({ ...ready })]));
    pane();
    await run(() => S.load());
    const n = h.calls.length, seen: unknown[] = [];
    setSwitchesStandIn({ extEventBody: (ev) => { seen.push(ev); return (ev as { data: unknown }).data === "off" ? { extensions: [{ id: "mcp", on: false }] } : null; } });
    try {
      const none = { data: "{}" }, off = { data: "off" };
      act(() => { fns.extensions!(none); });
      await flush();
      expect([h.calls.length, S.get().data.enabled]).toEqual([n, true]);
      act(() => { fns.extensions!(off); });
      await flush();
      expect([seen, h.calls.length]).toEqual([[none, off], n + 1]); // (the switch went off: the shown tab loads again)
    } finally { setSwitchesStandIn(null); }
  });

  test("approve: GET the spec, the dialog shows it (every field, the hash's 12 characters last), POST the hash; a stale hash opens the dialog again on the new spec; then turns it on", async () => {
    let posts = 0;
    const spec = { transport: "stdio", scope: "global", projectId: null, install: { seq: 0 }, stdio: { launch: { kind: "command", command: "/opt/fake-mcp.ts", args: ["--name", "e2e"] }, env: [{ name: "API_TOKEN", secret: true }], passEnv: [], cwd: "neutral", allowInstallScripts: false, allowBuild: false, allowRepoHooks: false, reachesHome: false, resolved: { command: "/opt/fake-mcp.ts" } } };
    const h = setup((path, o) => {
      if (path.endsWith("/approve") && !o.method) return { hash: posts ? HASH.replace("ab", "cd") : HASH, spec, notes: { projectName: null, warnings: [], needed: true } };
      if (path.endsWith("/approve")) { posts++; if (posts === 1) fail("mcp_approval_stale"); return { ok: true }; }
      return path === "/api/mcp" ? list([view()]) : { ok: true };
    });
    pane();
    await run(() => S.load());
    await click(`approve:${ID}`);
    expect(h.confirms.length).toBe(2);
    expect([h.confirms[0]!.title, h.confirms[0]!.ok]).toEqual([T("mcp.ap.title", { name: "e2e" }), T("mcp.ap.okOn")]);
    const shown = h.confirms[0]!.body.map((r: string[]) => r[1]);
    for (const x of ["/opt/fake-mcp.ts", "API_TOKEN"]) expect([x, shown.some((r: string) => r.includes(x))]).toEqual([x, true]);
    expect(shown.at(-1)).toBe(HASH.slice(0, 12));
    expect(JSON.stringify(h.confirms)).not.toContain(SECRET);
    expect(h.posts().map((c) => [c.path, c.body])).toEqual([[`/api/mcp/${ID}/approve`, { hash: HASH }], [`/api/mcp/${ID}/approve`, { hash: HASH.replace("ab", "cd") }], [`/api/mcp/${ID}/enable`, { on: true }]]);
  });

  test("a change in flight (busy) disables every control in a card, its edit form and the add card; idle again: enabled", async () => {
    setup(() => list([view({ enabled: true, status: { config: "ok" }, approval: { state: "approved", hash12: "x" } })]));
    pane();
    await run(() => S.load());
    act(() => { A.startEdit(S.get().data.servers[0]); A.addOpen(); });
    const controls = () => [...document.querySelectorAll<HTMLButtonElement>("#smc-list [data-ui-key], #smc-add [data-ui-key]")].filter((x) => ["INPUT", "BUTTON", "TEXTAREA"].includes(x.tagName));
    act(() => S.set({ busy: true }));
    const busy = controls();
    expect([...new Set(busy.map((x) => x.className.split(" ")[0]).filter((c) => ["seg-btn", "ui-check-input", "ui-input-field"].includes(c!)))].sort()).toEqual(["seg-btn", "ui-check-input", "ui-input-field"]);
    expect(busy.some((x) => x.className === "ui-input-field" && (x as unknown as HTMLInputElement).type === "password")).toBe(true);
    expect(busy.filter((x) => !x.disabled).map((x) => x.dataset.uiKey)).toEqual([]);
    expect($("smc-add-btn").hasAttribute("disabled")).toBe(true);
    act(() => S.set({ busy: false }));
    expect(["e:name", "e:mask:true", "a:mode:direct", "a:text"].map((k) => (key(k) as HTMLButtonElement).disabled)).toEqual([false, false, false, false]);
  });

  test("(Stage 10.5v, D522) a docker image written @sha256 has no \"check for updates\"; one written with a tag has (a new pull), and says it runs what was pulled; npm's has", async () => {
    const npm = view({ ...ready, launch: { ...view().launch, kind: "npm", package: "@x/y", version: "1.0.0" }, install: { ...view().install, state: "installed", version: "1.0.0" } });
    const docker = view({ ...ready, id: "mzzzzzzzzzz", name: "dock", launch: { ...view().launch, kind: "docker", image: "mcp/x", tag: "1", digest: `sha256:${"a".repeat(64)}` }, install: { ...view().install, state: "installed" } });
    const tagged = view({ ...ready, id: "myyyyyyyyyy", name: "tagged", launch: { ...view().launch, kind: "docker", image: "mcp/x", tag: "1" }, install: { ...view().install, state: "installed" } });
    setup(() => list([npm, docker, tagged]));
    pane();
    await run(() => S.load());
    expect([has(`check:${ID}`), has("check:mzzzzzzzzzz"), has("edit:mzzzzzzzzzz"), has("check:myyyyyyyyyy")]).toEqual([true, false, true, true]);
    expect($("st-mcp").textContent).toContain(T("mcp.inst.dockerTag", { image: "mcp/x", tag: "1" }));
  });

  test("add by paste: the secret leaves the text before it is sent, fills its field, comes back only as the apply's value; a renamed server gets an edit", async () => {
    const created = view({ name: "e2e" });
    const h = setup((path, o) => {
      const body = o.body ? JSON.parse(o.body) : null;
      if (path === "/api/mcp/import" && body && !body.apply) return { ok: true, candidates: [{ name: "fake-mcp", transport: "stdio", launch: { kind: "command", display: "/opt/fake-mcp.ts --name e2e", package: null, version: null, image: null }, env: [{ name: "API_TOKEN", secret: true, set: false }], headers: [], unpinned: false, issues: [], warnings: [] }] };
      if (path === "/api/mcp/import") return { ok: true, created: [created], skipped: [], rev: 6 };
      return path === "/api/mcp" ? list([created]) : { ok: true };
    });
    pane();
    await run(() => S.load());
    await act(async () => { $("smc-add-btn").click(); });
    expect([$("smc-add").hidden, document.activeElement === $("smc-paste"), $("smc-add-btn").getAttribute("aria-expanded")]).toEqual([false, true, "true"]);
    type("a:text", `API_TOKEN=${SECRET} /opt/fake-mcp.ts --name e2e`);
    await click("a:parse");
    expect([($("smc-paste") as HTMLTextAreaElement).value.includes(SECRET), (key("a:0:env:API_TOKEN") as HTMLInputElement).value === SECRET, (key("a:0:env:API_TOKEN") as HTMLInputElement).type]).toEqual([false, true, "password"]);
    expect(document.activeElement).toBe(key("a:0:name"));
    type("a:0:name", "e2e");
    expect(key("a:0:unatt:true")).toBeFalsy(); // (Stage 12.1r, D619: no unattended switch)
    await click("a:ok");
    const posts = h.posts();
    expect(posts[0]).toEqual({ path: "/api/mcp/import", method: "POST", body: { text: "API_TOKEN= /opt/fake-mcp.ts --name e2e", scope: "global", apply: false } });
    expect(posts[1]!.body).toEqual({ text: "API_TOKEN= /opt/fake-mcp.ts --name e2e", scope: "global", apply: true, pick: ["fake-mcp"], values: { "fake-mcp": { env: { API_TOKEN: SECRET }, name: "e2e" } } });
    expect(posts.slice(2)).toEqual([]); // nothing the form changed after the create
    expect([S.get().add, $("smc-add").hidden]).toEqual([null, true]);
    expect(dump()).not.toContain(SECRET);
  });

  test("Stage 3.7r: an install that failed offers [Retry install] (no test / start); an HTTP card starts, stops and restarts; never listed says [Test]", async () => {
    const failed = view({ ...ready, status: { config: "needs_install" }, launch: { ...view().launch, kind: "npm", package: "@x/y", version: "1.0.0" },
      install: { ...view().install, state: "failed", error: "npm failed (exit 1)" }, instances: [{ project: null, state: "install_failed", since: 1, error: { code: "mcp_install_failed", text: "npm failed", at: 1 } }] });
    const remote = view({ ...ready, id: "mzzzzzzzzzz", name: "wiki", transport: "http", launch: undefined, env: [], http: { origin: "https://8.8.8.8", net: "public", auth: "none" }, secrets: { env: [], headers: [] }, approval: { state: "not_needed", hash12: "x" },
      instances: [{ project: null, state: "ready", since: 1, serverInfo: { name: "wiki", version: "1", protocol: "2025-11-25" } }] });
    const fresh = view({ ...ready, id: "myyyyyyyyyy", name: "fresh", tools: { list: [], at: null } });
    const h = setup((path) => (path === "/api/mcp" ? list([failed, remote, fresh]) : { ok: true }));
    pane();
    S.get().open.add("mzzzzzzzzzz");
    await run(() => S.load());
    const k = keys($("smc-list"));
    expect([k.includes(`install:${ID}`), k.includes(`test:${ID}`), k.includes(`start:${ID}`)]).toEqual([true, false, false]);
    expect(key(`install:${ID}`)!.textContent).toBe(T("mcp.installRetry"));
    expect(["stop:mzzzzzzzzzz", "restart:mzzzzzzzzzz", "test:mzzzzzzzzzz", "test:myyyyyyyyyy", "start:myyyyyyyyyy"].map((x) => k.includes(x))).toEqual([true, true, true, true, true]);
    const c = card("myyyyyyyyyy");
    expect([c.dataset.tone, c.textContent!.includes(T("mcp.st.not_listed")), c.textContent!.includes(T("mcp.hint.notListed"))]).toEqual(["warn", true, true]);
    // [Retry install]: the same install route (no new approval), after its dialog
    await click(`install:${ID}`);
    expect([h.confirms.at(-1)!.title, h.posts().map((x) => x.path)]).toEqual([T("mcp.installTitle", { name: "e2e" }), [`/api/mcp/${ID}/install`]]);
  });

  test("Stage 3.7u: an auto-list that failed on a server never listed shows its error with the not-listed hint (shadowsEmpty for a twin); a listed one only the error", async () => {
    const err = (code: string, text = "t") => ({ project: null, state: "error", since: 1, error: { code, text, at: 1 } });
    const never = { ...ready, tools: { list: [], at: null } };
    const failed = view({ ...never, instances: [err("mcp_protocol")] });
    const backoff = view({ ...never, id: "mxxxxxxxxxx", name: "slow", instances: [{ project: null, state: "backoff", since: 1, retryInSec: 2, error: { code: "mcp_spawn_failed", text: "t", at: 1 } }] });
    const listed = view({ ...ready, id: "mwwwwwwwwww", name: "known", instances: [err("mcp_protocol")] });
    const twin = view({ ...never, id: "myyyyyyyyyy", name: "e2e", scope: "project", projectId: PID, projectName: "P", instances: [err("mcp_spawn_failed")] });
    const remote = view({ ...never, id: "mzzzzzzzzzz", name: "wiki", transport: "http", launch: undefined, env: [], http: { origin: "https://8.8.8.8", net: "public", auth: "none" }, secrets: { env: [], headers: [] }, approval: { state: "not_needed", hash12: "x" }, instances: [err("mcp_http_error", "upstream said no")] });
    setup((path) => (path.startsWith("/api/mcp") ? list([failed, backoff, listed, twin, remote], { effective: [{ id: "myyyyyyyyyy", source: "project", shadows: ID }] }) : { ok: true }));
    pane();
    await run(() => S.load());
    const hintOfCard = (id: string) => card(id).querySelector(".smc-card-hint")?.textContent ?? "";
    expect([card(ID).textContent!.includes(T("err.mcp_protocol")), hintOfCard(ID)]).toEqual([true, T("mcp.hint.notListed")]);
    expect(hintOfCard("mxxxxxxxxxx")).toBe(T("mcp.hint.notListed"));
    expect(hintOfCard("mwwwwwwwwww")).toBe("");
    expect(hintOfCard("myyyyyyyyyy")).toBe(T("mcp.hint.shadowsEmpty"));
    expect(hintOfCard("mzzzzzzzzzz")).toBe(`upstream said no ${T("mcp.hint.notListed")}`);
  });

  test("Stage 3.7r: the parse's line warns when nothing can be added, goes with [Cancel] and a view switch; the added line says \"needs approval\" only when one does", async () => {
    let answer: any = null;
    const created = (state: string) => view({ id: "mzzzzzzzzzz", name: "wiki", transport: "http", launch: undefined, approval: { state, hash12: "x" } });
    setup((path, o) => {
      const body = o.body ? JSON.parse(o.body) : null;
      if (path === "/api/mcp/import" && body && !body.apply) return answer;
      if (path === "/api/mcp/import") return { ok: true, created: [created("not_needed")], skipped: [], rev: 6 };
      if (path === "/api/mcp" && o.method === "POST") return { ok: true, server: created(body.name === "pub" ? "not_needed" : "needed"), rev: 6 };
      return list([]);
    });
    pane();
    await run(() => S.load());
    act(() => A.addOpen());
    S.get().add.text = "claude mcp list";
    answer = { ok: true, candidates: [{ name: "claude", transport: "stdio", env: [], headers: [], unpinned: false, issues: [{ code: "client_install_line", params: { client: "claude" } }], warnings: [] }] };
    await run(() => A.addParse());
    expect([$("smc-msg").className, $("smc-msg").textContent]).toEqual(["pv-meta warn", T("mcp.parsedBlocked", { count: 1 })]);
    expect($("smc-add").textContent).toContain(T("err.mcp_client_install_line", { client: "claude" }));
    expect((key("a:ok") as HTMLButtonElement).disabled).toBe(true);
    await click("a:cancel");
    expect([S.get().msg, $("smc-msg").hidden, $("smc-msg").textContent, document.activeElement === $("smc-add-btn")]).toEqual([null, true, "", true]);
    // a public https server needs no approval: "added (off)"; an import of one likewise
    for (const [name, url, text] of [["pub", "https://8.8.8.8/mcp", T("mcp.addedOff", { name: "pub" })], ["priv", "http://10.0.0.1/mcp", T("mcp.added", { name: "priv" })]]) {
      act(() => A.addOpen());
      await click("a:mode:direct");
      await click("a:tr:http");
      type("a:d:name", name!);
      type("a:d:url", url!);
      await click("a:ok");
      expect($("smc-msg").textContent).toBe(text);
    }
    act(() => A.addOpen());
    S.get().add.text = "https://mcp.example.com/mcp";
    answer = { ok: true, candidates: [{ name: "wiki", transport: "http", origin: "https://mcp.example.com", env: [], headers: [], unpinned: false, issues: [], warnings: [] }] };
    await run(() => A.addParse());
    expect($("smc-msg").className).toBe("pv-meta ok");
    await run(() => A.addSubmit());
    expect($("smc-msg").textContent).toBe(T("mcp.addedNOff", { count: 1 }));
    // a view switch: the line about the other view goes
    await run(() => S.setScope(PID));
    expect([S.get().msg, $("smc-msg").hidden]).toEqual([null, true]);
  });

  test("Stage 3.7r: the add preview — the name's hint follows the typing and says when a server here has it; the version's hint says unpinned until exact (Stage 10.4c, D500: no warning); [Find latest version] fills it", async () => {
    const h = setup((path, o) => {
      const body = o.body ? JSON.parse(o.body) : null;
      if (path === "/api/mcp/import") return { ok: true, candidates: [{ name: "playwright", transport: "stdio", launch: { kind: "npm", display: "npx @playwright/mcp", package: "@playwright/mcp", version: null, image: null }, env: [], headers: [], unpinned: true, issues: [], warnings: [] }] };
      if (path === "/api/mcp/latest") return body.package === "@playwright/mcp" ? { ok: true, latest: "0.0.83" } : fail("bad_mcp");
      return list([view({ name: "taken" })]);
    });
    pane();
    await run(() => S.load());
    act(() => A.addOpen());
    type("a:text", "npx @playwright/mcp@latest --headless");
    await click("a:parse");
    const nameIn = () => key("a:0:name")!, verIn = () => key("a:0:version")!;
    const warned = (n: HTMLElement) => n.parentElement!.className.includes("ui-input-warn");
    expect([hintOf(nameIn()).textContent, hintOf(verIn()).textContent, warned(verIn()), verIn().getAttribute("placeholder"), verIn().parentElement!.classList.contains("smc-ver")]).toEqual([T("mcp.nameHint", { name: "playwright" }), T("mcp.versionUnpinned"), false, T("mcp.unpinned"), true]);
    type("a:0:name", "taken");
    expect([hintOf(nameIn()).textContent, hintOf(nameIn()).className, warned(nameIn())]).toEqual([T("mcp.nameTaken"), "field-hint smc-hint-warn", true]);
    type("a:0:name", "pw-x");
    expect([hintOf(nameIn()).textContent, warned(nameIn())]).toEqual([T("mcp.nameHint", { name: "pw_x" }), false]);
    type("a:0:version", "0.0.82");
    expect([hintOf(verIn()).textContent, warned(verIn())]).toEqual([T("mcp.versionHint"), false]);
    await click("a:0:latest");
    expect(h.posts().at(-1)).toEqual({ path: "/api/mcp/latest", method: "POST", body: { kind: "npm", package: "@playwright/mcp" } });
    expect([S.get().add.parsed.picks[0].version, (verIn() as HTMLInputElement).value, $("smc-msg").textContent]).toEqual(["0.0.83", "0.0.83", T("mcp.latestFilled", { version: "0.0.83" })]);
  });

  test("Stage 10.4n: an npm / PyPI server's edit form has the version field — empty: the newest at every start, exact: pinned; a change goes by update {version} (after the edit's own fields), needs approval again; the approve dialog says it as for an add", async () => {
    const NPM = "mnpmaaaaaaa", PY = "mpypiaaaaaa", HTTP = "mhttpaaaaaa";
    const npm = view({ id: NPM, name: "pw", launch: { kind: "npm", display: "npx -y @playwright/mcp@1.2.3", package: "@playwright/mcp", version: "1.2.3", image: null, args: [], cwd: "neutral", flags: [] }, secrets: { env: [], headers: [] }, env: [], ...ready });
    const py = view({ id: PY, name: "fetch", launch: { kind: "pypi", display: "uvx mcp-server-fetch", package: "mcp-server-fetch", version: "", image: null, args: [], cwd: "neutral", flags: [] }, secrets: { env: [], headers: [] }, env: [], ...ready });
    const http = view({ id: HTTP, name: "remote", transport: "http", launch: null, http: { origin: "https://mcp.example.com" }, secrets: { env: [], headers: [], bearer: null }, env: [], ...ready });
    const h = setup((path, o) => {
      const body = o.body ? JSON.parse(o.body) : null;
      if (path === "/api/mcp/latest") return body.package === "mcp-server-fetch" ? { ok: true, latest: "2025.4.7" } : fail("bad_mcp");
      if (path.endsWith("/approve") && o.method !== "POST") return { hash: HASH, spec: { transport: "stdio", stdio: { launch: { kind: "pypi", package: "mcp-server-fetch", version: "" } } }, notes: {} };
      if (o.method === "POST") return { ok: true };
      return list([npm, py, view({ ...ready }), http]);
    });
    pane();
    await run(() => S.load());
    // a command server and an http one: no version field
    await click(`edit:${ID}`);
    expect(has("e:version")).toBe(false);
    await click("e:cancel");
    await click(`edit:${HTTP}`);
    expect(has("e:version")).toBe(false);
    await click("e:cancel");
    // npm pinned at 1.2.3: the field holds it, the hint says pinned; emptied: unpinned, approval again
    await click(`edit:${NPM}`);
    const ver = () => key("e:version") as HTMLInputElement;
    expect([ver().value, hintOf(ver()).textContent, ver().getAttribute("placeholder"), $("smc-reapprove").hidden]).toEqual(["1.2.3", T("mcp.versionHint"), T("mcp.unpinned"), true]);
    // (Stage 10.4y, D509) its placeholder (words, not a version) in the sans face, the value mono; the add form's too
    expect([ver().parentElement!.classList.contains("smc-ver"), decls(".smc-ver .ui-input-field::placeholder", { file: "features/mcp/mcp.css" })]).toEqual([true, { "font-family": "var(--font-sans)", "letter-spacing": "normal" }]); // (Stage 11.7e, D585: parsed)
    type("e:version", " 1.2.3 ");
    expect($("smc-reapprove").hidden).toBe(true); // (the same version)
    type("e:version", "");
    expect([hintOf(ver()).textContent, $("smc-reapprove").hidden]).toEqual([T("mcp.versionUnpinned"), false]);
    let before = h.posts().length;
    await click("e:save");
    expect(h.posts().slice(before)).toEqual([{ path: `/api/mcp/${NPM}/update`, method: "POST", body: { version: "" } }]);
    expect([S.get().draft, $("smc-msg").textContent]).toEqual([null, T("mcp.saved", { name: "pw" })]);
    // PyPI without a version: [Find latest version] pins one; with a new name: the edit first, then the version
    await click(`edit:${PY}`);
    expect([ver().value, hintOf(ver()).textContent]).toEqual(["", T("mcp.versionUnpinned")]);
    await click("e:latest");
    expect(h.posts().at(-1)).toEqual({ path: "/api/mcp/latest", method: "POST", body: { kind: "pypi", package: "mcp-server-fetch" } });
    expect([ver().value, hintOf(ver()).textContent, $("smc-reapprove").hidden, S.get().draft?.id]).toEqual(["2025.4.7", T("mcp.versionHint"), false, PY]);
    type("e:name", "fetch2");
    before = h.posts().length;
    await click("e:save");
    expect(h.posts().slice(before)).toEqual([{ path: `/api/mcp/${PY}`, method: "POST", body: { rev: 3, name: "fetch2" } }, { path: `/api/mcp/${PY}/update`, method: "POST", body: { version: "2025.4.7" } }]);
    // the approve dialog (the card's Approve) is the add's: a server without a version says it runs the newest
    await run(() => A.approve(py, false));
    expect(JSON.stringify(h.confirms.at(-1)!.body)).toContain(JSON.stringify(T("mcp.approve.unpinned")));
  });

  test("SR4 O1 (Stage 10.4u): the edit form's line follows the version field — the line that runs after the save; typed in, it is the person's line (sent, the version after it)", async () => {
    const NPM = "mnpmbbbbbbb", PY = "mpypibbbbbb";
    const base = { image: null, cwd: "neutral", flags: [], bin: null, with: [], python: null };
    const npm = view({ id: NPM, name: "pw", launch: { ...base, kind: "npm", display: "npx @playwright/mcp@0.0.40 --headless", package: "@playwright/mcp", version: "0.0.40", args: ["--headless"] }, secrets: { env: [], headers: [] }, env: [], ...ready });
    const py = view({ id: PY, name: "atl", launch: { ...base, kind: "pypi", display: "uvx mcp-atlassian@1.0", package: "mcp-atlassian", version: "1.0", args: [] }, secrets: { env: [], headers: [] }, env: [], ...ready });
    const h = setup((_path, o) => (o.method === "POST" ? { ok: true } : list([npm, py])));
    pane();
    await run(() => S.load());
    await click(`edit:${NPM}`);
    const line = () => (key("e:line") as HTMLInputElement).value;
    const shown: string[] = [line()];
    for (const v of ["", "^1", " 0.0.40 ", "latest"]) { type("e:version", v); shown.push(line()); }
    expect(shown).toEqual(["npx @playwright/mcp@0.0.40 --headless", "npx @playwright/mcp --headless", "npx '@playwright/mcp@^1' --headless", "npx @playwright/mcp@0.0.40 --headless", "npx @playwright/mcp@latest --headless"]);
    // the shown line is not sent (it is the saved one's): only the version
    let before = h.posts().length;
    await click("e:save");
    expect(h.posts().slice(before)).toEqual([{ path: `/api/mcp/${NPM}/update`, method: "POST", body: { version: "latest" } }]);
    // typed in: the person's line goes first, the version after it
    await click(`edit:${NPM}`);
    type("e:version", "");
    type("e:line", "npx @playwright/mcp --headless --isolated");
    expect(line()).toBe("npx @playwright/mcp --headless --isolated");
    before = h.posts().length;
    await click("e:save");
    expect(h.posts().slice(before).map((p: any) => [p.path, p.body.stdio?.line ?? p.body.version])).toEqual([[`/api/mcp/${NPM}`, "npx @playwright/mcp --headless --isolated"], [`/api/mcp/${NPM}/update`, ""]]);
    // PyPI: a range runs by --from
    await click(`edit:${PY}`);
    type("e:version", ">=1,<2");
    expect(line()).toBe("uvx --from 'mcp-atlassian>=1,<2' mcp-atlassian");
    await click("e:cancel");
  });

  test("Stage 3.7r: a refused direct line is said under the line (the field marked; typing clears it); a limit out of range is said under its field and nothing is sent; the limits carry their range", async () => {
    const h = setup((path, o) => {
      if (path === "/api/mcp" && o.method === "POST") return fail("mcp_version_needed");
      if (path === `/api/mcp/${ID}` && o.method === "POST") return fail("mcp_bad_limits", { field: "callSec", min: 1, max: 1800 });
      return list([view({ ...ready })]);
    });
    pane();
    await run(() => S.load());
    act(() => A.addOpen());
    await click("a:mode:direct");
    type("a:d:name", "pw");
    type("a:d:line", "npx @playwright/mcp@latest");
    await click("a:ok");
    const line = () => key("a:d:line")!;
    expect([line().getAttribute("aria-invalid"), hintOf(line()).textContent, hintOf(line()).className, document.activeElement === line()]).toEqual(["true", T("err.mcp_version_needed"), "field-hint smc-hint-error", true]);
    type("a:d:line", "npx @playwright/mcp@1.0.0");
    expect([line().getAttribute("aria-invalid"), hintOf(line()).textContent]).toEqual([null, T("mcp.lineExact")]);
    // the edit form: every limit input has its range; 4 for outputKiB: nothing sent, the field marked with its label
    await click("a:cancel");
    await click(`edit:${ID}`);
    const lim = (k: string) => key(`e:lim:${k}`) as HTMLInputElement;
    expect(["startSec", "callSec", "callMaxMin", "idleMin", "outputKiB"].map((k) => [k, lim(k)?.min, lim(k)?.max])).toEqual([["startSec", "1", "180"], ["callSec", "1", "1800"], ["callMaxMin", "1", "30"], ["idleMin", "0", "1440"], ["outputKiB", "8", "512"]]);
    const before = h.posts().length;
    type("e:lim:outputKiB", "4");
    await click("e:save");
    expect(h.posts().length).toBe(before);
    const text = T("err.mcp_bad_limits", { field: T("mcp.lim.outputKiB"), min: 8, max: 512 });
    expect([lim("outputKiB").getAttribute("aria-invalid"), $("smc-msg").textContent, hintOf(lim("outputKiB")).textContent, S.get().details.has(`${ID}:limits`), document.activeElement === lim("outputKiB")]).toEqual(["true", text, text, true, true]);
    // the server's refusal of another limit: under that field too
    type("e:lim:outputKiB", "64");
    await click("e:mask:false");
    await click("e:save");
    expect([h.posts().length, lim("callSec").getAttribute("aria-invalid"), lim("outputKiB").getAttribute("aria-invalid")]).toEqual([before + 1, "true", null]);
  });

  test("Stage 3.7r: an http server's edit form has a bearer field (optional without one, clearable with one); an open log box loads again after a reload and an install's end, not when closed", async () => {
    let logText = "A";
    const none = view({ ...ready, transport: "http", launch: undefined, env: [], http: { origin: "https://8.8.8.8", net: "public", auth: "none" }, secrets: { env: [], headers: [] } });
    const withB = view({ ...ready, id: "mzzzzzzzzzz", name: "b", transport: "http", launch: undefined, env: [], http: { origin: "https://8.8.8.8", net: "public", auth: "bearer" }, secrets: { env: [], headers: [], bearer: { name: "bearer", set: true, short: false } } });
    const h = setup((path) => (path.endsWith("/log") ? { stderr: [], install: `install ${logText}` } : list([none, withB])));
    pane();
    await run(() => S.load());
    await click(`edit:${ID}`);
    expect([(key("e:bearer") as HTMLInputElement).placeholder, has("e:bearer:clear")]).toEqual([T("mcp.optional"), false]);
    await click("e:cancel");
    await click("edit:mzzzzzzzzzz");
    expect([(key("e:bearer") as HTMLInputElement).placeholder, has("e:bearer:clear")]).toEqual([T("mcp.secretKeep"), true]);
    await click("e:cancel");
    // the log: open once (A), then a reload (B), then an event where the install ends (C); closed: no request
    S.get().details.add(`${ID}:log`);
    await run(() => S.load());
    await flush();
    expect((S.get().logs.get(ID) as any).install).toBe("install A");
    logText = "B";
    await run(() => S.load());
    await flush();
    expect((S.get().logs.get(ID) as any).install).toBe("install B");
    logText = "C";
    const logs = () => h.calls.filter((c) => c.path.endsWith("/log")).length;
    const n = logs();
    const ev = { data: JSON.stringify({ rev: 5, boot: "b1", config: false, instances: [{ id: ID, project: null, state: "ready", tools: 0, error: null }], install: [] }) };
    act(() => S.onEvent(ev));
    await flush();
    expect([logs(), (S.get().logs.get(ID) as any).install]).toEqual([n + 1, "install C"]);
    act(() => S.onEvent(ev));
    await flush();
    expect(logs()).toBe(n + 1); // (the same states: no request)
    S.get().details.delete(`${ID}:log`);
    await run(() => S.load());
    await flush();
    expect(logs()).toBe(n + 1);
  });

  test("the off banner's link opens the MCP card of Settings > Extensions; the outside-change banner; the runtimes and [Rescan]", async () => {
    const h = setup((path) => (path === "/api/mcp/runtimes" ? { ok: true, changed: ["node"] } : list([], { enabled: false, configChanged: { at: 1 }, fileProblem: "newer", runtimes: { node: { path: "/usr/bin/node", version: "22.1.0" }, npm: null, uv: { path: "/usr/bin/uv" } }, runtimeSet: { node: { path: "/usr/bin/node", servers: 2 }, uv: { path: "/usr/bin/uv", servers: 0 } } })));
    pane();
    await run(() => S.load());
    // (Stage 10.7a, D531) a runtime chosen in Settings that approvals hold: how many servers need approving again
    expect([...$("smc-runtimes").querySelectorAll<HTMLElement>(".smc-rt-bound")].map((p) => [p.dataset.rt, p.textContent])).toEqual([["node", T("mcp.rt.setBound", { name: "node", path: "/usr/bin/node", count: 2 })]]);
    expect([$("smc-off").hidden, $("smc-off").textContent!.startsWith(T("mcp.off")), $("smc-changed").hidden, $("smc-file").hidden, $("smc-file").textContent]).toEqual([false, true, false, false, T("mcp.file.newer")]);
    await act(async () => { $("smc-off").querySelector<HTMLButtonElement>(".link-btn")!.click(); });
    expect(h.opened).toEqual(["mcp"]);
    const chips = [...$("smc-runtimes").querySelectorAll<HTMLElement>(".smc-rt")].map((c) => [c.textContent, c.dataset.found, c.title]);
    expect(chips).toEqual([["node 22.1.0", "true", "/usr/bin/node"], [T("mcp.rt.missing", { name: "npm" }), "false", ""], [T("mcp.rt.found", { name: "uv" }), "true", "/usr/bin/uv"], [T("mcp.rt.missing", { name: "docker" }), "false", ""]]);
    await click("rescan");
    expect([h.posts().at(-1)!.body, $("smc-msg").className, $("smc-msg").textContent]).toEqual([{ rescan: true }, "pv-meta warn", T("mcp.rt.changed", { count: 1 })]);
  });

  test("the view listbox: arrows, Enter picks (the view saved, the focus back on the trigger), Esc closes; another overlay and the vanilla overlay's close close it", async () => {
    const h = setup((path) => list([]), { projects: [{ id: PID, name: "piayn", path: "/w/piayn" }] });
    pane();
    await run(() => S.load());
    const trigger = () => key("scope") as HTMLButtonElement;
    expect([trigger().getAttribute("aria-haspopup"), trigger().getAttribute("aria-expanded"), trigger().getAttribute("aria-label")]).toEqual(["listbox", "false", `${T("mcp.view")}: ${T("mcp.scope.global")}`]);
    await act(async () => { trigger().click(); });
    const lb = () => document.querySelector<HTMLElement>(".menu.smc-listbox");
    expect([!!lb(), lb()!.getAttribute("role"), trigger().getAttribute("aria-expanded"), trigger().getAttribute("aria-controls"), lb()!.id, h.closed]).toEqual([true, "listbox", "true", "smc-lb-scope", "smc-lb-scope", ["open:overlay"]]);
    expect([document.activeElement!.getAttribute("role"), document.activeElement!.getAttribute("aria-selected")]).toEqual(["option", "true"]);
    fireEvent.keyDown(lb()!, { key: "ArrowDown" });
    expect((document.activeElement as HTMLElement).dataset.value).toBe(PID);
    expect((document.activeElement as HTMLElement).title).toBe("piayn · /w/piayn");
    fireEvent.keyDown(lb()!, { key: "Enter" });
    await flush();
    expect([!!lb(), document.activeElement === trigger(), S.get().scope, globalThis.localStorage.getItem("piayn.mcp.scope"), h.calls.at(-1)!.path]).toEqual([false, true, PID, PID, `/api/mcp?project=${PID}`]);
    await act(async () => { trigger().click(); });
    fireEvent.keyDown(lb()!, { key: "Escape" });
    expect([!!lb(), document.activeElement === trigger()]).toEqual([false, true]);
    await act(async () => { trigger().click(); });
    expect(!!lb()).toBe(true);
    act(() => S.listboxCloser.f?.());
    expect(!!lb()).toBe(false);
    globalThis.localStorage.removeItem("piayn.mcp.scope");
  });
});

// ---- (wave 7.6, Stage 7.6f) servers of SSH hosts: the scope picker's three groups, a host's view, a remote project's
// three sections, the cards' host state, the add card's notes and body
describe("servers of SSH hosts (wave 7.6)", () => {
  test("the scope picker: global, the SSH hosts, the local then the remote projects; a host's view and a remote project's sections; a host gone: the global view", async () => {
    const g = view({ id: "mglobalaaaa", name: "web", enabled: true, projectsOff: [RPID] });
    const hv = hostView({ enabled: true, status: { config: "ok" }, approval: { state: "approved", hash12: "x" } });
    const own = view({ id: "mprojaaaaaa", name: "own", scope: "project", projectId: RPID, projectName: "remote", host: { id: HID, name: "devbox", dest: "u@devbox" } });
    const h = setup((path) => (path.startsWith("/api/mcp?host=") ? list([g, hv], { ssh: true, hosts }) : list([g, hv, own], { ssh: true, hosts })), { projects: remoteProjects });
    pane();
    await run(() => S.load());
    await act(async () => { key("scope")!.click(); });
    const lb = document.querySelector(".smc-listbox")!;
    const walk = (n: Element): string[] => [...n.children].flatMap((c) => (c.classList.contains("menu-sep") ? ["--"] : c.classList.contains("smc-lb-caption") ? [`[${c.textContent}]`] : c.getAttribute("role") === "option" ? [(c as HTMLElement).dataset.value!] : walk(c)));
    expect(walk(lb)).toEqual(["", "--", `[${T("mcp.scope.hosts")}]`, HID, "hbrokenaaaa", "--", `[${T("mcp.scope.projects")}]`, PID, RPID]);
    expect([...lb.querySelectorAll('[role="group"]')].map((x) => x.getAttribute("aria-labelledby"))).toEqual(["smc-lb-scope-g0", "smc-lb-scope-g1"]);
    expect(lb.querySelector('[data-value=""] .smc-option-hint')!.textContent).toBe(T("mcp.scope.globalHint"));
    act(() => S.listboxCloser.f?.());
    // the global view's cards: the host's server says where it runs
    const out = $("smc-list").textContent!;
    for (const s of [T("mcp.scope.host", { host: "devbox" }), T("mcp.tr.stdioOn", { host: "devbox" }), T("mcp.scope.remoteProject", { name: "remote", host: "devbox" }), T("mcp.warnShort.shared_host")]) expect([s, out.includes(s)]).toEqual([s, true]);
    // a host's view: GET ?host=, its servers as cards, this computer's global ones to read (no toggle)
    await run(() => S.setScope(HID));
    expect(h.calls.at(-1)!.path).toBe(`/api/mcp?host=${HID}`);
    const hostOut = $("smc-list").textContent!;
    expect([hostOut.includes(T("mcp.group.hostServers", { host: "devbox" })), hostOut.includes(T("mcp.group.globalsHere")), hostOut.includes(T("mcp.thisComputer")), keys($("smc-list")).some((k) => k.startsWith("here:"))]).toEqual([true, true, true, false]);
    expect([$("smc-add-label").textContent, $("smc-title").querySelector(".smc-title-proj")!.textContent]).toEqual([T("mcp.addHost"), "devbox"]);
    // a remote project's view: its own, its host's (on / off here) and this computer's (off here)
    await run(() => S.setScope(RPID));
    expect(h.calls.at(-1)!.path).toBe(`/api/mcp?project=${RPID}`);
    const groups = [...$("smc-list").querySelectorAll("h4.smc-group")].map((x) => x.textContent);
    expect(groups).toEqual([T("mcp.group.project"), T("mcp.group.hostServers", { host: "devbox" }), T("mcp.group.globalsHere")]);
    const k = keys($("smc-list"));
    expect([k.includes("here:mhostaaaaaa:true"), k.includes("here:mglobalaaaa:false"), key("here:mhostaaaaaa:true")!.getAttribute("aria-checked"), key("here:mglobalaaaa:false")!.getAttribute("aria-checked")]).toEqual([true, true, "true", "true"]);
    expect($("smc-lede").textContent).toBe(T("mcp.ledeRemoteProject", { host: "devbox" }));
    // a host that is gone: the global view
    act(() => S.mcpStore.setState(S.mcpInitial()));
    const h1 = setup((path) => (path.startsWith("/api/mcp?host=") ? fail("mcp_no_host") : list([g], { ssh: true, hosts })), { projects: remoteProjects });
    act(() => S.set({ scope: "hgoneaaaaaa" }));
    await run(() => S.load());
    await flush();
    expect([h1.calls.map((c) => c.path), S.get().scope]).toEqual([["/api/mcp?host=hgoneaaaaaa", "/api/mcp"], ""]);
  });

  test("a card on a failed host says so; nothing is installed on a host (no install, no reinstall; trust for a missing or changed pin); the add card says where it runs and sends the host", async () => {
    const broken = hostView({ id: "mbrokenaaaa", host: { id: "hbrokenaaaa", name: "broken", dest: "broken" }, enabled: true, status: { config: "needs_install" }, approval: { state: "approved", hash12: "x" },
      launch: { kind: "npm", display: "npx @x/mcp@1.2.3", package: "@x/mcp", version: "1.2.3", image: null, args: [], cwd: "neutral", flags: [] } });
    setup(() => list([broken], { ssh: true, hosts }), { projects: remoteProjects });
    pane();
    S.get().open.add("mbrokenaaaa");
    await run(() => S.load());
    const out = $("smc-list").textContent!;
    expect([out.includes(T("mcp.hostState", { state: T("mcp.hostSt.latched") })), out.includes(T("mcp.hint.remotePin"))]).toEqual([true, true]);
    const k = keys($("smc-list"));
    expect([k.includes("install:mbrokenaaaa"), k.includes("reinstall:mbrokenaaaa"), k.includes("trust:mbrokenaaaa"), k.includes("test:mbrokenaaaa")]).toEqual([false, false, true, true]);
    // the add card on a host: the note names it, the create goes to the host; a remote project's: scope project
    for (const [scope, want] of [[HID, { scope: "host", hostId: HID, projectId: undefined }], [RPID, { scope: "project", projectId: RPID, hostId: undefined }]] as const) {
      act(() => S.mcpStore.setState(S.mcpInitial()));
      const h = setup((path, o) => (o.method === "POST" ? { ok: true, server: hostView(), rev: 6 } : list([], { ssh: true, hosts })), { projects: remoteProjects });
      act(() => S.set({ scope }));
      await run(() => S.load());
      act(() => A.addOpen());
      await click("a:mode:direct");
      type("a:d:name", "fs");
      type("a:d:line", "/usr/bin/fs-mcp");
      expect($("smc-add").textContent).toContain(T("mcp.hostNoteRemote", { host: "devbox" }));
      await click("a:ok");
      const post = h.posts()[0]!;
      expect([post.path, post.body.scope, post.body.hostId, post.body.projectId]).toEqual(["/api/mcp", want.scope, want.hostId, want.projectId]);
    }
  });
});

describe("Stage 8.9c (was ui-mcp's text check of the stylesheet)", () => {
  test("the listbox's menu is placed by its own rule, never pinned to the right", () => {
    expect(cssValues(null, ".menu.smc-listbox", "position")).toEqual(["absolute"]);
    expect(cssValues(null, ".menu.smc-listbox", "right")).toEqual([]);
  });
});
