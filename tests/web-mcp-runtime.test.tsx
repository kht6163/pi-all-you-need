// (Stage 10.8f) Settings > MCP's runtime paths (D531: a path set there is in the approval of the servers that run it):
// [Choose paths] opens a row per runtime the server takes (node, uv, docker) — the path set (or empty: found on the
// PATH), [Save], [Use the PATH] when one is set. A path is checked before anything is sent (absolute, 4096 characters,
// no NUL: the route's rule — tests/mcp-runtime-approve.test.ts holds them equal); a save first asks the route what it
// would do (POST /api/mcp/runtimes {…, dry: true}) and, when approved servers would need approving again, says how many
// and which in #confirm before it saves (cancel: nothing saved); none: saved without asking. The answer's `changed` is the
// line. An SSH host's edit that took MCP approvals (its answer's mcpChanged) says so (tests/web-ssh.test.tsx).
// web/features/mcp in happy-dom with a fake api and a fake confirm. Run: bun test tests/web-mcp-runtime.test.tsx
import { beforeEach, describe, expect, test } from "bun:test";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";

const W = await webEnv();
const { act, render, fireEvent } = W;
const S = await import("../web/features/mcp/store.ts");
const { default: McpPane } = await import("../web/features/mcp/McpPane.tsx");
const { stores } = await import("../web/core/store.ts");
const { setApi } = await import("../web/core/api.ts");
const T = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p) as string;

const NODE = "/opt/node-22/bin/node";
const list = (o: Record<string, any> = {}) => ({
  enabled: true, auth: "off", rev: 5, boot: "b1", servers: [],
  runtimes: { node: { path: "/usr/bin/node", version: null, source: "path" }, npm: null, uv: null, docker: { path: "/usr/bin/docker", version: null, source: "env" } }, ...o,
});
type Call = { path: string; method: string; body: any };
function setup(answer: (path: string, body: any) => unknown, o: { yes?: boolean } = {}) {
  const calls: Call[] = [], confirms: { title: string; body: string[][]; ok: string }[] = [];
  setPage({ projects: () => [], confirmDanger: async (x: any) => { confirms.push({ title: x.title(), body: x.body(), ok: x.ok() }); return o.yes ?? true; }, closeOverlays: () => {} });
  setApi(async (path, init = {}) => {
    const body = (init as any).body ? JSON.parse(String((init as any).body)) : undefined;
    calls.push({ path, method: (init as any).method || "GET", body });
    return answer(path, body);
  });
  act(() => stores().ui.setState({ page: "settings", settingsTab: "mcp", tabShown: 0 }));
  return { calls, confirms, posts: () => calls.filter((c) => c.method === "POST").map((c) => c.body) };
}
async function pane() {
  const sec = document.createElement("section");
  sec.id = "st-mcp";
  document.body.append(sec);
  render(<McpPane />, { container: sec });
  await act(async () => { await S.load(); });
  await flush();
}
const flush = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)); });
const key = (k: string) => document.querySelector<HTMLElement>(`[data-ui-key=${JSON.stringify(k)}]`);
const click = async (k: string) => { await act(async () => { key(k)!.click(); }); await flush(); };
const type = (k: string, v: string) => act(() => { fireEvent.change(key(k)!, { target: { value: v } }); });
const errOf = (name: string) => document.querySelector<HTMLElement>(`.smc-rt-row[data-rt="${name}"] .smc-rt-err`)?.textContent ?? null;
const msg = () => [document.getElementById("smc-msg")!.className, document.getElementById("smc-msg")!.textContent];

beforeEach(() => { S.mcpStore.setState(S.mcpInitial()); setPage(null); });

