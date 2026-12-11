// The folder picker as React (Stage 3.0j, 2.5p keys, 3.9f SSH places, 6.5i D354 $PIAYN_HOME; React since Stage 8.5j):
// web/features/picker in happy-dom with a fake api and a fake vanilla page (its overlay registry, back stack, focusBack,
// syncInert, newSession / addFiles / pickerAdded). Replaces tests/ui-projects.test.ts's picker source checks (the keys,
// the type-ahead, the lead line, "Create it", holdsHome, the pending files, Open's order), tests/ui-overlays.test.ts's and
// tests/ui-back.test.ts's picker lines. Chrome: tests/e2e.test.ts (the first project), tests/e2e.d/ssh.ts.
// Run: bun test tests/web-picker.test.tsx
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { pageDoc } from "./helpers/sheet.ts";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";

const W = await webEnv();
const { act, waitFor, fireEvent } = W;
const g = globalThis as any;

const page = {
  overlays: [] as [string, Record<string, number>, () => void][],
  layers: [] as string[],
  log: [] as unknown[][],
  current: "",
};
// (Stage 8.9i) what "add" tells web/features/projects (imported there; was PiaynBridge.provided.projectAdded)
(await import("../web/features/picker/actions.ts")).pickerTells.added = (id: string, p: any) => { page.log.push(["pickerAdded", id, p && p.id]); };
const app = document.createElement("main");
app.id = "app";
const opener = document.createElement("button");
opener.id = "opener";
app.append(opener);
const host = document.createElement("div");
host.id = "picker";
host.className = "picker";
host.hidden = true;
document.body.append(app, host);
setPage({
  overlay: (name: string, o: { close: () => void; closeOn: Record<string, number> }) => page.overlays.push([name, o.closeOn, o.close]),
  closeOverlays: (o: string) => page.log.push(["closeOverlays", o]),
  backStack: {
    open: (key: string) => { page.layers.push(key); },
    close: async (key: string) => { page.log.push(["layer-", key]); page.layers = page.layers.filter((k) => k !== key); },
    has: (key: string) => page.layers.includes(key),
  },
  focusBack: (n: HTMLElement | null) => { page.log.push(["focusBack", n?.id]); if (!n || !n.isConnected) return false; n.focus(); return true; },
  syncInert: () => page.log.push(["syncInert"]),
  newSession: async (pid: string) => { page.log.push(["newSession", pid, page.layers.includes("picker")]); page.current = "s9"; return "s9"; },
  addFiles: (files: File[], pasted: boolean) => page.log.push(["addFiles", files.map((f) => f.name), pasted]),
  currentSession: () => page.current,
});
afterAll(() => { setPage(null); });

type Ans = unknown | Error | ((path: string, init?: RequestInit) => unknown);
let answers: Record<string, Ans> = {};
let calls: { path: string; method: string; body: any }[] = [];
const coded = (code: string, params?: Record<string, unknown>) => Object.assign(new Error(code), { code, params });
const fakeApi = async (path: string, init?: RequestInit) => {
  calls.push({ path, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined });
  const key = Object.keys(answers).find((k) => path === k || path.startsWith(`${k}?`)) ?? path.split("?")[0]!;
  let a = answers[key];
  if (typeof a === "function") a = await (a as (p: string, i?: RequestInit) => unknown)(path, init);
  if (a instanceof Error) throw a;
  if (a === undefined) throw coded("not_found");
  return a;
};
const { pageStores } = await import("../web/core/stores.ts");
const { setStores } = await import("../web/core/store.ts");
const { setApi } = await import("../web/core/api.ts");
const { pageList } = await import("../web/core/list.ts");
pageList({ api: (p) => fakeApi(p), storage: () => localStorage });
await import("../web/features/picker/index.ts");
await W.partsKept("picker", host); // (Stage 8.9f, D438: the place's part in this page)
// (Stage 8.5k) settings > projects told of an "add" (web/features/projects exposes it on the page: window.PiaynBridge.provided)
((globalThis as any).PiaynBridge ??= {}).provided = await W.exposed();
const S = await import("../web/features/picker/store.ts");
const slots = await import("../web/core/slots.ts");

