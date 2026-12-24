// Commit from the Changes tab (Stage 9.9e, D474-D476, D481; design 9.8 §6.1, 06c §6.4b, the 9.9e UI commit):
// web/features/commit (and web/lib/commit.ts) in the Changes tab's places, in happy-dom with a fake api and a fake
// vanilla page (as tests/web-changes.test.tsx). The server: tests/commit*.test.ts. Chrome: tests/e2e.d/changes-tab.ts.
// Run: bun test tests/web-commit.test.tsx
import { afterAll, describe, expect, test } from "bun:test";
import { commitErrorText } from "../web/lib/commit.ts";
import { requestErrorText } from "../web/lib/core-errors.ts";
import { setPage } from "../web/core/page-ref.ts";
import { setApi } from "../web/core/api.ts";
import { webEnv } from "./helpers/web.ts";
import { stores as sessionStores } from "../web/core/store.ts";

const W = await webEnv();
const { act, waitFor, fireEvent } = W;
const val = (el: HTMLInputElement | HTMLTextAreaElement, v: string) => fireEvent.change(el, { target: { value: v } });

const page = {
  layers: [] as [string, () => void][],
  sid: "",
  get current() { return this.sid; },
  set current(sid: string) { this.sid = sid; sessionStores().session.setState({ sid }); },
};
const app = document.createElement("div");
app.id = "app";
const btn = document.createElement("button");
btn.id = "changes-btn";
btn.hidden = true;
const opener = document.createElement("button");
opener.id = "opener";
const aside = document.createElement("div");
aside.id = "aside";
aside.className = "aside";
aside.hidden = true;
const layers = document.createElement("div");
app.append(btn, opener, aside, layers);
const host = document.createElement("div");
host.id = "changes";
host.className = "changes";
host.hidden = true;
document.body.append(app, host);
setPage({
  on: () => {},
  overlay: () => {},
  backStack: {
    open: (key: string, close: () => void) => { page.layers.push([key, close]); },
    close: async (key: string) => { page.layers = page.layers.filter(([k]) => k !== key); },
    has: (key: string) => page.layers.some(([k]) => k === key),
  },
  closeOverlays: () => {},
  currentSession: () => page.current,
  focusBack: (n: HTMLElement | null) => { if (n && n.isConnected) { n.focus(); return true; } return false; },
  syncInert: () => {},
  sheetOpener: () => document.activeElement,
  leaveSettings: () => {},
});
afterAll(() => { setPage(null); });
W.keep(() => sessionStores().session.setState({ sid: page.sid }));

await act(async () => {
  await import("../web/features/aside/index.ts");
  await import("../web/features/changes/index.ts");
  await import("../web/features/commit/index.ts");
});
await W.partsKept("changes", host); await W.partsKept("aside", aside); await W.partsKept("layers", layers);
const { changes, closeChanges, openChanges } = await import("../web/features/changes/store.ts");

const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);
const $ = (id: string) => document.getElementById(id) as HTMLElement;
const LIST = {
  git: true,
  files: [
    { path: "src/a.ts", status: "M", added: 3, removed: 1, byPi: true },
    { path: "notes.txt", status: "??", added: 1, removed: 0 },
    { path: "[REDACTED].txt", status: "M", masked: true },
    { path: "both.txt", status: "UU", conflict: true },
    { path: "inner/", status: "??" },
  ],
  piOnly: [{ path: "done.md", entryId: 7 }],
};
const INFO = { ok: true, git: true, branch: "piayn/4", base: "main", head: "a".repeat(40), identity: { name: "Kim", email: "kim@example.com", from: "repo" }, hooks: ["pre-commit"], signing: false };
const PREVIEW = {
  head: "a".repeat(40), branch: "piayn/4", tree: "b".repeat(40),
  files: [{ path: "src/a.ts", status: "M" }, { path: "notes.txt", status: "??" }], stats: { files: 2, added: 4, removed: 1 },
  warnings: [{ kind: "secret_like", path: "src/a.ts" }], identity: INFO.identity, hooks: ["pre-commit"],
};
const refusal = (code: string, params?: Record<string, unknown>) => Object.assign(new Error(code), { code, ...(params ? { params } : {}) });

/** The fake api: answers by "METHOD path" (a function gets the body), and the calls made ([method, path, body]). */
let calls: [string, string, any][] = [];
function fake(answers: Record<string, unknown>) {
  calls = [];
  setApi(async (path, init) => {
    const method = init?.method ?? "GET", body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push([method, path, body]);
    let a = answers[`${method} ${path}`];
    if (typeof a === "function") a = (a as (b: unknown) => unknown)(body);
    if (a instanceof Error) throw a;
    if (a === undefined) throw new Error(`HTTP 404 ${method} ${path}`);
    return a;
  });
}
const C = "/api/sessions/7/commit", L = "/api/sessions/7/changes";
const box = (path: string) => [...document.querySelectorAll<HTMLElement>("#ch-body .ch-item")].find((li) => li.querySelector(".ch-path")!.textContent === path)?.querySelector<HTMLInputElement>(".cmt-pick input") ?? undefined;
const posts = () => calls.filter(([m]) => m === "POST").map(([, , b]) => b);

