// Settings > General > About's update block (Stage 10.9o, D548, D549; design .wt/notes/10.9/design-update.md §4):
// web/features/about/UpdateBlock.tsx in happy-dom with a recording api and a stand-in confirmation — the status line in
// each state, [Update] (the one filled button) only when the checkout can move, else the reason and what to run by hand,
// the notes folded (aria-expanded) and drawn as text only (markup in them never becomes an element; the one link per
// release is the server's GitHub URL), [Check for updates], the daily switch's POST, [Update]'s confirmation and answers,
// and the SSE event (the me store's `update`) that fetches the status again. The page's dot: tests/web-page-me.test.ts;
// the browser: tests/e2e.d/update.ts.
// Run: bun run t tests/web-update.test.tsx
import { afterEach, describe, expect, test } from "bun:test";
import type { UpdateRelease, UpdateStatus } from "../src/shared/update.ts";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";

const W = await webEnv();
const { act, render } = W;
const { UpdateBlock } = await import("../web/features/about/UpdateBlock.tsx");
const { AboutCard } = await import("../web/features/about/AboutCard.tsx");
const { stores } = await import("../web/core/store.ts");
const { setApi } = await import("../web/core/api.ts");
const { relTime } = await import("../web/lib/core-sessions.ts");

const REPO = "kht6163/pi-all-you-need";
const rel = (v: string, notes = `notes of ${v}`): UpdateRelease => ({ tag: `v${v}`, version: v, name: `piayn ${v}`, notes, publishedAt: Date.UTC(2026, 11, 10, 12), url: `https://github.com/${REPO}/releases/tag/v${v}` });
const latestOf = (r: UpdateRelease) => ({ tag: r.tag, version: r.version, name: r.name, publishedAt: r.publishedAt, url: r.url });
/** A status: checked, nothing newer (fields over it). */
const S = (o: Partial<UpdateStatus> = {}): UpdateStatus => ({
  source: REPO, auto: true, checking: false, checkedAt: Date.now() - 3_600_000, current: { version: "2026.12.9" }, disk: { version: "2026.12.9" },
  restartNeeded: false, supervised: false, service: false, releases: [], available: false, ...o,
});
const R2 = rel("2026.12.11"), R1 = rel("2026.12.10");
/** Two newer releases; [Update] can move the checkout. */
const AVAIL = () => S({ releases: [R2, R1], latest: latestOf(R2), available: true, apply: { ok: true, how: "branch" } });

type Answer = unknown | Error | ((body: any) => unknown);
let answers: Record<string, Answer> = {};
const sent: string[] = [];
const apiErr = (code: string, message: string, params?: Record<string, unknown>) => Object.assign(new Error(message), { code, params });
function serve(a: Record<string, Answer>) {
  answers = a;
  setApi(async (path, init) => {
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    sent.push(`${method} ${path}${body !== undefined ? ` ${JSON.stringify(body)}` : ""}`);
    const x = answers[`${method} ${path}`];
    const v = typeof x === "function" ? (x as (b: any) => unknown)(body) : x;
    if (v instanceof Error) throw v;
    if (v === undefined) throw new Error(`HTTP 404 (${method} ${path})`);
    return v;
  });
}
const confirms: any[] = [];
function standIn(yes = true) { setPage({ confirmDanger: async (o: any) => { confirms.push({ title: o.title(), body: o.body(), ok: o.ok(), cancel: o.cancel() }); return yes; } }); }
afterEach(() => { setPage(null); sent.length = 0; confirms.length = 0; });

const showTab = (tab = "general") => act(() => { stores().ui.setState((u) => ({ page: "settings", settingsTab: tab, tabShown: u.tabShown + 1 })); });
const $ = (id: string) => document.getElementById(id) as HTMLElement | null;
const shown = (id: string) => { const n = $(id); return !!n && !n.hidden && !n.closest("[hidden]"); };
const text = (id: string) => $(id)?.textContent ?? "";
const t = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);
async function block(st: UpdateStatus | (() => unknown), more: Record<string, Answer> = {}) {
  serve({ "GET /api/update": st, ...more });
  const r = render(<UpdateBlock />);
  showTab();
  await W.waitFor(() => expect(sent).toContain("GET /api/update"));
  await W.waitFor(() => expect(text("sg-update-status")).not.toBe(""));
  return r;
}

