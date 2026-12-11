// Fork and resend as React (Stage 8.6i; was app.d/fork.js, Stage 2.3e–f, 3.3o, 3.4a, 5.5t, 7.1b): web/features/fork in
// happy-dom with a stand-in page (#app, #log with #forked) and fake vanilla helpers (api, notice; menuKeys and placeUnder: web/ui/menu-keys.ts, imported).
// Moved here from the source checks of tests/fork.test.ts, resend.test.ts, ui-menus.test.ts, ui-back.test.ts,
// ui-overlays.test.ts and unit-sessions.test.ts: the menu's two shapes (Fork from here / this model, Another model…, the
// "Own git worktree" option starting as the new-session one), its keys through menuKeys, the toggle, aria-expanded on
// its button, the layer "fork-menu", the overlay's occasions; POST /fork and /resend (requestId, the worktree fallback
// with its notice), the new session opened; Edit in #ctx-dialog; the lineage line (a listed source's title, /state
// asked once for an unlisted one, a deleted one); the answer's Fork button for the "answerActions" place.
// Chrome: tests/e2e.d/fork-menu.ts, phone-keyboard.ts (7.1b).
// Run: bun test tests/web-fork.test.tsx
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { setPage } from "../web/core/page-ref.ts";
import { webEnv } from "./helpers/web.ts";

const W = await webEnv();
const { act, fireEvent } = W;
const g = globalThis as any;
const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);

document.body.innerHTML = `<div id="app"><main class="main"><section id="log"><div id="forked" class="col forked" hidden></div><div id="col">
  <div class="msg-assistant"><button class="ans-fork" id="fk">Fork</button></div><div class="msg-user"><button class="msg-resend" id="rs">Resend</button></div>
  </div></section></main></div>`;
const forked = document.getElementById("forked")!;
type Answer = unknown | Error | ((body: any) => unknown);
/** (what the menu gave onViewportResize: its close; coarse: a touch screen) */
const resized: (() => void)[] = [];
let coarse = false;
const page = {
  layers: [] as string[], occasions: [] as string[], log: [] as string[], posts: [] as { path: string; body: any }[],
  answers: {} as Record<string, Answer>, rows: [] as { id: string; title?: string; forkedFrom?: unknown }[],
  overlays: new Map<string, [() => void, Record<string, number>]>(), dialog: null as any,
  chip: { ref: { provider: "p", modelId: "a" } as { provider: string; modelId: string } | null, pinned: false },
  sessionProjects: {} as Record<string, string>, sessionWorktrees: {} as Record<string, unknown>,
};
const legacy: Record<string, unknown> = {
  on: () => {},
  api: async (path: string, init?: RequestInit) => {
    const body = init && init.body ? JSON.parse(String(init.body)) : undefined;
    if (init && init.method === "POST") page.posts.push({ path, body }); else page.log.push(`GET ${path}`);
    const a = page.answers[path];
    const v = typeof a === "function" ? (a as (b: any) => unknown)(body) : a;
    if (v instanceof Error) throw v;
    return v;
  },
  notice: (m: string | (() => string), kind?: string) => page.log.push(`notice ${kind ?? "error"} ${typeof m === "function" ? m() : m}`),
  closeOverlays: (o: string) => { page.occasions.push(o); },
  overlay: (name: string, o: { close: () => void; closeOn: Record<string, number> }) => page.overlays.set(name, [o.close, o.closeOn]),
  backStack: { open: (k: string) => { page.layers.push(k); }, close: async (k: string) => { page.layers = page.layers.filter((x) => x !== k); }, has: (k: string) => page.layers.includes(k) },
  onViewportResize: (close: () => void) => { resized.push(close); }, followOpener: () => {}, coarse: () => coarse,
  chipRef: () => page.chip,
  get modelRows() { return [{ provider: "p", id: "a", name: "A" }, { provider: "p", id: "b", name: "B" }, { provider: "q", id: "c" }]; },
  favoritesState: ["q/c"],
  loadModels: async () => {},
  knownSessions: () => page.rows,
  get sessionProjects() { return page.sessionProjects; }, get sessionWorktrees() { return page.sessionWorktrees; },
  setDrawer: (o: boolean) => page.log.push(`drawer ${o}`), leaveSettings: () => page.log.push("leaveSettings"),
  openSession: (id: string, title?: string) => page.log.push(`open ${id} ${title ?? "-"}`),
  refreshSessions: async () => { page.log.push("refresh"); },
  uuid: () => "u1",
  openCtxDialog: (o: any) => { page.dialog = o; },
};
setPage(legacy);
afterAll(() => { setPage(null); });

