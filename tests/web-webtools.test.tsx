// The web tools' page parts (Stage 12.4h, D637; web/features/webtools: index.ts's registrations, SearchCard.tsx, the lazy
// SearxngCard.tsx) in happy-dom with a fake api and a fake page: registered at toolCard 55 and extCard 15; a web_search
// call's card lists its results as links (new tab, no opener, no referrer; a non-http URL is no link); SearXNG's card
// only under the web-search switch, its Save asking first for a loopback address (409 web_confirm_local -> the confirm
// dialog -> the same save with allowLocal; declined: nothing more sent), Test's answer and a refusal said in words.
// (Stage 12.4l) The renderer's card (extCard 16) under web-fetch only: none -> Install (progress polled) -> installed,
// an unverified version, a failed isolation check said with its reason, Check again, Remove.
// Server: tests/webtools-search.test.ts, tests/webtools-renderer.test.ts. Run: bun run t tests/web-webtools.test.tsx
import { afterAll, describe, expect, test } from "bun:test";
import { setPage } from "../web/core/page-ref.ts";
import { webEnv } from "./helpers/web.ts";

const W = await webEnv();
const { act, waitFor } = W;
const page = { hooks: [] as [string, number][], fns: new Map<string, (...a: any[]) => any>(), confirms: [] as string[], confirmAnswer: true };
setPage({
  on: (name: string, fn: any, order: number) => { page.hooks.push([name, order]); page.fns.set(`${name}:${order}`, fn); },
  onSse: () => {},
  confirmDanger: async (o: { title: () => string }) => { page.confirms.push(o.title()); return page.confirmAnswer; },
});
afterAll(() => { setPage(null); });
await act(async () => { await import("../web/features/webtools/index.ts"); });
const { setApi } = await import("../web/core/api.ts");
const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);

type Asked = { path: string; body?: any };
function fake(answer: (path: string, body: any) => unknown): Asked[] {
  const asked: Asked[] = [];
  setApi(async (path, init) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    asked.push({ path, ...(body !== undefined ? { body } : {}) });
    const v = answer(path, body);
    if (v instanceof Error) throw v;
    return v;
  });
  return asked;
}
const err = (code: string, params?: Record<string, unknown>) => Object.assign(new Error(code), { code, params });