describe("Stage 10.8f: Settings > MCP's runtime paths", () => {
  test("[Choose paths] opens node / uv / docker: the path set in its field, the PATH's otherwise; [Use the PATH] only when one is set; a bad path is refused under its field before anything is sent", async () => {
    const h = setup(() => list({ runtimeSet: { node: { path: NODE, servers: 1 } } }));
    await pane();
    expect([key("rt:paths")!.getAttribute("aria-expanded"), document.getElementById("smc-rt-paths")]).toEqual(["false", null]);
    await click("rt:paths");
    expect(key("rt:paths")!.getAttribute("aria-expanded")).toBe("true");
    const rows = [...document.querySelectorAll<HTMLElement>("#smc-rt-paths .smc-rt-row")];
    expect(rows.map((r) => [r.dataset.rt, (r.querySelector("input") as HTMLInputElement).value, !!r.querySelector('[data-ui-key^="rt:clear:"]')])).toEqual([["node", NODE, true], ["uv", "", false], ["docker", "", false]]);
    expect((key("rt:uv") as HTMLInputElement).placeholder).toBe(T("mcp.rt.pathPh"));
    // the same path: nothing to save; PIAYN_MCP_DOCKER wins over what is set here: said under docker
    expect([(key("rt:save:node") as HTMLButtonElement).disabled, (key("rt:save:uv") as HTMLButtonElement).disabled]).toEqual([true, true]);
    expect(document.querySelector('.smc-rt-row[data-rt="docker"] .smc-rt-env')!.textContent).toBe(T("mcp.rt.envWins", { env: "PIAYN_MCP_DOCKER" }));
    const before = h.calls.length;
    for (const [v, err] of [["uv", T("mcp.rt.notAbsolute")], ["~/bin/uv", T("mcp.rt.notAbsolute")], [`/${"a".repeat(4096)}`, T("mcp.rt.tooLong", { max: 4096 })], ["/a\0b", T("mcp.rt.notAbsolute")]] as const) {
      await type("rt:uv", v);
      await click("rt:save:uv");
      expect([v.slice(0, 12), errOf("uv"), key("rt:uv")!.getAttribute("aria-invalid")]).toEqual([v.slice(0, 12), err, "true"]);
    }
    expect(h.calls.length).toBe(before);
    await type("rt:uv", "/usr/local/bin/uv");
    expect(errOf("uv")).toBe(null); // (typing clears it)
  });

  test("a save that would take approvals: the dry run, then #confirm with how many and which servers; cancel saves nothing; OK saves, the answer's changed in the line, the list again", async () => {
    let saved = false;
    const h = setup((path, b) => {
      if (path !== "/api/mcp/runtimes") return list(saved ? { runtimeSet: { node: { path: NODE, servers: 0 } } } : {});
      if (b.dry) return { ok: true, dry: true, changed: ["m1", "m2"], names: ["fs", "<b>git</b>"] };
      saved = true;
      return { ok: true, changed: ["m1", "m2"], rev: 6 };
    }, { yes: false });
    await pane();
    await click("rt:paths");
    await type("rt:node", `  ${NODE} `);
    await click("rt:save:node");
    expect(h.posts()).toEqual([{ node: NODE, dry: true }]);
    expect(h.confirms.length).toBe(1);
    const c = h.confirms[0]!;
    expect([c.title, c.ok]).toEqual([T("mcp.rt.setTitle", { name: "node" }), T("mcp.save")]);
    expect(c.body.map((r) => r[1])).toEqual([T("mcp.rt.lose", { count: 2, names: "fs, <b>git</b>" }), NODE]);
    expect(c.body[0]![0]).toContain("cf-warn");
    expect([(key("rt:node") as HTMLInputElement).value, saved]).toEqual([`  ${NODE} `, false]);
    // OK this time
    setPage({ projects: () => [], confirmDanger: async (x: any) => { h.confirms.push({ title: x.title(), body: x.body(), ok: x.ok() }); return true; }, closeOverlays: () => {} });
    await click("rt:save:node");
    expect(h.posts()).toEqual([{ node: NODE, dry: true }, { node: NODE, dry: true }, { node: NODE }]);
    expect(msg()).toEqual(["pv-meta warn", T("mcp.rt.savedLost", { name: "node", count: 2 })]);
    expect(h.calls.at(-1)!.path).toBe("/api/mcp");
    expect([(key("rt:node") as HTMLInputElement).value, !!key("rt:clear:node")]).toEqual([NODE, true]);
  });

  test("a save or a clear that takes no approval asks nothing; a clear sends null; the server's refusal of the path is said under its field", async () => {
    let set: string | null = NODE;
    const h = setup((path, b) => {
      if (path !== "/api/mcp/runtimes") return list(set ? { runtimeSet: { node: { path: set, servers: 0 } } } : {});
      if (b.docker === "/refused") throw Object.assign(new Error("docker: an absolute path"), { code: "bad_mcp", params: { field: "docker" } });
      if (b.dry) return { ok: true, dry: true, changed: [], names: [] };
      if ("node" in b) set = b.node;
      return { ok: true, changed: [], rev: 6 };
    });
    await pane();
    await click("rt:paths");
    await click("rt:clear:node");
    expect([h.confirms.length, h.posts()]).toEqual([0, [{ node: null, dry: true }, { node: null }]]);
    expect(msg()).toEqual(["pv-meta ok", T("mcp.rt.cleared", { name: "node" })]);
    expect([(key("rt:node") as HTMLInputElement).value, !!key("rt:clear:node")]).toEqual(["", false]);
    await type("rt:docker", "/refused");
    await act(async () => { fireEvent.keyDown(key("rt:docker")!, { key: "Enter" }); });
    await flush();
    expect([h.confirms.length, errOf("docker"), key("rt:docker")!.getAttribute("aria-invalid")]).toEqual([0, T("mcp.rt.notAbsolute"), "true"]);
    await type("rt:docker", "/usr/local/bin/docker");
    await click("rt:save:docker");
    expect([h.confirms.length, h.posts().at(-1), msg()]).toEqual([0, { docker: "/usr/local/bin/docker" }, ["pv-meta ok", T("mcp.rt.saved", { name: "docker" })]]);
  });
});