const { pageStores } = await import("../web/core/stores.ts");
const { setStores } = await import("../web/core/store.ts");
const modelKey = W.lib.modelKey as (p: string, id: string) => string;
legacy.favoritesState = [modelKey("q", "c")];
await act(async () => { await import("../web/features/fork/index.ts"); });
// (Stage 8.9f, D438) the lineage in #forked and the menu's sheet in the layers; the page's calls are ports
await W.partsKept("forked", forked); await W.partsKept("layers", document.createElement("div"));
// (Stage 9.1f, D442; 9.3j) the menu's inside is a lazy chunk (web/features/fork/MenuFrame.tsx): drawn before the tests,
// as the boot's idle preload does (its frame until then: web-menus-lazy). Its end, not a wait: 9.3j saw an opening
// right after the import read the empty frame under load
const { startAfterBoot } = await import("../web/core/after-boot.ts");
await act(async () => { await startAfterBoot(); });
const { port } = await import("../web/core/ports.ts");
const provided = new Proxy({}, { get: (_t, k: string) => port(k) }) as Record<string, (...a: any[]) => any>;
const { list } = await import("../web/core/slots.ts");
const { forks } = await import("../web/features/fork/store.ts");

const $ = (id: string) => document.getElementById(id)!;
const menu = () => $("fork-menu");
const acts = () => [...menu().children].map((n) => (n as HTMLElement).dataset.act ?? n.className);
const settle = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)); });
const click = async (n: Element) => { await act(() => { fireEvent.click(n); }); await settle(); };
// (Stage 10.6y) An action from the menu or Edit runs in the lazy chunk ./actions.ts (web/features/fork/ForkMenu.tsx
// run: chunk(import("./actions.ts")).then(...)), imported at the file's first Fork click: a test waits for its action's
// last step through W.waitFor (that chunk's end first, web/core/chunk.ts chunksIn), not for ticks. Under load the import
// came after settle's ticks and the fork ran in the next test (merge lane 10.6t1: its POST there, the emptied answers
// made `r` undefined in actions.ts took).
const done = (last: string) => W.waitFor(() => expect(page.log).toContain(last));

beforeEach(async () => {
  page.layers = []; page.occasions = []; page.log = []; page.posts = []; page.answers = {}; page.rows = []; page.dialog = null;
  page.chip = { ref: { provider: "p", modelId: "a" }, pinned: false };
  setStores(pageStores()); // (Stage 10.3d: the worktree option reads the project's env from the list, web/features/new-session projectEnv)
  await act(() => {
    provided.forkClose!(false);
    pageStores().session.setState({ sid: "7", state: null });
    pageStores().list.setState({ projects: [{ id: "pw", path: "/w", worktree: { env: "here", set: false } }] as never });
    page.sessionProjects = { 7: "pw" };
    forks.setState({ of: {} });
  });
  page.layers = []; page.log = [];
});

