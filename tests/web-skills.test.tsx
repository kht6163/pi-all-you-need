// Settings > Skills (Stage 11.1e, D563): web/features/skills in happy-dom with a fake api and a stand-in page (its
// hooks and SSE handlers captured, the projects — one of them on an SSH host —, copyText). The list per scope, the load
// mode segment (POST /api/skills/mode; [Default] sends null), the remote limit on this server's folders, `event: skills`
// loading the shown scope again, ⋯ > Copy path. tests/e2e.d/skills.ts drives it in Chrome.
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
});
await import("../web/lib/skills-first.ts").then((m) => m.register());
await import("../web/features/skills/index.ts");
const { default: SkillsPane } = await import("../web/features/skills/SkillsPane.tsx");
const S = await import("../web/features/skills/store.ts");
const U = await import("../web/features/skills/state.ts");
const { stores } = await import("../web/core/store.ts");
const { setApi } = await import("../web/core/api.ts");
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

beforeEach(() => {
  calls = []; did = []; failNext = null;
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
    const m = /^\/api\/skills(?:\?project=(\w+))?$/.exec(path);
    if (!m) throw new Error("HTTP 404");
    return { ...(m[1] ? { project: m[1] } : {}), skills: answers[m[1] ?? ""] };
  });
});

const q = <E extends Element = HTMLElement>(s: string) => document.querySelector(s) as E | null;
const sk = (name: string) => q(`#ssk-list [data-skill="${name}"]`);
const radio = (name: string, mode: string) => q<HTMLButtonElement>(`[data-ui-key="mode:${name}:${mode}"]`)!;
const gets = () => calls.filter((c) => c.method === "GET").map((c) => c.path);
async function pane() {
  const host = document.createElement("section");
  host.id = "st-skills";
  document.body.replaceChildren(host);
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
