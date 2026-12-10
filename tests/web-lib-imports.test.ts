// (Stage 8.8u–8.8v, D433; wave 8.8 L2a·L2b) Every part of web/ takes web/lib's helpers by named import from the module
// that has them (`import { x } from "../../lib/<m>.ts"`), not through a pageLib() / globalThis.PiaynLib object or
// web/lib/index.ts, so the bundler leaves out what the page does not use (8.8v: the page no longer loads index.ts; its
// registrations are web/core/lib-setup.ts's). A name is one value however it is reached: the bundle (and bun test) has
// one copy of each web/lib module, so a registry or a factory imported here is the one index.ts's object holds (one set
// of COMMANDS / SETTINGS_TABS / SHORTCUTS, one hookRegistry / layerStack function). Browser-less.
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, dirname } from "node:path";
import ts from "typescript";
import { ROOT } from "./helpers/env.ts";

const WEB = join(ROOT, "web");
const walk = (d: string, out: string[] = []): string[] => {
  for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p, out); else if (/\.tsx?$/.test(n)) out.push(p); }
  return out;
};
/** web/ but web/lib (8.8u: web/core, web/ui, features a–l; 8.8v: features m–z). */
const scope = walk(WEB).filter((f) => !f.startsWith(join(WEB, "lib") + "/"));
const rel = (f: string) => relative(ROOT, f);
const parse = (f: string) => ts.createSourceFile(f, readFileSync(f, "utf8"), ts.ScriptTarget.Latest, true, f.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
/** Code reads of a name (identifiers and property names; no comments, no strings). */
function reads(f: string, name: string): number {
  let n = 0;
  const v = (x: ts.Node) => { if (ts.isIdentifier(x) && x.text === name) n++; ts.forEachChild(x, v); };
  v(parse(f));
  return n;
}
/** (Stage 8.9a, D437) core.ts and its core-*.ts modules: their named exports as one object (each name in one module). */
async function coreAll(): Promise<any> {
  const files = readdirSync(join(WEB, "lib")).filter((n) => /^core(-[\w-]+)?\.ts$/.test(n));
  return Object.assign({}, ...(await Promise.all(files.map((n) => import(join(WEB, "lib", n))))));
}
/** core-*.ts's sources without their installs (what their helpers read). */
const coreSources = () => readdirSync(join(WEB, "lib")).filter((n) => /^core(-[\w-]+)?\.ts$/.test(n)).map((n) => {
  const src = readFileSync(join(WEB, "lib", n), "utf8");
  return src.slice(0, src.indexOf("export function install("));
}).join("\n");
// the e2e's window: the names the steps read (web/core/test-window-late.ts E2E_LIB)
const KEEPS_OBJECT = new Set(["core/test-window-late.ts"].map((f) => join(WEB, f)));

describe("(Stage 8.8u–8.8v) web/: web/lib by named import", () => {
  test("(8.8v) no pageLib anywhere in web/ (globals.ts has none), and no PiaynLib read but the e2e's window", () => {
    expect(walk(WEB).filter((f) => reads(f, "pageLib")).map(rel)).toEqual([]);
    expect(walk(WEB).filter((f) => readFileSync(f, "utf8").includes("pageLib(")).map(rel)).toEqual([]);
    expect(scope.filter((f) => !KEEPS_OBJECT.has(f) && reads(f, "PiaynLib")).map(rel)).toEqual([]);
  });
  test("(8.8v) web/lib/index.ts: imported by tests only (nothing in web/ or src/ outside web/lib)", () => {
    const imports = (f: string) => /from "[./]*(web\/)?lib\/index(\.ts)?"|import "[./]*(web\/)?lib\/index(\.ts)?"/.test(readFileSync(f, "utf8"));
    const by = [...walk(WEB).filter((f) => !f.startsWith(join(WEB, "lib") + "/")), ...walk(join(ROOT, "src"))].filter(imports).map(rel);
    expect(by).toEqual([]);
  });
  test("every imported name is its module's export and the same value as index.ts's object (one copy)", async () => {
    const { PiaynLib } = await import("../web/lib/index.ts");
    const seen: string[] = [];
    let n = 0;
    for (const f of scope) {
      for (const m of readFileSync(f, "utf8").matchAll(/import \{([^}]*)\} from "([^"]*\/lib\/[\w-]+\.ts)";/g)) {
        const path = resolve(dirname(f), m[2]!);
        if (!path.startsWith(join(WEB, "lib") + "/") || path.endsWith("/index.ts")) continue;
        const mod = await import(path);
        for (const spec of m[1]!.split(",").map((s) => s.trim()).filter((s) => s && !s.startsWith("type "))) {
          const name = spec.split(/\s+as\s+/)[0]!;
          if (name === "install" || name === "register" || name === "lateLib") continue;
          n++;
          if (!(name in mod) || mod[name] !== PiaynLib[name]) seen.push(`${rel(f)}: ${name} (${rel(path)})`);
        }
      }
    }
    expect(seen).toEqual([]);
    expect(n).toBeGreaterThan(900);
  });
  test("the registries and factories are one object each, imported or on index.ts's object", async () => {
    const { PiaynLib } = await import("../web/lib/index.ts");
    const core = await coreAll();
    for (const k of ["COMMANDS", "SETTINGS_TABS", "SHORTCUTS", "hookRegistry", "layerStack", "commandRegistry", "overlayRegistry"] as const) expect([k, (core as any)[k] === PiaynLib[k]]).toEqual([k, true]);
    const before = core.SETTINGS_TABS.length;
    PiaynLib.registerSettingsTab("l2a-probe");
    expect([core.SETTINGS_TABS.length, core.SETTINGS_TABS.includes("l2a-probe")]).toEqual([before + 1, true]);
    core.SETTINGS_TABS.splice(core.SETTINGS_TABS.indexOf("l2a-probe"), 1);
  });
  test("(8.8v) web/core/lib-setup.ts registers what index.ts's installs did, in their order, once", async () => {
    // a fresh copy of the lib through index.ts's installs (tests/helpers/web-lib.ts) against the page's copy through lib-setup
    const { runLibOn } = await import("./helpers/web-lib.ts");
    const fresh = runLibOn({});
    await import("../web/core/lib-setup.ts");
    const core = await coreAll();
    const cmds = (c: any[]) => c.map((x) => x.name);
    expect(core.SETTINGS_TABS).toEqual(fresh.SETTINGS_TABS);
    expect(cmds(core.COMMANDS)).toEqual(cmds(fresh.COMMANDS));
    expect(JSON.stringify(core.SHORTCUTS)).toBe(JSON.stringify(fresh.SHORTCUTS));
    const rows = [{ id: "pr-comment" }, { id: "push" }, { id: "pr-watch" }], groups = (o: any) => o.extensionGroups(rows).map((g: any) => [g.group, g.rows?.length]);
    expect([groups(fresh), groups(await import("../web/lib/extensions.ts"))]).toEqual([[["github", 3]], [["github", 3]]]);
    // every module with registrations is in lib-setup, in index.ts's order
    const { LIB_REGISTERS } = await import("../web/core/lib-setup.ts");
    const mods = readdirSync(join(WEB, "lib")).filter((n) => n.endsWith(".ts") && /^export function register\(\)/m.test(readFileSync(join(WEB, "lib", n), "utf8")))
      .sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
    const setup = readFileSync(join(WEB, "core/lib-setup.ts"), "utf8");
    const order = [...setup.matchAll(/import \{[^}]*register as (\w+)[^}]*\} from "\.\.\/lib\/([\w-]+)\.ts";/g)].map((m) => m[2] + ".ts");
    expect([order.sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))), LIB_REGISTERS.length]).toEqual([mods, mods.length]);
    // core's late names (a math block, an MCP card's badge): what core reads of its export object at run time is what
    // lib-setup hands in
    const late = [...new Set([...coreSources().matchAll(/\bapi\.(\w+)/g)].map((m) => m[1]!))].sort();
    const handed = setup.match(/lateLib\(\{([^}]*)\}\)/)![1]!.split(",").map((s) => s.trim()).sort();
    expect(late).toEqual(handed);
    // registering twice (index.ts's install after lib-setup) adds nothing
    const n = core.SETTINGS_TABS.length;
    for (const r of LIB_REGISTERS) r();
    expect(core.SETTINGS_TABS.length).toBe(n);
  });
});