const HOME = "/home/u";
const dir = (path: string, o: Record<string, unknown> = {}) => ({ name: path.slice(path.lastIndexOf("/") + 1), path, ...o });
const listing = (path: string, dirs: unknown[], o: Record<string, unknown> = {}) => ({ path, parent: path === "/" ? null : path.slice(0, path.lastIndexOf("/")) || "/", home: HOME, dirs, ...o });
const fs = (path: string): unknown => {
  const q = new URLSearchParams(path.split("?")[1] || ""), at = q.get("path") || HOME;
  if (at === HOME) return listing(HOME, [dir(`${HOME}/alpha`), dir(`${HOME}/beta`), dir(`${HOME}/bravo`), dir(`${HOME}/<img src=x onerror=alert(1)>`)]);
  if (at === `${HOME}/alpha`) return listing(at, [dir(`${at}/inner`)]);
  if (at === "/missing") throw coded("path_missing");
  return listing(at, []);
};

const q = <E extends Element = HTMLElement>(s: string) => document.querySelector(s) as E | null;
const qa = (s: string) => [...document.querySelectorAll<HTMLElement>(s)];
const flush = async () => { for (let i = 0; i < 6; i++) await act(() => new Promise((r) => setTimeout(r, 0))); };
const crumb = () => q('#pk-crumbs .pk-crumb[aria-current="location"]')?.getAttribute("title");
const names = () => qa("#pk-list .pk-item .pk-item-name").map((n) => n.textContent);
const key = (el: Element, k: string, o: Record<string, unknown> = {}) => act(() => { fireEvent.keyDown(el, { key: k, ...o }); });

async function open(mode: "new" | "add" = "new", opts: Record<string, unknown> = {}) {
  opener.focus();
  act(() => S.openPicker(mode, opts as never));
  await waitFor(() => expect(crumb()).toBe(HOME));
  await flush();
}

beforeEach(async () => {
  if (S.pickerOpen()) await act(() => S.closePicker());
  setStores(pageStores()); // (the page's: the list's actions write the same store)
  act(() => { pageStores().list.setState({ projects: [], projectsLoaded: true }); });
  setApi(fakeApi);
  answers = { "/api/fs": fs, "/api/projects": { projects: [] } };
  calls = [];
  page.log = []; page.layers = []; page.current = "";
  localStorage.clear();
});

