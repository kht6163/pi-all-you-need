// The shared test helpers (Stage 3.0a, tests/helpers/): cleanEnv, tmpHome, the source readers (the same bytes
// src/static.ts serves), fnBody / between, freePort, and startServer's port retry (a picked port taken before the
// server binds is replaced; a fixed port or PIAYN_TEST_PORT never is); testSandbox and the fake DOM (Stage 3.0b);
// spawnServe's port retry and the parallel run's setup (Stage 3.0c: package.json "test", tests/timings.json, no test
// file picking its own server port); loadLib and the fragment-aware readers (Stage 3.0h: no test file runs or reads
// public/lib.js / app.js / app.css by its own path, which would leave the fragments out); missingFrom (Stage 3.0k: the
// ordered-subsequence check for append-only lists); the HTTP client, waitReply / runTools and piaynCli (Stage 3.0q).
// Run:
//   bun test tests/helpers.test.ts
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadStatic, STATIC_ASSETS } from "../src/static.ts";
import { cleanEnv, ROOT, TAG, tmpHome } from "./helpers/env.ts";
import { freePort, piaynCli, spawnServe, startServer } from "./helpers/server.ts";
import { client, waitReply } from "./helpers/http.ts";
import { appSource, between, commandRegs, commandRunner, cssSource, fnBody, htmlSource, libSource, loadLib, missingFrom, publicSource } from "./helpers/source.ts";
import { testSandbox } from "./helpers/sandbox.ts";
import { FakeEl, fakeDoc, ser } from "./helpers/fakedom.ts";
import { findChrome, snapWrapped } from "./helpers/browser.ts";

cleanEnv();

const tmp = tmpHome("piayn-helpers-");
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });

describe("env", () => {
  test("cleanEnv: PIAYN_* and ambient credentials go; PIAYN_TEST_NET / PIAYN_TEST_PORT / PIAYN_BWRAP and CLIPROXYAPI_* stay", () => {
    const set = { PIAYN_STUB: "1", PIAYN_HOME: "/x", ANTHROPIC_API_KEY: "k", AWS_REGION: "r", GH_TOKEN: "t", PIAYN_TEST_NET: "1", PIAYN_BWRAP: "/b", CLIPROXYAPI_API_KEY: "c", PATHLIKE_VALUE: "v" };
    const before = { ...process.env };
    try {
      Object.assign(process.env, set);
      cleanEnv();
      expect(Object.keys(set).filter((k) => k in process.env).sort()).toEqual(["CLIPROXYAPI_API_KEY", "PATHLIKE_VALUE", "PIAYN_BWRAP", "PIAYN_TEST_NET"]);
    } finally {
      for (const k of Object.keys(set)) delete process.env[k];
      for (const [k, v] of Object.entries(before)) if (k in set) process.env[k] = v;
    }
  });

  test("tmpHome: a realpath under the OS temp dir; TAG: digits, this process's pid then six random digits", () => {
    expect(existsSync(tmp)).toBe(true);
    expect(tmp.split("/").pop()!.startsWith("piayn-helpers-")).toBe(true);
    expect(TAG).toMatch(/^\d{7,13}$/);
    expect(TAG.slice(0, -6)).toBe(String(process.pid));
    expect(existsSync(join(ROOT, "bin", "piayn.ts"))).toBe(true);
  });
});