describe("Stage 10.9o: the update block (web/features/about)", () => {
  test("nothing is fetched before the general tab shows; each showing fetches the status again", async () => {
    serve({ "GET /api/update": S() });
    render(<UpdateBlock />);
    showTab("models");
    await act(async () => {});
    expect(sent).toEqual([]);
    showTab();
    await W.waitFor(() => expect(sent).toEqual(["GET /api/update"]));
    showTab("models");
    showTab();
    await W.waitFor(() => expect(sent).toEqual(["GET /api/update", "GET /api/update"]));
  });

  test("the status line in each state (role=status), and what goes with it", async () => {
    const cases: [string, UpdateStatus, string][] = [
      ["never", S({ checkedAt: undefined }), t("update.never")],
      ["current", S(), t("update.current")],
      ["newer", S({ ahead: true, latest: latestOf(R1) }), t("update.newer")],
      ["available", AVAIL(), t("update.available", { version: "2026.12.11" })],
      ["checking", S({ checking: true }), t("update.checking")],
      ["failed", S({ checkedAt: undefined, lastError: { code: "update_unreachable", at: Date.now() } }), t("update.failed", { error: t("update.err.unreachable") })],
      ["off", S({ source: "off", checkedAt: undefined }), t("update.off")],
      ["restart", S({ restartNeeded: true, disk: { version: "2026.12.11" } }), t("update.restartNeeded", { version: "2026.12.11" })],
      ["applying", { ...AVAIL(), apply: undefined, applying: { step: "deps", since: Date.now() } }, t("update.applying", { step: t("update.step.deps") })], // (no `apply` while one runs)
    ];
    for (const [name, st, want] of cases) {
      const r = await block(st);
      expect([name, text("sg-update-status"), $("sg-update-status")!.getAttribute("role")]).toEqual([name, want, "status"]);
      // off: neither [Check for updates] nor the switch; applying: no button can be pressed
      expect([name, shown("sg-update-check"), shown("sg-update-auto")]).toEqual([name, name !== "off", name !== "off"]);
      if (name === "applying") expect([($("sg-update-apply") as HTMLButtonElement | null)?.disabled ?? "no [Update]", ($("sg-update-check") as HTMLButtonElement).disabled]).toEqual([true, true]);
      r.unmount();
      sent.length = 0;
    }
  });

  test("a check that failed after a good one: the last result stays, the failure under it; the last check's time", async () => {
    const st = S({ lastError: { code: "update_rate_limited", at: Date.now() } });
    await block(st);
    expect(text("sg-update-status")).toBe(t("update.current"));
    expect(text("sg-update-msg")).toBe(t("update.failed", { error: t("update.err.rate_limited") }));
    expect(text("sg-update-last")).toBe(t("update.lastChecked", { when: relTime(st.checkedAt) }));
  });

  test("[Update] is the one filled button and only when the checkout can move; [Check for updates] is outlined", async () => {
    await block(AVAIL());
    const apply = $("sg-update-apply") as HTMLButtonElement, check = $("sg-update-check") as HTMLButtonElement;
    expect([shown("sg-update-apply"), apply.className, apply.textContent, check.className, check.textContent]).toEqual([true, "btn btn-primary", t("update.apply"), "btn btn-outline", t("update.check")]);
    expect(document.querySelectorAll("#sg-update .btn-primary").length).toBe(1);
    expect([shown("sg-update-commands"), shown("sg-update-msg")]).toEqual([false, false]);
  });

  test("cannot move the checkout: no [Update]; the reason and what to run by hand in a pre; not a checkout: the release page", async () => {
    const commands = ["cd /srv/piayn", "git stash", "git pull --ff-only"];
    let r = await block({ ...AVAIL(), apply: { ok: false, code: "update_dirty", params: { count: 2, files: ["a.ts", "b.ts"], commands } } });
    expect($("sg-update-apply")).toBeNull();
    expect(text("sg-update-msg")).toBe(t("update.err.dirty", { count: 2 }));
    const pre = $("sg-update-commands")!;
    expect([shown("sg-update-commands"), pre.tagName, pre.className.split(" ").includes("term"), pre.textContent]).toEqual([true, "PRE", true, commands.join("\n")]);
    expect(document.querySelector("#sg-update a.sg-update-open")).toBeNull();
    r.unmount();
    r = await block({ ...AVAIL(), apply: { ok: false, code: "update_not_git", params: {} } });
    expect([$("sg-update-apply"), text("sg-update-msg"), shown("sg-update-commands")]).toEqual([null, t("update.err.not_git"), false]);
    const a = document.querySelector("#sg-update a.sg-update-open") as HTMLAnchorElement;
    expect([a.getAttribute("href"), a.target, a.rel]).toEqual([R2.url, "_blank", "noopener noreferrer"]);
    r.unmount();
  });

  test("the notes: folded (aria-expanded), opened by their toggle; markup in them is text; one link per release, the server's GitHub URL", async () => {
    const evil = `<script>window.__pwned = 1</script>\n<img src=x onerror="window.__pwned = 2">\n**bold** [x](javascript:alert(1)) https://evil.example/`;
    await block(S({ releases: [rel("2026.12.11", evil), { ...R1, url: "javascript:alert(1)" }], latest: latestOf(R2), available: true, apply: { ok: true, how: "branch" }, more: true }));
    const tg = $("sg-update-notes-toggle") as HTMLButtonElement;
    expect([tg.tagName, tg.getAttribute("aria-expanded"), tg.getAttribute("aria-controls"), tg.textContent, shown("sg-update-notes")]).toEqual(["BUTTON", "false", "sg-update-notes", t("update.notes", { count: 2 }), false]);
    act(() => tg.click());
    expect([tg.getAttribute("aria-expanded"), shown("sg-update-notes")]).toEqual(["true", true]);
    const notes = $("sg-update-notes")!;
    expect(notes.querySelectorAll("script, img, b, strong").length).toBe(0);
    expect(notes.textContent).toContain(evil);
    expect((globalThis as any).__pwned).toBeUndefined();
    const links = [...notes.querySelectorAll("a")] as HTMLAnchorElement[];
    expect(links.map((a) => [a.getAttribute("href"), a.target, a.rel, a.textContent])).toEqual([[`https://github.com/${REPO}/releases/tag/v2026.12.11`, "_blank", "noopener noreferrer", t("update.openRelease")]]); // (not a GitHub URL: no link)
    expect(notes.textContent).toContain("2026.12.10");
    expect(notes.textContent).toContain(t("update.notesMore"));
    act(() => tg.click());
    expect([tg.getAttribute("aria-expanded"), shown("sg-update-notes")]).toEqual(["false", false]);
  });

  test("the daily switch POSTs {auto} and follows the answer; [Check for updates] POSTs and shows the new status, or its refusal", async () => {
    let now = S(); // (the server's status: GET answers it)
    await block(() => now, {
      "POST /api/update": (b: any) => { now = { ...now, auto: b.auto }; return { ok: true, status: now }; },
      "POST /api/update/check": () => { now = { ...AVAIL(), auto: now.auto }; const { apply: _, ...s } = now; return { ok: true, status: s }; },
    });
    const box = $("sg-update-auto") as HTMLInputElement;
    expect([box.type, box.checked, box.closest("label")!.className.split(" ")[0]]).toEqual(["checkbox", true, "ui-check"]);
    act(() => box.click());
    await W.waitFor(() => expect(sent).toContain('POST /api/update {"auto":false}'));
    await W.waitFor(() => expect(box.checked).toBe(false));
    act(() => ($("sg-update-check") as HTMLButtonElement).click());
    await W.waitFor(() => expect(text("sg-update-status")).toBe(t("update.available", { version: "2026.12.11" })));
    await W.waitFor(() => expect(shown("sg-update-apply")).toBe(true)); // (the check's answer has no `apply`: GET again)
    expect(sent.slice(-2)).toEqual(["POST /api/update/check {}", "GET /api/update"]);
    answers["POST /api/update/check"] = apiErr("update_too_soon", "updates were just checked");
    act(() => ($("sg-update-check") as HTMLButtonElement).click());
    await W.waitFor(() => expect(text("sg-update-msg")).toBe(t("update.err.too_soon")));
    expect($("sg-update-msg")!.className).toContain("error");
  });

  test("[Update]: the confirmation (its body by how the server runs); no: nothing sent; yes: POST {tag}, by hand: the done line and the status again", async () => {
    standIn(false);
    await block(AVAIL(), { "POST /api/update/apply": () => ({ ok: true, from: {}, to: { tag: "v2026.12.11" }, installed: false, restart: "manual" }) });
    act(() => ($("sg-update-apply") as HTMLButtonElement).click());
    await W.waitFor(() => expect(confirms.length).toBe(1));
    expect(confirms[0]).toEqual({ title: t("update.confirmTitle"), body: [["", t("update.confirmManual", { from: "2026.12.9", to: "2026.12.11", repo: REPO })]], ok: t("update.apply"), cancel: t("ctx.cancel") });
    await act(async () => {});
    expect(sent.filter((s) => s.startsWith("POST"))).toEqual([]);
    standIn(true);
    answers["GET /api/update"] = S({ restartNeeded: true, disk: { version: "2026.12.11" }, latest: latestOf(R2) });
    act(() => ($("sg-update-apply") as HTMLButtonElement).click());
    await W.waitFor(() => expect(sent).toContain('POST /api/update/apply {"tag":"v2026.12.11"}'));
    await W.waitFor(() => expect(text("sg-update-msg")).toBe(t("update.doneManual")));
    await W.waitFor(() => expect(text("sg-update-status")).toBe(t("update.restartNeeded", { version: "2026.12.11" })));
    expect($("sg-update-apply")).toBeNull();
  });

  test("supervised: the confirmation says it restarts; a check that failed: the reason, rolled back, the output", async () => {
    standIn(true);
    const fail = apiErr("update_check_failed", "the new code did not start", { stage: "start", detail: "error: boom\n  at x.ts:1", rolledBack: true, installed: false });
    await block({ ...AVAIL(), supervised: true }, { "POST /api/update/apply": fail });
    act(() => ($("sg-update-apply") as HTMLButtonElement).click());
    await W.waitFor(() => expect(text("sg-update-msg")).not.toBe(""));
    expect(confirms[0].body).toEqual([["", t("update.confirm", { from: "2026.12.9", to: "2026.12.11", repo: REPO })]]);
    expect(text("sg-update-msg")).toBe(`${t("update.err.check_failed")} ${t("update.rolledBack")}`);
    expect([shown("sg-update-detail"), $("sg-update-detail")!.tagName, text("sg-update-detail")]).toEqual([true, "PRE", "the new code did not start\n\nerror: boom\n  at x.ts:1"]);
    expect(($("sg-update-apply") as HTMLButtonElement).disabled).toBe(false);
  });

  test("(Stage 13.2f) not rolled back, or the dependencies not restored: never \"restart to run it\" — not to restart, and what to run, where; after a failed [Update] and on a page opened later (one that ran when idle)", async () => {
    standIn(true);
    const back = "git reset --keep 1111111", deps = "bun install --frozen-lockfile", pkg = "bun install -g pi-all-you-need@2026.12.9";
    const last = { at: 1, ok: false, code: "update_check_failed", rolledBack: false, from: { version: "2026.12.9" }, to: { tag: "v2026.12.11" } };
    const stuck = (unfinished: UpdateStatus["unfinished"]) => S({ restartNeeded: true, disk: { version: "2026.12.11" }, last, unfinished });
    for (const [st, line, commands, hint] of [
      [stuck({ what: "back", commands: [back, deps] }), "update.notBack", [back, deps], "update.commandsHint"],
      [stuck({ what: "back", commands: [pkg] }), "update.notBack", [pkg], "update.commandsHintPackage"],
      [stuck({ what: "back" }), "update.notBack", [], undefined],
      [{ ...AVAIL(), unfinished: { what: "deps", commands: [deps] } }, "update.depsNotBack", [deps], "update.commandsHint"],
    ] as [UpdateStatus, string, string[], string | undefined][]) {
      const r = await block(st);
      expect([text("sg-update-status"), text("sg-update-commands"), shown("sg-update-commands"), document.querySelector(".sg-update-hint")?.textContent]).toEqual([t(line), commands.join("\n"), commands.length > 0, hint && t(hint)]);
      r.unmount();
    }
    // (Stage 13.3e) git's lock file: said before the commands it refuses
    const r = await block(stuck({ what: "back", lock: ".git/index.lock", commands: [back, deps] }));
    expect([document.querySelector(".sg-update-hint")?.textContent, text("sg-update-commands")]).toEqual([`${t("update.lockLeft", { path: ".git/index.lock" })} ${t("update.commandsHint")}`, `${back}\n${deps}`]);
    r.unmount();
    await block(AVAIL(), { "POST /api/update/apply": () => { answers["GET /api/update"] = stuck({ what: "back", commands: [back, deps] }); return apiErr("update_check_failed", "no", { stage: "start", detail: "", rolledBack: false }); } });
    act(() => ($("sg-update-apply") as HTMLButtonElement).click());
    await W.waitFor(() => expect(text("sg-update-status")).toBe(t("update.notBack")));
    expect([text("sg-update-msg"), text("sg-update-commands"), $("sg-update-apply")]).toEqual([t("update.err.check_failed"), `${back}\n${deps}`, null]);
  });

  test("(D551) a bun package install: the confirmation says bun installs it from npm or GitHub; a refusal's commands are a terminal's; its step and texts", async () => {
    standIn(false);
    let r = await block({ ...AVAIL(), supervised: true, apply: { ok: true, how: "package", via: "npm" } });
    act(() => ($("sg-update-apply") as HTMLButtonElement).click());
    await W.waitFor(() => expect(confirms.length).toBe(1));
    expect(confirms[0].body).toEqual([["", t("update.confirmPackage", { from: "2026.12.9", to: "2026.12.11", where: "npm" })]]);
    expect(confirms[0].body[0][1]).toContain("npm");
    r.unmount();
    r = await block({ ...AVAIL(), apply: { ok: true, how: "package", via: "github" } });
    act(() => ($("sg-update-apply") as HTMLButtonElement).click());
    await W.waitFor(() => expect(confirms.length).toBe(2));
    expect(confirms[1].body).toEqual([["", t("update.confirmPackageManual", { from: "2026.12.9", to: "2026.12.11", where: "GitHub" })]]);
    r.unmount();
    const commands = ["bun install -g github:kht6163/pi-all-you-need#v2026.12.11"];
    r = await block({ ...AVAIL(), apply: { ok: false, code: "update_fork_install", params: { repo: "someone/fork", commands } } });
    expect([$("sg-update-apply"), text("sg-update-msg"), text("sg-update-commands")]).toEqual([null, t("update.err.fork_install", { repo: "someone/fork" }), commands[0]]);
    expect(document.querySelector(".sg-update-hint")!.textContent).toBe(t("update.commandsHintPackage"));
    r.unmount();
    r = await block({ ...AVAIL(), apply: undefined, applying: { step: "install", since: Date.now() } });
    expect(text("sg-update-status")).toBe(t("update.applying", { step: t("update.step.install") }));
    r.unmount();
    for (const l of ["ko", "en", "ja", "zh-CN"]) {
      const d = (globalThis as any).PiaynLocales[l] as Record<string, string>;
      for (const k of ["update.step.install", "update.confirmPackage", "update.confirmPackageManual", "update.commandsHintPackage", ...["unmanaged", "local_install", "fork_install", "not_writable", "not_published", "no_provenance", "registry", "install", "install_version"].map((c) => `update.err.${c}`), ...["", ".checkout", ".npm", ".github", ".package", ".tree"].map((s) => `about.install${s}`)]) expect([l, k, typeof d[k]]).toEqual([l, k, "string"]);
    }
  });

  test("the SSE event (the me store's update) fetches the status again; its step shows at once", async () => {
    await block(AVAIL());
    const n = sent.length;
    act(() => { stores().me.setState({ update: { available: true, version: "2026.12.11", applying: { step: "fetch", since: Date.now() }, restartNeeded: false } } as any); });
    expect(text("sg-update-status")).toBe(t("update.applying", { step: t("update.step.fetch") }));
    await W.waitFor(() => expect(sent.length).toBe(n + 1));
    expect(sent.at(-1)).toBe("GET /api/update");
  });

  test("About draws it under its rows (one lazy chunk); its texts are in every dictionary, none in the first part's err.*", async () => {
    serve({ "GET /api/version": { version: "2026.12.9" }, "GET /api/update": S() });
    const section = document.createElement("section");
    section.id = "sg-about-card";
    document.body.append(section);
    render(<AboutCard />, { container: section });
    showTab();
    await W.waitFor(() => expect(text("sg-update-status")).toBe(t("update.current")));
    expect([...section.children].map((c) => c.id)).toEqual(["sg-about-h", "sg-about", "sg-about-msg", "sg-update"]);
    for (const l of ["ko", "en", "ja", "zh-CN"]) {
      const d = (globalThis as any).PiaynLocales[l] as Record<string, string>;
      expect([l, Object.keys(d).filter((k) => k.startsWith("err.update_"))]).toEqual([l, []]);
      for (const k of ["update.title", "update.check", "update.apply", "update.available", "update.err.dirty", "update.step.deps"]) expect([l, k, typeof d[k]]).toEqual([l, k, "string"]);
    }
  });
});
