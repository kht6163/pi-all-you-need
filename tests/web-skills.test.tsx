// Settings > Skills (Stage 11.1e, D563): web/features/skills in happy-dom with a fake api and a stand-in page (its
// hooks and SSE handlers captured, the projects — one of them on an SSH host —, copyText). The list per scope, the load
// mode segment (POST /api/skills/mode; [Default] sends null), the remote limit on this server's folders, `event: skills`
// loading the shown scope again, ⋯ > Copy path. tests/e2e.d/skills.ts drives it in Chrome.
// (Stage 11.1h) The add sheet (#ssk-add: preview, pick, install, 409 skill_exists asked in the sheet, a refusal's
// reason), the switch off (a line and a link instead of the buttons), a managed row's version and state words, ⋯'s items
// for git / npx / a hand-placed skill, Update's 409 skill_modified asked with its files (force), Previous version from
// the history, Remove asked first, [Check for updates], the automatic check.
// Run: bun run t tests/web-skills.test.tsx
import { beforeEach, describe, expect, test } from "bun:test";
import { settingsTabIcon, settingsTabs } from "./helpers/source.ts";
import { webEnv } from "./helpers/web.ts";
import { standInPage } from "./helpers/imports.ts";

const W = await webEnv();
const { act, render, waitFor, fireEvent } = W;
const regs: [string, number, (...a: any[]) => unknown][] = [];
const sses: [string, number, string, (ev: any) => unknown][] = [];
let did: string[] = [];
/** The confirmations asked (their title and body lines) and the answer the next one gets. */
let asked: { title: string; body: string[] }[] = [];
let answer = true;
const PROJECTS = [
  { id: "p1", name: "one", path: "/w/one" },
  { id: "p2", name: "two", path: "/r/two", display: "/r/two", host: { id: "habcdefghij", name: "box" } },
];
await standInPage({
  on: (h: string, fn: any, o: number) => regs.push([h, o, fn]),
  onSse: (e: string, fn: any, o: { stream: string; order: number }) => sses.push([e, o.order, o.stream, fn]),
  projects: () => PROJECTS, loadProjects: async () => {}, currentSession: () => "", currentProjectId: () => "",
  openSettings: (tab: string) => did.push(`settings:${tab}`),
  copyText: async (s: string) => { did.push(`copy:${s}`); return true; },
  confirmDanger: async (o: any) => { asked.push({ title: o.title(), body: o.body().map((l: [string, string]) => l[1]) }); return answer; },
  openExtension: (id: string) => did.push(`extension:${id}`),
  sheetOpener: () => null, focusBack: () => false, syncInert: () => {},
});
await import("../web/lib/skills-first.ts").then((m) => m.register());
await import("../web/features/skills/index.ts");
const { default: SkillsPane } = await import("../web/features/skills/SkillsPane.tsx");
const S = await import("../web/features/skills/store.ts");
const U = await import("../web/features/skills/state.ts");
const { stores } = await import("../web/core/store.ts");
const { setApi } = await import("../web/core/api.ts");
await W.partsKept("layers");
const A = await import("../web/features/skills/add.ts");
/** The project header menu's skills entry as the hub would collect it (headMenu 28's handler on a fake menu). */
function headItem(p: { id: string }): any {
  const items: any[] = [];
  regs.find(([h, o]) => h === "headMenu" && o === 28)![2]({ item: (o: any) => items.push(o) }, p);
  return items.find((x) => x.act === "skills");
}

type Call = { path: string; method: string; body: any };
let calls: Call[] = [];
let failNext: Error | null = null;
const row = (name: string, source: string, mode: string, modeFrom: string, o: Record<string, unknown> = {}) => ({ name, description: `${name} does things`, source, path: `/x/${name}/SKILL.md`, mode, modeFrom, ...o });
let answers: Record<string, any[]> = {};
const coded = (code: string, params?: Record<string, unknown>) => Object.assign(new Error(code), { code, params });
/** (Stage 11.1h) the switch, the automatic check, and the install routes' answers: a value, an Error thrown, or a function of the call */
let installOn = true;
let autoOn = false;
let routes: Record<string, any> = {};
const C40 = (c: string) => c.repeat(40);

beforeEach(() => {
  calls = []; did = []; failNext = null; asked = []; answer = true; installOn = true; autoOn = false; routes = {};
  try { localStorage.removeItem("piayn.skills.scope"); } catch {}
  S.skillsTab.setState(S.initial());
  answers = {
    "": [row("archify", "builtin", "auto", "frontmatter"), row("mine", "global", "manual", "global"), row("shared", "agents", "auto", "frontmatter")],
    p1: [row("lint", "project", "off", "project"), row("archify", "builtin", "auto", "frontmatter"), row("mine", "global", "manual", "global")],
    p2: [row("lint", "project", "auto", "frontmatter"), row("archify", "builtin", "auto", "frontmatter"), row("mine", "global", "manual", "source"), row("home", "remote-agents", "auto", "frontmatter")],
  };
  setApi(async (path, init) => {
    const c = { path, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null };
    calls.push(c);
    if (failNext && c.method !== "GET") { const e = failNext; failNext = null; throw e; }
    if (path === "/api/skills/mode") return { ok: true, changed: true, name: c.body.name, mode: c.body.mode };
    let r = routes[`${c.method} ${path}`];
    if (typeof r === "function") r = r(c);
    if (r instanceof Error) throw r;
    if (r !== undefined) return r;
    const m = /^\/api\/skills(?:\?project=(\w+))?$/.exec(path);
    if (!m) throw new Error("HTTP 404");
    return { ...(m[1] ? { project: m[1] } : {}), skills: answers[m[1] ?? ""], install: { on: installOn }, check: { auto: autoOn } };
  });
});