describe("source", () => {
  test("the readers return the bytes the server serves (index.html: the template before its placeholders)", async () => {
    const serve = loadStatic(join(ROOT, "public"));
    const page = await serve(new Request("http://x/"), "/")!.text();
    const served = async (name: string) => {
      const dot = name.lastIndexOf(".");
      const re = new RegExp(`/assets/${name.slice(0, dot).replace(/[.]/g, "\\.")}\\.[0-9a-f]{12}\\${name.slice(dot)}`);
      const url = re.exec(page)?.[0];
      expect([name, !!url]).toEqual([name, true]);
      return await serve(new Request(`http://x${url}`), url!)!.text();
    };
    expect(await served("app.js")).toBe(appSource());
    expect(await served("lib.js")).toBe(libSource());
    expect(await served("app.css")).toBe(cssSource());
    for (const name of STATIC_ASSETS) expect([name, await served(name)]).toEqual([name, publicSource(name)]); // every hashed asset (src/static.ts)
    expect(htmlSource()).toContain("{{APP_JS}}");
    expect(page).not.toContain("{{");
  });

  test("no test file requires public/lib.js or reads app.js / lib.js / app.css by path (loadLib / appSource / libSource / cssSource add the fragments)", () => {
    // a path string ending in public/app.js (also "../public/app.js") as a call's last argument, or as its first one
    // (readFileSync("public/app.js", "utf8")); not a list of labels (["public/app.js", ...] read through publicSource)
    const byPath = (src: string) => /public\/(?:app\.js|lib\.js|app\.css)["'`]\s*\)/.test(src)
      || /\(\s*["'`][^"'`\n]*public\/(?:app\.js|lib\.js|app\.css)["'`]\s*,/.test(src) || /"public", "(?:app\.js|lib\.js|app\.css)"/.test(src);
    for (const s of ['readFileSync(join(import.meta.dir, "../public/app.js"), "utf8")', 'join(ROOT, "../public/app.css")', "readFileSync('public/lib.js', 'utf8')",
      'readFileSync(join(ROOT, "public/app.js"))', 'join(ROOT, "public", "lib.js")']) expect([s, byPath(s)]).toEqual([s, true]);
    for (const s of ['for (const f of ["public/app.js", "public/lib.js", "public/index.html"]) {', "// served public/app.js (src/static.ts)", 'publicSource("app.js")'])
      expect([s, byPath(s)]).toEqual([s, false]);
    const bad: string[] = [];
    for (const f of readdirSync(join(ROOT, "tests")).filter((f) => f.endsWith(".ts") && f !== "helpers.test.ts")) {
      const src = readFileSync(join(ROOT, "tests", f), "utf8");
      if (/require\([^)]*public\/lib\.js/.test(src)) bad.push(`${f}: require lib.js`);
      if (byPath(src)) bad.push(`${f}: reads a file by path`);
    }
    expect(bad).toEqual([]);
    expect(loadLib()).toBe((globalThis as any).PiaynLib);
    expect(loadLib()).toBe(loadLib()); // once per file
  });

  test("fnBody: a function (also async) up to its closing brace at column 0; a missing function or brace throws", () => {
    const src = 'x();\nfunction a(p) {\n  if (p) {\n  }\n  return 1;\n}\nasync function b() {\n  await c();\n}\nfunction $d() {\n}\n';
    expect(fnBody(src, "a")).toBe("function a(p) {\n  if (p) {\n  }\n  return 1;");
    expect(fnBody(src, "b")).toBe("async function b() {\n  await c();");
    expect(fnBody(src, "$d")).toBe("function $d() {");
    expect(() => fnBody(src, "missing")).toThrow("no function missing(");
    expect(() => fnBody("function e() {\n  f();\n}", "e")).toThrow("no closing brace"); // no "\n}\n" after it
    expect(() => fnBody("x = {\n  inner: function g() {\n  },\n};\n", "g")).toThrow("no closing brace"); // indented
    expect(fnBody(appSource(), "relocalize")).toStartWith("function relocalize(");
  });

  test("between: from the first start to the next end (default the closing brace at column 0); a missing start or end throws", () => {
    const src = "a\nconst X = {\n  k: 1,\n};\nfunction f() {\n}\n";
    expect(between(src, "const X", "\n};\n")).toBe("const X = {\n  k: 1,");
    expect(between(src, "function f")).toBe("function f() {");
    expect(() => between(src, "nope")).toThrow("not in the source");
    expect(() => between(src, "const X", "\n];\n")).toThrow('no "\\n];\\n" after "const X"');
    expect(() => between("a\nfunction h() {\n}", "function h")).toThrow("no "); // the last brace without a newline
  });

  test("missingFrom: the wanted entries not found in order (an ordered subsequence: extras anywhere pass, a reorder or a removal fails)", () => {
    expect(missingFrom(["a", "x", "b", "c", "y"], ["a", "b", "c"])).toEqual([]);
    expect(missingFrom(["a", "b"], [])).toEqual([]);
    expect(missingFrom(["a", "c", "b"], ["a", "b", "c"])).toEqual(["c"]); // c only before b
    expect(missingFrom(["a", "c"], ["a", "b", "c"])).toEqual(["b", "c"]); // the rest from the first miss
    expect(missingFrom([[1, "a"], [2, "b"]], [[2, "b"]], (x, y) => x[0] === y[0] && x[1] === y[1])).toEqual([]);
  });
  test("commandRunner (Stage 3.2b): one line when it closes there, else up to the next line starting with });", () => {
    const src = [
      'App.command("sample", (arg, sid) => f(sid)); // a note',
      'App.command("sample-open", async (arg, sid) => { await f(); // a note',
      '  g(sid);',
      '});',
      'App.command("sample-str", () => notice("{ not a brace"));',
      'App.command("sample-last", () => {',
      '  h();',
      '});',
    ].join("\n"); // (no newline at the end)
    expect(commandRegs(src).map((r) => r.name)).toEqual(["sample", "sample-open", "sample-str", "sample-last"]);
    expect(commandRunner(src, "sample")).toBe('App.command("sample", (arg, sid) => f(sid)); // a note');
    expect(commandRunner(src, "sample-open")).toBe('App.command("sample-open", async (arg, sid) => { await f(); // a note\n  g(sid);\n});');
    expect(commandRunner(src, "sample-str")).toBe('App.command("sample-str", () => notice("{ not a brace"));');
    expect(commandRunner(src, "sample-last")).toBe('App.command("sample-last", () => {\n  h();\n});');
    expect(commandRunner('x();\nApp.command("sample", () => 1);', "sample")).toBe('App.command("sample", () => 1);'); // last line, no "\n"
    expect(() => commandRunner(src, "nothing")).toThrow("no App.command nothing");
    expect(() => commandRunner('App.command("sample", () => {\n  h();', "sample")).toThrow("no closing");
  });
});

describe("server", () => {
  test("freePort: a loopback port nothing listens on", () => {
    const p = freePort();
    expect(p).toBeGreaterThan(0);
    const l = Bun.listen({ hostname: "127.0.0.1", port: p, socket: { data() {} } });
    l.stop(true);
  });

  test("startServer: a picked port that is taken is replaced (exit 4, a new port); a fixed one or PIAYN_TEST_PORT is not", async () => {
    // the caller's PIAYN_TEST_PORT (cleanEnv keeps it; one process runs every test file) is set aside and restored
    const prevPort = process.env.PIAYN_TEST_PORT;
    delete process.env.PIAYN_TEST_PORT;
    const busy = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
    try {
      let picks = 0;
      const s = await startServer({ home: join(tmp, "retry"), env: { HOME: testHome }, pickPort: () => (++picks === 1 ? busy.port : freePort()) });
      try {
        expect(picks).toBe(2);
        expect(s.port).not.toBe(busy.port);
        expect(s.base).toBe(`http://127.0.0.1:${s.port}`);
        expect((await fetch(`${s.base}/api/version`)).status).toBe(200);
        expect(s.log()).toContain("piayn listening");
      } finally { await s.stop(); }
      await expect(startServer({ home: join(tmp, "fixed"), env: { HOME: testHome }, port: busy.port })).rejects.toThrow("(exit 4)");
      process.env.PIAYN_TEST_PORT = String(busy.port);
      try {
        await expect(startServer({ home: join(tmp, "pinned"), env: { HOME: testHome }, pickPort: () => busy.port })).rejects.toThrow("already in use");
      } finally { delete process.env.PIAYN_TEST_PORT; }
    } finally {
      busy.stop(true);
      if (prevPort === undefined) delete process.env.PIAYN_TEST_PORT; else process.env.PIAYN_TEST_PORT = prevPort;
    }
  }, 60000);
});

describe("parallel runs (Stage 3.0c)", () => {
  test("spawnServe: a picked port that is taken is replaced; a fixed one is not (the process exits 4)", async () => {
    const prevPort = process.env.PIAYN_TEST_PORT; // set aside, as above
    delete process.env.PIAYN_TEST_PORT;
    const busy = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
    try {
      let picks = 0;
      const s = await spawnServe({ home: join(tmp, "sp-retry"), env: { HOME: testHome }, pickPort: () => (++picks === 1 ? busy.port : freePort()) });
      try {
        expect(picks).toBe(2);
        expect(s.port).not.toBe(busy.port);
        expect(s.base).toBe(`http://127.0.0.1:${s.port}`);
        expect(s.out()).toContain("piayn listening");
        expect((await fetch(`${s.base}/api/version`)).status).toBe(200);
      } finally { s.p.kill("SIGTERM"); await s.p.exited; }
      const fixed = await spawnServe({ home: join(tmp, "sp-fixed"), env: { HOME: testHome }, port: busy.port });
      expect(await fixed.p.exited).toBe(4);
      expect(fixed.out()).toContain("already in use"); // stderr is in out() too
    } finally {
      busy.stop(true);
      if (prevPort === undefined) delete process.env.PIAYN_TEST_PORT; else process.env.PIAYN_TEST_PORT = prevPort;
    }
  }, 60000);

  test("no test file picks a server port itself or keeps its own server starter (startServer / spawnServe retry)", () => {
    const files = readdirSync(join(ROOT, "tests")).filter((f) => f.endsWith(".test.ts") && f !== "helpers.test.ts");
    const bad: string[] = [];
    for (const f of files) {
      const src = readFileSync(join(ROOT, "tests", f), "utf8");
      if (/\bfreePort\b/.test(src)) bad.push(`${f}: freePort`);
      if (/function (startServer|spawnServe|freePort|pickFreePort)\b/.test(src)) bad.push(`${f}: own server helper`);
    }
    expect(bad).toEqual([]);
  });

  test("package.json test: the bun that ran it, --parallel with tests/timings.json and no pinned port, then the *.serial.test.ts files on their own", () => {
    const script: string = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).scripts.test;
    const [par, ser] = script.split(" && ");
    // npm_execpath: `bun run` sets it to its own binary; a bare `bun` would be the first one on PATH (~/.bun/bin/bun in
    // a shell with $BUN_INSTALL/bin first), whose execPath the bwrap sandbox (only /usr mounted) cannot run.
    // PIAYN_TEST_PORT= : a pinned port (qa.sh) shared by every worker would turn off the port retry and collide.
    expect(par).toMatch(/^PIAYN_TEST_PORT= \$\{npm_execpath:-bun\} test --parallel=\$\{PIAYN_TEST_JOBS:-\d+\} /);
    expect(par).toContain("--timings=tests/timings.json");
    expect(par).not.toContain("--update-timings"); // the committed file is not rewritten by every run
    expect(par).toContain("--path-ignore-patterns='**/*.serial.test.ts'");
    expect(ser).toBe("${npm_execpath:-bun} test .serial.test.ts");
    const serial = readdirSync(join(ROOT, "tests")).filter((f) => f.endsWith(".serial.test.ts"));
    expect(serial.length).toBeGreaterThan(0);
    const t = JSON.parse(readFileSync(join(ROOT, "tests", "timings.json"), "utf8"));
    expect(t.version).toBe(1);
    for (const [f, ms] of Object.entries(t.files)) expect([f, f.startsWith("tests/") && f.endsWith(".test.ts"), typeof ms === "number" && ms >= 0]).toEqual([f, true, true]);
  });
});

