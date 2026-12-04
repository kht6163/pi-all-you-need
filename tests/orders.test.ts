// The order numbers command (Stage 5.1d, tests/helpers/orders.ts, scripts/orders.ts `bun run orders`): its tables say
// what the registrations hold — the UI's run through lib.js's own registries (hookRegistry, overlayRegistry,
// the SSE hub's table, web/core/sse.ts) give the same numbers in the same order, the server's tables parsed every register call there is and the
// switches are the whole extension table — the free numbers end in the digit and skip used and retired ones, and the
// command prints the report. Run: bun test tests/orders.test.ts
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { extensions } from "../src/features/extensions.ts";
import { ROOT } from "./helpers/env.ts";
import { declaredHooks, webRegs, freeBands, freeOrders, GUARD_CALL, orderTables, ordersReport, ranges, RETIRED, searchEnd, SECTION_CALL, serverCallCount, STATE_CALL } from "./helpers/orders.ts";
import { appSource, HOOK_LINE, loadLib, overlayRegs, sseAttached } from "./helpers/source.ts";

const app = appSource();
const tables = orderTables(app);
const table = (name: string) => tables.find((t) => t.registry === name)!;
const nums = (name: string) => table(name).used.map((u) => u.order);

describe("bun run orders (Stage 5.1d)", () => {
  test("UI hooks: every App.on line and (Stage 8.5b) every React hook / entry line on a hub hook, with the numbers lib.js hookRegistry runs them by", () => {
    const declared = declaredHooks(app);
    const h = loadLib().hookRegistry(declared);
    let lines = 0;
    for (const m of app.matchAll(HOOK_LINE)) { h.on(m[1], () => {}, Number(m[3])); lines++; }
    const web = webRegs().filter((w) => declared.includes(w.hook));
    for (const w of web) { h.on(w.hook, () => {}, w.order); lines++; }
    expect(web.filter((w) => w.hook === "sessionMenu").length).toBeGreaterThanOrEqual(7); // (the React features' menu entries: entry(...))
    expect(declared.reduce((n, d) => n + table(`hook ${d}`).used.length, 0)).toBe(lines);
    for (const d of declared) expect([d, nums(`hook ${d}`)]).toEqual([d, h.orders(d)]);
    expect(nums("hook relocalize")).toEqual(expect.arrayContaining([70, 110])); // (40, the status word: React since Stage 8.7j; 291, the context panel: useT since 8.7e) // (a few known ones)
  });

  test("overlays and SSE: the order lib.js closes and attaches them in", () => {
    const reg = loadLib().overlayRegistry(), regs = overlayRegs(app);
    for (const r of regs) reg.overlay(r.name, { close: () => {}, closeOn: r.closeOn });
    const occasions = [...new Set(regs.flatMap((r) => Object.keys(r.closeOn)))];
    expect(occasions).toEqual(expect.arrayContaining(["login"])); // (the rest went with the context panel's "cxp" to web/features/ctx, Stage 8.7e)
    for (const occ of occasions) expect([occ, table(`overlay ${occ}`).used.map((u) => u.who)]).toEqual([occ, reg.overlays(occ)]);
    for (const stream of ["session", "list"] as const) {
      expect([stream, table(`sse ${stream}`).used.map((u) => u.who.replace(/ \(both\)$/, ""))]).toEqual([stream, sseAttached(app, stream).map((a) => `${a.event} ${a.fn}`)]);
    }
  });

  test("server: every state, section and guard register call parsed; the switches are the whole table", () => {
    for (const [name, call] of [["state contributor", STATE_CALL], ["prompt section", SECTION_CALL], ["tool guard", GUARD_CALL]] as const) {
      expect([name, table(name).used.length]).toEqual([name, serverCallCount(call)]);
    }
    expect(table("state contributor").used.map((u) => `${u.order} ${u.who}`)).toEqual(expect.arrayContaining(["10 projectId (src/server.ts)", "30 branch (src/server.ts)", "40 plan (src/features/plan.ts)", "71 held (src/features/held.ts)"]));
    expect(table("prompt section").used.map((u) => `${u.order} ${u.who.split(" ")[0]}`)).toEqual(expect.arrayContaining(["0 preamble", "50 memory", "100 cwd"]));
    expect(table("tool guard").used.map((u) => u.who.split(" ")[0])).toEqual(expect.arrayContaining(["plan", "read_only", "mcp_turn"]));
    expect(table("extension switch").used.map((u) => [u.order, u.who])).toEqual(extensions.list().map((e) => [e.order, e.id]));
    // (the modules src/server.ts loads registered every switch there is in src/)
    const calls = (readdirSync(join(ROOT, "src"), { recursive: true }) as string[]).filter((f) => f.endsWith(".ts")).reduce((n, f) => n + (readFileSync(join(ROOT, "src", f), "utf8").match(/^registerExtension\(/gm)?.length ?? 0), 0);
    expect(extensions.list().length).toBe(calls);
    expect(table("view-items id").used.map((u) => u.order)).toEqual(expect.arrayContaining([1, 240, 340]));
  });

  test("no number is held twice in one registry (two tracks given the same one)", () => {
    for (const t of tables) if (t.kind === "order") { const n = t.used.map((u) => u.order); expect([t.registry, new Set(n).size]).toEqual([t.registry, n.length]); }
  });

  test("free numbers: those ending in the digit, neither used nor retired; bands; ranges", () => {
    expect(freeOrders([1, 11, 30, 41], 1, 60)).toEqual([21, 31, 51]);
    expect(freeOrders([10, 20], 0, 40)).toEqual([30, 40]);
    expect([searchEnd([]), searchEnd([95]), searchEnd([301])]).toEqual([100, 110, 320]);
    expect(freeBands([1, 5, 12, 31], 60)).toEqual([20, 40, 50]);
    expect(ranges([1, 2, 3, 5, 7, 8])).toBe("1-3, 5, 7-8");
    const report = ordersReport({ digit: 8, only: "prompt section" }, tables);
    expect(report.split("\n")[0]).toBe(`prompt section: ${nums("prompt section").join(" ")}`);
    expect(report).toContain(`retired (never given again): ${RETIRED["prompt section"]!.join(" ")}`);
    const free = report.split("\n").find((l) => l.includes("free ending in 8"))!.split(": ")[1]!.split(" ").map(Number);
    expect([free.includes(78), free.includes(68), free.every((n) => n % 10 === 8 && !nums("prompt section").includes(n))]).toEqual([false, true, true]);
  });

  test("the command prints the report; a bad argument is refused", async () => {
    const run = async (...a: string[]) => {
      const p = Bun.spawn(["/usr/local/bin/bun", "scripts/orders.ts", ...a], { cwd: ROOT, stdout: "pipe", stderr: "pipe", stdin: "ignore" });
      const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
      return { out, err, code };
    };
    const ok = await run("--digit", "3", "--registry", "tool guard", "--who");
    expect([ok.code, ok.out.trimEnd()]).toEqual([0, ordersReport({ digit: 3, only: "tool guard", who: true }, tables)]);
    const bad = await run("--digit", "x");
    expect([bad.code, bad.err.includes("usage: bun run orders")]).toEqual([2, true]);
    expect(JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).scripts.orders).toBe("bun scripts/orders.ts");
  }, 30_000);
});