const q = <E extends Element = HTMLElement>(s: string) => document.querySelector(s) as E | null;
const sk = (name: string) => q(`#ssk-list [data-skill="${name}"]`);
const radio = (name: string, mode: string) => q<HTMLButtonElement>(`[data-ui-key="mode:${name}:${mode}"]`)!;
const gets = () => calls.filter((c) => c.method === "GET").map((c) => c.path);
async function pane() {
  const host = document.createElement("section");
  host.id = "st-skills";
  document.getElementById("st-skills")?.remove(); // (not the body's other children: the layers' sheet is in it)
  document.body.append(host);
  render(<SkillsPane />, { container: host });
  act(() => { stores().ui.setState((u) => ({ page: "settings", settingsTab: "skills", tabShown: u.tabShown + 1 })); });
  await waitFor(() => expect(!!q("#ssk-list .ssk-row")).toBe(true));
}

describe("Stage 11.1e: Settings > Skills (React)", () => {
  test("the tab right after MCP (wrench), the project header's ⋯ > Skills at 28, `event: skills` at 149 on both streams", () => {
    const tabs = settingsTabs();
    expect([tabs.indexOf("skills") === tabs.indexOf("mcp") + 1 || tabs.indexOf("mcp") < 0, tabs.indexOf("skills") >= 0, settingsTabIcon("skills")]).toEqual([true, true, "wrench"]);
    expect(regs.filter(([h]) => h === "headMenu").map(([h, o]) => `${h} ${o}`)).toEqual(["headMenu 28"]);
    expect(sses.map(([e, o, s]) => `${e} ${o} ${s}`)).toEqual(["skills 149 both"]);
    const it = headItem({ id: "p1" });
    expect([it.icon, W.I18N.t(it.label)]).toEqual(["wrench", W.I18N.t("skills.open")]);
  });

  test("global: this server's rows (source, version only for $PIAYN_HOME/skills, what decided the mode); a segment posts the mode, [Default] null; a failure says why", async () => {
    await pane();
    expect(gets()).toEqual(["/api/skills"]);
    expect([...document.querySelectorAll("#ssk-list .ssk-row")].map((n) => n.getAttribute("data-skill"))).toEqual(["archify", "mine", "shared"]);
    expect([sk("archify")!.querySelector(".ssk-source")!.textContent, sk("archify")!.querySelector(".ssk-version"), sk("mine")!.querySelector(".ssk-version")!.textContent, sk("shared")!.querySelector(".ssk-source")!.textContent])
      .toEqual([W.I18N.t("skills.source.builtin"), null, W.I18N.t("skills.version.local"), "~/.agents"]);
    expect([sk("archify")!.querySelector(".ssk-from")!.textContent, sk("mine")!.querySelector(".ssk-from")!.textContent]).toEqual([W.I18N.t("skills.from.frontmatter"), W.I18N.t("skills.from.global")]);
    expect([radio("archify", "auto").getAttribute("aria-checked"), radio("mine", "manual").getAttribute("aria-checked")]).toEqual(["true", "true"]);
    // [Default] only where the global override decides it
    expect([!!q('[data-ui-key="reset:archify"]'), !!q('[data-ui-key="reset:mine"]')]).toEqual([false, true]);
    fireEvent.click(radio("archify", "off"));
    await waitFor(() => expect(q("#ssk-msg")!.textContent).toBe(W.I18N.t("skills.changed", { name: "archify" })));
    expect(calls.filter((c) => c.method === "POST").map((c) => c.body)).toEqual([{ name: "archify", mode: "off" }]);
    await waitFor(() => expect(gets()).toEqual(["/api/skills", "/api/skills"])); // (the list again after the change)
    fireEvent.click(q('[data-ui-key="reset:mine"]')!);
    await waitFor(() => expect(q("#ssk-msg")!.textContent).toBe(W.I18N.t("skills.resetDone", { name: "mine" })));
    expect(calls.filter((c) => c.method === "POST").at(-1)!.body).toEqual({ name: "mine", mode: null });
    failNext = Object.assign(new Error("x"), { code: "skill_modes_full" });
    fireEvent.click(radio("shared", "manual"));
    await waitFor(() => expect(q("#ssk-msg")!.className).toBe("pv-meta error"));
    expect(q("#ssk-msg")!.textContent).toBe(W.I18N.t("err.skill_modes_full"));
  });

  test("a project's scope: its rows, a mode posted with the project, [Default] for its own override; ⋯ > Skills opens on that project", async () => {
    await pane();
    fireEvent.change(q("#ssk-scope")!, { target: { value: "p1" } });
    await waitFor(() => expect(!!sk("lint")).toBe(true));
    expect([gets().at(-1), localStorage.getItem("piayn.skills.scope"), q(".ssk-scope-hint")!.textContent]).toEqual(["/api/skills?project=p1", "p1", W.I18N.t("skills.scope.projectHint")]);
    expect([!!q('[data-ui-key="reset:lint"]'), !!q('[data-ui-key="reset:mine"]')]).toEqual([true, false]); // (mine: the global override, not this scope's)
    fireEvent.click(radio("lint", "auto"));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    expect(calls.find((c) => c.method === "POST")!.body).toEqual({ name: "lint", mode: "auto", project: "p1" });
    await waitFor(() => expect(q("#ssk-msg")!.textContent).toBe(W.I18N.t("skills.changed", { name: "lint" })));
    // back to global, then the header's ⋯ > Skills of p2: the tab opens on p2
    fireEvent.change(q("#ssk-scope")!, { target: { value: "" } });
    await waitFor(() => expect(!!sk("shared")).toBe(true));
    const it = headItem({ id: "p2" });
    act(() => { it.run({ id: "p2" }); stores().ui.setState((u) => ({ tabShown: u.tabShown + 1 })); });
    await waitFor(() => expect(!!sk("home")).toBe(true));
    expect([did, gets().at(-1), q<HTMLSelectElement>("#ssk-scope")!.value]).toEqual([["settings:skills"], "/api/skills?project=p2", "p2"]);
  });

  test("an SSH project: Auto cannot be picked for this server's folders (said under the row); the host's and the built-in ones can", async () => {
    U.openSkills("p2");
    await pane();
    await waitFor(() => expect(!!sk("home")).toBe(true));
    expect(q(".ssk-scope-hint")!.textContent).toBe(W.I18N.t("skills.scope.remoteHint"));
    expect([radio("mine", "auto").disabled, radio("mine", "off").disabled, radio("home", "auto").disabled, radio("archify", "auto").disabled, radio("lint", "auto").disabled]).toEqual([true, false, false, false, false]);
    const note = sk("mine")!.querySelector(".ssk-note")!;
    expect([note.textContent, sk("mine")!.querySelector('[role="radiogroup"]')!.getAttribute("aria-describedby"), sk("mine")!.querySelector(".ssk-from")!.textContent])
      .toEqual([W.I18N.t("skills.remoteAuto"), note.id, W.I18N.t("skills.from.source")]);
    expect(sk("home")!.querySelector(".ssk-note")).toBe(null);
  });

  test("`event: skills`: the shown scope loads again for its project or a global change, not for another project's", async () => {
    await pane();
    fireEvent.change(q("#ssk-scope")!, { target: { value: "p1" } });
    await waitFor(() => expect(!!sk("lint")).toBe(true));
    const n = gets().length;
    const fire = (data: string) => act(() => { sses[0]![3]({ data }); });
    fire(JSON.stringify({ project: "p2" }));
    await new Promise((r) => setTimeout(r, 20));
    expect(gets().length).toBe(n);
    answers.p1 = [row("lint", "project", "manual", "project")];
    fire(JSON.stringify({ project: "p1" }));
    await waitFor(() => expect(radio("lint", "manual").getAttribute("aria-checked")).toBe("true"));
    fire("{}");
    await waitFor(() => expect(gets().length).toBe(n + 2));
    expect(gets().at(-1)).toBe("/api/skills?project=p1");
  });

  test("⋯: the path and Copy path (the page's copyText); Esc closes it, the focus back on ⋯", async () => {
    await pane();
    const more = q<HTMLButtonElement>('[data-ui-key="more:mine"]')!;
    fireEvent.click(more);
    await waitFor(() => expect(document.activeElement?.getAttribute("data-ui-key")).toBe("copy:mine"));
    expect([more.getAttribute("aria-expanded"), sk("mine")!.querySelector(".ssk-path")!.textContent]).toEqual(["true", "/x/mine/SKILL.md"]);
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() => expect(document.activeElement).toBe(more));
    expect(more.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(more);
    await waitFor(() => expect(!!q('[data-ui-key="copy:mine"]')).toBe(true));
    fireEvent.click(q('[data-ui-key="copy:mine"]')!);
    await waitFor(() => expect(q("#ssk-msg")!.textContent).toBe(W.I18N.t("skills.copied")));
    expect([did, !!q('[data-ui-key="copy:mine"]')]).toEqual([["copy:/x/mine/SKILL.md"], false]);
  });
});