describe("sandbox and fake DOM (Stage 3.0b)", () => {
  test("testSandbox: one sandbox per root (own home, workspace and fs helper); the home's marker stays outside", async () => {
    const a = await testSandbox(join(tmp, "sb-a"));
    const b = await testSandbox(join(tmp, "sb-b"));
    expect([a.home, a.ws, a.helperJs]).toEqual([join(tmp, "sb-a", "sbhome"), join(tmp, "sb-a", "sbhome", "workspace"), join(tmp, "sb-a", "sbhome", "data", "run", "fs-helper.js")]);
    expect(b.ws).not.toBe(a.ws);
    expect(readFileSync(join(a.home, "models.json"), "utf8")).toBe('{"secret":"in-home"}');
    writeFileSync(join(a.ws, "only-a.txt"), "a");
    expect(a.sandbox("pwd; cat only-a.txt").out).toBe(`${a.ws}\na`);
    const outside = a.sandbox("cat ../models.json");
    expect([outside.code === 0, outside.out.includes("in-home")]).toEqual([false, false]);
    expect(b.sandbox("cat only-a.txt").code).not.toBe(0); // b's workspace is its own
    expect(existsSync(a.sh) && existsSync(b.sh)).toBe(true);
  }, 30000);

  test("fake DOM: elements, text escaped by ser, attributes and class in order", () => {
    const el = fakeDoc.createElement("div") as FakeEl;
    el.setAttribute("title", "t");
    el.className = "c";
    el.append("a<b", fakeDoc.createElement("span"));
    expect(el.nodeName).toBe("DIV");
    expect(ser(el)).toBe('<div title="t" class="c">a&lt;b<span></span></div>');
    expect(el.textContent).toBe("a<b");
  });
});