describe("the menu", () => {
  test("the log's scroll closes it (a touch screen: it stays, moved to its button); a resize of another size closes it", async () => {
    try {
      for (const touch of [false, true]) {
        coarse = touch;
        await act(() => { provided.forkOpen!($("fk"), 12); });
        expect(menu().hidden).toBe(false);
        await act(() => { $("log").dispatchEvent(new Event("scroll")); });
        expect([touch, menu().hidden]).toEqual([touch, !touch]);
      }
      await act(() => { for (const c of resized) c(); });
      expect(menu().hidden).toBe(true);
    } finally { coarse = false; }
  });

  test("an answer's Fork: Fork from here, a line, Own git worktree (on when the session's project gives new sessions a worktree, Stage 10.3d); focus on the first; its button expanded; a layer; the same button again closes it", async () => {
    await act(() => { pageStores().list.setState({ projects: [{ id: "pw", path: "/w", worktree: { env: "worktree", set: true } }] as never }); });
    await act(() => { provided.forkOpen!($("fk"), 12); });
    expect([menu().hidden, menu().parentElement!.id, menu().getAttribute("role"), menu().className, menu().getAttribute("aria-label")]).toEqual([false, "app", "menu", "menu fork-menu", tt("fork.menu")]);
    expect(acts()).toEqual(["fork", "menu-sep", "worktree"]);
    const wt = menu().querySelector<HTMLElement>('[data-act="worktree"]')!;
    expect([wt.getAttribute("role"), wt.getAttribute("aria-checked"), wt.className, wt.title, wt.textContent]).toEqual(["menuitemcheckbox", "true", "wt-opt", tt("fork.worktreeHint"), tt("fork.worktree")]);
    expect([document.activeElement === menu().querySelector('[data-act="fork"]'), $("fk").getAttribute("aria-expanded"), page.layers, page.occasions, page.log, !!menu().style.top]).toEqual([true, "true", ["fork-menu"], ["open:overlay"], [], true]); // (placed: web/ui/menu-keys.ts placeUnder)
    await act(() => { provided.forkOpen!($("fk"), 12); });
    expect([menu().hidden, $("fk").getAttribute("aria-expanded"), document.activeElement === $("fk"), page.layers]).toEqual([true, "false", true, []]);
    // no session, or no entry: nothing
    await act(() => { pageStores().session.setState({ sid: null }); });
    await act(() => { provided.forkOpen!($("fk"), 12); });
    expect(menu().hidden).toBe(true);
  });

  test("keys through menuKeys: Esc closes it with the focus on its button; the option toggles for this fork only; a pointer down outside closes it", async () => {
    await act(() => { provided.forkOpen!($("fk"), 12); });
    await act(() => { fireEvent.keyDown(menu().querySelector('[data-act="fork"]')!, { key: "ArrowDown" }); });
    expect(document.activeElement === menu().querySelector('[data-act="worktree"]')).toBe(true);
    await click(menu().querySelector('[data-act="worktree"]')!);
    expect([menu().hidden, menu().querySelector('[data-act="worktree"]')!.getAttribute("aria-checked"), (pageStores().list.getState().projects as any[])[0].worktree.env]).toEqual([false, "true", "here"]);
    await act(() => { fireEvent.keyDown(menu().querySelector('[data-act="worktree"]')!, { key: "Escape" }); });
    expect([menu().hidden, document.activeElement === $("fk")]).toEqual([true, true]);
    await act(() => { provided.forkOpen!($("fk"), 12); });
    await act(() => { fireEvent.pointerDown(document.body); });
    expect(menu().hidden).toBe(true);
  });

  test("the overlay: right after the session menu wherever it closes, and at login and hashchange", async () => {
    const [close, on] = page.overlays.get("fork-menu")!;
    expect(on).toEqual({ login: 17, hashchange: 27, settings: 17, "open:menu": 17, "open:overlay": 17, "open:ctx-dialog": 27, "open:launcher": 17, "open:picker": 27, "open:settings": 27 });
    await act(() => { provided.forkOpen!($("fk"), 12); });
    await act(() => { close(); });
    // (its button no longer expanded: Stage 3.4a's e2e step checked it after find, the launcher and a route change)
    expect([menu().hidden, document.activeElement === $("fk"), $("fk").getAttribute("aria-expanded")]).toEqual([true, false, "false"]);
  });

  test("Resend: this model (its name), Another model… (favorites first, not this one; none while pinned), the option; Retry's own labels", async () => {
    await act(() => { provided.resendOpen!($("rs"), 3, false); });
    expect([acts(), menu().getAttribute("aria-label"), menu().querySelector('[data-act="same"]')!.textContent]).toEqual([["same", "models", "menu-sep", "worktree"], tt("resend.menu"), tt("resend.same", { model: "A" })]);
    await click(menu().querySelector('[data-act="models"]')!);
    const models = [...menu().querySelectorAll<HTMLElement>(".rs-model")];
    expect([models.map((m) => m.dataset.key), models.map((m) => m.textContent), document.activeElement === models[0]]).toEqual([[modelKey("q", "c"), modelKey("p", "b")], ["cq", "Bp"], true]);
    await act(() => { provided.forkClose!(false); });
    page.chip = { ref: { provider: "p", modelId: "a" }, pinned: true };
    await act(() => { provided.resendOpen!($("rs"), 3, true); });
    expect([acts(), menu().getAttribute("aria-label"), menu().querySelector('[data-act="same"]')!.textContent]).toEqual([["same", "menu-sep", "worktree"], tt("resend.retryMenu"), tt("resend.sameRetry", { model: "A" })]);
  });
});

