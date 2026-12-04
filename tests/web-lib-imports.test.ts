// (Stage 8.8u, D433; wave 8.8 L2a) web/core, web/ui and web/features a–l take web/lib's helpers by named import from
// the module that has them (`import { x } from "../../lib/<m>.ts"`), not through pageLib() / globalThis.PiaynLib or
// web/lib/index.ts, so that once 8.8v (L2b) does the same for features m–z and drops the index import, the bundler can
// leave out what the page does not use. A name is one value however it is reached: the bundle (and bun test) has one
// copy of each web/lib module, so a registry or a factory imported here is the one window.PiaynLib holds (one set of
// COMMANDS / SETTINGS_TABS / SHORTCUTS, one hookRegistry / layerStack function). Browser-less.
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, dirname } from "node:path";
import { ROOT } from "./helpers/env.ts";

const WEB = join(ROOT, "web");
const walk = (d: string, out: string[] = []): string[] => {
  for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p, out); else if (/\.tsx?$/.test(n)) out.push(p); }
  return out;
};
/** L2a's folders: web/core, web/ui and the features a–l (L2b: m–z). */
const scope = [
  ...walk(join(WEB, "core")), ...walk(join(WEB, "ui")),
  ...readdirSync(join(WEB, "features")).filter((d) => d < "m" && statSync(join(WEB, "features", d)).isDirectory()).flatMap((d) => walk(join(WEB, "features", d))),
];
const code = (f: string) => readFileSync(f, "utf8").split("\n").filter((l) => !/^\s*(\/\/|\/?\*)/.test(l)).join("\n");
const rel = (f: string) => relative(ROOT, f);
// pageLib itself (L2b removes it), the page's start that puts early.ts's names on the object, the e2e's window, and the
// page parts whose lib a caller passes in (env.lib / deps.lib, default the page's object: L2b's)
const KEEPS_OBJECT = new Set(["core/globals.ts", "core/page-start.ts", "core/test-window.ts", "core/attachments.ts", "core/composer.ts", "core/device-cache.ts", "core/list.ts", "core/models.ts", "core/session.ts", "core/topbar.ts"].map((f) => join(WEB, f)));

describe("(Stage 8.8u) web/core, web/ui, features a–l: web/lib by named import", () => {
  test("no pageLib() and no PiaynLib read but the kept ones", () => {
    const bad = scope.filter((f) => !f.endsWith("core/globals.ts") && /\bpageLib\(\)/.test(code(f))).map(rel);
    const obj = scope.filter((f) => !KEEPS_OBJECT.has(f) && /PiaynLib/.test(code(f))).map(rel);
    expect({ pageLib: bad, PiaynLib: obj }).toEqual({ pageLib: [], PiaynLib: [] });
  });
  test("web/lib/index.ts: imported by the page's start and the e2e's window only", () => {
    const by = walk(WEB).filter((f) => !f.startsWith(join(WEB, "lib") + "/") && /from "[./]*lib\/index(\.ts)?"/.test(readFileSync(f, "utf8"))).map(rel).sort();
    expect(by).toEqual(["web/core/page-start.ts", "web/core/test-window.ts"]);
  });
  test("every imported name is its module's export and the same value as window.PiaynLib's (one copy)", async () => {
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
          if (name === "install") continue;
          n++;
          if (!(name in mod) || mod[name] !== PiaynLib[name]) seen.push(`${rel(f)}: ${name} (${rel(path)})`);
        }
      }
    }
    expect(seen).toEqual([]);
    expect(n).toBeGreaterThan(300);
  });
  test("the registries and factories are one object each, imported or on window.PiaynLib", async () => {
    const { PiaynLib } = await import("../web/lib/index.ts");
    const core = await import("../web/lib/core.ts");
    for (const k of ["COMMANDS", "SETTINGS_TABS", "SHORTCUTS", "hookRegistry", "layerStack", "commandRegistry", "overlayRegistry"] as const) expect([k, (core as any)[k] === PiaynLib[k]]).toEqual([k, true]);
    const before = core.SETTINGS_TABS.length;
    PiaynLib.registerSettingsTab("l2a-probe");
    expect([core.SETTINGS_TABS.length, core.SETTINGS_TABS.includes("l2a-probe")]).toEqual([before + 1, true]);
    core.SETTINGS_TABS.splice(core.SETTINGS_TABS.indexOf("l2a-probe"), 1);
  });
});
