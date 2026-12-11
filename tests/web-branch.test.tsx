// related: whole-tree web/features/branch/
// The branch picker as React (Stage 3.1e, 3.2c, 3.2i; React since Stage 8.3g): web/features/branch in happy-dom with a
// fake api and a fake vanilla page (its hub, overlay registry, /branch, app.d/branch.js's lent helpers). Replaces
// tests/ui-branch.test.ts's source checks of the picker (served, the overlay, the entries, the hooks, picking, the
// warning lines, a long name's title, /branch's runner, the upstream line) and its row in tests/ui-sheets.test.ts: the
// same things, run. Chrome: tests/e2e.test.ts's branch step.
// Run: bun test tests/web-branch.test.tsx
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { setPage } from "../web/core/page-ref.ts";
import { names as codeNames, tsFiles } from "./helpers/ast-names.ts";
import { webEnv } from "./helpers/web.ts";

const W = await webEnv();
const { act, waitFor, fireEvent } = W;
const g = globalThis as any;
const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);

const page = {
  hooks: new Map<string, (...a: any[]) => any>(),
  overlays: [] as [string, Record<string, number>, () => void][],
  commands: new Map<string, (arg: unknown, sid: string) => any>(),
  layers: [] as string[],
  switched: [] as unknown[][],
  current: "s1", project: "p1", pickable: true, inWorktree: false, busy: false, last: { branch: "main" } as any,
};
const app = document.createElement("div");
app.id = "app";
document.body.append(app);
const opener = document.createElement("button");
opener.id = "opener";
document.body.append(opener);
setPage({
  on: (name: string, fn: any, order: number) => page.hooks.set(`${name} ${order}`, fn),
  overlay: (name: string, o: { close: () => void; closeOn: Record<string, number> }) => page.overlays.push([name, o.closeOn, o.close]),
  command: (name: string, run: any) => page.commands.set(name, run),
  backStack: { open: (k: string) => { page.layers.push(k); }, close: async (k: string) => { page.layers = page.layers.filter((x) => x !== k); }, has: (k: string) => page.layers.includes(k) },
  sheetOpener: () => { for (const [, on, close] of page.overlays) if (on["open:overlay"]) close(); const a = document.activeElement; return a && a !== document.body ? a : null; },
  focusBack: (n: HTMLElement | null) => { n?.focus(); return !!n; },
  currentSession: () => page.current, currentProjectId: () => page.project, lastState: () => page.last,
  branchPickable: () => page.pickable, openInWorktree: () => page.inWorktree, sessionBusy: () => page.busy,
  branchSwitched: (sid: string, res: unknown) => page.switched.push([sid, res]),
});
afterAll(() => { setPage(null); });
await act(async () => { await import("../web/features/branch/index.ts"); });
await W.partsKept("layers"); // (Stage 8.9g: the sheet is a part of place "layers")
const S = { ...(await import("../web/features/branch/store.ts")), ...(await import("../web/features/branch/actions.ts")) };
const { setApi } = await import("../web/core/api.ts");

const br = (name: string, o: Record<string, unknown> = {}) => ({ name, subject: `<i>${name}</i> work`, at: 0, ...o });
let list: any;
type Call = { path: string; method: string; body: any };
let calls: Call[] = [];
let refuse: Error | null = null;
beforeEach(() => {
  calls = []; page.switched = []; page.current = "s1"; page.pickable = true; page.inWorktree = false; page.busy = false; page.last = { branch: "main" }; refuse = null;
  list = { folder: "root", shared: 2, head: { branch: "main" }, more: 0, changed: 1, upstream: { name: "origin/main", ahead: 0, behind: 0 }, branches: [br("main", { current: true }), br("dev"), br("taken", { elsewhere: { where: "other" } })] };
  setApi(async (path, init) => {
    const c = { path, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null };
    calls.push(c);
    if (c.method === "POST") {
      if (refuse) { const e = refuse; refuse = null; throw e; }
      return { ok: true, changed: true, branch: c.body.name, created: !!c.body.create };
    }
    return list;
  });
});
afterEach(async () => { await act(async () => { S.closeBranchPicker(); }); });
const $ = (id: string) => document.getElementById(id) as HTMLElement;
const names = () => [...document.querySelectorAll("#bp-list .bp-opt")].map((li) => [li.querySelector(".ln-label")!.textContent, li.getAttribute("aria-selected"), li.classList.contains("bp-current"), li.classList.contains("bp-blocked")]);
async function open() {
  opener.focus();
  await act(async () => { S.openBranchPicker(); });
  await waitFor(() => expect(document.querySelectorAll("#bp-list .bp-opt").length).toBeGreaterThan(0));
}