describe("Stage 8.5j: the folder picker (React)", () => {
  test("the page and the hub: an empty #picker outside #app, the island drawn in it; the overlay's occasions; what it lends; the places slot", async () => {
    const doc = pageDoc(), host = doc.getElementById("picker")!, mains = doc.querySelectorAll("main"); // (Stage 11.7e, D585: parsed)
    expect([host.tagName, host.className, host.hasAttribute("hidden"), host.childNodes.length]).toEqual(["DIV", "picker", true, 0]);
    expect([mains.length > 0, doc.getElementById("app")!.contains(host), mains[mains.length - 1]!.compareDocumentPosition(host) & 4]).toEqual([true, false, 4]); // outside #app: it can make #app inert
    expect(page.overlays.map(([n, o]) => [n, o])).toEqual([["picker", { login: 10, hashchange: 10 }]]);
    const { port } = await import("../web/core/ports.ts");
    expect(["openPicker", "closePicker", "pickerOpen"].every((n) => typeof port(n) === "function")).toBe(true);
    // a part of slot "pickerPlaces" gets { args: [{ Place, Group }] } and is drawn after the projects, before the recent folders
    await act(async () => { slots.contribute("pickerPlaces", { order: 19, id: "test-places", Component: ({ args: [P2] }: any) => <P2.Group title="Remote">{[<P2.Place key="r" label="devbox" path="~" icon="remote" host={{ id: "h1", name: "devbox" }} />]}</P2.Group> }); });
    pageStores().list.setState({ projects: [{ id: "p1", path: `${HOME}/alpha`, name: "Alpha" } as never] });
    localStorage.setItem("piayn.pickerRecent", JSON.stringify(["/srv/www"]));
    await open();
    expect(qa(".pk-places-h").map((n) => n.textContent)).toEqual([W.I18N.t("picker.places"), W.I18N.t("picker.projects"), "Remote", W.I18N.t("picker.recent")]);
    // a host's place: its folders on that host (GET /api/fs?host=), its name before the path
    answers["/api/fs"] = (p: string) => (p.includes("host=h1") ? listing("/home/r", [dir("/home/r/x")]) : fs(p));
    fireEvent.click(qa(".pk-place").find((b) => b.textContent === "devbox")!);
    await waitFor(() => expect(crumb()).toBe("/home/r"));
    expect([calls.at(-1)!.path, q(".pk-crumb-host")!.textContent, q("#pk-sel-path")!.title]).toEqual(["/api/fs?host=h1&path=%7E", "devbox:", "devbox:/home/r"]);
    await act(async () => { slots.resetSlots(); });
    // (registered once: the index again does nothing more; Stage 8.9f: the frame's part back for the next tests)
    await import("../web/features/picker/index.ts");
    const { part } = await import("../web/core/places.tsx");
    const { PickerFrame } = await import("../web/features/picker/Frame.tsx");
    await act(async () => { part("picker", PickerFrame, { props: (el) => ({ el }) }); });
  });

  test("open: the other overlays close, a layer, #app inert, `pk` true, the close button then the list has the focus; home's folders as text; close gives everything back", async () => {
    await open();
    expect(page.log[0]).toEqual(["closeOverlays", "open:picker"]);
    expect([page.layers, app.inert, host.hidden, pageStores().ui.getState().picker]).toEqual([["picker"], true, false, true]);
    expect(calls[0]).toEqual({ path: "/api/fs?", method: "GET", body: undefined });
    expect(names()).toEqual(["alpha", "beta", "bravo", "<img src=x onerror=alert(1)>"]);
    expect(qa("#pk-list img").length).toBe(0);
    expect(document.activeElement?.className).toBe("pk-item"); // (opened: home's listing takes the focus)
    expect(qa("#pk-list .pk-item").map((b) => b.tabIndex)).toEqual([0, -1, -1, -1]);
    expect([q("#pk-lead")!.hidden, q(".pk-panel")!.getAttribute("aria-describedby"), q("#pk-open")!.textContent, q<HTMLButtonElement>("#pk-open")!.disabled]).toEqual([true, null, W.I18N.t("picker.open"), false]);
    expect(JSON.parse(localStorage.getItem("piayn.pickerRecent")!)).toEqual([HOME]);
    fireEvent.click(q("#pk-cancel")!);
    await waitFor(() => expect(host.hidden).toBe(true));
    expect([page.layers, app.inert, pageStores().ui.getState().picker, document.activeElement]).toEqual([[], false, false, opener]);
    expect(page.log.filter((x) => x[0] === "syncInert" || x[0] === "focusBack")).toEqual([["syncInert"], ["focusBack", "opener"]]);
    // the login's occasion closes it too (showLogin)
    await open();
    act(() => page.overlays[0]![2]());
    await waitFor(() => expect(host.hidden).toBe(true));
  });

  test("the lead line (askForProject): its reason's text describes the dialog; \"add\" mode's button", async () => {
    await open("new", { first: "noneUsable" });
    expect([q("#pk-lead")!.hidden, q("#pk-lead")!.textContent, q(".pk-panel")!.getAttribute("aria-describedby")]).toEqual([false, W.I18N.t("project.noneUsable"), "pk-lead"]);
    await act(() => S.closePicker());
    await open("new", { first: "addFirst" });
    expect(q("#pk-lead")!.textContent).toBe(W.I18N.t("project.addFirst"));
    await act(() => S.closePicker());
    await open("add");
    expect([q("#pk-lead")!.hidden, q("#pk-open")!.textContent]).toEqual([true, W.I18N.t("picker.add")]);
  });

  test("a newer request drops an older answer; a click selects (again: clears), a double click or a tap opens; the footer names the target", async () => {
    await open();
    const item = () => qa("#pk-list .pk-item").find((b) => b.dataset.path === `${HOME}/beta`)!;
    fireEvent.click(item());
    expect([item().getAttribute("aria-selected"), q("#pk-sel-path")!.title]).toEqual(["true", `${HOME}/beta`]);
    fireEvent.click(item());
    expect([item().getAttribute("aria-selected"), q("#pk-sel-path")!.title]).toEqual(["false", HOME]);
    // a stale answer: alpha asked, then beta; beta's answer first, alpha's later is dropped
    let late!: () => void;
    answers["/api/fs"] = (p: string) => (p.includes("alpha") ? new Promise((r) => { late = () => r(fs(p)); }) : fs(p));
    fireEvent.doubleClick(qa("#pk-list .pk-item").find((b) => b.dataset.path === `${HOME}/alpha`)!);
    fireEvent.click(qa("#pk-crumbs .pk-crumb").at(-1)!); // (home again: a newer request)
    await flush();
    await act(async () => { late(); });
    await flush();
    expect(crumb()).toBe(HOME);
    // a tap opens at once
    const beta = item();
    fireEvent.pointerDown(q("#pk-list")!, { pointerType: "touch" });
    fireEvent.click(beta, { detail: 1 });
    await waitFor(() => expect(crumb()).toBe(`${HOME}/beta`));
    expect(q("#pk-list .pk-empty")!.textContent).toBe(W.I18N.t("picker.empty"));
  });

  test("keys: arrows move the roving stop, Space selects, Enter opens; letters jump without selecting; Backspace / Alt+Up go up; Ctrl+L types a path; Esc closes the field first, then the dialog", async () => {
    await open();
    const panel = q(".pk-panel")!;
    const first = qa("#pk-list .pk-item")[0]!;
    first.focus();
    await key(first, "ArrowDown");
    expect([document.activeElement?.getAttribute("data-path"), qa("#pk-list .pk-item").map((b) => b.tabIndex)]).toEqual([`${HOME}/beta`, [-1, 0, -1, -1]]);
    await key(document.activeElement!, "End");
    expect(document.activeElement?.getAttribute("data-path")).toBe(`${HOME}/<img src=x onerror=alert(1)>`);
    await key(document.activeElement!, " ");
    expect(q("#pk-sel-path")!.title).toBe(`${HOME}/<img src=x onerror=alert(1)>`);
    // type-ahead: "br" -> bravo, focus only (the selection stays)
    await key(document.activeElement!, "b");
    await key(document.activeElement!, "r");
    expect([document.activeElement?.getAttribute("data-path"), qa('#pk-list [aria-selected="true"]').length]).toEqual([`${HOME}/bravo`, 1]);
    // Enter opens alpha's folder; Backspace goes back up; Alt+Up too
    qa("#pk-list .pk-item")[0]!.focus();
    await key(document.activeElement!, "Enter");
    await waitFor(() => expect(crumb()).toBe(`${HOME}/alpha`));
    await key(document.activeElement!, "Backspace");
    await waitFor(() => expect(crumb()).toBe(HOME));
    // Ctrl+L: the typed path's field with the shown folder; Esc closes only it (the focus to its toggle)
    await key(qa("#pk-list .pk-item")[0]!, "l", { ctrlKey: true });
    expect([q("#pk-path-form")!.hidden, q<HTMLInputElement>("#pk-path")!.value, document.activeElement?.id, q("#pk-type")!.getAttribute("aria-expanded")]).toEqual([false, HOME, "pk-path", "true"]);
    await key(q("#pk-path")!, "Escape");
    expect([q("#pk-path-form")!.hidden, document.activeElement?.id, host.hidden]).toEqual([true, "pk-type", false]);
    // "~" opens it with "~/"; a composing key is left alone
    await key(q("#pk-type")!, "~");
    expect(q<HTMLInputElement>("#pk-path")!.value).toBe("~/");
    await key(q("#pk-path")!, "Escape", { isComposing: true });
    expect(q("#pk-path-form")!.hidden).toBe(false);
    await key(q("#pk-path")!, "Escape");
    // Ctrl+Enter clicks Open; Esc outside a field closes the dialog (consumed: the page never sees it)
    let seen = 0;
    const win = () => { seen++; };
    addEventListener("keydown", win);
    await key(panel, "Escape");
    removeEventListener("keydown", win);
    await waitFor(() => expect(host.hidden).toBe(true));
    expect(seen).toBe(0);
    await open();
    answers["/api/projects"] = (p: string, init?: RequestInit) => (init?.method === "POST" ? { id: "pN" } : { projects: [{ id: "pN", path: HOME }] });
    await key(qa("#pk-list .pk-item")[0]!, "Enter", { ctrlKey: true });
    await waitFor(() => expect(page.log.some((x) => x[0] === "newSession")).toBe(true));
  });

  test("a typed path: shown, or (missing) an error with \"Create it\" that makes it; a new folder under the shown one", async () => {
    await open();
    fireEvent.click(q("#pk-type")!);
    const input = q<HTMLInputElement>("#pk-path")!;
    input.value = "/missing";
    fireEvent.submit(q("#pk-path-form")!);
    await waitFor(() => expect(q("#pk-msg")!.hidden).toBe(false));
    expect([q("#pk-msg")!.className, q("#pk-msg span")!.textContent, document.activeElement?.id]).toEqual(["pk-msg error", W.lib.requestErrorText("path_missing", "path_missing"), "pk-path"]);
    answers["/api/fs/mkdir"] = (_p: string, init?: RequestInit) => listing(JSON.parse(String(init!.body)).path, []);
    fireEvent.click(q(".pk-create")!);
    await waitFor(() => expect(crumb()).toBe("/missing"));
    expect([calls.at(-1), q("#pk-msg")!.hidden, q("#pk-path-form")!.hidden]).toEqual([{ path: "/api/fs/mkdir", method: "POST", body: { path: "/missing" } }, true, true]);
    // the new-folder field: its name under the shown folder
    fireEvent.click(q("#pk-mkdir")!);
    expect([q("#pk-new-form")!.hidden, document.activeElement?.id]).toEqual([false, "pk-new"]);
    q<HTMLInputElement>("#pk-new")!.value = "made";
    fireEvent.submit(q("#pk-new-form")!);
    await waitFor(() => expect(crumb()).toBe("/missing/made"));
    expect([calls.at(-1)!.body, q("#pk-new-form")!.hidden]).toEqual([{ path: "/missing/made" }, true]);
    // hidden folders: the choice is kept and asked for
    fireEvent.click(q("#pk-hidden")!);
    await flush();
    expect([localStorage.getItem("piayn.pickerHidden"), calls.at(-1)!.path]).toEqual(["1", "/api/fs?path=%2Fmissing%2Fmade&hidden=1"]);
  });

  test("Open (D354): $PIAYN_HOME's folder refused as an error; a folder holding it warned first, a second Open of it adds it (holdsHome); another folder is warned again", async () => {
    await open();
    answers["/api/projects"] = (_p: string, init?: RequestInit) => {
      if (init?.method !== "POST") return { projects: [{ id: "pH", path: HOME }] };
      const b = JSON.parse(String(init.body));
      if (b.path === `${HOME}/beta`) throw coded("project_in_piayn_home");
      if (b.holdsHome) return { id: "pH" };
      throw coded("project_holds_piayn_home");
    };
    fireEvent.click(qa("#pk-list .pk-item").find((b) => b.dataset.path === `${HOME}/beta`)!);
    fireEvent.click(q("#pk-open")!);
    await waitFor(() => expect(q("#pk-msg")!.className).toBe("pk-msg error"));
    expect([q("#pk-msg span")!.textContent, host.hidden, q<HTMLButtonElement>("#pk-open")!.disabled]).toEqual([W.lib.requestErrorText("project_in_piayn_home"), false, false]);
    fireEvent.click(qa("#pk-list .pk-item").find((b) => b.dataset.path === `${HOME}/beta`)!); // (cleared: Open uses the shown folder, home)
    fireEvent.click(q("#pk-open")!);
    await waitFor(() => expect(q("#pk-msg")!.className).toBe("pk-msg warn"));
    expect([q("#pk-msg span")!.textContent, calls.filter((c) => c.method === "POST").map((c) => c.body)]).toEqual([W.I18N.t("picker.holdsHome"), [{ path: `${HOME}/beta` }, { path: HOME }]]);
    // another folder shown: warned again (no holdsHome)
    fireEvent.click(qa("#pk-crumbs .pk-crumb").at(-1)!);
    await flush();
    fireEvent.click(q("#pk-open")!);
    await waitFor(() => expect(calls.filter((c) => c.method === "POST").length).toBe(3));
    expect(calls.filter((c) => c.method === "POST").at(-1)!.body).toEqual({ path: HOME });
    fireEvent.click(q("#pk-open")!);
    await waitFor(() => expect(host.hidden).toBe(true));
    expect(calls.filter((c) => c.method === "POST").at(-1)!.body).toEqual({ path: HOME, holdsHome: true });
  });

  test("Open \"new\": the project made (an existing one used), the list loaded, the picker's layer gone before the session starts; files dropped meanwhile go to it", async () => {
    const f = new File(["x"], "a.txt");
    await open("new", { files: [f], pasted: true });
    answers["/api/projects"] = (_p: string, init?: RequestInit) => {
      if (init?.method === "POST") throw coded("project_exists", { id: "pX" });
      return { projects: [{ id: "pX", path: `${HOME}/alpha` }] };
    };
    pageStores().list.setState({ closed: new Set(["pX"]) });
    fireEvent.click(qa("#pk-list .pk-item").find((b) => b.dataset.path === `${HOME}/alpha`)!);
    fireEvent.click(q("#pk-open")!);
    await waitFor(() => expect(page.log.some((x) => x[0] === "addFiles")).toBe(true));
    expect(calls.map((c) => [c.method, c.path])).toEqual([["GET", "/api/fs?"], ["POST", "/api/projects"], ["GET", "/api/projects"]]);
    expect(page.log.filter((x) => ["layer-", "newSession", "addFiles"].includes(x[0] as string))).toEqual([["layer-", "picker"], ["newSession", "pX", false], ["addFiles", ["a.txt"], true]]);
    expect([pageStores().list.getState().closed.has("pX"), host.hidden]).toEqual([false, true]);
    // "add": only the settings list is told
    await open("add");
    answers["/api/projects"] = (_p: string, init?: RequestInit) => (init?.method === "POST" ? { id: "pY" } : { projects: [{ id: "pY", path: HOME }] });
    page.log = [];
    fireEvent.click(q("#pk-open")!);
    await waitFor(() => expect(page.log.some((x) => x[0] === "pickerAdded")).toBe(true));
    expect(page.log.filter((x) => ["newSession", "pickerAdded"].includes(x[0] as string))).toEqual([["pickerAdded", "pY", "pY"]]);
  });

  test("(Stage 11.6c, RV2 #3) Open \"add\" while the sidebar's GET (asked before the project was made) is on its way: the project list asked anew, the new project in it", async () => {
    await open("add");
    const h = { gets: 0, early: null as null | (() => void) };
    answers["/api/projects"] = (_p: string, init?: RequestInit) => {
      if (init?.method === "POST") return { id: "pZ" };
      if (++h.gets === 1) return new Promise((r) => { h.early = () => r({ projects: [] }); });
      return { projects: [{ id: "pZ", path: HOME }] };
    };
    const early = pageList().loadProjects(); // an activity event's
    fireEvent.click(q("#pk-open")!);
    await flush();
    await act(async () => { h.early!(); await early; });
    await waitFor(() => expect(page.log.some((x) => x[0] === "pickerAdded")).toBe(true));
    expect([h.gets, pageStores().list.getState().projects.map((p) => p.id)]).toEqual([2, ["pZ"]]);
  });
});