describe("Stage 11.1h: installs — the add sheet, the switch, ⋯'s items, updates (React)", () => {
  const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);
  const posts = (path: string) => calls.filter((c) => c.method === "POST" && c.path === path).map((c) => c.body);
  const keys = (name: string) => [...sk(name)!.querySelectorAll(".ssk-menu-acts button")].map((b) => b.getAttribute("data-ui-key")!.split(":")[0]);
  const managed = () => {
    answers[""] = [
      row("gitty", "global", "auto", "frontmatter", { managed: { kind: "git", id: "git:gitty", ref: "main", short: "0123456789ab", modified: true, update: { commit: C40("f"), at: 1 } } }),
      row("tagged", "global", "auto", "frontmatter", { managed: { kind: "git", id: "git:tagged", ref: "v1.0", short: "aaaaaaaaaaaa", modified: false, update: { newerTag: "v1.1", at: 1 } } }),
      row("npxed", "global", "auto", "frontmatter", { managed: { kind: "npx", id: "npx:npxed", ref: "main", short: "bbbbbbbbbbbb", modified: false } }),
      row("mine", "global", "manual", "global"),
    ];
  };

  test("the switch off: a line with Settings > Extensions instead of [Add skill] and [Check for updates], no automatic check, no Update in ⋯; Remove still there", async () => {
    installOn = false;
    managed();
    await pane();
    expect([q("#ssk-off")!.textContent!.includes(tt("skills.installOff")), !!q('[data-ui-key="add"]'), !!q('[data-ui-key="check"]'), !!q(".ssk-auto")]).toEqual([true, false, false, false]);
    fireEvent.click(q('[data-ui-key="extensions"]')!);
    expect(did).toEqual(["extension:skills-install"]);
    fireEvent.click(q('[data-ui-key="more:gitty"]')!);
    await waitFor(() => expect(!!sk("gitty")!.querySelector(".ssk-menu")).toBe(true));
    expect(keys("gitty")).toEqual(["copy", "remove"]);
    // on: the two buttons, one filled
    installOn = true;
    act(() => { stores().ui.setState((u) => ({ tabShown: u.tabShown + 1 })); });
    await waitFor(() => expect(!!q('[data-ui-key="add"]')).toBe(true));
    expect([q('[data-ui-key="add"]')!.className.includes("btn-primary"), q('[data-ui-key="check"]')!.className.includes("btn-primary"), !!q("#ssk-off"), document.querySelectorAll("#st-skills .btn-primary").length]).toEqual([true, false, false, 1]);
  });

  test("managed rows: kind and version, the state words (an update, a newer tag, modified); ⋯ of git: Update, Previous version, Copy, Remove; npx: no Previous version; a hand-placed one: Copy only", async () => {
    managed();
    await pane();
    const states = (n: string) => [...sk(n)!.querySelectorAll(".ssk-state")].map((x) => `${x.getAttribute("data-state")}:${x.textContent}`);
    expect([sk("gitty")!.querySelector(".ssk-source")!.textContent, sk("gitty")!.querySelector(".ssk-version")!.textContent, sk("npxed")!.querySelector(".ssk-source")!.textContent, sk("mine")!.querySelector(".ssk-version")!.textContent])
      .toEqual(["git", "main · 0123456789ab", "npx", tt("skills.version.local")]);
    expect([states("gitty"), states("tagged"), states("npxed"), states("mine")])
      .toEqual([[`update:${tt("skills.state.update")}`, `modified:${tt("skills.state.modified")}`], [`update:${tt("skills.state.newerTag", { tag: "v1.1" })}`], [], []]);
    for (const [n, want] of [["gitty", ["update", "rollback", "copy", "remove"]], ["npxed", ["update", "copy", "remove"]], ["mine", ["copy"]]] as const) {
      fireEvent.click(q(`[data-ui-key="more:${n}"]`)!);
      await waitFor(() => expect(!!sk(n)!.querySelector(".ssk-menu")).toBe(true));
      expect(keys(n)).toEqual([...want]);
    }
    expect(sk("gitty")!.querySelector('[data-ui-key="remove:gitty"]')?.className ?? "").toBe("");  // (one ⋯ open at a time)
    expect(q('[data-ui-key="copy:mine"]')!.className).toBe("btn btn-sm btn-outline");
    fireEvent.click(q('[data-ui-key="more:gitty"]')!);
    await waitFor(() => expect(document.activeElement?.getAttribute("data-ui-key")).toBe("update:gitty"));
    expect(q('[data-ui-key="remove:gitty"]')!.className).toBe("btn btn-sm btn-outline danger"); // (a neutral button in red words)
  });

  test("Update: 409 skill_modified asks with the changed files; Overwrite posts force; no posts nothing more; skill_busy said", async () => {
    managed();
    let n = 0;
    routes["POST /api/skills/managed/git%3Agitty/update"] = (c: any) => (c.body.force ? { ok: true, id: "git:gitty", changed: true } : (n++, coded("skill_modified", { name: "gitty", files: ["SKILL.md", "run.sh"] })));
    await pane();
    fireEvent.click(q('[data-ui-key="more:gitty"]')!);
    await waitFor(() => expect(!!q('[data-ui-key="update:gitty"]')).toBe(true));
    answer = false;
    fireEvent.click(q('[data-ui-key="update:gitty"]')!);
    await waitFor(() => expect(asked.length).toBe(1));
    expect(asked[0]).toEqual({ title: tt("skills.modified.title", { name: "gitty" }), body: [tt("skills.modified.body", { name: "gitty" }), "SKILL.md", "run.sh"] });
    await waitFor(() => expect(gets().length).toBe(2));
    expect(posts("/api/skills/managed/git%3Agitty/update")).toEqual([{}]);
    answer = true;
    fireEvent.click(q('[data-ui-key="more:gitty"]')!);
    await waitFor(() => expect(!!q('[data-ui-key="update:gitty"]')).toBe(true));
    fireEvent.click(q('[data-ui-key="update:gitty"]')!);
    await waitFor(() => expect(q("#ssk-msg")!.textContent).toBe(tt("skills.updated", { name: "gitty" })));
    expect([posts("/api/skills/managed/git%3Agitty/update"), n]).toEqual([[{}, {}, { force: true }], 2]);
    routes["POST /api/skills/managed/npx%3Anpxed/update"] = coded("skill_busy", { running: "check" });
    fireEvent.click(q('[data-ui-key="more:npxed"]')!);
    await waitFor(() => expect(!!q('[data-ui-key="update:npxed"]')).toBe(true));
    fireEvent.click(q('[data-ui-key="update:npxed"]')!);
    await waitFor(() => expect(q("#ssk-msg")!.textContent).toBe(tt("err.skill_busy")));
    expect(q("#ssk-msg")!.className).toBe("pv-meta error");
  });

  test("Previous version: the history's commits (GET /api/skills/managed), one picked posts its rollback; Remove asks first, then DELETE", async () => {
    managed();
    routes["GET /api/skills/managed"] = { managed: [{ id: "git:gitty", history: [{ commit: C40("1"), at: 1700000000000 }, { commit: C40("2"), at: 1690000000000 }] }] };
    routes["POST /api/skills/managed/git%3Agitty/rollback"] = { ok: true, id: "git:gitty", changed: true };
    routes["DELETE /api/skills/managed/npx%3Anpxed"] = { ok: true, id: "npx:npxed" };
    await pane();
    fireEvent.click(q('[data-ui-key="more:gitty"]')!);
    await waitFor(() => expect(!!q('[data-ui-key="rollback:gitty"]')).toBe(true));
    fireEvent.click(q('[data-ui-key="rollback:gitty"]')!);
    await waitFor(() => expect(sk("gitty")!.querySelectorAll(".ssk-hist-btn").length).toBe(2));
    expect([...sk("gitty")!.querySelectorAll(".ssk-hist-btn code")].map((x) => x.textContent)).toEqual([C40("1").slice(0, 12), C40("2").slice(0, 12)]);
    fireEvent.click(q(`[data-ui-key="to:gitty:${C40("2").slice(0, 12)}"]`)!);
    await waitFor(() => expect(q("#ssk-msg")!.textContent).toBe(tt("skills.rolledBack", { name: "gitty", commit: C40("2").slice(0, 12) })));
    expect(posts("/api/skills/managed/git%3Agitty/rollback")).toEqual([{ commit: C40("2") }]);
    // Remove: asked; no -> nothing; yes -> DELETE
    answer = false;
    fireEvent.click(q('[data-ui-key="more:npxed"]')!);
    await waitFor(() => expect(!!q('[data-ui-key="remove:npxed"]')).toBe(true));
    fireEvent.click(q('[data-ui-key="remove:npxed"]')!);
    await waitFor(() => expect(asked.length).toBe(1));
    expect(asked[0]!.title).toBe(tt("skills.remove.title", { name: "npxed" }));
    expect(calls.filter((c) => c.method === "DELETE")).toEqual([]);
    answer = true;
    fireEvent.click(q('[data-ui-key="more:npxed"]')!);
    await waitFor(() => expect(!!q('[data-ui-key="remove:npxed"]')).toBe(true));
    fireEvent.click(q('[data-ui-key="remove:npxed"]')!);
    await waitFor(() => expect(q("#ssk-msg")!.textContent).toBe(tt("skills.removed", { name: "npxed" })));
    expect(calls.filter((c) => c.method === "DELETE").map((c) => c.path)).toEqual(["/api/skills/managed/npx%3Anpxed"]);
  });

  test("[Check for updates]: what it found said, a failed skill's row says so; the automatic check posts its setting", async () => {
    managed();
    routes["POST /api/skills/check"] = { ok: true, findings: [{ id: "git:gitty", update: { commit: C40("f") } }, { id: "npx:npxed", error: "skill_cli_failed" }] };
    routes["POST /api/skills/auto-check"] = (c: any) => { autoOn = c.body.on; return { ok: true, check: { auto: autoOn } }; };
    await pane();
    fireEvent.click(q('[data-ui-key="check"]')!);
    await waitFor(() => expect(q("#ssk-msg")!.textContent).toBe(tt("skills.check.failed", { count: 1 })));
    expect([posts("/api/skills/check"), [...sk("npxed")!.querySelectorAll(".ssk-state")].map((x) => x.getAttribute("data-state"))]).toEqual([[{}], ["failed"]]);
    expect(q('[data-ui-key="auto:false"]')!.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(q('[data-ui-key="auto:true"]')!);
    await waitFor(() => expect(q('[data-ui-key="auto:true"]')!.getAttribute("aria-checked")).toBe("true"));
    expect(posts("/api/skills/auto-check")).toEqual([{ on: true }]);
  });

  test("[Add skill]: the sheet (its chunk drawn by the layers place), Preview posts the source, each skill's files, size, executables, links, SKILL.md; Install; 409 skill_exists asked in the sheet, Replace posts replace", async () => {
    const PV = {
      previewId: "p".repeat(32), url: "https://example.com/o/r", ref: "v1", refKind: "tag", commit: C40("c"),
      skills: [
        { path: "skills/alpha", name: "alpha", description: "Alpha does things", files: 3, bytes: 2048, executables: ["run.sh"], links: ["docs"], submodules: [], body: "# Alpha\nDo it." },
        { path: "skills/beta", name: "beta", description: "Beta", files: 600, bytes: 1, executables: [], links: [], submodules: [], body: "", refused: "files" },
      ],
    };
    routes["POST /api/skills/preview"] = PV;
    let tries = 0;
    routes["POST /api/skills/install"] = (c: any) => (c.body.replace ? { ok: true, installed: [{ id: "git:alpha", name: "alpha", path: "/h/skills/alpha" }] } : (tries++, coded("skill_exists", { name: "alpha", by: "local" })));
    await pane();
    expect(document.getElementById("ssk-add")).toBe(null); // (nothing of it before it is asked for)
    fireEvent.click(q('[data-ui-key="add"]')!);
    await waitFor(() => expect(!!q("#ssk-add-url") && !q<HTMLElement>("#ssk-add")!.hidden).toBe(true));
    await waitFor(() => expect(document.activeElement?.id).toBe("ssk-add-url"));
    expect([A.addSheet.getState().open, q<HTMLButtonElement>("#ssk-add-preview")!.disabled, q<HTMLButtonElement>("#ssk-add-go")!.disabled, document.querySelectorAll("#ssk-add .btn-primary").length]).toEqual([true, true, true, 1]);
    fireEvent.change(q("#ssk-add-url")!, { target: { value: "https://example.com/o/r" } });
    fireEvent.change(q("#ssk-add-ref")!, { target: { value: "v1" } });
    fireEvent.change(q("#ssk-add-path")!, { target: { value: "skills" } });
    fireEvent.click(q("#ssk-add-preview")!);
    await waitFor(() => expect(document.querySelectorAll("#ssk-add-list .ssk-pv").length).toBe(2));
    expect(posts("/api/skills/preview")).toEqual([{ source: "https://example.com/o/r", ref: "v1", path: "skills" }]);
    const pv = (n: string) => q(`#ssk-add-list [data-skill="${n}"]`)!;
    expect([pv("alpha").querySelector(".ssk-pv-meta")!.textContent, pv("alpha").querySelector(".ssk-pv-exec code")!.textContent, pv("alpha").querySelector("pre")!.textContent, (pv("alpha").querySelector("input") as HTMLInputElement).checked])
      .toEqual([tt("skills.add.size", { count: 3, size: "2.0 KB" }), "run.sh", "# Alpha\nDo it.", true]);
    expect([(pv("beta").querySelector("input") as HTMLInputElement).disabled, pv("beta").querySelector(".ssk-pv-refused")!.textContent]).toEqual([true, tt("skills.add.refused.files")]);
    fireEvent.click(q("#ssk-add-go")!);
    await waitFor(() => expect(!!q("#ssk-add-exists")).toBe(true));
    expect([q("#ssk-add-exists p")!.textContent, q<HTMLButtonElement>("#ssk-add-go")!.disabled, q("#ssk-add-replace")!.className]).toEqual([tt("skills.add.exists", { name: "alpha", by: tt("skills.by.local") }), true, "btn btn-outline danger"]);
    fireEvent.click(q("#ssk-add-replace")!);
    await waitFor(() => expect(A.addSheet.getState().open).toBe(false));
    expect([posts("/api/skills/install"), tries]).toEqual([[{ previewId: PV.previewId, pick: ["alpha"] }, { previewId: PV.previewId, pick: ["alpha"], replace: true }], 1]);
    await waitFor(() => expect(q("#ssk-msg")!.textContent).toBe(tt("skills.installed", { names: "alpha" })));
    expect(q<HTMLElement>("#ssk-add")!.hidden).toBe(true);
  });

  test("the sheet afresh at each opening; a refused source says its reason; Esc closes it", async () => {
    routes["POST /api/skills/preview"] = coded("skill_source_refused", { reason: "scheme" });
    await pane();
    fireEvent.click(q('[data-ui-key="add"]')!);
    await waitFor(() => expect(!!q("#ssk-add-url") && !q<HTMLElement>("#ssk-add")!.hidden).toBe(true));
    expect(q<HTMLInputElement>("#ssk-add-url")!.value).toBe("");
    fireEvent.change(q("#ssk-add-url")!, { target: { value: "git@example.com:o/r" } });
    fireEvent.keyDown(q("#ssk-add-url")!, { key: "Enter" });
    await waitFor(() => expect(q("#ssk-add-err")!.textContent).toBe(tt("skills.refused.scheme")));
    expect([q<HTMLElement>("#ssk-add-err")!.hidden, posts("/api/skills/preview")]).toEqual([false, [{ source: "git@example.com:o/r" }]]);
    routes["POST /api/skills/preview"] = coded("skill_preview_gone");
    fireEvent.click(q("#ssk-add-preview")!);
    await waitFor(() => expect(q("#ssk-add-err")!.textContent).toBe(tt("err.skill_preview_gone")));
    // (Stage 11.1j, SR16 F2) too many skills, too many SKILL.md bytes: said as such
    for (const what of ["skills", "skill_md"]) {
      routes["POST /api/skills/preview"] = coded("skill_too_large", { what });
      fireEvent.click(q("#ssk-add-preview")!);
      await waitFor(() => expect(q("#ssk-add-err")!.textContent).toBe(tt(`skills.tooLarge.${what}`)));
    }
    fireEvent.keyDown(q("#ssk-add-url")!, { key: "Escape" });
    await waitFor(() => expect(A.addSheet.getState().open).toBe(false));
  });
});