describe("web tools (page)", () => {
  test("registered at toolCard 55 and extCard 15, 16", () => {
    expect(page.hooks).toEqual([["toolCard", 55], ["extCard", 15], ["extCard", 16]]);
  });

  test("a web_search call's card: the line and the results as safe links", async () => {
    const body = document.createElement("div");
    document.body.append(body);
    const item = { name: "web_search", webtools: { kind: "search", query: "zod union", results: [{ title: "Zod", url: "https://zod.dev/api", snippet: "unions", engines: ["google"], date: "2026-11-30" }, { title: "bad", url: "javascript:alert(1)", snippet: "" }] } };
    await act(async () => { page.fns.get("toolCard:55")!(document.createElement("div"), item, body); });
    await waitFor(() => expect(body.querySelector(".wt-search-line")).not.toBeNull());
    expect(body.querySelector(".wt-search-line")!.textContent).toBe(`${tt("wt.card.search", { query: "zod union" })} · ${tt("wt.card.results", { n: 1 })}`);
    const links = [...body.querySelectorAll("a")];
    expect(links.map((a) => [a.getAttribute("href"), a.getAttribute("target"), a.getAttribute("rel"), a.textContent])).toEqual([["https://zod.dev/api", "_blank", "noopener noreferrer", "Zod"]]);
    expect(body.querySelector(".wt-result-meta")!.textContent).toBe("zod.dev · 2026-11-30");
    // a failed search: said, no list
    await act(async () => { page.fns.get("toolCard:55")!(document.createElement("div"), { name: "web_search", webtools: { kind: "search", query: "x", results: [], error: true } }, body); });
    await waitFor(() => expect(body.querySelector(".wt-search-line")!.textContent).toBe(`${tt("wt.card.search", { query: "x" })} · ${tt("wt.card.searchFailed")}`));
    // (Stage 13.3k) a web_fetch call: the status it has (a record of before too), none when it is not known
    for (const [status, said] of [[200, " · 200"], [undefined, ""]] as const) {
      const webtools = { kind: "fetch", url: "https://zod.dev/api", ...(status ? { status } : {}), type: "text/html", via: "render", chars: 900, offset: 0, length: 900 };
      await act(async () => { page.fns.get("toolCard:55")!(document.createElement("div"), { name: "web_fetch", webtools }, body); });
      await waitFor(() => expect(body.querySelector(".wt-call")?.textContent).toBe(`zod.dev/api${said} · ${tt("wt.card.whole", { total: "900" })} · ${tt("wt.card.via.render")}`));
    }
    // another tool: the host goes
    await act(async () => { page.fns.get("toolCard:55")!(document.createElement("div"), { name: "bash" }, body); });
    expect(body.querySelector(".wt-call-host")).toBeNull();
    body.remove();
  });

  test("SearXNG's card: only under web-search; Save asks for a loopback address first; Test; a refusal in words", async () => {
    const other = document.createElement("div");
    page.fns.get("extCard:15")!({ id: "web-fetch" }, other);
    expect(other.children.length).toBe(0);
    let saved: any = null;
    const asked = fake((path, body) => {
      if (path === "/api/webtools") return saved ? { searxng: saved } : {};
      if (path === "/api/webtools/searxng") {
        if (!body.allowLocal) return err("web_confirm_local", { net: "loopback" });
        saved = { url: "http://127.0.0.1:8899", net: "loopback", savedAt: 1 };
        return { ok: true, searxng: saved };
      }
      if (path === "/api/webtools/searxng/test") return { ok: true, results: 23, unresponsive: ["brave (timeout)"] };
      return undefined;
    });
    const card = document.createElement("div");
    document.body.append(card);
    await act(async () => { page.fns.get("extCard:15")!({ id: "web-search" }, card); });
    await waitFor(() => expect(card.querySelector("#wt-sx-status")?.textContent).toBe(tt("wt.sx.none")));
    const input = card.querySelector<HTMLInputElement>("#wt-sx-url")!;
    await act(async () => { W.fireEvent.change(input, { target: { value: "http://127.0.0.1:8899/" } }); });
    // declined: the save is not sent again
    page.confirmAnswer = false;
    await act(async () => { card.querySelector<HTMLButtonElement>("#wt-sx-save")!.click(); });
    await waitFor(() => expect(page.confirms).toEqual([tt("wt.sx.localTitle")]));
    expect(asked.filter((a) => a.path === "/api/webtools/searxng").map((a) => a.body)).toEqual([{ url: "http://127.0.0.1:8899/" }]);
    // confirmed: sent again with allowLocal
    page.confirmAnswer = true;
    await act(async () => { card.querySelector<HTMLButtonElement>("#wt-sx-save")!.click(); });
    await waitFor(() => expect(card.querySelector("#wt-sx-status")!.textContent).toBe(tt("wt.sx.saved", { net: tt("wt.sx.net.loopback") })));
    expect(asked.filter((a) => a.path === "/api/webtools/searxng").map((a) => a.body).slice(1)).toEqual([{ url: "http://127.0.0.1:8899/" }, { url: "http://127.0.0.1:8899/", allowLocal: true }]);
    await act(async () => { W.fireEvent.change(input, { target: { value: "http://127.0.0.1:8899" } }); });
    await act(async () => { card.querySelector<HTMLButtonElement>("#wt-sx-test")!.click(); });
    await waitFor(() => expect(card.querySelector(".wt-sx-msg")!.textContent).toBe(`${tt("wt.sx.testOk", { n: 23 })} ${tt("wt.sx.unresponsive", { list: "brave (timeout)" })}`));
    fake(() => err("web_searxng_json_off"));
    await act(async () => { card.querySelector<HTMLButtonElement>("#wt-sx-test")!.click(); });
    await waitFor(() => expect(card.querySelector(".wt-sx-msg")!.textContent).toBe(tt("err.web_searxng_json_off")));
    card.remove();
  });

  test("the renderer's card: only under web-fetch; install with its progress; unverified; the canary's failure; check; remove", async () => {
    const other = document.createElement("div");
    page.fns.get("extCard:16")!({ id: "web-search" }, other);
    expect(other.children.length).toBe(0);
    let r: any = { state: "none", pinned: false, pinnedVersion: "0.2.9", canary: "untested" };
    const asked = fake((path) => {
      if (path === "/api/webtools") return { renderer: r };
      if (path === "/api/webtools/renderer/install") { r = { ...r, state: "installing", got: 10 * 1048576, total: 44 * 1048576 }; return { ok: true }; }
      if (path === "/api/webtools/renderer/check") return { canary: "fail", why: "(b) the page reached a loopback target: /css" };
      if (path === "/api/webtools/renderer") { r = { state: "none", pinned: false, pinnedVersion: "0.2.9", canary: "untested" }; return { ok: true }; }
      return undefined;
    });
    const card = document.createElement("div");
    document.body.append(card);
    await act(async () => { page.fns.get("extCard:16")!({ id: "web-fetch" }, card); });
    await waitFor(() => expect(card.querySelector("#wt-rd-status")?.textContent).toBe(tt("wt.rd.none")));
    expect(card.querySelector("#wt-rd-risk")!.textContent).toBe(tt("wt.rd.risk"));
    expect(card.querySelector("#wt-rd-install")!.textContent).toBe(tt("wt.rd.install", { version: "0.2.9" }));
    await act(async () => { card.querySelector<HTMLButtonElement>("#wt-rd-install")!.click(); });
    await waitFor(() => expect(card.querySelector("#wt-rd-status")!.textContent).toBe(tt("wt.rd.installing", { got: "10.0", total: "44.0" })));
    r = { state: "installed", source: "piayn", path: "/h/data/webtools/obscura-0.2.9/linux-x64/obscura", version: "0.2.9", pinned: true, pinnedVersion: "0.2.9", canary: "pass" };
    await waitFor(() => expect(card.querySelector("#wt-rd-canary")!.textContent).toBe(tt("wt.rd.canaryOk")), { timeout: 3000 });
    expect(card.querySelector("#wt-rd-unverified")).toBeNull();
    expect(card.querySelector("#wt-rd-install")).toBeNull();
    await act(async () => { card.querySelector<HTMLButtonElement>("#wt-rd-check")!.click(); });
    await waitFor(() => expect(card.querySelector(".wt-sx-msg")!.textContent).toBe(tt("wt.rd.canaryFailed", { why: "(b) the page reached a loopback target: /css" })));
    await act(async () => { card.querySelector<HTMLButtonElement>("#wt-rd-remove")!.click(); });
    await waitFor(() => expect(card.querySelector("#wt-rd-status")!.textContent).toBe(tt("wt.rd.none")));
    expect(asked.filter((a) => a.path !== "/api/webtools").map((a) => a.path)).toEqual(["/api/webtools/renderer/install", "/api/webtools/renderer/check", "/api/webtools/renderer"]);
    card.remove();
    // the owner's own (unverified) version
    r = { state: "installed", source: "setting", path: "/opt/obscura", setting: "/opt/obscura", version: "0.3.0", pinned: false, canary: "untested" };
    fake(() => ({ renderer: r }));
    const own = document.createElement("div");
    document.body.append(own);
    await act(async () => { page.fns.get("extCard:16")!({ id: "web-fetch" }, own); });
    await waitFor(() => expect(own.querySelector("#wt-rd-unverified")?.textContent).toContain(tt("wt.rd.unverified")));
    expect(own.querySelector<HTMLInputElement>("#wt-rd-path")!.value).toBe("/opt/obscura");
    own.remove();
  });
});