describe("browser (Stage 3.0g)", () => {
  test("findChrome: $CHROME_BIN when it exists, null when it does not (tests/e2e.test.ts then skips)", () => {
    const before = process.env.CHROME_BIN;
    const fake = join(tmp, "fake-chrome");
    writeFileSync(fake, "");
    try {
      process.env.CHROME_BIN = fake;
      expect(findChrome()).toBe(fake);
      process.env.CHROME_BIN = join(tmp, "no-such-chrome");
      expect(findChrome()).toBeNull();
    } finally {
      if (before === undefined) delete process.env.CHROME_BIN; else process.env.CHROME_BIN = before;
    }
  });

  test("snapWrapped: a snap Chromium is not picked from PATH (its private /tmp hides the profile)", () => {
    const dir = join(tmp, "snapcheck");
    mkdirSync(dir);
    const w = (name: string, body: string) => { writeFileSync(join(dir, name), body); return join(dir, name); };
    expect(snapWrapped("/snap/bin/chromium")).toBe(true); // by path, without touching the disk
    const snapBin = w("snap", "");
    symlinkSync(snapBin, join(dir, "chromium-link"));
    expect(snapWrapped(join(dir, "chromium-link"))).toBe(true); // /snap/bin/chromium -> /usr/bin/snap
    expect(snapWrapped(w("chromium-browser", "#!/bin/sh\nexec /snap/bin/chromium \"$@\"\n"))).toBe(true); // Ubuntu's transitional script
    expect(snapWrapped(w("google-chrome", "#!/bin/bash\nexec -a \"$0\" \"$HERE/chrome\" \"$@\"\n"))).toBe(false); // Chrome's own wrapper
    expect(snapWrapped(w("chromium", "\x7fELF..."))).toBe(false);
    expect(snapWrapped(join(dir, "missing"))).toBe(false);
  });
});