describe("Stage 11.1h c2: the add sheet's npx skills tab (React)", () => {
  const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);
  const posts = (path: string) => calls.filter((c) => c.method === "POST" && c.path === path).map((c) => c.body);
  let cli: any = { state: "ready", version: "1.10.1" };
  beforeEach(() => {
    cli = { state: "ready", version: "1.10.1" };
    routes["GET /api/skills"] = () => ({ skills: answers[""], install: { on: installOn }, check: { auto: autoOn }, cli });
  });
  async function npxTab() {
    await pane();
    fireEvent.click(q('[data-ui-key="add"]')!);
    await waitFor(() => expect(!!q("#ssk-add-url") && !q<HTMLElement>("#ssk-add")!.hidden).toBe(true));
    fireEvent.click(q('[data-ui-key="ssk-add-tab:npx"]')!);
    await waitFor(() => expect(!!q("#ssk-add-npx")).toBe(true));
  }

  test("two tabs; npx: one source line, Preview posts it, the CLI's names ticked (owner/repo@skill: that one), Install posts the pick; 409 skill_exists asked the same way; git's fields kept", async () => {
    routes["POST /api/skills/npx/preview"] = (c: any) => ({ previewId: "n".repeat(32), source: "https://github.com/o/r", ...(c.body.source.includes("@") ? { skill: "beta" } : {}), skills: [{ name: "alpha", description: "the alpha" }, { name: "beta", description: "" }] });
    let tries = 0;
    routes["POST /api/skills/npx/install"] = (c: any) => (c.body.replace ? { ok: true, installed: [{ id: "npx:beta", name: "beta", path: "/h/skills/beta" }] } : (tries++, coded("skill_exists", { name: "beta", by: "git" })));
    await pane();
    fireEvent.click(q('[data-ui-key="add"]')!);
    await waitFor(() => expect(!!q("#ssk-add-url")).toBe(true));
    expect([q('[data-ui-key="ssk-add-tab:git"]')!.getAttribute("aria-checked"), q('[data-ui-key="ssk-add-tab:npx"]')!.textContent]).toEqual(["true", tt("skills.add.tab.npx")]);
    fireEvent.change(q("#ssk-add-url")!, { target: { value: "https://example.com/o/r" } });
    fireEvent.click(q('[data-ui-key="ssk-add-tab:npx"]')!);
    await waitFor(() => expect(!!q("#ssk-add-npx")).toBe(true));
    expect([!!q("#ssk-add-url"), q<HTMLInputElement>("#ssk-add-npx")!.placeholder, q(".ssk-add-cli")!.textContent, !!q("#ssk-add-cli")]).toEqual([false, "owner/repo · owner/repo@skill", tt("skills.cli.ready", { version: "1.10.1" }), false]);
    fireEvent.change(q("#ssk-add-npx")!, { target: { value: "o/r" } });
    fireEvent.keyDown(q("#ssk-add-npx")!, { key: "Enter" });
    await waitFor(() => expect(document.querySelectorAll("#ssk-add-list .ssk-pv").length).toBe(2));
    expect([posts("/api/skills/npx/preview"), posts("/api/skills/preview"), q("#ssk-add-go")!.textContent]).toEqual([[{ source: "o/r" }], [], tt("skills.add.installN", { count: 2 })]);
    // owner/repo@skill: only that one ticked
    fireEvent.change(q("#ssk-add-npx")!, { target: { value: "o/r@beta" } });
    expect(q("#ssk-add-list")).toBe(null); // (a changed source: its preview gone)
    fireEvent.click(q("#ssk-add-preview")!);
    await waitFor(() => expect(!!q("#ssk-add-list")).toBe(true));
    expect([...document.querySelectorAll<HTMLInputElement>("#ssk-add-list input")].map((i) => i.checked)).toEqual([false, true]);
    fireEvent.click(q("#ssk-add-go")!);
    await waitFor(() => expect(!!q("#ssk-add-exists")).toBe(true));
    expect(q("#ssk-add-exists p")!.textContent).toBe(tt("skills.add.exists", { name: "beta", by: tt("skills.by.git") }));
    fireEvent.click(q("#ssk-add-replace")!);
    await waitFor(() => expect(A.addSheet.getState().open).toBe(false));
    expect([posts("/api/skills/npx/install"), tries]).toEqual([[{ previewId: "n".repeat(32), pick: ["beta"] }, { previewId: "n".repeat(32), pick: ["beta"], replace: true }], 1]);
    await waitFor(() => expect(q("#ssk-msg")!.textContent).toBe(tt("skills.installed", { names: "beta" })));
    // (the git tab's URL was kept while the npx tab showed: back to git in the same opening)
    expect(A.addSheet.getState().url).toBe("https://example.com/o/r");
  });

  test("the CLI cannot run (missing / changed / no git): said in the tab, the source and Preview off; a raw preview: its output and the names typed; a CLI failure, a refused source in words", async () => {
    cli = { state: "missing" };
    await npxTab();
    expect([q("#ssk-add-cli")!.textContent, q<HTMLInputElement>("#ssk-add-npx")!.disabled, q<HTMLButtonElement>("#ssk-add-preview")!.disabled]).toEqual([tt("skills.cli.missing"), true, true]);
    act(() => A.closeAdd(false));
    cli = { state: "ready", version: "stub" };
    routes["POST /api/skills/npx/preview"] = { previewId: "r".repeat(32), source: "o/r", skills: [], raw: "something the CLI said" };
    routes["POST /api/skills/npx/install"] = { ok: true, installed: [{ id: "npx:one", name: "one", path: "/h/skills/one" }], failed: ["two"] };
    await npxTab();
    fireEvent.change(q("#ssk-add-npx")!, { target: { value: "o/r" } });
    fireEvent.click(q("#ssk-add-preview")!);
    await waitFor(() => expect(!!q("#ssk-add-raw")).toBe(true));
    expect([q("#ssk-add-raw")!.textContent, q<HTMLButtonElement>("#ssk-add-go")!.disabled, !!q("#ssk-add-list")]).toEqual(["something the CLI said", true, false]);
    fireEvent.change(q("#ssk-add-names")!, { target: { value: "one, two one" } });
    expect(q<HTMLButtonElement>("#ssk-add-go")!.disabled).toBe(false);
    fireEvent.click(q("#ssk-add-go")!);
    await waitFor(() => expect(A.addSheet.getState().open).toBe(false));
    expect(posts("/api/skills/npx/install")).toEqual([{ previewId: "r".repeat(32), pick: ["one", "two"] }]);
    await waitFor(() => expect(q("#ssk-msg")!.textContent).toBe(`${tt("skills.installed", { names: "one" })} ${tt("skills.add.someFailed", { names: "two" })}`));
    // failures in words
    await npxTab();
    fireEvent.change(q("#ssk-add-npx")!, { target: { value: "o/r" } });
    routes["POST /api/skills/npx/preview"] = coded("skill_cli_failed", { timeout: true, tail: "…" });
    fireEvent.click(q("#ssk-add-preview")!);
    await waitFor(() => expect(q("#ssk-add-err")!.textContent).toBe(tt("skills.cliTimeout")));
    routes["POST /api/skills/npx/preview"] = coded("skill_source_refused", { reason: "ssh" });
    fireEvent.click(q("#ssk-add-preview")!);
    await waitFor(() => expect(q("#ssk-add-err")!.textContent).toBe(tt("skills.refused.scheme")));
    routes["POST /api/skills/npx/preview"] = coded("skill_source_refused", { reason: "host" });
    fireEvent.click(q("#ssk-add-preview")!);
    await waitFor(() => expect(q("#ssk-add-err")!.textContent).toBe(tt("skills.refused.host")));
    // (Stage 11.1j, SR16 F1) a name the CLI would store under another folder: not ticked, not tickable, said; a typed one refused in words
    routes["POST /api/skills/npx/preview"] = { previewId: "f".repeat(32), source: "o/r", skills: [{ name: "PDF", description: "", refused: "folder" }, { name: "pdf-x", description: "" }] };
    fireEvent.click(q("#ssk-add-preview")!);
    await waitFor(() => expect(document.querySelectorAll("#ssk-add-list .ssk-pv").length).toBe(2));
    const boxes = [...document.querySelectorAll<HTMLInputElement>("#ssk-add-list input")];
    expect([boxes.map((i) => [i.checked, i.disabled]), q('[data-skill="PDF"] .ssk-pv-refused')!.textContent, A.addSheet.getState().pick]).toEqual([[[false, true], [true, false]], tt("skills.add.refused.folder"), ["pdf-x"]]);
    routes["POST /api/skills/npx/install"] = coded("bad_skill_pick", { name: "PDF", reason: "folder" });
    fireEvent.click(q("#ssk-add-go")!);
    await waitFor(() => expect(q("#ssk-add-err")!.textContent).toBe(tt("skills.add.refused.folder")));
    act(() => A.closeAdd(false));
  });

  test("an npx row: its update ({at} only) said; ⋯ without Previous version (managed.rollback false)", async () => {
    answers[""] = [row("npxed", "global", "auto", "frontmatter", { managed: { kind: "npx", id: "npx:npxed", modified: false, update: { at: 5 }, rollback: false } })];
    await pane();
    expect([...sk("npxed")!.querySelectorAll(".ssk-state")].map((x) => x.textContent)).toEqual([tt("skills.state.update")]);
    fireEvent.click(q('[data-ui-key="more:npxed"]')!);
    await waitFor(() => expect(!!q('[data-ui-key="update:npxed"]')).toBe(true));
    expect([!!q('[data-ui-key="rollback:npxed"]'), !!q('[data-ui-key="remove:npxed"]'), !!q('[data-ui-key="copy:npxed"]')]).toEqual([false, true, true]);
  });
});
