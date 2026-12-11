// related: whole-tree web/core/
// Settings > LSP as a React settings tab (Stage 3.9p, D176; React since Stage 8.2a, D417): web/features/lsp's pane in
// happy-dom with a fake api, the settings-tab island shape (web/core/settings.tsx: nothing until the tab shows, then
// the lazy pane; loads on each showing) and what still holds it in the page. (The vanilla app.d/lsp.js had no UI tests.)
// Run: bun test tests/web-lsp.test.tsx
import { describe, expect, jest, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { I18N_LOCALES } from "../src/static.ts";
import { ROOT } from "./helpers/env.ts";
import { missingKeys, withLocale } from "./helpers/source.ts";
import { pageDoc } from "./helpers/sheet.ts";
import { mentions, pageFiles } from "./helpers/ast-names.ts";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";

const W = await webEnv();
const { act, render, waitFor } = W;
const { default: LspPane, lspAge, lspFacts } = await import("../web/features/lsp/LspPane.tsx");
const { paneHost } = await import("../web/core/settings.tsx");
const { stores } = await import("../web/core/store.ts");
const { domUnmountAll } = await import("../web/core/dom-root.ts");
const { resetExposed } = await import("../web/core/test-window.ts");
/** (Stage 8.9i: was web/core/bridge.ts resetBridge) the small roots and the exposed names, forgotten. */
const resetBridge = () => { domUnmountAll(); resetExposed(); };

/** selectTab(tab) as app.js's bridgeTab writes it (also catchUp's, the same tab again). */
const showTab = (tab: string) => act(() => { stores().ui.setState((u) => ({ page: "settings", settingsTab: tab, tabShown: u.tabShown + 1 })); });
const closeSettings = () => act(() => { stores().ui.setState({ page: "chat" }); });
/** The page's vanilla side the pane borrows: the projects and notice() (app.d/bridge.js legacy). */
function vanilla(projects: unknown[] = []) {
  const notices: [string, string | undefined][] = [];
  setPage({ projects: () => projects, notice: (m: any, k?: string) => notices.push([typeof m === "function" ? m() : m, k]) });
  return notices;
}
function pane() {
  const section = document.createElement("section");
  section.id = "st-lsp";
  document.body.append(section);
  return render(<LspPane />, { container: section });
}
const cards = () => [...document.querySelectorAll("#slsp-list .slsp-card")] as HTMLElement[];
const list = () => document.getElementById("slsp-list")!;
const off = () => document.getElementById("slsp-off")!;
const RUNNING = {
  key: "p1:ts", server: "typescript-language-server", version: "tsls 4.3.3", state: "running", projectId: "p1", memoryMB: 120,
  startedAt: Date.now() - 125_000, restarts: 2, openDocs: 3, pid: 4242, typescript: "project",
  folders: ["/home/u/proj", "/home/u/proj/.piayn/worktrees/7"], lastError: "boom <b>x</b>", stderr: "line 1\nline 2",
};
const STOPPED = { key: "p2:py", server: "basedpyright", state: "stopped", projectId: "gone", projectName: "Old one" };

describe("Stage 8.2a: Settings > LSP (React)", () => {
  test("lspAge: seconds, minutes, hours to a tenth; lspFacts: the facts in order, empty ones left out", () => withLocale("en", () => {
    const t = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);
    expect([lspAge(-5, t), lspAge(59_400, t), lspAge(90_000, t), lspAge(5_400_000, t)]).toEqual([t("lsp.ageS", { n: 0 }), t("lsp.ageS", { n: 59 }), t("lsp.ageM", { n: 2 }), t("lsp.ageH", { n: 1.5 })]);
    const now = RUNNING.startedAt + 125_000;
    expect(lspFacts(RUNNING, t, now)).toEqual([["lsp.memory", "120 MB"], ["lsp.uptime", t("lsp.ageM", { n: 2 })], ["lsp.restarts", "2"], ["lsp.openDocs", "3"], ["lsp.pid", "4242"], ["lsp.typescript", t("lsp.ts.project")]]);
    expect(lspFacts({ ...RUNNING, memoryMB: undefined, startedAt: 0, restarts: 0, pid: undefined, typescript: "" }, t, now)).toEqual([["lsp.memory", "—"], ["lsp.openDocs", "3"]]);
    expect(lspFacts(STOPPED as any, t, now)).toEqual([]);
  }));

  test("the lede, the hidden banner and the empty list; nothing fetched until the tab shows, nor while another shows", async () => {
    vanilla();
    W.fakeApi({ "/api/lsp": { enabled: true, servers: [] } });
    pane();
    const col = document.querySelector("#st-lsp > .pv-col")!;
    expect([...col.children].map((n) => `${n.tagName}${n.id ? `#${n.id}` : ""}.${n.className}`)).toEqual(["P.pv-lede", "P#slsp-off.pv-banner", "DIV#slsp-list.slsp-list"]);
    expect(col.firstElementChild!.textContent).toBe(W.I18N.t("settings.lsp.lede"));
    expect([off().hidden, off().textContent, list().children.length]).toEqual([true, W.I18N.t("lsp.off"), 0]);
    showTab("mcp");
    await act(async () => {});
    expect(W.calls).toEqual([]);
    showTab("lsp");
    await waitFor(() => expect(list().textContent).toBe(W.I18N.t("lsp.empty")));
    expect(list().firstElementChild!.className).toBe("slsp-empty");
    expect(W.calls).toEqual(["/api/lsp"]);
  });

  test("a card per server: head, facts, folders (the project's own as ./), error, folded stderr, Restart / Stop; text only", async () => {
    vanilla([{ id: "p1", path: "/home/u/proj", name: "Proj" }]);
    W.fakeApi({ "/api/lsp": { enabled: true, servers: [RUNNING, STOPPED] } });
    pane();
    showTab("lsp");
    await waitFor(() => expect(cards().length).toBe(2));
    const [a, b] = cards();
    expect([a!.dataset.key, a!.dataset.state, b!.dataset.key, b!.dataset.state]).toEqual(["p1:ts", "running", "p2:py", "stopped"]);
    const head = (c: Element) => [...c.querySelector(".slsp-head")!.children].map((n) => `${n.className}:${n.textContent}`);
    expect(head(a!)).toEqual([`slsp-server:tsls 4.3.3`, `slsp-state:${W.I18N.t("lsp.state.running")}`, "slsp-project:Proj"]);
    expect(head(b!)).toEqual([`slsp-server:basedpyright`, `slsp-state:${W.I18N.t("lsp.state.stopped")}`, "slsp-project:Old one"]);
    expect([...a!.querySelectorAll(".slsp-fact")].map((f) => [...f.children].map((n) => n.className).join("+"))).toEqual(Array(6).fill("slsp-k+slsp-v"));
    expect(a!.querySelector(".slsp-fact .slsp-v")!.textContent).toBe("120 MB");
    expect([...a!.querySelectorAll("ul.slsp-folders > li.slsp-folder")].map((n) => n.textContent)).toEqual(["/home/u/proj", "./.piayn/worktrees/7"]);
    expect(a!.querySelector("p.slsp-error")!.textContent).toBe("boom <b>x</b>");
    expect(a!.querySelector(".slsp-error b")).toBeNull();
    expect([a!.querySelector("details.slsp-stderr > summary")!.textContent, a!.querySelector("details.slsp-stderr > pre.slsp-pre")!.textContent]).toEqual([W.I18N.t("lsp.stderr"), "line 1\nline 2"]);
    expect([b!.querySelector(".slsp-error"), b!.querySelector(".slsp-stderr"), b!.querySelectorAll(".slsp-folder").length]).toEqual([null, null, 0]);
    const btns = (c: Element) => [...c.querySelectorAll(".slsp-acts > button.btn")].map((n) => `${(n as HTMLButtonElement).type}:${n.textContent}:${(n as HTMLButtonElement).disabled}`);
    expect(btns(a!)).toEqual([`button:${W.I18N.t("lsp.restart")}:false`, `button:${W.I18N.t("lsp.stop")}:false`]);
    expect(btns(b!)).toEqual([`button:${W.I18N.t("lsp.restart")}:false`, `button:${W.I18N.t("lsp.stop")}:true`]); // nothing to stop
  });

  test("(Stage 11.8a, FX4 found 2) the last error in the page's words: its code's text, the program's words after a dash; an unknown code or none: the server's sentence", async () => {
    vanilla();
    const crashed = { ...STOPPED, key: "p3:py", state: "failed", lastError: "exited with code 3: panic: boom", error: { code: "lsp_exited", params: { code: 3, detail: "panic: boom" } } };
    const missing = { ...STOPPED, key: "p4:rs", state: "unavailable", lastError: "rust-analyzer was not found where the project is", error: { code: "lsp_not_found", params: { command: "rust-analyzer" } } };
    const newer = { ...STOPPED, key: "p5:go", state: "failed", lastError: "a newer server's words", error: { code: "lsp_from_later", params: {} } };
    W.fakeApi({ "/api/lsp": { enabled: true, servers: [crashed, missing, newer, RUNNING] } });
    pane();
    showTab("lsp");
    await waitFor(() => expect(cards().length).toBe(4));
    expect(cards().map((c) => c.querySelector("p.slsp-error")!.textContent)).toEqual([
      `${W.I18N.t("lsp.err.exited", { code: 3 })} — panic: boom`, W.I18N.t("lsp.err.notFound", { command: "rust-analyzer" }), "a newer server's words", "boom <b>x</b>"]);
  });

  test("the switch off: the banner; a failed load: the failure line (the list shown before goes)", async () => {
    vanilla();
    let answer: unknown = { enabled: false, servers: [] };
    W.fakeApi({ "/api/lsp": () => answer });
    pane();
    showTab("lsp");
    await waitFor(() => expect(off().hidden).toBe(false));
    answer = new Error("HTTP 500");
    showTab("lsp"); // (catchUp: the same tab shown again loads again)
    await waitFor(() => expect(list().textContent).toBe(W.I18N.t("lsp.loadFailed")));
    expect([list().firstElementChild!.className, off().hidden]).toEqual(["pv-banner", true]);
    expect(W.calls).toEqual(["/api/lsp", "/api/lsp"]);
  });

  test("reloaded every 3 s while the tab shows; stops when settings closes or another tab shows", async () => {
    vanilla();
    W.fakeApi({ "/api/lsp": { enabled: true, servers: [] } });
    jest.useFakeTimers();
    try {
      pane();
      showTab("lsp");
      await act(async () => {});
      expect(W.calls.length).toBe(1);
      for (const n of [2, 3]) {
        await act(async () => { jest.advanceTimersByTime(3000); });
        expect(W.calls.length).toBe(n);
      }
      closeSettings();
      await act(async () => { jest.advanceTimersByTime(9000); });
      expect(W.calls.length).toBe(3);
      showTab("lsp");
      await act(async () => {});
      showTab("models");
      await act(async () => { jest.advanceTimersByTime(9000); });
      expect(W.calls.length).toBe(4);
    } finally { jest.useRealTimers(); }
  });

  test("Restart / Stop: POST {action, key}, the card's buttons disabled meanwhile, then a reload; a failure says so", async () => {
    const notices = vanilla();
    let post: (v: unknown) => void = () => {};
    const posts: unknown[] = [];
    const { setApi } = await import("../web/core/api.ts");
    setApi(async (path, init) => {
      W.calls.push(`${init?.method ?? "GET"} ${path}`);
      if (init?.method === "POST") { posts.push(JSON.parse(String(init.body))); return new Promise((r) => { post = r; }); }
      return { enabled: true, servers: [RUNNING] };
    });
    pane();
    showTab("lsp");
    await waitFor(() => expect(cards().length).toBe(1));
    const btn = (i: number) => cards()[0]!.querySelectorAll(".slsp-acts > button")[i] as HTMLButtonElement;
    act(() => btn(0).click());
    await waitFor(() => expect(btn(0).disabled && btn(1).disabled).toBe(true));
    act(() => btn(1).click()); // (one at a time)
    expect(posts).toEqual([{ action: "restart", key: "p1:ts" }]);
    await act(async () => { post({ ok: true }); });
    await waitFor(() => expect(btn(0).disabled).toBe(false));
    expect(W.calls).toEqual(["GET /api/lsp", "POST /api/lsp", "GET /api/lsp"]);
    setApi(async (_path, init) => {
      if (init?.method === "POST") throw Object.assign(new Error("nope"), { code: "lsp_unknown" });
      return { enabled: true, servers: [RUNNING] };
    });
    act(() => btn(1).click());
    await waitFor(() => expect(notices.length).toBe(1));
    expect(notices[0]).toEqual([W.lib.requestErrorText("lsp_unknown", "nope"), "error"]);
    setApi(async (_path, init) => { if (init?.method === "POST") throw new Error("HTTP 500"); return { enabled: true, servers: [RUNNING] }; });
    act(() => btn(0).click());
    await waitFor(() => expect(notices.length).toBe(2));
    expect(notices[1]).toEqual([W.I18N.t("lsp.actFailed"), "error"]);
  });

  test("a language switch redraws the texts (no relocalize handler)", async () => {
    vanilla();
    const prev = W.I18N.locale();
    try {
      act(() => { W.I18N.setLocale("en", { persist: false }); });
      W.fakeApi({ "/api/lsp": { enabled: true, servers: [STOPPED] } });
      pane();
      showTab("lsp");
      await waitFor(() => expect(cards().length).toBe(1));
      expect(cards()[0]!.querySelector(".slsp-state")!.textContent).toBe(W.I18N.t("lsp.state.stopped"));
      act(() => { W.I18N.setLocale("ko", { persist: false }); });
      expect(cards()[0]!.querySelector(".slsp-state")!.textContent).toBe(withLocale("ko", () => W.I18N.t("lsp.state.stopped")));
      expect(document.querySelector("#st-lsp .pv-lede")!.textContent).toBe(withLocale("ko", () => W.I18N.t("settings.lsp.lede")));
      expect(W.calls).toEqual(["/api/lsp"]);
    } finally { act(() => { W.I18N.setLocale(prev, { persist: false }); }); }
  });

  test("the settings-tab island (D417): nothing and no chunk until its tab first shows, then the pane stays", async () => {
    let loads = 0;
    const Host = paneHost("sample", async () => { loads++; return { default: () => <p id="sample-pane">pane</p> }; });
    const { container } = render(<Host />);
    showTab("models");
    await act(async () => {});
    expect([container.innerHTML, loads]).toEqual(["", 0]);
    showTab("sample");
    await waitFor(() => expect(document.getElementById("sample-pane")).not.toBeNull());
    closeSettings();
    showTab("models");
    await act(async () => {});
    expect([document.getElementById("sample-pane") !== null, loads]).toEqual([true, 1]); // kept (its state too), fetched once
  });

  test("the feature registers its pane (Stage 8.7g: the settings dialog draws it in #st-lsp)", async () => {
    resetBridge();
    vanilla();
    W.fakeApi({ "/api/lsp": { enabled: true, servers: [] } });
    const section = document.createElement("section");
    section.id = "st-lsp";
    document.body.append(section);
    try {
      await act(async () => { await import("../web/features/lsp/index.ts"); });
      await W.mountPane("lsp");
      expect(section.innerHTML).toBe("");
      showTab("lsp");
      await waitFor(() => expect(section.querySelector("#slsp-list")?.textContent).toBe(W.I18N.t("lsp.empty")));
      const { paneOf } = await import("../web/core/settings.tsx");
      expect(typeof paneOf("lsp")).toBe("object"); // (lazy)
    } finally { act(() => resetBridge()); section.remove(); setPage(null); }
  });

  test("the page: index.html keeps an empty panel; no vanilla fragment; app.js lends projects and notice; texts", () => {
    expect(pageDoc().getElementById("st-lsp")).toBeNull(); // (Stage 11.7e, D585: the markup parsed) // (Stage 8.7g, D426: the settings dialog draws the tab's section)
    expect(existsSync(join(ROOT, "public", "app.d", "lsp.js"))).toBe(false);
    for (const gone of ["slsp-", "loadLsp", "settingsPane"]) expect([gone, mentions(pageFiles(), gone)]).toEqual([gone, false]); // (Stage 8.9c: the page's names, parsed)
    // (what the page lends the pane - api, backStack, on, projects, notice: tests/web-page-app.test.ts "the lent object …", run)
    const keys = ["settings.lsp", "settings.lsp.lede", "lsp.off", "lsp.empty", "lsp.loadFailed", "lsp.actFailed", "lsp.restart", "lsp.stop", "lsp.stderr", "lsp.memory", "lsp.uptime", "lsp.restarts", "lsp.openDocs", "lsp.pid", "lsp.typescript", "lsp.ageS", "lsp.ageM", "lsp.ageH"];
    expect(missingKeys(keys)).toEqual([]);
    for (const loc of I18N_LOCALES) withLocale(loc, () => { for (const k of keys) expect([loc, k, W.I18N.t(k, { n: 1 }) !== k]).toEqual([loc, k, true]); });
  });
});
