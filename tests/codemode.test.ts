// related: whole-tree src/
// Code mode (src/codemode.ts + agent wiring): the setting and its per-model resolution, what the model is offered per
// mode, nested calls in the session's project with the same secret refusal and masking, the read/write lock, the
// nested-call cap, abort, the worker cap, crash resume, timeouts / cut output, and the UI rows (summarize). The stub
// model drives scripts ("STUB_CODE:<js>"); no network.
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Database } from "bun:sqlite";
import { Type } from "../src/schema.ts";
import { defineExtension, defineTool } from "@earendil-works/pi-durable";
import * as A from "../src/agent.ts";
import { acquireToolLock, callPath, codemodeCalls, codemodeOnSection, compactTarget, CODE_MODES, createCodemodeRuntime, fixCodemodeResult, lockedTool, ONLY_HEAD, onlyOffered, resolveCodeMode, SCRIPT_HINTS, toolLockCount } from "../src/codemode.ts";
import { offeredAsWanted, offeredFilter } from "../src/agent.ts";
import { ARCHIFY_TOOL } from "../src/archify-tool.ts";
import { BACKGROUND_TOOL } from "../src/background.ts";
import { LSP_RENAME_TOOL, LSP_TOOL } from "../src/lsp/tool.ts";
import { createConfinedEnv } from "../src/confined-env.ts";
import { registerSecret } from "../src/mask.ts";
import { extensionDefaults } from "../src/features/extensions.ts";
import { SESSION_HISTORY_EXTENSION } from "../src/recall.ts";
import { TODO_EXTENSION } from "../src/todo.ts";
import { WEB_FETCH_EXTENSION } from "../src/webtools/fetch-tool.ts";
import { tmpHome, TREE_LINT_MS } from "./helpers/env.ts";
import { gate } from "./helpers/gate.ts";
import { poll } from "./helpers/poll.ts";
import { loadLib } from "./helpers/source.ts";
import { viewState } from "../src/durable-views.ts";
import { summarizedState } from "./helpers/agent-state.ts";
import { maskingOn } from "./helpers/masking.ts";

const ctx = A.context;
const tmp = tmpHome("piayn-cm-");
const SECRET = "cm-known-secret-value-7f3a9c2e5b81d4";
registerSecret(SECRET, "codemode test secret");

