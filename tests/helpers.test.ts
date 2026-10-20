// The shared test helpers (Stage 3.0a, tests/helpers/): cleanEnv, tmpHome, the source readers (the same bytes
// src/static.ts serves), fnBody / between, freePort, and startServer's port retry (a picked port taken before the
// server binds is replaced; a fixed port or PIAYN_TEST_PORT never is); testSandbox and the fake DOM (Stage 3.0b). Run:
//   bun test tests/helpers.test.ts
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { I18N_LOCALES, loadStatic } from "../src/static.ts";
import { cleanEnv, ROOT, TAG, tmpHome } from "./helpers/env.ts";
import { freePort, startServer } from "./helpers/server.ts";
import { appSource, between, cssSource, fnBody, htmlSource, libSource, publicSource } from "./helpers/source.ts";
import { testSandbox } from "./helpers/sandbox.ts";
import { FakeEl, fakeDoc, ser } from "./helpers/fakedom.ts";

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

  test("tmpHome: a realpath under the OS temp dir; TAG: four digits", () => {
    expect(existsSync(tmp)).toBe(true);
    expect(tmp.split("/").pop()!.startsWith("piayn-helpers-")).toBe(true);
    expect(TAG).toMatch(/^\d{4}$/);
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
    for (const name of ["theme.js", "i18n.js", ...I18N_LOCALES.map((l) => `i18n/${l}.js`)]) expect(await served(name)).toBe(publicSource(name));
    expect(htmlSource()).toContain("{{APP_JS}}");
    expect(page).not.toContain("{{");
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