// (Stage 10.8n, SR10 S2 / O1 / O2) PIAYN_MCP_<NAME> set (the runtime's source "env"): the empty field, [clear], its dialog
// and its line say that variable's value is used, not the PATH; the save carries the dry run's rev (409 mcp_changed: the
// dry run and the dialog again); a dry answer without dry: true (a server that does not know dry saved it) is taken as saved.
describe("Stage 10.8n: Settings > MCP's runtime paths (SR10)", () => {
  test("(S2) PIAYN_MCP_DOCKER set: the field, [clear], its dialog and its line name the variable, not the PATH", async () => {
    let set: string | null = "/opt/docker/bin/docker", lose = true;
    const env = "PIAYN_MCP_DOCKER";
    const h = setup((path, b) => {
      if (path !== "/api/mcp/runtimes") return list(set ? { runtimeSet: { docker: { path: set, servers: 1 } } } : {});
      if (b.dry) return { ok: true, dry: true, changed: lose ? ["m1"] : [], names: lose ? ["dk"] : [], rev: 5 };
      set = b.docker;
      return { ok: true, changed: lose ? ["m1"] : [], rev: 6 };
    });
    await pane();
    await click("rt:paths");
    expect([key("rt:clear:docker")!.textContent, (key("rt:uv") as HTMLInputElement).placeholder]).toEqual([T("mcp.rt.clearEnv"), T("mcp.rt.pathPh")]);
    await click("rt:clear:docker");
    const c = h.confirms[0]!;
    expect([c.title, c.ok, c.body.map((r) => r[1])]).toEqual([T("mcp.rt.clearTitleEnv", { name: "docker", env }), T("mcp.rt.clearEnv"), [T("mcp.rt.lose", { count: 1, names: "dk" }), T("mcp.rt.toEnv", { name: "docker", env })]]);
    expect((key("rt:docker") as HTMLInputElement).placeholder).toBe(T("mcp.rt.pathPhEnv", { env }));
    // set again and cleared with nothing taken: the line names the variable
    set = "/opt/docker/bin/docker";
    lose = false;
    await act(async () => { await S.load(); });
    await flush();
    await click("rt:clear:docker");
    expect(msg()).toEqual(["pv-meta ok", T("mcp.rt.clearedEnv", { name: "docker", env })]);
    // the PATH's runtime (node): the PATH words as before
    expect([T("mcp.rt.toEnv", { name: "x", env: "E" }).includes("PATH"), T("mcp.rt.clearedEnv", { name: "x", env: "E" }).includes("PATH")]).toEqual([false, false]);
  });

  test("(O1) the save carries the dry run's rev; 409 mcp_changed: the dry run and #confirm again on the config as it is now", async () => {
    let n = 0;
    const h = setup((path, b) => {
      if (path !== "/api/mcp/runtimes") return list();
      if (b.dry) { n++; return { ok: true, dry: true, changed: n === 1 ? ["m1"] : ["m1", "m2"], names: n === 1 ? ["fs"] : ["fs", "git"], rev: 5 + n }; }
      if (b.rev === 6) throw Object.assign(new Error("the MCP config changed"), { code: "mcp_changed" });
      return { ok: true, changed: ["m1", "m2"], rev: 9 };
    });
    await pane();
    await click("rt:paths");
    await type("rt:node", NODE);
    await click("rt:save:node");
    expect(h.posts()).toEqual([{ node: NODE, dry: true }, { node: NODE, rev: 6 }, { node: NODE, dry: true }, { node: NODE, rev: 7 }]);
    expect(h.confirms.map((c) => c.body[0]![1])).toEqual([T("mcp.rt.lose", { count: 1, names: "fs" }), T("mcp.rt.lose", { count: 2, names: "fs, git" })]);
    expect(msg()).toEqual(["pv-meta warn", T("mcp.rt.savedLost", { name: "node", count: 2 })]);
  });

  test("(O2) a dry answer without dry: true (a server that saved it): taken as saved — no second request, no dialog, the list again", async () => {
    const h = setup((path) => (path !== "/api/mcp/runtimes" ? list() : { ok: true, changed: ["m1"], rev: 6 }));
    await pane();
    await click("rt:paths");
    await type("rt:node", NODE);
    await click("rt:save:node");
    expect([h.posts(), h.confirms.length, h.calls.at(-1)!.path]).toEqual([[{ node: NODE, dry: true }], 0, "/api/mcp"]);
    expect(msg()).toEqual(["pv-meta warn", T("mcp.rt.savedLost", { name: "node", count: 1 })]);
  });
});
