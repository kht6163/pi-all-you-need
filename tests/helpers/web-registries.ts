// The page's registries as the page fills them (Stage 8.8k, D431; design 8.8 §2.3 R2a): in happy-dom, lib.js (with
// web/core/early.ts), index.html's body, the served app.js (its public/app.d fragments appended) run as the page runs
// them, then `virtual:features` (src/web-build.ts webPlugin: every web/features/<f>/index.ts) is imported. What they
// registered is read from the registries themselves: the hub's hooks (App.handlers: app.js's App.on, React's hook / entry
// / onState..., one list), the overlay registry, the SSE hub's two streams, the slots, the pipelines, the slash
// commands, the log's row views. Who holds a number: the web/ file of the registering call (its stack), or app.js's
// registration line's handler text. Boot never runs (fetch and PiaynBridge.ready never settle).
//   pageRegistries(): runs this file as its own process (`bun tests/helpers/web-registries.ts`, JSON on stdout) and
//   parses it once per process: happy-dom, the page's globalThis keys and the features' modules stay out of the caller
//   (a serial `bun test` is one process; scripts/orders.ts loads src/server.ts).
// Read by tests/web-registries.test.ts and tests/helpers/orders.ts (`bun run orders`).
import { join } from "node:path";
import { ROOT } from "./env.ts";

export type Held = { order: number; who: string };
export type PageRegistries = {
  /** What threw while the page loaded (app.js, a feature's top level: an unknown hook name, a bad order...), else null. */
  error: string | null;
  /** The hub's declared hook names, in their order. */
  declared: string[];
  /** Every App.on call's hook name, as called (an unknown one threw: `error`). */
  called: string[];
  /** Each declared hook's handlers as they run. */
  hooks: Record<string, Held[]>;
  /** Each overlay occasion: what it closes, in order. */
  overlays: Record<string, Held[]>;
  /** Each stream's handlers as it attaches them (who: "<event> <who>", " (both)" for a both-streams one). */
  sse: Record<"session" | "list", Held[]>;
  /** Each slot's parts in order (who: the part's component name). */
  slots: Record<string, Held[]>;
  /** Each pipeline's step orders. */
  pipelines: Record<string, number[]>;
  /** The slash commands with a runner. */
  commands: string[];
  /** The log item types with a React row view. */
  views: string[];
  /** sessionMenu / headMenu entries as the handlers add them (an act, "-" for a separator), and launcher's per handler. */
  menus: { sessionMenu: string[]; headMenu: string[]; launcher: { who: string; labels: string[]; src: string }[]; keepFocus: string[] };
};

