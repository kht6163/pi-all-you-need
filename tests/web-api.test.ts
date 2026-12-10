// api()'s answers (Stage 8.8s, D434): web/core/page-head.ts pageApi (the page's: a 401 shows the login) and
// web/core/api.ts's fetch without a page read a successful body through api.ts okBody — a 2xx that is not JSON (or
// cut while read) throws Error + code "bad_json" (err.bad_json, four languages) instead of standing in a {}; an empty
// 204 is null; a JSON body is itself. A failure keeps the server's error / code / params.
// Run: bun run t tests/web-api.test.ts
import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { I18N_LOCALES } from "../src/static.ts";
import { ROOT } from "./helpers/env.ts";
import { webEnv } from "./helpers/web.ts";

const W = await webEnv();
const { pageApi } = await import("../web/core/page-head.ts");
const { api, okBody, setApiBase } = await import("../web/core/api.ts");
const g = globalThis as any;
const realFetch = g.fetch;
const asked: [string, RequestInit | undefined][] = [];
/** fetch answers each path with `f(path)`. */
function serve(f: (path: string) => Response): void {
  asked.length = 0;
  g.fetch = async (p: string, init?: RequestInit) => { asked.push([p, init]); return f(p); };
}
afterEach(() => {
  g.fetch = realFetch;
  setApiBase(async (p) => { throw new Error(`no fake api for ${p} (tests/helpers/web.ts)`); });
});
const cut = (status = 200) => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('{"designs": [')); c.error(new Error("reload")); } }), { status, headers: { "content-type": "application/json" } });
const fail = (p: Promise<unknown>) => p.then((v) => ({ ok: v }), (e: any) => ({ message: String(e.message), code: e.code, params: e.params }));
const tt = (k: string) => g.PiaynI18n.t(k);

describe("Stage 8.8s: the page's api (pageApi)", () => {
  let logins = 0;
  const call = pageApi(() => { logins++; });

  test("a JSON body is itself (same-origin, a JSON content-type, the init's method and body)", async () => {
    serve(() => Response.json({ a: [1] }));
    expect(await call("/api/x", { method: "POST", body: "{}" })).toEqual({ a: [1] });
    const [p, init] = asked[0]!;
    expect([p, init?.credentials, (init?.headers as any)["content-type"], init?.method, init?.body]).toEqual(["/api/x", "same-origin", "application/json", "POST", "{}"]);
  });
  test("a 2xx that is not JSON throws code bad_json: HTML, an empty 200, a body cut while read", async () => {
    for (const r of [() => new Response("<html>proxy</html>", { status: 200 }), () => new Response("", { status: 200 }), () => cut(), () => new Response("nope", { status: 202 })]) {
      serve(r);
      const e = await fail(call("/api/x"));
      expect([e.code, e.message.includes("not JSON")]).toEqual(["bad_json", true]);
    }
    expect(logins).toBe(0);
  });
  test("an empty 204 is null (a 204 with a JSON body is the body)", async () => {
    serve(() => new Response(null, { status: 204 }));
    expect(await call("/api/x", { method: "DELETE" })).toBeNull();
    expect(await okBody(new Response(null, { status: 205 }))).toBeNull();
  });
  test("401: the login shows and Error(\"unauthorized\") with no code (loggedOut), whatever the body", async () => {
    for (const body of ["", "<html>", '{"code":"x"}']) {
      serve(() => new Response(body, { status: 401 }));
      expect(await fail(call("/api/me"))).toEqual({ message: "unauthorized", code: undefined, params: undefined });
    }
    expect(logins).toBe(3);
    logins = 0;
  });
  test("a failure keeps the server's error / code / params; one with no JSON body is its status text and no code", async () => {
    serve(() => Response.json({ error: "busy now", code: "session_busy", params: { n: 1 } }, { status: 409 }));
    expect(await fail(call("/api/x"))).toEqual({ message: "busy now", code: "session_busy", params: { n: 1 } });
    serve(() => new Response("<html>bad gateway</html>", { status: 502, statusText: "Bad Gateway" }));
    expect(await fail(call("/api/x"))).toEqual({ message: "Bad Gateway", code: undefined, params: undefined });
    serve(() => new Response("null", { status: 500, statusText: "Internal" }));
    expect((await fail(call("/api/x"))).message).toBe("Internal");
  });
});

describe("Stage 8.8s: api() without a page (web/core/api.ts's fetch)", () => {
  test("JSON, bad_json, 204 -> null, 401 -> unauthorized", async () => {
    setApiBase(null);
    serve((p) => (p === "/j" ? Response.json([1]) : p === "/h" ? new Response("<html>", { status: 200 }) : p === "/n" ? new Response(null, { status: 204 }) : new Response("", { status: 401 })));
    expect(await api("/j")).toEqual([1]);
    expect((await fail(api("/h"))).code).toBe("bad_json");
    expect(await api("/n")).toBeNull();
    expect(await fail(api("/u"))).toEqual({ message: "unauthorized", code: undefined, params: undefined });
  });
});

describe("Stage 8.8s: err.bad_json", () => {
  test("in every dictionary (among the err.* keys web-build puts in the first part), and what requestErrorText says for the code", () => {
    for (const l of I18N_LOCALES) expect([l, /\n {4}"err\.bad_json": "[^"]+",\n/.test(readFileSync(join(ROOT, "public", "i18n", `${l}.js`), "utf8"))]).toEqual([l, true]);
    expect(W.lib.requestErrorText("bad_json", "the server's answer (200) was not JSON", undefined)).toBe(tt("err.bad_json"));
    expect(tt("err.bad_json")).not.toBe("err.bad_json");
  });
});