describe("HTTP client and CLI (Stage 3.0q)", () => {
  test("client: JSON or {} per body, every body kept, POST with Origin + JSON by default; waitReply gives up after its cap", async () => {
    const seen: string[] = [];
    const srv = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(req) {
      seen.push(`${req.method} ${req.headers.get("origin")} ${req.headers.get("content-type")} ${req.headers.get("x-extra")}`);
      const u = new URL(req.url);
      if (u.pathname === "/text") return new Response("plain", { status: 418 });
      if (u.pathname.endsWith("/state")) return Response.json({ busy: false, items: [{ type: "assistant", text: "not yet" }] });
      return Response.json({ echo: req.method === "POST" ? await req.json() : null });
    } });
    try {
      const base = `http://127.0.0.1:${srv.port}`;
      const c = client(base, { "x-extra": "1" });
      expect(await c.get("/text")).toEqual({ status: 418, j: {} });
      expect(await c.post("/x", { a: 1 })).toEqual({ status: 200, j: { echo: { a: 1 } } });
      expect(seen).toEqual(["GET null null 1", `POST ${base} application/json 1`]);
      expect(c.bodies).toEqual(["plain", '{"echo":{"a":1}}']);
      const t0 = Date.now();
      expect(await waitReply(c, "7", "done", 100).catch((e) => String(e))).toContain("no reply containing done");
      expect(Date.now() - t0).toBeLessThan(2000);
    } finally { srv.stop(true); }
  });

  test("piaynCli: bin/piayn.ts with env over process.env (undefined unsets), cwd, its exit code and output", () => {
    const r = piaynCli(["nope"]);
    expect(r.code).toBe(2);
    expect(r.out).toContain('unknown command "nope"');
    const base = join(tmp, "cli");
    const ambient = join(base, "ambient-home"), fakeHome = join(base, "fake-home"), cwd = join(base, "cwd");
    for (const d of [fakeHome, cwd]) mkdirSync(d, { recursive: true });
    const saved = process.env.PIAYN_HOME;
    process.env.PIAYN_HOME = ambient; // inherited unless the env argument unsets it
    try {
      // HOME from env wins over process.env's; PIAYN_HOME: undefined drops the inherited one, so ~/.piayn is fakeHome's
      const t = piaynCli(["token"], { HOME: fakeHome, PIAYN_HOME: undefined });
      expect(t.code).toBe(0);
      expect(existsSync(join(fakeHome, ".piayn", "data", "auth.json"))).toBe(true);
      expect(existsSync(ambient)).toBe(false);
      // a relative --home resolves against cwd
      expect(piaynCli(["token", "--home", "rel"], { HOME: fakeHome }, cwd).code).toBe(0);
      expect(existsSync(join(cwd, "rel", "data", "auth.json"))).toBe(true);
      expect(existsSync(ambient)).toBe(false);
    } finally {
      if (saved === undefined) delete process.env.PIAYN_HOME; else process.env.PIAYN_HOME = saved;
    }
  });
});