describe("the actions", () => {
  test("Fork from here: POST /fork (with the option: worktree; a project without worktrees: again without, an info notice), the fork opens with its title, its project kept", async () => {
    page.rows = [{ id: "7", title: "Fix it" }];
    page.answers["/api/sessions/7/fork"] = (b: any) => (b.worktree ? Object.assign(new Error("no"), { code: "worktree_unavailable" }) : { id: 9, projectId: "p1", forkedFrom: { sessionId: "7", entryId: 12 } });
    await act(() => { provided.forkOpen!($("fk"), 12); });
    await click(menu().querySelector('[data-act="worktree"]')!);
    await click(menu().querySelector('[data-act="fork"]')!);
    await done("refresh");
    expect(page.posts).toEqual([{ path: "/api/sessions/7/fork", body: { entryId: 12, worktree: true } }, { path: "/api/sessions/7/fork", body: { entryId: 12 } }]);
    const shown = page.log.filter((l) => !l.startsWith("place"));
    expect([shown[0], shown.slice(1)]).toEqual([`notice info ${tt("fork.fallback", { error: W.lib.requestErrorText("worktree_unavailable", "no") })}`, ["drawer false", "leaveSettings", "open 9 Fix it (fork)", "refresh"]]);
    expect([page.sessionProjects["9"], forks.getState().of["9"]]).toEqual(["p1", { sessionId: "7", entryId: 12 }]);
    // a failure: its notice, nothing opens
    page.log = [];
    page.answers["/api/sessions/7/fork"] = Object.assign(new Error("x"), { code: "not_forkable" });
    await act(() => { provided.forkOpen!($("fk"), 12); });
    await click(menu().querySelector('[data-act="fork"]')!);
    await W.waitFor(() => expect(page.log.some((l) => l.startsWith("notice error"))).toBe(true)); // (the action's end: its notice)
    expect(page.log.filter((l) => !l.startsWith("place"))).toEqual([`notice error ${tt("fork.failed", { error: W.lib.requestErrorText("not_forkable", "x") })}`]);
  });

  test("a model from the list: POST /resend with it and a requestId; the new session opens with a notice", async () => {
    page.answers["/api/sessions/7/resend"] = { id: 10 };
    await act(() => { provided.resendOpen!($("rs"), 3, false); });
    await click(menu().querySelector('[data-act="models"]')!);
    await click(menu().querySelector(`[data-key="${modelKey("p", "b")}"]`)!);
    await done("refresh");
    expect(page.posts).toEqual([{ path: "/api/sessions/7/resend", body: { entryId: 3, model: { provider: "p", modelId: "b" }, requestId: "resend:u1" } }]);
    expect(page.log.filter((l) => !l.startsWith("place"))).toEqual(["drawer false", "leaveSettings", "open 10 -", `notice info ${tt("resend.opened")}`, "refresh"]);
  });

  test("Edit: #ctx-dialog with the text and the option (as the session's project's new sessions); its send posts /resend with the edited text", async () => {
    await act(() => { pageStores().list.setState({ projects: [{ id: "pw", path: "/w", worktree: { env: "worktree", set: true } }] as never }); });
    page.answers["/api/sessions/7/resend"] = { id: 11 };
    await act(() => { provided.editResend!("7", 3, "hello"); });
    await W.waitFor(() => expect(page.dialog).not.toBe(null));
    const d = page.dialog;
    expect([d.title(), d.text, d.max, d.option.checked, d.option.label()]).toEqual([tt("resend.editTitle"), "hello", 200000, true, tt("fork.worktree")]);
    expect(await d.submit("hello again", false)).toBe(undefined);
    expect(page.posts).toEqual([{ path: "/api/sessions/7/resend", body: { entryId: 3, text: "hello again", requestId: "resend:u1" } }]);
  });
});