let cached: PageRegistries | undefined;
/** The page's registries (one child process per caller process). */
export function pageRegistries(): PageRegistries {
  if (cached) return cached;
  const p = Bun.spawnSync(["timeout", "60", process.execPath, join(ROOT, "tests", "helpers", "web-registries.ts")], { cwd: ROOT, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const out = p.stdout.toString();
  if (p.exitCode !== 0 || !out.trim()) throw new Error(`web-registries: exit ${p.exitCode}\n${p.stderr.toString().slice(-2000)}`);
  return (cached = JSON.parse(out));
}

/** The child: load the page and print its registries. */
async function main(): Promise<void> {
  const { GlobalRegistrator } = await import("@happy-dom/global-registrator");
  const { mkdtempSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { I18N_LOCALES } = await import("../../src/static.ts");
  const { webPlugin } = await import("../../src/web-build.ts");
  const { publicSource } = await import("./source.ts");
  GlobalRegistrator.register({ url: "http://localhost/" });
  const g = globalThis as any;
  for (const f of I18N_LOCALES) require(join(ROOT, "public", "i18n", `${f}.js`));
  require(join(ROOT, "public", "i18n.js"));
  g.PiaynI18n.setLocale("en", { persist: false });
  // lib.js as the page has it (web/lib + early.ts: src/web-build.ts's lib entry)
  g.PiaynLib = Object.assign({ ...(await import("../../web/lib/index.ts")).PiaynLib }, await import("../../web/core/early.ts"));
  g.fetch = () => new Promise(() => {}); // (boot's /api/me never answers: nothing after the registrations runs)
  g.EventSource = class { close() {} addEventListener() {} };
  document.body.innerHTML = /<body[^>]*>([\s\S]*)<\/body>/.exec(publicSource("index.html"))![1]!.replace(/<script[\s\S]*?<\/script>/g, "");
  // what app.d/bridge.js finds before the bundle fills it (boot waits on ready: never)
  g.PiaynBridge = { ready: new Promise(() => {}), resolve() {}, legacy: {} };

  const { pageHead } = await import("../../web/core/page-head.ts");
  const head = pageHead({ current: () => null, resume: () => undefined, render() {}, setStatus() {}, showLogin() {}, probe: async () => "ok", setDrawer() {} });
  const App = head.App;
  // (the names the head declares: its hookRegistry([...]) list; the registry itself throws on any other)
  const declared: string[] = JSON.parse(/hookRegistry\((\[[^\]]*\])\)/.exec((await import("./source.ts")).headSource())![1]!);
  // who registered: the first web/ frame of the call's stack, or app.js's line (its handler's text)
  const dir = mkdtempSync(join(tmpdir(), "piayn-registries-")), appFile = join(dir, "app.js");
  const app = publicSource("app.js"), appLines = app.split("\n");
  writeFileSync(appFile, app);
  const caller = (): { file: string; line?: string } => {
    for (const l of (new Error().stack ?? "").split("\n").slice(2)) {
      const m = /\(?((?:\/|[A-Za-z]:)[^():]+):(\d+)(?::\d+)?\)?$/.exec(l.trim()); // (a module's top level: no column)
      if (!m) continue;
      if (m[1] === appFile) return { file: "app.js", line: appLines[Number(m[2]) - 1] };
      const rel = m[1]!.startsWith(ROOT + "/") ? m[1]!.slice(ROOT.length + 1) : "";
      if (rel.startsWith("web/") && !/^web\/core\/(bridge|entries|lifecycle|page-head|commands)\.ts$/.test(rel)) return { file: rel };
    }
    return { file: "?" };
  };
  const whoOf = new Map<unknown, string>(), sseOf = new Map<unknown, { event: string; stream: string; who: string }>(), overlayRegs: { name: string; closeOn: Record<string, number> }[] = [];
  const called: string[] = [];
  const on = App.on, onSse = App.onSse, overlay = App.overlay;
  App.on = (name: string, fn: Function, order?: number) => {
    called.push(name);
    const c = caller();
    // (app.js: the line's text between `App.on("<name>", ` and `, <order>);`)
    whoOf.set(fn, c.line ? c.line.slice(c.line.indexOf(", ") + 2, c.line.lastIndexOf(`, ${order});`)) : c.file);
    return on(name, fn, order);
  };
  App.onSse = (event: string, fn: Function, opts: { stream: string; order: number }) => {
    const c = caller();
    sseOf.set(fn, { event, stream: opts.stream, who: c.line ? c.line.slice(c.line.indexOf(", ") + 2, c.line.lastIndexOf(", { stream:")) : c.file });
    return onSse(event, fn, opts);
  };
  App.overlay = (name: string, o: { close: () => void; closeOn: Record<string, number> }) => {
    overlayRegs.push({ name, closeOn: { ...o.closeOn } });
    return overlay(name, o);
  };

  let error: string | null = null;
  try {
    require(appFile);
    // the bundle's feature folders (Bun's runtime plugins take a virtual module by b.module, not a bare onResolve)
    let load: ((a: { path: string; namespace: string }) => { contents: string; loader: string }) | undefined;
    webPlugin(ROOT).setup({ onResolve() {}, onLoad(_o: unknown, f: typeof load) { load = f; } } as any);
    Bun.plugin({ name: "piayn-features", setup(b) { b.module("virtual:features", () => load!({ path: "features", namespace: "piayn-virtual" }) as any); } });
    const spec = "virtual:features";
    await import(spec);
  } catch (e) {
    error = e instanceof Error ? `${e.message}\n${e.stack ?? ""}`.slice(0, 2000) : String(e);
  }
  rmSync(dir, { recursive: true, force: true });

  const hooks: Record<string, Held[]> = {};
  for (const h of declared) hooks[h] = App.handlers(h).map((x: { fn: unknown; order: number }) => ({ order: x.order, who: whoOf.get(x.fn) ?? "?" }));
  const overlays: Record<string, Held[]> = {};
  for (const occ of [...new Set(overlayRegs.flatMap((r) => Object.keys(r.closeOn)))].sort()) {
    overlays[occ] = (App.overlays(occ) as string[]).map((name) => ({ order: overlayRegs.find((r) => r.name === name)!.closeOn[occ]!, who: name }));
  }
  const sse = {} as PageRegistries["sse"];
  for (const stream of ["session", "list"] as const) {
    sse[stream] = head.hub.handlers(stream).map((x: { event: string; fn: unknown; order: number }) => {
      const r = sseOf.get(x.fn);
      return { order: x.order, who: `${x.event} ${r?.who ?? "?"}${r?.stream === "both" ? " (both)" : ""}` };
    });
  }
  const slotsMod = await import("../../web/core/slots.ts"), pipes = await import("../../web/core/pipelines.ts");
  const slots: Record<string, Held[]> = {};
  for (const n of slotsMod.names()) slots[n] = slotsMod.list(n).map((c) => ({ order: c.order, who: c.id ?? (c.Component as { name?: string }).name ?? "?" }));
  const pipelines: Record<string, number[]> = {};
  for (const n of pipes.pipelineNames()) pipelines[n] = pipes.pipeline(n).orders();
  const { pageCommands } = await import("../../web/core/commands.ts");
  const { transcriptViewTypes } = await import("../../web/features/transcript/views.ts");

  // the menus' entries, as a host collects them (a recording builder; a handler that throws on the stand-in: "?")
  const keepFocus: string[] = []; // (entries that keep the focus they place: refocus false)
  const menu = (name: "sessionMenu" | "headMenu", arg: unknown): string[] => {
    const acts: string[] = [];
    for (const h of App.handlers(name) as { fn: (b: unknown, a: unknown) => void }[]) {
      try { h.fn({ item: (o: { act: string; refocus?: boolean }) => { acts.push(o.act); if (o.refocus === false) keepFocus.push(`${name} ${o.act}`); }, sep: () => acts.push("-") }, arg); } catch { acts.push("?"); }
    }
    return acts;
  };
  const session = { id: "1", title: "a session", projectId: "p1", cwd: "/tmp/p", busy: false, archived: false, worktree: null };
  const launcher = (App.handlers("launcher") as { fn: (b: unknown) => void }[]).map((h) => {
    const labels: string[] = [];
    try { h.fn({ add: (i: { label: string }) => labels.push(i.label), act: (label: string) => labels.push(label) }); } catch { labels.push("?"); }
    return { who: whoOf.get(h.fn) ?? "?", labels, src: String(h.fn) }; // (src: the handler as it runs, for the entries a stand-in page has none of)
  });
  const out: PageRegistries = {
    error, declared, called, hooks, overlays, sse, slots, pipelines,
    commands: [...pageCommands().commandNames()].sort(), views: transcriptViewTypes(),
    menus: { sessionMenu: menu("sessionMenu", session), headMenu: menu("headMenu", { id: "p1", name: "p", path: "/tmp/p" }), launcher, keepFocus },
  };
  process.stdout.write(JSON.stringify(out));
  process.exit(0);
}

if (import.meta.main) await main();
