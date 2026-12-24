// related: whole-tree web/
// (Stage 8.8u–8.8v, D433; wave 8.8 L2a·L2b) Every part of web/ takes web/lib's helpers by named import from the module
// that has them (`import { x } from "../../lib/<m>.ts"`), not through a pageLib() / globalThis.PiaynLib object or
// web/lib/index.ts (gone in Stage 11.4s), so the bundler leaves out what the page does not use (8.8v: its registrations
// are web/core/lib-setup.ts's). A name is one value however it is reached: the bundle (and bun test) has one copy of each
// web/lib module, so a registry or a factory imported here is the one the tests' object holds (tests/helpers/web-lib.ts
// libObject: one set of COMMANDS / SETTINGS_TABS / SHORTCUTS, one hookRegistry / layerStack function). Browser-less.
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, dirname } from "node:path";
import ts from "typescript";
import { ROOT, TREE_LINT_MS } from "./helpers/env.ts";

const WEB = join(ROOT, "web");
const walk = (d: string, out: string[] = []): string[] => {
  for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p, out); else if (/\.tsx?$/.test(n)) out.push(p); }
  return out;
};
/** web/ but web/lib (8.8u: web/core, web/ui, features a–l; 8.8v: features m–z). */
const scope = walk(WEB).filter((f) => !f.startsWith(join(WEB, "lib") + "/"));
const rel = (f: string) => relative(ROOT, f);
/** The names of `names` `text` reads in code (identifiers and property names; no comments, no strings). */
function reads(f: string, text: string, names: string[]): Set<string> {
  const got = new Set<string>();
  if (!names.some((n) => text.includes(n))) return got; // (Stage 11.5c: parsed only when a name is in the text)
  const v = (x: ts.Node) => { if (ts.isIdentifier(x) && names.includes(x.text)) got.add(x.text); ts.forEachChild(x, v); };
  v(ts.createSourceFile(f, text, ts.ScriptTarget.Latest, true, f.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS));
  return got;
}
/** (Stage 8.9a, D437) core.ts and its core-*.ts modules: their named exports as one object (each name in one module). */
async function coreAll(): Promise<any> {
  const files = readdirSync(join(WEB, "lib")).filter((n) => /^core(-[\w-]+)?\.ts$/.test(n));
  return Object.assign({}, ...(await Promise.all(files.map((n) => import(join(WEB, "lib", n))))));
}
/** core-*.ts's sources (what their helpers read). */
const coreSources = () => readdirSync(join(WEB, "lib")).filter((n) => /^core(-[\w-]+)?\.ts$/.test(n)).map((n) => readFileSync(join(WEB, "lib", n), "utf8")).join("\n");
// the e2e's window: the names the steps read (web/core/test-window-late.ts E2E_LIB)
const KEEPS_OBJECT = new Set(["core/test-window-late.ts"].map((f) => join(WEB, f)));

describe("(Stage 8.8u–8.8v) web/: web/lib by named import", () => {
  test("(8.8v) no pageLib anywhere in web/ (globals.ts has none), and no PiaynLib read but the e2e's window", () => {
    // (Stage 11.5c) each file read once, parsed at most once: three passes over web/ took over 5 s under load
    const bad: string[] = [];
    for (const f of walk(WEB)) {
      const text = readFileSync(f, "utf8"), got = reads(f, text, ["pageLib", "PiaynLib"]);
      if (got.has("pageLib") || text.includes("pageLib(")) bad.push(`${rel(f)}: pageLib`);
      if (got.has("PiaynLib") && scope.includes(f) && !KEEPS_OBJECT.has(f)) bad.push(`${rel(f)}: PiaynLib`);
    }
    expect(bad).toEqual([]);
  }, TREE_LINT_MS);
  test("every imported name is its module's export", async () => {
    const seen: string[] = [];
    let n = 0;
    for (const f of scope) {
      for (const m of readFileSync(f, "utf8").matchAll(/import \{([^}]*)\} from "([^"]*\/lib\/[\w-]+\.ts)";/g)) {
        const path = resolve(dirname(f), m[2]!);
        if (!path.startsWith(join(WEB, "lib") + "/")) continue;
        const mod = await import(path);
        for (const spec of m[1]!.split(",").map((s) => s.trim()).filter((s) => s && !s.startsWith("type "))) {
          const name = spec.split(/\s+as\s+/)[0]!;
          n++;
          if (!(name in mod) || mod[name] === undefined) seen.push(`${rel(f)}: ${name} (${rel(path)})`);
        }
      }
    }
    expect(seen).toEqual([]);
    expect(n).toBeGreaterThan(900);
  }, TREE_LINT_MS);
  test("the registries and factories are one object each, imported or on the tests' object", async () => {
    const { libObject } = await import("./helpers/web-lib.ts");
    const lib = libObject(), core = await coreAll();
    for (const k of ["COMMANDS", "SETTINGS_TABS", "SHORTCUTS", "hookRegistry", "layerStack", "commandRegistry", "overlayRegistry"] as const) expect([k, (core as any)[k] === lib[k]]).toEqual([k, true]);
    const before = core.SETTINGS_TABS.length;
    lib.registerSettingsTab("l2a-probe");
    expect([core.SETTINGS_TABS.length, core.SETTINGS_TABS.includes("l2a-probe")]).toEqual([before + 1, true]);
    core.SETTINGS_TABS.splice(core.SETTINGS_TABS.indexOf("l2a-probe"), 1);
  });
  test("(8.8v) web/core/lib-setup.ts registers every module's register(), in the byte order of their file names, once", async () => {
    await import("../web/core/lib-setup.ts");
    const core = await coreAll();
    const rows = [{ id: "pr-comment" }, { id: "push" }, { id: "pr-watch" }], groups = (o: any) => o.extensionGroups(rows).map((g: any) => [g.group, g.rows?.length]);
    expect(groups(await import("../web/lib/extensions.ts"))).toEqual([["github", 3]]);
    // every module with registrations is in lib-setup, in the byte order of their file names
    const { LIB_REGISTERS } = await import("../web/core/lib-setup.ts");
    const mods = readdirSync(join(WEB, "lib")).filter((n) => n.endsWith(".ts") && /^export function register\(\)/m.test(readFileSync(join(WEB, "lib", n), "utf8")))
      .sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
    const setup = readFileSync(join(WEB, "core/lib-setup.ts"), "utf8");
    const regs = await Promise.all(mods.map(async (m) => (await import(join(WEB, "lib", m))).register));
    expect([LIB_REGISTERS.length, LIB_REGISTERS.every((r, i) => r === regs[i])]).toEqual([mods.length, true]);
    // core's late names (a math block, an MCP card's badge): what core reads of its export object at run time is what
    // lib-setup hands in
    const late = [...new Set([...coreSources().matchAll(/\bapi\.(\w+)/g)].map((m) => m[1]!))].sort();
    const handed = setup.match(/lateLib\(\{([^}]*)\}\)/)![1]!.split(",").map((s) => s.trim()).sort();
    expect(late).toEqual(handed);
    // registering twice adds nothing
    const n = core.SETTINGS_TABS.length;
    for (const r of LIB_REGISTERS) r();
    expect(core.SETTINGS_TABS.length).toBe(n);
  });
});