describe("the lineage line", () => {
  test("a fork's row: “Forked from <title>” linking to the source; unlisted: /state asked once; deleted: no link; none: hidden", async () => {
    expect(forked.hidden).toBe(true);
    page.rows = [{ id: "7", title: "Mine", forkedFrom: { sessionId: "3", entryId: 2 } }, { id: "3", title: "Source" }];
    await act(() => { pageStores().list.setState({ rev: 1 } as never); });
    const a = forked.querySelector<HTMLAnchorElement>("a.forked-link")!;
    expect([forked.hidden, a.getAttribute("href"), a.textContent, forked.querySelector(".forked-line > svg use")!.getAttribute("href")]).toEqual([false, "#3", tt("fork.from", { title: "Source" }), "#i-git-fork"]);
    // the source left the lists: /state says it is gone
    page.rows = [{ id: "7", title: "Mine", forkedFrom: { sessionId: "3", entryId: 2 } }];
    page.answers["/api/sessions/7/state"] = { forkedFrom: { sessionId: "3", entryId: 2, gone: true } };
    await act(() => { pageStores().list.setState({ rev: 2 } as never); });
    await settle();
    expect([page.log.filter((l) => l.startsWith("GET")), forked.querySelector("a"), forked.textContent]).toEqual([["GET /api/sessions/7/state"], null, tt("fork.fromGone")]);
    await act(() => { pageStores().list.setState({ rev: 3 } as never); });
    expect(page.log.filter((l) => l.startsWith("GET")).length).toBe(1);
    // another session, not a fork
    await act(() => { pageStores().session.setState({ sid: "8" }); });
    expect([forked.hidden, forked.textContent]).toEqual([true, ""]);
  });
});

test("the answer's Fork button for the answer's actions place (answerActions 20): only a stored, forkable answer; it opens the menu", async () => {
  const parts = list<{ args: unknown[] }>("answerActions");
  expect(parts.map((p) => [p.order, p.id])).toEqual([[20, "fork"]]);
  const { render } = W;
  const C = parts[0]!.Component;
  const r = render(<div>{[{ forkable: true, entryId: 4 }, { forkable: false, entryId: 5 }, { forkable: true, entryId: 6, live: true }].map((it, i) => <C key={i} args={[it]} />)}</div>);
  const btns = r.container.querySelectorAll<HTMLButtonElement>("button.ans-fork");
  expect([btns.length, btns[0]!.getAttribute("aria-haspopup"), btns[0]!.title, btns[0]!.textContent]).toEqual([1, "menu", tt("fork.menu"), tt("fork.action")]);
  await act(() => { fireEvent.click(btns[0]!); });
  expect([menu().hidden, btns[0]!.getAttribute("aria-expanded"), acts()[0]]).toEqual([false, "true", "fork"]);
  await act(() => { provided.forkClose!(false); });
});