describe("Stage 8.3g: the branch picker (React)", () => {
  test("registrations at branch.js's orders; the overlay's occasions; /branch; the frame; text only", () => {
    expect([...page.hooks.keys()].sort()).toEqual(["headMenu 15", "launcher 65", "sessionClose 65", "sessionMenu 65", "sessionOpen 45"]);
    expect(page.overlays.map(([n, o]) => [n, o])).toEqual([["branch-picker", { login: 55, hashchange: 25, "open:overlay": 15, "open:launcher": 35, "open:settings": 35 }]]);
    expect([...page.commands.keys()]).toEqual(["branch"]);
    expect([$("branch-picker").hidden, $("branch-picker").className, document.querySelector("#branch-picker .cf-panel")!.className]).toEqual([true, "confirm launcher branch-picker", "cf-panel ln-panel bp-panel"]);
    // (Stage 11.7d, D585: parsed — names and property chains, comments never count)
    const n = codeNames(tsFiles("web/features/branch"));
    expect([["innerHTML", "dangerouslySetInnerHTML"].filter((w) => n.ids.has(w)), [...n.chains].filter((c) => /\.style$/.test(c))]).toEqual([[], []]);
  });

  test("entries: the launcher and the open session's menu while it shows a branch; the project header menu only for a session in the project folder", () => {
    const items: any[] = [];
    const menu = { item: (o: any) => items.push(o) };
    page.hooks.get("sessionMenu 65")!(menu, { id: "s1" });
    page.hooks.get("sessionMenu 65")!(menu, { id: "s2" });
    page.hooks.get("headMenu 15")!(menu, { id: "p1" });
    page.hooks.get("headMenu 15")!(menu, { id: "p2" });
    page.inWorktree = true;
    page.hooks.get("headMenu 15")!(menu, { id: "p1" });
    expect(items.map((o) => [o.act, o.icon, o.label, o.hidden])).toEqual([["branch", "git-branch", "branch.menu", false], ["branch", "git-branch", "branch.menu", true], ["branch", "git-branch", "branch.menu", false], ["branch", "git-branch", "branch.menu", true], ["branch", "git-branch", "branch.menu", true]]);
    const acts: string[] = [];
    page.hooks.get("launcher 65")!({ act: (l: string) => acts.push(l) });
    page.pickable = false;
    page.hooks.get("launcher 65")!({ act: (l: string) => acts.push(l) });
    expect(acts).toEqual([tt("branch.menu")]);
  });

  test("the picker: the field focused, the warning lines, the current first with its upstream line, a taken one blocked (why), names as text with their titles; filter, arrows, a new name's row", async () => {
    await open();
    expect([document.activeElement?.id, page.layers, (app as any).inert]).toEqual(["bp-q", ["branch"], true]);
    expect([...document.querySelectorAll("#bp-warn p")].map((p) => p.className)).toEqual(["bp-shared", "bp-dirty"]);
    expect(names()).toEqual([["main", "true", true, false], ["dev", "false", false, false], ["taken", "false", false, true]]);
    const cur = document.querySelector("#bp-list .bp-current")!;
    expect([cur.querySelector(".bp-name")!.getAttribute("title"), cur.querySelector(".bp-track")!.getAttribute("title"), !!document.querySelector("#bp-list .bp-opt:not(.bp-current) .bp-track")]).toEqual(["main", tt("branch.trackHint"), false]);
    expect(document.querySelector('#bp-list [data-i="1"] .ln-detail')!.textContent).toBe("<i>dev</i> work");
    expect(document.querySelector('#bp-list [data-i="2"]')!.getAttribute("aria-disabled")).toBe("true");
    // arrows skip the blocked row, wrapping; aria-activedescendant follows
    await act(async () => { fireEvent.keyDown($("bp-q"), { key: "ArrowDown" }); });
    await waitFor(() => expect([$("bp-q").getAttribute("aria-activedescendant"), names()[1]![1]]).toEqual(["bp-opt-1", "true"]));
    await act(async () => { fireEvent.keyDown($("bp-q"), { key: "ArrowDown" }); });
    await waitFor(() => expect($("bp-q").getAttribute("aria-activedescendant")).toBe("bp-opt-0"));
    // a busy session says so
    await act(async () => { S.branchState({ branch: "main" }, true); });
    expect([...document.querySelectorAll("#bp-warn p")].map((p) => p.className)).toEqual(["bp-shared", "bp-dirty", "bp-busy"]);
    // a filter; a new name: its create row
    fireEvent.change($("bp-q"), { target: { value: "dev" } });
    expect(names().map((r) => r[0])).toEqual(["dev"]);
    fireEvent.change($("bp-q"), { target: { value: "DE" } }); // (any case; a name that is none: its create row after)
    expect(names().map((r) => r[0])).toEqual(["dev", tt("branch.create", { name: "DE", from: "main" })]);
    fireEvent.change($("bp-q"), { target: { value: "feat/new" } });
    expect([names().length, document.querySelector("#bp-list .bp-create .ln-label")!.textContent]).toEqual([1, tt("branch.create", { name: "feat/new", from: "main" })]);
    // (Tab: the field and Close are the frame's stops, web/core/sheet.tsx; happy-dom has no layout to check it: the e2e)
  });

  test("picking: a blocked row says why, the current one closes it, the rest POST {name, create?} (Enter or a click) and close; a refusal shows, stays and re-reads; branch_exists past the list's first ones switches", async () => {
    await open();
    await act(async () => { fireEvent.click(document.querySelector('#bp-list [data-i="2"]')!); });
    expect([$("bp-msg").hidden, $("bp-msg").textContent!.length > 0, calls.filter((c) => c.method === "POST").length]).toEqual([false, true, 0]);
    await act(async () => { fireEvent.click(document.querySelector('#bp-list [data-i="0"]')!); });
    expect([$("branch-picker").hidden, document.activeElement?.id, calls.filter((c) => c.method === "POST").length]).toEqual([true, "opener", 0]);
    // a refusal: shown, kept while the list is read again
    await open();
    // (Stage 11.7y) switch_failed's own words, not the server's English (git's refusal, the folder changed meanwhile)
    refuse = Object.assign(new Error("the session's folder, or the sessions working in it, changed meanwhile: try again"), { code: "switch_failed" });
    fireEvent.change($("bp-q"), { target: { value: "dev" } });
    await act(async () => { fireEvent.keyDown($("bp-q"), { key: "Enter" }); });
    await waitFor(() => expect(calls.at(-1)!.method).toBe("GET"));
    await waitFor(() => expect($("bp-msg").hidden).toBe(false));
    expect([calls.filter((c) => c.method === "POST").map((c) => c.body), $("branch-picker").hidden, $("bp-msg").textContent]).toEqual([[{ name: "dev" }], false, tt("branch.failed", { error: tt("branch.err.switchFailed") })]);
    // switched: closed, the lists follow (app.d/branch.js), the focus back
    await act(async () => { fireEvent.keyDown($("bp-q"), { key: "Enter" }); });
    await waitFor(() => expect($("branch-picker").hidden).toBe(true));
    expect([page.switched.at(-1), document.activeElement?.id]).toEqual([["s1", { ok: true, changed: true, branch: "dev", created: false }], "opener"]);
    // a new name past the list's first ones: branch_exists, so it is switched to
    list.more = 3;
    await open();
    fireEvent.change($("bp-q"), { target: { value: "old/one" } });
    refuse = Object.assign(new Error("x"), { code: "branch_exists" });
    await act(async () => { fireEvent.keyDown($("bp-q"), { key: "Enter" }); });
    await waitFor(() => expect($("branch-picker").hidden).toBe(true));
    expect(calls.filter((c) => c.method === "POST").slice(-2).map((c) => c.body)).toEqual([{ name: "old/one", create: true }, { name: "old/one" }]);
  });

  test("hooks: the state re-reads the list when the branch changes; another session or none closes it; Esc closes", async () => {
    await open();
    const n = calls.length;
    await act(async () => { S.branchState({ branch: "main" }, false); });
    expect(calls.length).toBe(n);
    await act(async () => { S.branchState({ branch: "dev" }, false); });
    await waitFor(() => expect(calls.length).toBe(n + 1));
    fireEvent.keyDown($("bp-q"), { key: "Escape" });
    await waitFor(() => expect($("branch-picker").hidden).toBe(true));
    await open();
    await act(async () => { page.hooks.get("sessionOpen 45")!(); });
    expect($("branch-picker").hidden).toBe(true);
    page.pickable = false;
    await act(async () => { S.openBranchPicker(); });
    expect($("branch-picker").hidden).toBe(true);
  });

  test("Stage 11.1n (D572): Fetch POSTs …/branches/fetch (disabled while it runs) and reads the list again; the remote group's rows; picking one POSTs {track}; a failure in words", async () => {
    let release!: () => void;
    let fetchFails: Error | null = null;
    const base = list;
    setApi(async (path, init) => {
      const c = { path, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null };
      calls.push(c);
      if (path.endsWith("/branches/fetch")) {
        await new Promise<void>((r) => { release = r; });
        if (fetchFails) { const e = fetchFails; fetchFails = null; throw e; }
        list = { ...base, remote: [br("origin/feat/new", { remote: "origin", branch: "feat/new" }), br("origin/secret", { remote: "origin", branch: "secret", masked: true })], remoteMore: 0 };
        return { ok: true, remotes: ["origin"] };
      }
      if (c.method === "POST") return { ok: true, changed: true, branch: "feat/new", created: true };
      return list;
    });
    await open();
    const btn = $("bp-fetch") as HTMLButtonElement;
    expect([btn.tagName, btn.getAttribute("type"), btn.disabled, btn.textContent]).toEqual(["BUTTON", "button", false, tt("branch.fetch")]);
    expect(document.querySelector("#bp-list .bp-group")).toBeNull();
    await act(async () => { fireEvent.click(btn); });
    expect(calls.at(-1)).toMatchObject({ path: "/api/sessions/s1/branches/fetch", method: "POST" });
    expect([btn.disabled, btn.getAttribute("aria-busy"), btn.textContent]).toEqual([true, "true", tt("branch.fetching")]);
    await act(async () => { release(); });
    await waitFor(() => expect(document.querySelectorAll("#bp-list .bp-remote").length).toBe(2));
    expect([btn.disabled, document.querySelector("#bp-list .bp-group")!.textContent]).toEqual([false, tt("branch.remote")]);
    expect([...document.querySelectorAll("#bp-list .bp-remote")].map((li) => [li.querySelector(".bp-name")!.textContent, li.getAttribute("aria-disabled")])).toEqual([["origin/feat/new", null], ["origin/secret", "true"]]);
    // the filter takes the remote rows too
    fireEvent.change($("bp-q"), { target: { value: "feat/n" } });
    expect(names().map((r) => r[0])).toEqual(["origin/feat/new", tt("branch.create", { name: "feat/n", from: "main" })]);
    // a failure: its words, the button again
    fetchFails = Object.assign(new Error("x"), { code: "fetch_auth", params: { remote: "origin" } });
    await act(async () => { fireEvent.click(btn); });
    await act(async () => { release(); });
    await waitFor(() => expect($("bp-msg").hidden).toBe(false));
    expect([$("bp-msg").textContent, btn.disabled]).toEqual([tt("branch.fetchFailed", { error: tt("err.fetch_auth", { remote: "origin" }) }), false]);
    // picking a remote row: {track}
    await act(async () => { fireEvent.click(document.querySelector("#bp-list .bp-remote")!); });
    await waitFor(() => expect($("branch-picker").hidden).toBe(true));
    expect([calls.filter((c) => c.method === "POST").at(-1)!.body, page.switched.at(-1)![0]]).toEqual([{ track: "origin/feat/new" }, "s1"]);
  });

  test("/branch: usage, no branch here, no name opens the picker, a name POSTs through the picker's route (same: a line; no such: how to make it)", async () => {
    const run = page.commands.get("branch")!;
    expect((await run("-x y", "s1"))()).toBe(tt("branch.cmdUsage"));
    page.pickable = false;
    expect((await run("", "s1"))()).toBe(tt("branch.cmdUnavailable"));
    page.pickable = true;
    await act(async () => { await run("", "s1"); });
    expect($("branch-picker").hidden).toBe(false);
    await act(async () => { S.closeBranchPicker(); });
    await run("-c feat/x", "s1");
    expect([calls.at(-1)!.body, page.switched.at(-1)![0]]).toEqual([{ name: "feat/x", create: true }, "s1"]);
    setApi(async () => ({ changed: false, branch: "dev" }));
    expect((await run("dev", "s1"))()).toBe(tt("branch.cmdSame", { branch: "dev" }));
    setApi(async () => { throw Object.assign(new Error("x"), { code: "no_such_branch" }); });
    const err = await run("nope", "s1").catch((e: any) => e);
    expect(err.why()).toBe(tt("branch.cmdNoSuch", { name: "nope" }));
  });
});