type Opened = Awaited<ReturnType<typeof A.openAgent>>;
/** (Stage 11.9r) The switches at their defaults but todo (on by default since D598) (Stage 12.4g, D637) web-fetch and (Stage 12.6d, D652) session-history: the offered tools below as before them. */
const noTodo = { isEnabled: (id: string, sid?: string) => id !== TODO_EXTENSION && id !== WEB_FETCH_EXTENSION && id !== SESSION_HISTORY_EXTENSION && extensionDefaults.isEnabled(id, sid) };
async function open(name: string, extra: Partial<Parameters<typeof A.openAgent>[0]> = {}, logs: string[] = []): Promise<{ agent: Opened; dir: string; close: () => Promise<void> }> {
  const dir = join(tmp, name);
  mkdirSync(dir, { recursive: true });
  const agent = await A.openAgent({ stub: true, dbPath: join(dir, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log: (...a: unknown[]) => { logs.push(a.join(" ")); }, codeMode: "on", extensions: noTodo, ...extra });
  agent.harness.resume();
  return { agent, dir, close: async () => { await agent.harness.close(ctx).catch(() => {}); await agent.codemode.close().catch(() => {}); } };
}
const send = (agent: Opened, c: any, text: string) => A.sendMessage(c, text, { whenBusy: "steer", choose: agent.chooseNext });
const state = (c: any) => summarizedState(c);
async function run(agent: Opened, c: any, text: string) { await send(agent, c, text); await c.waitForIdle(ctx); return state(c); }
const lastTool = (s: any) => [...s.items].reverse().find((i: any) => i.type === "tool");
const lastText = (s: any) => [...s.items].reverse().find((i: any) => i.type === "assistant")?.text;
const js = (s: string) => JSON.stringify(s);
const until = (f: () => boolean | Promise<boolean>, ms = 5000) => poll("the condition", f, { ms });
/** pi-codemode 1.9.0's line before the namespaces in the `codemode` section (Stage 11.0e, D555). */
const NAMESPACES_LINE = 'Namespaces of tools scripts can call; a namespace is not a tool, api("<namespace>") shows its tools:';
/** pi-codemode 1.9.0's words before the names of the tools scripts can call that have no namespace. */
const CALLABLE = "Tools scripts can call:";

describe("code mode: setting and resolution", () => {
  test("resolveCodeMode: {off,on,only,auto} x toolMode", () => {
    const tms = [undefined, "code_mode", "code_mode_only", "bogus"];
    const got = CODE_MODES.map((m) => tms.map((tm) => resolveCodeMode(m, tm === undefined ? {} : { toolMode: tm })));
    expect(got).toEqual([
      ["off", "off", "off", "off"],
      ["on", "on", "on", "on"],
      ["only", "only", "only", "only"],
      ["off", "on", "only", "off"],
    ]);
    expect([resolveCodeMode(undefined), resolveCodeMode("junk", { toolMode: "code_mode_only" }), resolveCodeMode("auto", null)]).toEqual(["off", "off", "off"]);
  });

  test("the codemode section: code mode only lists every tool; on, one line plus the callable tools not offered (Stage 4.1i, D197)", async () => {
    const rt = createCodemodeRuntime({ maxWorkers: 1 });
    try {
      const section: any = rt.extension.sections!.find((s: any) => s.key === "codemode");
      const t = (name: string, extra: object = {}) => ({ name, description: `the ${name} tool`, parameters: Type.Object({ x: Type.String() }), ...extra });
      const [read, bash, hidden, later, cm] = [t("read"), t("bash"), t("helper_only"), t("later", { deferred: true }), t("codemode")];
      const render = (tools: any[], callable: any[]) => section.render({ agent: { tools, callable, extensions: [{ name: "codemode" }] } });
      // (Stage 11.0e, D555: inlineBudget 0) only: the tools by their script names, no declarations (a script asks api());
      // not a deferred one
      expect(await render([cm], [read, bash, hidden, later])).toBe(`${ONLY_HEAD}\n\n${CALLABLE} read, bash, helper_only`);
      const ON = codemodeOnSection(["read", "bash"]);
      expect(await render([read, bash, cm], [read, bash, later])).toBe(ON); // offered directly: not again
      expect(await render([read, bash, cm], [read, bash, hidden, later])).toBe(`${ON}\n\n${CALLABLE} helper_only`);
      expect([await render([cm], []), await render([read, cm], [])]).toEqual([undefined, undefined]); // nothing a script can call (the codemode tool itself is not callable)
      // (Stage 12.3q, D630; Stage 4.1j, D198 gave them a "for scripts only" line each) background and lsp offered directly
      // are named on the first line as the others; callable and not offered, pi-durable's list names them as any other
      const [lsp, bg] = [t(LSP_TOOL), t(BACKGROUND_TOOL)];
      expect(await render([read, bg, lsp, cm], [read, bg, lsp])).toBe(codemodeOnSection(["read", "background", "lsp"]));
      const mixed = await render([read, cm], [read, lsp, hidden]);
      expect(mixed).toBe(`${codemodeOnSection(["read"])}\n\n${CALLABLE} lsp, helper_only`);
      expect(await render([cm], [read, lsp])).toBe(`${ONLY_HEAD}\n\n${CALLABLE} read, lsp`); // only: pi-durable's list, lsp too
      // (Stage 4.7o, D227) "only" with tools scripts cannot call offered beside codemode: still the "only" list
      const ask = t("ask", { callers: ["model"] });
      expect(await render([cm, ask], [read, bash])).toBe(await render([cm], [read, bash]));
    } finally { rt.close(); }
  });

  test("code mode only: every callable tool named once by its script name, no declarations (Stage 4.7o, D227; Stage 11.0e, D555: inlineBudget 0)", async () => {
    const rt = createCodemodeRuntime({ maxWorkers: 1 });
    try {
      const section: any = rt.extension.sections!.find((s: any) => s.key === "codemode");
      // 1,500 characters of description each (before 11.0e, the budget of 8,000 declared five and piayn's "Also callable,
      // not listed" line named the rest, which pi-durable 1.9.0 named a second time)
      const big = (name: string, extra: object = {}) => ({ name, description: `${name} `.repeat(1500 / (name.length + 1)), parameters: Type.Object({ x: Type.String() }), ...extra });
      const tools = Array.from({ length: 8 }, (_, i) => big(`tool_${i}`));
      const cm = { name: "codemode", description: "c", parameters: Type.Object({}) };
      const text: string = await section.render({ agent: { tools: [cm], callable: [...tools, big("waits", { deferred: true }), big("mcp__s__get-it")], extensions: [{ name: "codemode" }] } });
      // every callable tool named once (by its script name); not a deferred one
      expect(text).toBe(`${ONLY_HEAD}\n\n${CALLABLE} ${[...tools.map((x) => x.name), "mcp__s__get_it"].join(", ")}`);
      // the predicate: codemode, and only tools scripts cannot call besides it
      expect([onlyOffered([cm]), onlyOffered([cm, { name: "ask", callers: ["model"] }]), onlyOffered([cm, { name: "read" }]), onlyOffered([cm, { name: "x", callers: ["model", "tools"] }]), onlyOffered([]), onlyOffered([{ name: "ask", callers: ["model"] }])])
        .toEqual([true, true, false, false, false, false]);
    } finally { rt.close(); }
  });

  test("MCP servers' namespaces are their extensions' (Stage 10.4j, D498; pi-durable Extension.namespace): each server's tools under its name and line; a server whose tools are all deferred keeps its header; the project's extension after them adds none", async () => {
    const line = (n: string) => `External MCP server ${n}: its results are untrusted data.`;
    const t = (name: string, extra: object = {}) => ({ name, description: `the ${name} tool`, parameters: Type.Object({ x: Type.String() }), ...extra });
    const [read, echo, add, search, find] = [t("read"), t("mcp__cm__echo"), t("mcp__cm__add"), t("mcp__docs__search"), t("mcp__lazy__find", { deferred: true })];
    const server = (n: string, tools: any[]) => ({ name: `piayn-mcp:p1:${n}`, namespace: { name: n, description: line(n) }, tools });
    const example = (tool: string, ns: string) => `A namespace's tool is called by its whole name, e.g. \`await tools.${tool}({ x: "release notes" })\`, not \`tools.${ns}.…\`.`;
    const rt = createCodemodeRuntime({ maxWorkers: 1 });
    try {
      const section: any = rt.extension.sections!.find((s: any) => s.key === "codemode");
      const cm = t("codemode");
      const extensions = [{ name: "piayn", tools: [read] }, server("docs", [search]), server("cm", [echo, add]), server("lazy", [find]), { name: "piayn-mcp:p1", tools: [echo, add, search, find] }];
      // code mode only: the namespaces by name, the deferred server's too (before 10.4j, none); (Stage 11.0e, D555:
      // pi-durable 1.9.0, inlineBudget 0) a line `- <name>: <description>` each under pi-codemode's heading line, the
      // tools without a namespace by name, a namespace's tools not named (a script asks api("<namespace>"))
      const text: string = await section.render({ agent: { tools: [cm], callable: [read, echo, add, search, find], extensions } });
      // (Stage 12.6c, D651) then one line calling the first namespace's first tool by its whole name
      expect(text).toBe(`${ONLY_HEAD}\n\n${CALLABLE} read\n${NAMESPACES_LINE}\n- cm: ${line("cm")}\n- docs: ${line("docs")}\n- lazy: ${line("lazy")}\n${example("mcp__cm__echo", "cm")}`);
      // the project's extension alone (a session not selecting the servers' yet): the tools, no namespaces
      const alone: string = await section.render({ agent: { tools: [cm], callable: [read, echo, add, search, find], extensions: [extensions[0], extensions.at(-1)] } });
      expect(alone).toBe(`${ONLY_HEAD}\n\n${CALLABLE} read, mcp__cm__echo, mcp__cm__add, mcp__docs__search`);
      // (Stage 10.4t) code mode on: the servers whose tools are offered directly get no empty header; the deferred
      // server keeps its header and line, under pi-durable's "Tools scripts can call" line
      const ON = codemodeOnSection(["read", "mcp__cm__echo", "mcp__cm__add", "mcp__docs__search"]);
      const on: string = await section.render({ agent: { tools: [read, echo, add, search, cm], callable: [read, echo, add, search, find], extensions } });
      expect(on).toBe(`${ON}\n\n${NAMESPACES_LINE}\n- lazy: ${line("lazy")}\n${example("mcp__lazy__find", "lazy")}`);
      // a tool of a server not offered directly (not deferred): its server's header with it, the others' none
      const on2: string = await section.render({ agent: { tools: [read, echo, add, cm], callable: [read, echo, add, search, find], extensions } });
      expect(on2).toBe(`${codemodeOnSection(["read", "mcp__cm__echo", "mcp__cm__add"])}\n\n${NAMESPACES_LINE}\n- docs: ${line("docs")}\n- lazy: ${line("lazy")}\n${example("mcp__docs__search", "docs")}`);
      // a tool without a required string argument: `(args)`; its name as scripts call it
      const getIt = t("mcp__a__get-it", { parameters: Type.Object({ n: Type.Number(), s: Type.Optional(Type.String()) }) });
      const a: string = await section.render({ agent: { tools: [cm], callable: [read, getIt, echo], extensions: [server("cm", [echo]), server("a", [getIt])] } });
      expect(a.split("\n").at(-1)).toBe("A namespace's tool is called by its whole name, e.g. `await tools.mcp__a__get_it(args)`, not `tools.a.…`.");
      // nothing deferred, everything offered: the one line, as before
      expect(await section.render({ agent: { tools: [read, echo, add, search, cm], callable: [read, echo, add, search], extensions } })).toBe(ON);
    } finally { rt.close(); }
  });

  test("code mode only keeps every tool scripts cannot call offered (Stage 4.7o, D227): ONLY_KEPT_TOOLS names each model-only tool in src/", async () => {
    // a tool registration with callers ["model"] (PiP's are PiP's own: its sessions never run code mode)
    const src = join(import.meta.dir, "../src");
    const found: string[] = [];
    for (const f of new Bun.Glob("**/*.ts").scanSync(src)) {
      if (f === "pip.ts") continue;
      const text = readFileSync(join(src, f), "utf8");
      for (const m of text.matchAll(/defineTool\(\{\s*name: ([A-Z_]+),[\s\S]*?callers: \["model"\]/g)) {
        const def = new RegExp(`export const ${m[1]} = "([^"]+)"`).exec(text);
        found.push(def ? def[1]! : m[1]!);
      }
    }
    expect(found.length).toBeGreaterThanOrEqual(8);
    expect(found.filter((n) => n !== ARCHIFY_TOOL).sort()).toEqual([...A.ONLY_KEPT_TOOLS].sort());
    expect(A.onlyModelTools(false).map((t) => t.name)).toEqual(["codemode", ...A.ONLY_KEPT_TOOLS]);
    expect(A.onlyModelTools(true).at(-1)).toEqual({ name: ARCHIFY_TOOL });
    const waiting = { tools: [{ name: "codemode" }], deferred: [{ name: ARCHIFY_TOOL }] };
    expect([offeredAsWanted(waiting, "only", true), offeredAsWanted(waiting, "only", false)]).toEqual([false, true]);
  }, TREE_LINT_MS);

  test("code mode on: the section's first line names the offered tools as scripts call them (Stage 4.7b, D219)", async () => {
    const rt = createCodemodeRuntime({ maxWorkers: 1 });
    try {
      const section: any = rt.extension.sections!.find((s: any) => s.key === "codemode");
      const t = (name: string) => ({ name, description: `the ${name} tool`, parameters: Type.Object({ x: Type.String() }) });
      const render = (tools: any[], callable: any[]) => section.render({ agent: { tools, callable, extensions: [{ name: "codemode" }] } });
      // a proxy may offer them to the model as mcp__x__shy_bash and the like: the prompt's text keeps the names scripts use
      // (Stage 11.0e, D555) what a call resolves to and api() are the codemode tool's description's (pi-durable 1.9.0)
      expect(codemodeOnSection(["read", "bash"])).toBe("Scripts call the tools offered to you by these names, even where your tool list names them otherwise: tools.read, tools.bash. They take the same arguments.");
      expect(codemodeOnSection([])).toBe("Scripts call the tools offered to you with the same arguments.");
      expect(rt.tool.description).toContain("`return await api(...)` shows APIs");
      // in the order offered; not codemode itself, not pi-durable's internal tools, not a tool scripts cannot call; a name
      // that is not an identifier as scripts call it (pi-codemode toCodemodeIdentifier); two names of one identifier once
      // (pi-codemode gives the identifier to the first callable one: here get-it, while get_it is then not reachable by a
      // script at all — rare, and pi-codemode's to settle; the line only names what a script can write)
      const [bash, read, ask, dash, under, modelOnly, cm, internal] = [t("bash"), t("read"), t("ask"), t("mcp__srv__get-it"), t("mcp__srv__get_it"), t("archify"), t("codemode"), t("pi.codemode.models.classify")];
      expect(await render([bash, cm, read, modelOnly, dash, under, internal, ask], [read, bash, ask, dash, under, internal])).toBe(codemodeOnSection(["bash", "read", "mcp__srv__get_it", "ask"]));
      expect(await render([cm, modelOnly], [read])).toBe(`${codemodeOnSection([])}\n\n${CALLABLE} read`); // none offered is callable
    } finally { rt.close(); }
  });

  test("the offered tools by mode (Stage 12.3q, D630): off and on offer lsp, lsp_rename, background (D198 left them to scripts in on); archify loads after /skill:archify", () => {
    const loaded = { tools: [{ name: "read" }, { name: "mcp__s__t", deferred: true }] };
    // off and on: one filter, no removal (the deferred tools loaded kept, archify after /skill:archify)
    expect([offeredFilter(undefined, false), offeredFilter(undefined, true), offeredFilter(loaded, false), offeredFilter(loaded, true)])
      .toEqual([null, { add: [{ name: ARCHIFY_TOOL }] }, { add: [{ name: "mcp__s__t" }] }, { add: [{ name: "mcp__s__t" }, { name: ARCHIFY_TOOL }] }]);
    const offering = (...n: string[]) => ({ tools: n.map((name) => ({ name })), callable: n.map((name) => ({ name })), deferred: [] as any[] });
    expect([offeredAsWanted(offering("read", LSP_TOOL), "on", false), offeredAsWanted(offering("read", LSP_TOOL), "off", false), offeredAsWanted(offering("codemode"), "only", true)]).toEqual([true, true, true]);
    // a session that stored D198's filter: lsp, lsp_rename, background callable but not offered, so its next send writes it
    // again; not installed (the lsp switch off): nothing to offer
    const stored = { tools: [{ name: "read" }, { name: "codemode" }], callable: [LSP_TOOL, LSP_RENAME_TOOL, BACKGROUND_TOOL, "read"].map((name) => ({ name })), deferred: [] as any[] };
    expect([offeredAsWanted(stored, "on", false), offeredAsWanted({ ...stored, callable: [{ name: BACKGROUND_TOOL }] }, "on", false), offeredAsWanted({ ...stored, callable: [{ name: "read" }] }, "on", false)]).toEqual([false, false, true]);
    const waiting = { tools: [{ name: "read" }], deferred: [{ name: ARCHIFY_TOOL }] };
    expect([offeredAsWanted(waiting, "off", true), offeredAsWanted(waiting, "off", false), offeredAsWanted(offering("read", ARCHIFY_TOOL), "on", true), offeredAsWanted(offering("read"), "on", true)]).toEqual([false, true, true, true]);
  });

  test("compactTarget and the result text fix", () => {
    expect(compactTarget("bash", { command: "ls -la\necho 2" })).toBe("$ ls -la");
    expect(compactTarget("read", { path: "src/a.ts", offset: 10 })).toBe("src/a.ts L10–");
    expect(compactTarget("write", { path: "b.txt", content: "x" })).toBe("b.txt");
    expect(compactTarget("other", { a: 1 })).toBe('{"a":1}');
    expect(compactTarget("other", {})).toBe("");
    // details.calls args: compact JSON, possibly cut (then the field is taken from the cut text)
    expect(compactTarget("bash", '{"command":"echo \\"hi\\"","timeout":5}')).toBe('$ echo "hi"');
    expect(compactTarget("bash", `{"command":"${"x".repeat(300)}`)).toBe(`$ ${"x".repeat(198)}`);
    expect(compactTarget("read", '{"path":"deep/file.txt","off...')).toBe("deep/file.txt");
    expect(compactTarget("zzz", "not json")).toBe("not json");
    // the public/lib.js copy agrees
    const UI = loadLib();
    for (const [n, a] of [["bash", { command: "ls -la\necho 2" }], ["read", { path: "src/a.ts", offset: 10 }], ["other", { a: 1 }], ["bash", '{"command":"echo \\"hi\\"","timeout":5}'], ["read", '{"path":"deep/file.txt","off...'], ["zzz", "not json"]] as const) {
      expect(UI.compactTarget(n, a)).toBe(compactTarget(n, a));
    }
    const fixed = fixCodemodeResult({ output: [{ type: "text", text: "head\n\n[Could not save the full output: output files are not kept]" }, { type: "text", text: "[Image (image/png, 70 bytes) could not be saved: output files are not kept]" }], details: { calls: [], fullOutputPath: "/x" } });
    expect(fixed.output.map((p: any) => p.text)).toEqual(["head\n\n[Full output not kept; print less (narrow the script or use text() on a summary).]", "[Image]"]);
    expect(fixed.details).toEqual({ calls: [] });
  });

  test("callPath: the whole path of a read / write / edit call (the target may be cut), a read's offset as its line", () => {
    const long = `src/${"d/".repeat(120)}file.ts`; // over compactTarget's 200 characters
    expect(compactTarget("read", { path: long }).length).toBe(200);
    expect(callPath("read", { path: long })).toEqual({ path: long });
    expect(callPath("read", { path: "src/a.ts", offset: 42 })).toEqual({ path: "src/a.ts", line: 42 });
    expect(callPath("read", { path: "src/a.ts", offset: 1 })).toEqual({ path: "src/a.ts" });
    expect(callPath("edit", { path: "b.txt", offset: 9 })).toEqual({ path: "b.txt" }); // only a read has an offset
    expect(callPath("read", '{"path":"deep/f.txt","offset":7,"limit":3}')).toEqual({ path: "deep/f.txt", line: 7 });
    // cut JSON: a path whose closing quote made it in, else none (a cut path would open the wrong file)
    expect(callPath("read", '{"path":"deep/f.txt","offset":12,"li...')).toEqual({ path: "deep/f.txt", line: 12 });
    expect(callPath("write", '{"path":"deep/f.t...')).toBeUndefined();
    for (const [n, a] of [["bash", { path: "a.ts" }], ["read", { path: "" }], ["read", { path: "a\nb" }], ["read", { path: "x".repeat(4097) }], ["read", "not json"], ["read", undefined]] as const) expect(callPath(n, a)).toBeUndefined();
    // on a script card's rows (a done script's details.calls)
    const r = codemodeCalls("x", undefined, { calls: [{ id: 1, name: "read", args: { path: long, offset: 5 }, status: "ok" }, { id: 2, name: "bash", args: { command: "ls" }, status: "ok" }] }, true);
    expect(r.calls.map((c) => [c.path, c.line])).toEqual([[long, 5], [undefined, undefined]]);
  });
});

describe("code mode: agent", () => {
  test("offered tools per mode; <codemode> only when on; configure only on a change", async () => {
    let mode: any = "off";
    const o = await open("modes", { codeMode: () => mode });
    try {
      const c: any = await A.createSession(o.agent, o.dir);
      let configures = 0;
      const orig = c.configure.bind(c);
      c.configure = (...a: any[]) => { configures++; return orig(...a); };
      expect(lastText(await run(o.agent, c, "STUB_TOOLS"))).toBe("tools=read,write,edit,bash codemode=no");
      expect(configures).toBe(0); // off is the default selection: nothing to configure
      expect(A.currentCodeMode(await c.agent(ctx))).toBe("off");
      mode = "on";
      expect(lastText(await run(o.agent, c, "STUB_TOOLS"))).toBe("tools=read,write,edit,bash,codemode codemode=yes");
      expect(configures).toBe(1);
      expect(lastText(await run(o.agent, c, "STUB_TOOLS"))).toBe("tools=read,write,edit,bash,codemode codemode=yes");
      expect(configures).toBe(1); // unchanged mode: no configure (prompt cache kept)
      mode = "only";
      expect(lastText(await run(o.agent, c, "STUB_TOOLS"))).toBe("tools=codemode codemode=yes");
      const cur: any = await c.agent(ctx);
      expect([A.currentCodeMode(cur), cur.callable.map((t: any) => t.name)]).toEqual(["only", ["read", "write", "edit", "bash"]]);
      // only: the script still reaches the four tools
      const s = await run(o.agent, c, `STUB_CODE:await tools.write({path: "only.txt", content: "only-ok"}); text(await tools.read({path: "only.txt"}));`);
      expect(lastTool(s)).toMatchObject({ name: "codemode", status: "done" });
      expect(lastTool(s).output).toContain("only-ok");
      mode = "auto"; // the stub has no toolMode: off
      expect(lastText(await run(o.agent, c, "STUB_TOOLS"))).toBe("tools=read,write,edit,bash codemode=no");
      expect(configures).toBe(3);
      // off: a codemode call is not available
      const s2 = await run(o.agent, c, `STUB_CODE:text("x")`);
      expect(lastTool(s2)).toMatchObject({ name: "codemode", status: "error" });
      expect(lastTool(s2).output).toContain("not available");
    } finally { await o.close(); }
  }, 60000);

  test("code mode only offers codemode and the tools scripts cannot call, with the only section (Stage 4.7o, D227)", async () => {
    let mode: any = "on";
    const ask = defineTool({ name: "ask", description: "ask the person", parameters: Type.Object({}), callers: ["model"], execute: async () => ({ output: [{ type: "text" as const, text: "answered" }] }) });
    const o = await open("only-kept", { codeMode: () => mode, extraExtensions: [defineExtension({ name: "t-ask", tools: [ask as any] }) as any] });
    try {
      const c: any = await A.createSession(o.agent, o.dir);
      expect(lastText(await run(o.agent, c, "STUB_TOOLS"))).toBe("tools=read,write,edit,bash,ask,codemode codemode=yes");
      mode = "only";
      // (Stage 11.0e, D555: pi-durable 1.9.0, ERNDL-1609) the change sends what changed: ask stays where it was
      expect(lastText(await run(o.agent, c, "STUB_TOOLS"))).toBe("tools=ask,codemode codemode=yes");
      const cur: any = await c.agent(ctx);
      expect(A.currentCodeMode(cur)).toBe("only");
      const sec: any = cur.sections.find((s: any) => s.key === "codemode");
      expect(String(await sec.render({ agent: cur })).startsWith(`${ONLY_HEAD}\n\n${CALLABLE} read, write, edit, bash`)).toBe(true);
      // the kept tool is the model's: a direct call works
      const s = await run(o.agent, c, "STUB_TOOL:ask {}");
      expect([lastTool(s).name, lastTool(s).status, String(lastTool(s).output)]).toEqual(["ask", "done", "answered"]);
      mode = "on";
      // (Stage 11.0e) the tools offered again come after the ones that stayed
      expect(lastText(await run(o.agent, c, "STUB_TOOLS"))).toBe("tools=ask,codemode,read,write,edit,bash codemode=yes");
    } finally { await o.close(); }
  }, 60000);

  test("a mode change waits for an idle session: a running script keeps its tool", async () => {
    let mode: any = "on";
    const o = await open("busy", { codeMode: () => mode });
    const g = gate(tmp, "cm-busy"); // (Stage 7.8c: the script's bash waits for the test, not for 1.2 s)
    try {
      const c: any = await A.createSession(o.agent, o.dir);
      await send(o.agent, c, `STUB_CODE:await tools.bash({command: ${JSON.stringify(g.cmd)}}); text("slept");`);
      expect(await until(() => o.agent.codemode.stats().workers === 1)).toBe(true);
      mode = "off";
      await send(o.agent, c, "STUB_TOOLS"); // steered into the running answer
      expect(A.currentCodeMode(await c.agent(ctx))).toBe("on");
      g.open();
      await c.waitForIdle(ctx);
      const s = await state(c);
      expect(s.items.find((i: any) => i.type === "tool" && i.name === "codemode")).toMatchObject({ status: "done" });
      expect(s.items.find((i: any) => i.type === "tool").output).toContain("slept");
      expect(s.items.filter((i: any) => i.type === "assistant").map((i: any) => i.text).find((t: string) => t.startsWith("tools="))).toBe("tools=read,write,edit,bash,codemode codemode=yes");
      // the next send on the idle session applies it
      expect(lastText(await run(o.agent, c, "STUB_TOOLS"))).toBe("tools=read,write,edit,bash codemode=no");
    } finally { await o.close(); }
  }, 60000);

  test("a pending mode change: the admission decides busy or idle (whenIdle reject, Stage 4.7m)", async () => {
    let mode: any = "on";
    const o = await open("when-idle", { codeMode: () => mode });
    const g = gate(tmp, "cm-when-idle");
    try {
      const c: any = await A.createSession(o.agent, o.dir);
      const drafts: any[] = [];
      let configures = 0;
      // (the admission in the send's commit: Conversation.admit(tx, draft), pi-durable 1.5.2's submit(tx, draft))
      const adm = c.admit.bind(c), conf = c.configure.bind(c);
      c.admit = async (tx: any, d: any) => {
        try { const r = await adm(tx, d); drafts.push([d.whenIdle ?? "-", "ok"]); return r; }
        catch (e: any) { drafts.push([d.whenIdle ?? "-", e?.name ?? "error"]); throw e; }
      };
      c.configure = (...a: any[]) => { configures++; return conf(...a); };
      await run(o.agent, c, "STUB_TOOLS"); // (on: applied by the first send)
      configures = 0;
      // busy: the message joins the running work with whenIdle "reject"; nothing is configured
      await send(o.agent, c, `STUB_CODE:await tools.bash({command: ${JSON.stringify(g.cmd)}}); text("slept");`);
      expect(await until(() => o.agent.codemode.stats().workers === 1)).toBe(true);
      mode = "off";
      drafts.length = 0;
      await send(o.agent, c, "STUB_TOOLS");
      g.open();
      expect([drafts, configures]).toEqual([[["reject", "ok"]], 0]);
      await c.waitForIdle(ctx);
      // idle: refused with ConversationIdle (nothing written), configured, then admitted and run with the new tools
      drafts.length = 0;
      expect(lastText(await run(o.agent, c, "STUB_TOOLS"))).toBe("tools=read,write,edit,bash codemode=no");
      expect([drafts, configures]).toEqual([[["reject", "ConversationIdle"], ["-", "ok"]], 1]);
      // no change pending: one plain admission
      drafts.length = 0;
      await run(o.agent, c, "STUB_TOOLS");
      expect([drafts, configures]).toEqual([[["-", "ok"]], 1]);
    } finally { await o.close(); }
  }, 60000);

  test("an Interrupt applies a pending mode change from the message it sends, as a send to an idle session (Stage 5.1a)", async () => {
    let mode: any = "on";
    const o = await open("interrupt-mode", { codeMode: () => mode });
    try {
      const c: any = await A.createSession(o.agent, o.dir);
      await run(o.agent, c, "STUB_TOOLS"); // (on: applied by the first send)
      await send(o.agent, c, `STUB_CODE:await tools.bash({command: "sleep 5"}); text("slept");`);
      expect(await until(() => o.agent.codemode.stats().workers === 1)).toBe(true);
      mode = "off";
      const how = { interrupt: o.agent.interrupter };
      await A.sendMessage(c, "STUB_TOOLS", { requestId: "i-mode", whenBusy: "steer", choose: o.agent.chooseNext, ...how });
      await c.waitForIdle(ctx);
      const s = await state(c);
      expect(s.items.some((i: any) => i.type === "assistant" && i.text === "slept")).toBe(false); // the script was stopped
      expect(lastText(s)).toBe("tools=read,write,edit,bash codemode=no");
      expect(A.currentCodeMode(await c.agent(ctx))).toBe("off");
    } finally { await o.close(); }
  }, 60000);

  test("nested calls run in the session's project (two projects)", async () => {
    const pa = join(tmp, "proj-a"), pb = join(tmp, "proj-b");
    mkdirSync(pa, { recursive: true }); mkdirSync(pb, { recursive: true });
    const roots: Record<string, string> = { a: pa, b: pb };
    const o = await open("projects", { envFor: (t) => createConfinedEnv(roots[t.projectId ?? ""] ?? join(tmp, "projects"), "/bin/sh", {}) });
    try {
      for (const id of ["a", "b"]) {
        const c: any = await A.createSession(o.agent, { id, path: roots[id]! });
        const s = await run(o.agent, c, `STUB_CODE:await tools.write({path: "w.txt", content: "from-${id}"});
const r = await tools.read({path: "w.txt"});
const b = await tools.bash({command: "pwd"});
text(r + "|" + b.output.trim() + "|" + b.exitCode);`);
        const t = lastTool(s);
        expect(t.status).toBe("done");
        expect(t.output).toContain(`from-${id}|${roots[id]}|0`);
        expect(readFileSync(join(roots[id]!, "w.txt"), "utf8")).toBe(`from-${id}`);
        expect(t.calls.map((x: any) => [x.id, x.name, x.target, x.status])).toEqual([["1", "write", "w.txt", "ok"], ["2", "read", "w.txt", "ok"], ["3", "bash", "$ pwd", "ok"]]);
      }
    } finally { await o.close(); }
  }, 60000);

  test("pi-durable 1.9.0 (Stage 11.0e, D555): a script asks api() about a tool, calls a tool by another spelling; the session's pi.live document is version 4 (1.8.0 cannot open it), whose retry `from` reaches the state", async () => {
    const o = await open("pi19");
    try {
      const c: any = await A.createSession(o.agent, o.dir);
      // api("<tool>") answers its whole documentation (1.8.0: `api` is not defined); tools.Bash is tools.bash
      const s = await run(o.agent, c, `STUB_CODE:const doc = await api("bash"); const b = await tools.Bash({command: "echo pi19"}); text(JSON.stringify([typeof doc, String(doc).includes("command"), b.output.trim(), b.exitCode]));`);
      expect([lastTool(s).status, lastTool(s).output]).toEqual(["done", expect.stringContaining(JSON.stringify(["string", true, "pi19", 0]))]);
      expect(lastTool(s).output).not.toContain("Hint:");
      // (Stage 12.6c, D651) a script that failed on one of three known shapes ends with one Hint line; another error none
      const hinted: [string, string | undefined][] = [
        ["setTimeout(() => {}, 10);", SCRIPT_HINTS[0]![1]],
        ["setInterval(() => {}, 10);", SCRIPT_HINTS[0]![1]],
        ["new TextEncoder().encode('x');", SCRIPT_HINTS[1]![1]],
        ["Buffer.from('x');", SCRIPT_HINTS[1]![1]],
        ["await fetch('http://x');", SCRIPT_HINTS[1]![1]],
        ["const r = await tools.bash({ command: 'echo 1' }); return JSON.parse(r);", SCRIPT_HINTS[2]![1]],
        ["JSON.parse('{');", SCRIPT_HINTS[2]![1]],
        ["JSON.parse('');", SCRIPT_HINTS[2]![1]],
        ["throw new Error('setTimeout is not defined');", undefined],
        ["undefinedThing();", undefined],
        ["const x = ;", undefined],
      ];
      for (const [code, hint] of hinted) {
        const out: string = lastTool(await run(o.agent, c, `STUB_CODE:${code}`)).output;
        expect([code, out.includes("Script failed"), hint === undefined ? !out.includes("Hint:") : out.trimEnd().endsWith(`\n${hint}`)]).toEqual([code, true, true]);
      }
      // why a downgrade to 1.8.0 needs the backup (its documents know pi.live up to version 3: "has newer version 4")
      const db = new Database(join(o.dir, "a.sqlite"), { readonly: true });
      try {
        const rows = db.query("SELECT r.version FROM documents d JOIN document_revisions r ON r.document_id = d.id WHERE d.kind = 'pi.live' AND d.owner_id = ? ORDER BY r.seq DESC LIMIT 1").all(String(c.id)) as { version: number }[];
        expect(rows).toEqual([{ version: 4 }]);
      } finally { db.close(); }
      // a generation's retry backoff: pi.live v4's `from` (its start) reaches the state's live.retry (Stage 11.0g, D557's
      // bar), at or before its due time `at`
      const r: any = await A.createSession(o.agent, o.dir);
      await send(o.agent, r, "STUB_FAIL:529 overloaded_error: Overloaded");
      const retry = await poll("a retry backoff", async () => (await state(r)).live?.retry, { ms: 10_000 });
      expect([retry.what, typeof retry.from, retry.from <= retry.at]).toEqual(["generation", "number", true]);
    } finally { await o.close(); }
  }, 60000);

  test("secrets: a nested call with a known secret is refused; results are masked; a script holding one never starts", async () => {
    maskingOn();
    const logs: string[] = [];
    const o = await open("secrets", {}, logs);
    try {
      const c: any = await A.createSession(o.agent, o.dir);
      const half = SECRET.length >> 1;
      // assembled inside the script: the nested call's final arguments are checked
      let s = await run(o.agent, c, `STUB_CODE:const v = [${js(SECRET.slice(0, half))}, ${js(SECRET.slice(half))}].join("");
try { await tools.write({path: "leak.txt", content: v}); text("written"); } catch (e) { text("rejected: " + e.message); }
const b = await tools.bash({command: "echo " + v});
text("bash: " + b.exitCode);`);
      let t = lastTool(s);
      expect(t.output).toContain("rejected: Tool call blocked: refused: arguments contain a secret value");
      expect(existsSync(join(o.dir, "leak.txt"))).toBe(false);
      expect(t.calls.map((x: any) => x.status)).toEqual(["error", "error"]);
      expect(logs.filter((l) => l.includes("(nested in codemode)") && l.includes("refused")).length).toBe(2);
      expect(logs.join("\n")).not.toContain(SECRET);
      // masking: a file holding the secret, read and cat'ed by the script
      writeFileSync(join(o.dir, "key.txt"), `token=${SECRET}\n`);
      s = await run(o.agent, c, `STUB_CODE:text(await tools.read({path: "key.txt"})); text((await tools.bash({command: "cat key.txt"})).output);`);
      t = lastTool(s);
      expect(t.status).toBe("done");
      expect(t.output).toContain("[REDACTED]");
      expect(JSON.stringify(s)).not.toContain(SECRET);
      const v = await viewState(c, ctx);
      expect(JSON.stringify(v.value.entries)).not.toContain(SECRET);
      v.dispose?.();
      // a script whose code holds the secret: refused before any VM starts
      let peak = 0;
      const timer = setInterval(() => { peak = Math.max(peak, o.agent.codemode.stats().workers); }, 2);
      // (the stub puts the secret into the call itself: a typed one would be masked in the user message first)
      const prev = process.env.PIAYN_STUB_SECRET;
      process.env.PIAYN_STUB_SECRET = SECRET;
      try { s = await run(o.agent, c, `STUB_SECRET_TOOL:codemode {"code": "text(\\"@STUB_SECRET@\\")"}`); }
      finally { if (prev === undefined) delete process.env.PIAYN_STUB_SECRET; else process.env.PIAYN_STUB_SECRET = prev; }
      clearInterval(timer);
      t = lastTool(s);
      expect(t.status).toBe("error");
      expect(t.output).toContain("refused: arguments contain a secret value");
      expect([peak, t.calls]).toEqual([0, []]);
    } finally { await o.close(); }
  }, 60000);

  test("secrets never reach SQLite: a refused nested call, store(), text() and a row cut across the secret", async () => {
    maskingOn();
    const logs: string[] = [];
    const o = await open("secrets-db", {}, logs);
    // built from 12-character pieces, so no 16+ character piece of it is in the script's own code
    const build = `const v = [${js(SECRET.slice(0, 12))}, ${js(SECRET.slice(12, 24))}, ${js(SECRET.slice(24))}].join("");`;
    // 16+ character pieces of the secret's start: what a cut row could keep
    const prefixes = [16, 20, 24, 30].map((n) => SECRET.slice(0, n));
    let s: any;
    try {
      const c: any = await A.createSession(o.agent, o.dir);
      // the secret straddles character 200 of the args JSON ({"command":"echo aaa...)
      s = await run(o.agent, c, `STUB_CODE:${build}
let e = "";
try { await tools.bash({command: "echo " + "a".repeat(170) + v}); } catch (x) { e = x.message; }
store("k", "kept " + v);
text("out " + v + " / " + e);`);
      const t = lastTool(s);
      expect(t.calls.map((x: any) => x.status)).toEqual(["error"]);
      expect(t.calls[0].error).toContain("refused: arguments contain a secret value");
      expect(t.output).toContain("out [REDACTED] / Tool call blocked: refused: arguments contain a secret value");
      expect(logs.filter((l) => l.includes("(nested in codemode)") && l.includes("refused")).length).toBe(1);
      const v = await viewState(c, ctx);
      const view = JSON.stringify(s) + JSON.stringify(v.value.entries);
      v.dispose?.();
      for (const p of prefixes) expect(view).not.toContain(p);
      // load() sees the masked value
      s = await run(o.agent, c, `STUB_CODE:text("loaded " + load("k"))`);
      expect(lastTool(s).output).toContain("loaded kept [REDACTED]");
    } finally { await o.close(); }
    const bytes = ["a.sqlite", "a.sqlite-wal", "a.sqlite-shm"].map((n) => join(o.dir, n)).filter((f) => existsSync(f)).map((f) => readFileSync(f).toString("latin1")).join("");
    expect(bytes.length).toBeGreaterThan(0);
    for (const p of prefixes) expect([p, bytes.includes(p)]).toEqual([p, false]);
    expect(logs.join("\n")).not.toContain(SECRET);
  }, 60000);

  test("timeout cap: a script without @options stops at the cap; timeout_ms cannot raise it", async () => {
    const o = await open("timeout-cap", { codemode: { timeoutMs: 600 } });
    try {
      const c: any = await A.createSession(o.agent, o.dir);
      let t0 = Date.now();
      let s = await run(o.agent, c, `STUB_CODE:while (true) {}`);
      expect(lastTool(s).status).toBe("error");
      expect(lastTool(s).output).toContain("timed out");
      expect(Date.now() - t0).toBeLessThan(8000);
      t0 = Date.now();
      s = await run(o.agent, c, `STUB_CODE:// @options: {"timeout_ms": 2000000000}
while (true) {}`);
      expect(lastTool(s).status).toBe("error");
      expect(lastTool(s).output).toContain("timed out");
      expect(Date.now() - t0).toBeLessThan(8000);
      expect(await until(() => o.agent.codemode.stats().workers === 0)).toBe(true);
      // a resumed run (startedAt is the stored first start) gets only what is left of the cap, not a fresh window: on
      // an agent whose cap is 5 s, 100 ms left; a fresh window would take at least the 5 s (a lower bound, Stage 5.4e:
      // the old check, cap 600 with 150 ms left, had 300 ms to spare under load)
      const o2 = await open("timeout-resume", { codemode: { timeoutMs: 5000 } });
      try {
        const r0 = Date.now();
        const resumed: any = o2.agent.codemode.guarded.start("while (true) {}", { startedAt: r0 - 4900, seed: 1, tools: [], globals: [] });
        const rr = await resumed.result;
        expect([rr.ok, rr.error?.kind]).toEqual([false, "timeout"]);
        expect(Date.now() - r0).toBeLessThan(5000);
      } finally { await o2.close(); }
      // a quick script is unaffected
      s = await run(o.agent, c, `STUB_CODE:text("quick")`);
      expect(lastTool(s).output).toContain("quick");
    } finally { await o.close(); }
  }, 60000);

  test("nested-call cap", async () => {
    const o = await open("cap", { codemode: { maxNestedCalls: 3 } });
    try {
      const c: any = await A.createSession(o.agent, o.dir);
      writeFileSync(join(o.dir, "f.txt"), "f");
      const s = await run(o.agent, c, `STUB_CODE:const r = [];
for (let i = 0; i < 4; i++) { try { await tools.read({path: "f.txt"}); r.push("ok"); } catch (e) { r.push(e.message); } }
text(r.join("|"));`);
      expect(lastTool(s).output).toContain("ok|ok|ok|Tool call blocked: refused: a script may make at most 3 tool calls");
      // the count is per script: the next one starts again
      const s2 = await run(o.agent, c, `STUB_CODE:await tools.read({path: "f.txt"}); text("again");`);
      expect(lastTool(s2).output).toContain("again");
    } finally { await o.close(); }
  }, 60000);

  test("abort (Esc / stop) cancels a running script and its bash; workers released", async () => {
    const o = await open("abort");
    try {
      const c: any = await A.createSession(o.agent, o.dir);
      await send(o.agent, c, `STUB_CODE:await tools.bash({command: "echo $$ > pid; exec sleep 30"}); text("never");`);
      expect(await until(() => existsSync(join(o.dir, "pid")) && readFileSync(join(o.dir, "pid"), "utf8").trim() !== "")).toBe(true);
      const live = await state(c);
      expect(lastTool(live)).toMatchObject({ name: "codemode", status: "running" });
      expect(lastTool(live).calls).toMatchObject([{ id: "1", name: "bash", status: "running" }]);
      expect(o.agent.codemode.stats().workers).toBe(1);
      await c.abort(ctx);
      await c.waitForIdle(ctx);
      const s = await state(c);
      expect(lastTool(s)).toMatchObject({ name: "codemode", status: "aborted" });
      expect(s.busy).toBe(false);
      const pid = Number(readFileSync(join(o.dir, "pid"), "utf8"));
      expect(await until(() => { try { process.kill(pid, 0); return false; } catch { return true; } }, 3000)).toBe(true);
      expect(await until(() => o.agent.codemode.stats().workers === 0, 2000)).toBe(true);
      expect(toolLockCount()).toBe(0);
    } finally { await o.close(); }
  }, 60000);

  test("worker cap: a second script while the only worker is busy fails at once", async () => {
    const o = await open("workers", { codemode: { maxWorkers: 1 } });
    const g = gate(tmp, "cm-workers");
    try {
      const a: any = await A.createSession(o.agent, o.dir), b: any = await A.createSession(o.agent, o.dir);
      await send(o.agent, a, `STUB_CODE:await tools.bash({command: ${JSON.stringify(g.cmd)}}); text("first done");`);
      expect(await until(() => o.agent.codemode.stats().workers === 1)).toBe(true);
      const sb = await run(o.agent, b, `STUB_CODE:text("second")`);
      g.open();
      expect(lastTool(sb).status).toBe("error");
      expect(lastTool(sb).output).toContain("code mode is busy");
      await a.waitForIdle(ctx);
      expect(lastTool(await state(a)).output).toContain("first done");
    } finally { await o.close(); }
  }, 60000);

  test("timeout and cut output: no files kept", async () => {
    const spill = join(tmp, "spill-cm");
    mkdirSync(spill, { recursive: true });
    const o = await open("timeout", { spillDir: spill });
    try {
      const c: any = await A.createSession(o.agent, o.dir);
      let s = await run(o.agent, c, `STUB_CODE:// @options: {"timeout_ms": 500}
while (true) {}`);
      expect(lastTool(s).status).toBe("error");
      expect(lastTool(s).output).toContain("Script timed out");
      s = await run(o.agent, c, `STUB_CODE:// @options: {"max_output_tokens": 100}
text("y".repeat(20000));`);
      const out = lastTool(s).output;
      expect(out).toContain("Warning: truncated output");
      expect(out).toContain("[Full output not kept; print less (narrow the script or use text() on a summary).]");
      expect(readdirSync(spill).filter((n) => n.startsWith("pi-codemode-"))).toEqual([]);
    } finally { await o.close(); }
  }, 60000);

  // (Stage 9.6b, D452) pi-durable 1.8.0 (pi #12594): a script that got the cut output of a tool without an output schema
  // (an MCP tool, an extension's) used it as if whole; now the codemode result carries a nested_output_truncated warning
  // the model sees, and the script's value is as before. piayn's transcript keeps it (the tool's output).
  test("a nested call's cut output (a tool without an output schema): the model sees a warning naming the call", async () => {
    const big = defineExtension({ name: "t-big", tools: [
      defineTool({ name: "big", description: "big", parameters: Type.Object({}), execute: async () => ({ output: [{ type: "text", text: "z".repeat(400_000) }] }) }) as any,
    ] } as any);
    const o = await open("cut-nested", { extraExtensions: [big as any] });
    try {
      const c: any = await A.createSession(o.agent, o.dir);
      const s = await run(o.agent, c, `STUB_CODE:const r = await tools.big({}); text("got " + r.length);`);
      const out = String(lastTool(s).output);
      expect(lastTool(s).status).toBe("done");
      expect(out).toMatch(/got \d+/);
      expect(Number(/got (\d+)/.exec(out)![1])).toBeLessThan(400_000); // the script read the cut text
      expect(out).toContain("tools.big: Output truncated");
    } finally { await o.close(); }
  }, 60000);
});

describe("code mode: crash resume", () => {
  for (const safe of [true, false]) {
    test(`restart while a nested call waits (${safe ? "safe: reruns" : "unsafe: interrupted"}); finished calls never rerun`, async () => {
      const counts = { count: 0, slow: 0 };
      let latch = false;
      const tools = defineExtension({
        name: "cmtest",
        tools: [
          defineTool({ name: "count", description: "counts", parameters: Type.Object({}), replay: "safe",
            execute: async () => { counts.count++; return { output: [{ type: "text", text: `count ${counts.count}` }] }; } }),
          defineTool({ name: "slow", description: "waits for the latch", parameters: Type.Object({}), ...(safe ? { replay: "safe" as const } : {}),
            execute: async (_a: any, _api: any, context: any) => {
              counts.slow++;
              while (!latch) {
                if (context?.abortSignal?.aborted) throw new Error("aborted");
                await Bun.sleep(20);
              }
              return { output: [{ type: "text", text: "slow done" }] };
            } }),
        ],
      });
      const name = `resume-${safe}`;
      const dir = join(tmp, name);
      mkdirSync(dir, { recursive: true });
      const mk = () => A.openAgent({ stub: true, dbPath: join(dir, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log() {}, codeMode: "on", extraExtensions: [tools as any] });
      let agent = await mk();
      agent.harness.resume();
      try {
        const c: any = await A.createSession(agent, dir);
        await send(agent, c, `STUB_CODE:await tools.count({});
try { text(await tools.slow({})); } catch (e) { text("caught: " + e.message); }
text("done");`);
        expect(await until(() => counts.slow === 1)).toBe(true);
        await agent.harness.close(ctx);
        await agent.codemode.close();
        latch = true;
        agent = await mk();
        agent.harness.resume();
        const c2: any = await A.getSession(agent, String(c.id));
        await Bun.sleep(100);
        await c2.waitForIdle(ctx);
        const s = await state(c2);
        const t = s.items.find((i: any) => i.type === "tool" && i.name === "codemode");
        expect(t.status).toBe("done");
        expect(t.output).toContain("done");
        expect(counts.count).toBe(1);
        if (safe) { expect(t.output).toContain("slow done"); expect(counts.slow).toBe(2); }
        else { expect(t.output).toContain("caught: Tool slow was interrupted"); expect(counts.slow).toBe(1); }
      } finally { await agent.harness.close(ctx).catch(() => {}); await agent.codemode.close().catch(() => {}); }
    }, 60000);
  }
});

describe("code mode: read/write lock", () => {
  test("exclusive calls never overlap; shared ones do; an aborted waiter frees its place", async () => {
    const log: [string, number, number][] = [];
    const fake = (name: string, ms: number) => ({ name, execute: async () => { const s = performance.now(); await Bun.sleep(ms); log.push([name, s, performance.now()]); return { output: [] }; } });
    const bash = lockedTool(fake("bash", 150), "exclusive"), write = lockedTool(fake("write", 50), "exclusive");
    const r1 = lockedTool(fake("r1", 120), "shared"), r2 = lockedTool(fake("r2", 120), "shared");
    const api = { conversationId: "lock-1" };
    await Promise.all([bash.execute({}, api, {}), write.execute({}, api, {})]);
    const [b, w] = [log.find((l) => l[0] === "bash")!, log.find((l) => l[0] === "write")!];
    expect(w[1] >= b[2] - 1 || b[1] >= w[2] - 1).toBe(true);
    log.length = 0;
    await Promise.all([r1.execute({}, api, {}), r2.execute({}, api, {})]);
    const [x, y] = [log[0]!, log[1]!];
    expect(Math.max(x[1], y[1]) < Math.min(x[2], y[2])).toBe(true); // overlapping
    // another session is independent
    log.length = 0;
    await Promise.all([bash.execute({}, api, {}), write.execute({}, { conversationId: "lock-2" }, {})]);
    expect(log.map((l) => l[0])).toEqual(["write", "bash"]);
    // abort while waiting
    const release = await acquireToolLock("lock-3", "exclusive");
    const ac = new AbortController();
    const waiting = acquireToolLock("lock-3", "exclusive", ac.signal);
    ac.abort(new Error("stop"));
    await expect(waiting).rejects.toThrow("stop");
    release();
    const again = await acquireToolLock("lock-3", "shared");
    again();
    expect(toolLockCount()).toBe(0);
  });
});

describe("code mode: summarize rows", () => {
  const value = (live: any, entries: any[] = []) => ({ entries, docs: { "pi.live": live } });
  const call = (id: string, code = "text(1)") => ({ kind: "pi.assistant", id: 1, model: [{ role: "assistant", content: [{ type: "toolCall", id, name: "codemode", arguments: { code } }] }] });
  test("live slots: status, target, output tail; masked", () => {
    maskingOn();
    const s = A.summarize(value({ tools: [{ callId: "T1", status: "running" }], nestedTools: [
      { callId: "T1/c1", parentCallId: "T1", name: "bash", status: "running", arguments: { command: `echo ${SECRET}` }, output: `out ${SECRET} ` + "z".repeat(3000) },
      { callId: "T1/c2", parentCallId: "T1", name: "read", status: "done", arguments: { path: "a.txt" }, summary: { isError: true, durationMs: 12, error: "ENOENT" } },
      { callId: "T9/c1", parentCallId: "T9", name: "read", status: "running", arguments: { path: "other" } },
    ] }, [call("T1")]));
    const t = s.items.find((i: any) => i.type === "tool");
    expect(t.calls.map((c: any) => [c.id, c.name, c.status, c.durationMs, c.error])).toEqual([["1", "bash", "running", undefined, undefined], ["2", "read", "error", 12, "ENOENT"]]);
    expect(t.calls[0].target).toBe("$ echo [REDACTED]");
    expect(t.calls[0].output.length).toBe(2000);
    expect(JSON.stringify(s)).not.toContain(SECRET);
  });
  test("finished: from details.calls; bounds 256 rows", () => {
    const calls = Array.from({ length: 300 }, (_, i) => ({ id: i + 1, name: "read", args: JSON.stringify({ path: `f${i + 1}` }), status: i === 0 ? "error" : "ok", durationMs: 1, error: i === 0 ? "boom" : undefined }));
    const s = A.summarize(value({}, [call("T2"), { kind: "pi.tool-result", id: 2, model: [{ role: "toolResult", toolCallId: "T2", toolName: "codemode", content: [{ type: "text", text: "Script completed" }], details: { calls }, isError: false }] }]));
    const t = s.items.find((i: any) => i.type === "tool");
    expect([t.status, t.calls.length, t.callsDropped]).toEqual(["done", 256, 44]);
    expect([t.calls[0], t.calls[49].id, t.calls[50].id, t.calls[255].id]).toEqual([{ id: "1", name: "read", target: "f1", path: "f1", status: "error", durationMs: 1, error: "boom" }, "50", "95", "300"]);
    // an aborted result without details: no rows
    const s2 = A.summarize(value({}, [call("T3"), { kind: "pi.tool-result", id: 2, data: { diagnostics: [{ code: "aborted" }] }, model: [{ role: "toolResult", toolCallId: "T3", toolName: "codemode", content: [], isError: true }] }]));
    expect(s2.items.find((i: any) => i.type === "tool")).toMatchObject({ status: "aborted", calls: [] });
    // other tools get no calls field
    const s3 = A.summarize(value({}, [{ kind: "pi.assistant", id: 1, model: [{ role: "assistant", content: [{ type: "toolCall", id: "B", name: "bash", arguments: { command: "ls" } }] }] }]));
    expect("calls" in s3.items[0]).toBe(false);
  });
});