async function openView(answers: Record<string, unknown>) {
  fake(answers);
  page.current = "7";
  opener.focus();
  await act(async () => { openChanges(); });
  await waitFor(() => expect(document.querySelectorAll("#ch-body .cmt-pick").length).toBeGreaterThan(0));
  await waitFor(() => expect($("cmt-text").textContent).toContain("piayn/4"));
}
async function shut() { await act(async () => { closeChanges(); }); }

test("(Stage 13.2i) the refusals under another session's work name it: title, project, archived, how many more", () => {
  const p = { busy: 1, count: 1, title: "Fix login", project: "site", archived: 0, more: 0 };
  for (const say of [(x: object) => commitErrorText("sessions_busy", "raw", x), (x: object) => requestErrorText("sessions_busy", "raw", x), (x: object) => requestErrorText("sessions_in_folder", "raw", x)]) { // (13.3d: a revert's and a branch switch's)
    const one = say(p), two = say({ ...p, busy: 3, count: 3, archived: 1, more: 2 });
    expect(one).toContain("Fix login"); expect(one).toContain("site");
    expect(one).not.toMatch(/[{}]|archived|보관|more|외 /);
    expect(two).toMatch(/archived|보관/); expect(two).toMatch(/2 more|외 2/);
  }
  expect(commitErrorText("subagents_busy", "raw", { busy: 2 })).toMatch(/This session's subagents|이 세션의 서브에이전트/); // (13.2t)
});

describe("the rows and the band", () => {
  test("a box before each git change (checked); a masked path, a conflict and a folder: a box that cannot be checked; an agent's file without a change: none; the band counts, its button the primary", async () => {
    await openView({ [`GET ${L}`]: LIST, [`GET ${C}`]: INFO });
    const lead = [...document.querySelectorAll("#ch-body .ch-item")].map((li) => [li.querySelector(".ch-path")!.textContent, li.firstElementChild!.classList.contains("cmt-pick"), (li.querySelector(".cmt-pick input") as HTMLInputElement | null)?.checked ?? null, (li.querySelector(".cmt-pick input") as HTMLInputElement | null)?.disabled ?? null]);
    expect(lead).toEqual([
      ["src/a.ts", true, true, false], ["notes.txt", true, true, false], ["[REDACTED].txt", true, false, true], ["both.txt", true, false, true], ["inner/", true, false, true], ["done.md", false, null, null],
    ]);
    expect(box("both.txt")!.closest("label")!.title).toBe(tt("commit.pickOff.conflict"));
    expect($("cmt-text").textContent).toBe(tt("commit.picked", { branch: "piayn/4", base: "main", count: 2 }));
    expect([$("cmt-open").className, ($("cmt-open") as HTMLButtonElement).disabled, $("cmt-open").textContent]).toEqual(["btn btn-primary", false, tt("commit.button")]);
    // unchecked: counted out; the list read again keeps it unchecked; a list without it forgets it (back: checked)
    await act(async () => { box("notes.txt")!.click(); });
    expect([box("notes.txt")!.checked, $("cmt-text").textContent]).toEqual([false, tt("commit.picked", { branch: "piayn/4", base: "main", count: 1 })]);
    await act(async () => { $("ch-refresh").click(); });
    await waitFor(() => expect(calls.filter(([m, p]) => m === "GET" && p === L).length).toBe(2));
    expect(box("notes.txt")!.checked).toBe(false);
    fake({ [`GET ${L}`]: { ...LIST, files: LIST.files.filter((f) => f.path !== "notes.txt") }, [`GET ${C}`]: INFO });
    await act(async () => { $("ch-refresh").click(); });
    await waitFor(() => expect(box("notes.txt")).toBeUndefined());
    fake({ [`GET ${L}`]: LIST, [`GET ${C}`]: INFO });
    await act(async () => { $("ch-refresh").click(); });
    await waitFor(() => expect(box("notes.txt")?.checked).toBe(true));
    // nothing picked: the button off, not the primary
    await act(async () => { box("src/a.ts")!.click(); box("notes.txt")!.click(); });
    expect([$("cmt-open").className, ($("cmt-open") as HTMLButtonElement).disabled, $("cmt-text").textContent]).toEqual(["btn", true, tt("commit.picked", { branch: "piayn/4", base: "main", count: 0 })]);
    await act(async () => { box("src/a.ts")!.click(); box("notes.txt")!.click(); });
    await shut();
  });
});

describe("the sheet", () => {
  test("Commit…: POST preview of the picked paths; the warning acknowledged, the hooks said; commit sends the previewed head and tree; commit_changed previews again; done: the band says so, the list again, Undo", async () => {
    let commits = 0;
    await openView({
      [`GET ${L}`]: LIST, [`GET ${C}`]: INFO,
      [`POST ${C}`]: (b: any) => b.action === "preview" ? { preview: PREVIEW }
        : b.action === "commit" ? (++commits === 1 ? refusal("commit_changed") : { ok: true, commit: { sha: "c".repeat(40), short: "ccccccc", branch: "piayn/4", subject: "Fix it", files: 2 } })
        : { ok: true, undone: { sha: "c".repeat(40), branch: "piayn/4" } },
    });
    await act(async () => { $("cmt-open").click(); });
    await waitFor(() => expect(document.getElementById("cmt-go")).not.toBeNull());
    expect([$("cmt-sheet").hidden, (app as any).inert, page.layers.map(([k]) => k)]).toEqual([false, true, ["changes", "commit"]]);
    expect(posts()).toEqual([{ action: "preview", paths: [{ path: "src/a.ts" }, { path: "notes.txt" }] }]);
    // (Stage 10.1c, review R100 small 7) one way to close: the head's × (no Cancel beside Commit); opened from the
    // band's button, the focus goes back there
    expect([document.getElementById("cmt-cancel"), !!document.getElementById("cmt-close"), (await import("../web/features/commit/store.ts")).commit.getState().opener === $("cmt-open")]).toEqual([null, true, true]);
    const body = $("cmt-body").textContent!;
    for (const s of [tt("commit.onBranch", { branch: "piayn/4" }), tt("commit.hooksNotRun", { hooks: "pre-commit" }), "Kim <kim@example.com>", tt("commit.warn.secret_like")]) expect(body).toContain(s);
    // the warning first; a message
    expect(($("cmt-go") as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { (document.querySelector(".cmt-warn input") as HTMLInputElement).click(); });
    // (Stage 13.1i) a typed message is what a reload would lose (not the title it starts with), the sheet closed or not
    const { unsavedInput } = await import("../web/core/chunk.ts");
    expect(unsavedInput()).toBe(false);
    await act(async () => { val($("cmt-message") as HTMLTextAreaElement, "Fix it"); });
    expect(unsavedInput()).toBe(true);
    expect(($("cmt-go") as HTMLButtonElement).disabled).toBe(false);
    await act(async () => { $("cmt-go").click(); });
    // commit_changed: previewed again (said so), then the commit
    await waitFor(() => expect(posts().length).toBe(3));
    await waitFor(() => expect($("cmt-body").textContent).toContain(tt("commit.again")));
    await act(async () => { $("cmt-go").click(); });
    await waitFor(() => expect($("cmt-sheet").hidden).toBe(true));
    expect(unsavedInput()).toBe(false); // (committed)
    const commit = { action: "commit", paths: [{ path: "src/a.ts" }, { path: "notes.txt" }], message: "Fix it", head: PREVIEW.head, tree: PREVIEW.tree, acks: ["secret_like"] };
    expect(posts().map((b) => b.action)).toEqual(["preview", "commit", "preview", "commit"]);
    expect([posts()[1], posts()[3]]).toEqual([commit, commit]);
    expect([(app as any).inert, page.layers.map(([k]) => k)]).toEqual([false, ["changes"]]);
    await waitFor(() => expect(calls.filter(([m, p]) => m === "GET" && p === L).length).toBe(2)); // the list again
    expect($("cmt-text").textContent).toBe(tt("commit.done", { short: "ccccccc", branch: "piayn/4" }));
    await act(async () => { $("cmt-undo").click(); });
    await waitFor(() => expect($("cmt-text").textContent).toBe(tt("commit.undone", { short: "ccccccc" })));
    expect(posts().at(-1)).toEqual({ action: "undo", sha: "c".repeat(40) });
    expect(document.getElementById("cmt-undo")).toBeNull();
    await shut();
  });

  test("a folder without an author: name and email fields, sent as author; a refusal in the sheet in its own words; Esc closes it", async () => {
    localStorage.removeItem("piayn.commitAuthor");
    const noId = { ...PREVIEW, warnings: [], identity: undefined, hooks: [] };
    await openView({
      [`GET ${L}`]: LIST, [`GET ${C}`]: { ...INFO, identity: undefined },
      [`POST ${C}`]: (b: any) => b.action === "preview" ? { preview: noId } : refusal("commit_needs_signing"),
    });
    await act(async () => { $("cmt-open").click(); });
    await waitFor(() => expect(document.getElementById("cmt-name")).not.toBeNull());
    expect(document.querySelector(".cmt-hooks")).toBeNull(); // (no hooks: nothing said)
    await act(async () => { val($("cmt-message") as HTMLTextAreaElement, "Add notes"); });
    expect(($("cmt-go") as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { val($("cmt-name") as HTMLInputElement, "Lee"); val($("cmt-email") as HTMLInputElement, "lee@example.com"); });
    await act(async () => { $("cmt-go").click(); });
    await waitFor(() => expect(document.querySelector(".cmt-error")?.textContent).toBe(tt("commit.failed", { error: tt("commit.err.commit_needs_signing") })));
    expect(posts().at(-1)).toMatchObject({ action: "commit", author: { name: "Lee", email: "lee@example.com" } });
    expect($("cmt-sheet").hidden).toBe(false);
    await act(async () => { $("cmt-message").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect([$("cmt-sheet").hidden, changes.getState().open]).toEqual([true, true]);
    await shut();
  });
});
