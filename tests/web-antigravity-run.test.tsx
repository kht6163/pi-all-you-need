// Antigravity's run view (Stage 9.5m, D451; web/features/antigravity: index.ts's registrations, open.ts's door, the lazy
// RunSheet.tsx + store.ts) in happy-dom with a fake api and a fake vanilla page: nothing of the sheet before a run is
// opened; opened: the head, the task, the steps (words, a tool call folded with its output and exit code, the plan),
// the report and the result; the run printed (bg-output 154): only what changed since its revision, merged; another
// task's output: no request; Stop (the background route); the steer field (9.5k's route) or why it cannot take one, the steers sent;
// the session closed (174): the sheet closes. Server: tests/antigravity.test.ts; the panel's View steps: tests/e2e.d/background.ts.
// Run: bun run t tests/web-antigravity-run.test.tsx
import { afterAll, describe, expect, test } from "bun:test";
import { setPage } from "../web/core/page-ref.ts";
import { webEnv } from "./helpers/web.ts";

const W = await webEnv();
const { act, waitFor } = W;
const app = document.createElement("div");
app.id = "app";
document.body.append(app);

const page = {
  hooks: [] as [string, number][],
  fns: new Map<string, (...a: any[]) => any>(),
  sse: [] as [string, string, number][],
  sseFns: new Map<string, (ev: { data: unknown }) => void>(),
  overlays: [] as [string, Record<string, number>][],
  layers: [] as [string, () => void][],
};
setPage({
  on: (name: string, fn: any, order: number) => { page.hooks.push([name, order]); page.fns.set(name, fn); },
  onSse: (event: string, fn: any, o: { stream: string; order: number }) => { page.sse.push([event, o.stream, o.order]); page.sseFns.set(`${event}:${o.order}`, fn); },
  overlay: (name: string, o: { closeOn: Record<string, number> }) => page.overlays.push([name, o.closeOn]),
  backStack: { open: (k: string, c: () => void) => { page.layers.push([k, c]); }, close: async (k: string) => { page.layers = page.layers.filter(([x]) => x !== k); }, has: () => false },
  sheetOpener: () => null, focusBack: () => true, syncInert: () => {},
  currentSession: () => "5",
  knownSessions: () => [{ id: "5", title: "five" }],
  renderSessions: () => {},
  handlers: () => [],
});
afterAll(() => { setPage(null); });
await act(async () => { await import("../web/features/antigravity/index.ts"); });
await W.partsKept("layers");
const TW = await import("../web/core/test-window.ts");
const OPEN = await import("../web/features/antigravity/open.ts");
const { partsOf } = await import("../web/core/places.tsx");
const { setApi } = await import("../web/core/api.ts");

const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);
const $ = (id: string) => document.getElementById(id) as HTMLElement;
const ev = (o: unknown) => ({ data: JSON.stringify(o) });
const run = (more: Record<string, unknown> = {}) => ({ id: "bgx1", status: "running", code: null, startedAt: Date.now() - 4000, folder: "", mode: "plan", model: "gemini-4-flash", agent: "", ...more });
const META = { conversationId: "0b8d5a3e-1f2a-4c3b-9d8e-7f6a5b4c3d2e", model: "gemini-4-flash", agent: "default", mode: "plan", usage: { input: 1200, output: 300, thinking: 40, cacheRead: 5000, total: 1500 }, steps: 3 };
const STEPS = [
  { key: "s0", seq: 0, rev: 2, kind: "user", state: "DONE", opening: true },
  { key: "s1", seq: 1, rev: 3, kind: "text", state: "ACTIVE", text: "I will look at the files.", thinking: 40 },
  { key: "s2", seq: 2, rev: 5, kind: "tool", state: "DONE", name: "run_command", detail: "ls -la", args: { CommandLine: "ls -la" }, output: "a.txt\n", exit: 2 },
  { key: "s3", seq: 3, rev: 6, kind: "plan", state: "DONE", name: "update_steps", plan: [{ title: "Look", status: "done" }, { title: "Report", status: "in_progress" }] },
];
/** A fake api: steps answers in turn (`answers`), every other path by `other`; the paths asked for. */
function fake(answers: unknown[], other: (path: string, init?: RequestInit) => unknown = () => ({ ok: true })) {
  const asked: { path: string; body?: unknown }[] = [];
  setApi(async (path, init) => {
    asked.push({ path, ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) });
    if (path.includes("/antigravity/") && path.includes("/steps?")) return answers.length > 1 ? answers.shift() : answers[0];
    return other(path, init);
  });
  return asked;
}
const first = (more: Record<string, unknown> = {}) => ({ gen: "g1", rev: 6, fresh: true, more: false, gone: 0, brief: "Look at the notes and report.", steps: STEPS, meta: META, summary: "1 model calls, 1 commands", run: run(), steer: { route: true, can: false, reason: "not_worker" }, steers: [], ...more });

describe("Antigravity's run view (React)", () => {
  test("registered: the layers part (14), bg-output 154 and open 164 on the session's stream, sessionClose 174, the overlay agy-run; openAgyRun by name; no chunk (no sheet drawn) before a run opens", () => {
    // (Stage 9.5l's registrations in the same index.ts: tests/web-antigravity-settings.test.tsx)
    expect(page.hooks.filter(([n]) => n === "sessionClose")).toEqual([["sessionClose", 174]]);
    expect(page.sse).toEqual([["bg-output", "session", 154], ["open", "session", 164]]);
    expect(page.overlays.filter(([n]) => n === "agy-run")).toEqual([["agy-run", { login: 84, hashchange: 54, "open:overlay": 54, "open:launcher": 64, "open:settings": 54, settings: 64 }]]);
    expect(typeof TW.exposed().openAgyRun).toBe("function");
    expect([OPEN.runMod(), OPEN.gate.getState().on, $("agy-run"), partsOf("layers").length]).toEqual([null, false, null, 2]);
  });

  test("opened: the head, the task, the steps, a tool call with its output and exit code; no steer field while it cannot take a message (why not)", async () => {
    const asked = fake([first()]);
    await act(async () => { OPEN.openAgyRun("5", "bgx1"); });
    await waitFor(() => expect($("agy-run")?.hidden).toBe(false));
    await waitFor(() => expect(document.querySelectorAll("#agy-run .agy-step").length).toBe(4));
    expect(asked[0]!.path).toBe("/api/sessions/5/antigravity/bgx1/steps?since=0&tail=300");
    expect($("agy-run-title").textContent).toBe(tt("agy.run.title", { id: "bgx1" }));
    expect(document.querySelector("#agy-run .agy-run-meta")!.textContent).toContain("gemini-4-flash · default · plan");
    expect(document.querySelector("#agy-run .agy-run-brief pre")!.textContent).toBe("Look at the notes and report.");
    const kinds = [...document.querySelectorAll<HTMLElement>("#agy-run .agy-step")].map((x) => `${x.dataset.kind}:${x.dataset.state}`);
    expect(kinds).toEqual(["user:DONE", "text:ACTIVE", "tool:DONE", "plan:DONE"]);
    expect(document.querySelector('#agy-run [data-kind="user"]')!.textContent).toContain(tt("agy.run.taskStep"));
    const tool = document.querySelector('#agy-run [data-kind="tool"]')!;
    expect([tool.querySelector(".agy-step-detail")!.textContent, tool.querySelector(".badge")!.textContent]).toEqual(["ls -la", tt("agy.run.exit", { code: 2 })]);
    expect([...tool.querySelectorAll("pre")].map((p) => p.textContent)).toEqual([JSON.stringify({ CommandLine: "ls -la" }, null, 2), "a.txt\n"]);
    expect([...document.querySelectorAll("#agy-run .agy-plan li")].map((x) => x.getAttribute("data-status"))).toEqual(["done", "in_progress"]);
    expect(document.querySelector("#agy-run .agy-steer")).toBeNull();
    expect(document.querySelector("#agy-run .agy-steer-off")!.textContent).toBe(tt("agy.run.steerWhy.not_worker"));
    expect((document.querySelector("#agy-run .agy-run-stop") as HTMLButtonElement).hidden).toBe(false);
    expect(page.layers.map(([k]) => k)).toContain("agy-run");
  });

  test("the run printed: what changed since its revision, merged; another task's output: no request; then it ended: the report and the result", async () => {
    const done = { key: "s1", seq: 1, rev: 8, kind: "text", state: "DONE", text: "I will look at the files. Done." };
    const asked = fake([{ gen: "g1", rev: 8, fresh: false, more: false, gone: 0, steps: [done], meta: { ...META, report: { status: "done", files: ["a.txt"] }, result: { status: "SUCCESS", turns: 1 } }, summary: "", run: run({ status: "exited", code: 0 }), steer: { route: false, can: false } }]);
    const out = page.sseFns.get("bg-output:154")!;
    await act(async () => { out(ev({ id: "5", task: "bgother", from: 0, to: 9, text: "x" })); });
    await act(async () => { await new Promise((r) => setTimeout(r, 350)); });
    expect(asked).toEqual([]);
    out(ev({ id: "5", task: "bgx1", from: 0, to: 9, text: "x" }));
    await waitFor(() => expect(document.querySelector("#agy-run .agy-report")).not.toBeNull());
    expect(asked.map((a) => a.path)).toEqual(["/api/sessions/5/antigravity/bgx1/steps?since=6&gen=g1&tail=300"]);
    expect(document.querySelectorAll("#agy-run .agy-step").length).toBe(4);
    expect(document.querySelector('#agy-run [data-kind="text"] .agy-step-text')!.textContent).toBe("I will look at the files. Done.");
    expect([...document.querySelectorAll("#agy-run .agy-report dt")].map((x) => x.textContent)).toEqual(["status", "files"]);
    expect(document.querySelector("#agy-run .agy-run-result")!.textContent).toBe(tt("agy.run.result", { status: "SUCCESS", turns: 1 }));
    expect((document.querySelector("#agy-run .agy-run-stop") as HTMLButtonElement).hidden).toBe(true);
  });

  test("Stop posts the background route's stop; the steer field (9.5k's route) sends to it; the steers it was sent", async () => {
    const asked = fake([first({ steer: { route: true, can: true }, steers: [{ ts: 1, from: "agent", message: "Earlier note.", delivered: true }] })]);
    await act(async () => { OPEN.openAgyRun("5", "bgx1"); });
    await waitFor(() => expect(document.querySelector("#agy-run .agy-steer")).not.toBeNull());
    expect(document.querySelector("#agy-run .agy-steers-item")!.textContent).toBe(`${tt("agy.run.steerAgent")} · ${tt("agy.run.steerDelivered")} Earlier note.`);
    await act(async () => { (document.querySelector("#agy-run .agy-run-stop") as HTMLButtonElement).click(); });
    await waitFor(() => expect($("agy-run").querySelector(".agy-run-msg")!.textContent).toBe(tt("agy.run.stopped")));
    expect(asked.find((a) => a.path === "/api/sessions/5/background/stop")?.body).toEqual({ id: "bgx1" });
    const reads = () => asked.filter((a) => a.path.includes("/steps?")).length;
    await waitFor(() => expect(reads()).toBe(2)); // (read again after the stop)
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    const box = document.getElementById("agy-steer-text") as HTMLTextAreaElement;
    await act(async () => { W.fireEvent.change(box, { target: { value: "Use the second file." } }); });
    await act(async () => { (document.querySelector("#agy-run .agy-steer button") as HTMLButtonElement).click(); });
    await waitFor(() => expect($("agy-run").querySelector(".agy-run-msg")!.textContent).toBe(tt("agy.run.steerSent")));
    expect(asked.find((a) => a.path === "/api/sessions/5/antigravity/bgx1/steer")?.body).toEqual({ message: "Use the second file." });
    await waitFor(() => expect(reads()).toBe(3));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  });

  test("output that keeps coming (a piece every 100 ms) is read every 300 ms, not put off by each piece", async () => {
    const asked = fake([first()]);
    await act(async () => { OPEN.openAgyRun("5", "bgx1"); });
    await waitFor(() => expect(asked.length).toBe(1));
    const out = page.sseFns.get("bg-output:154")!;
    await act(async () => { for (let i = 0; i < 9; i++) { out(ev({ id: "5", task: "bgx1", from: i, to: i + 1, text: "x" })); await new Promise((r) => setTimeout(r, 100)); } });
    expect(asked.length).toBeGreaterThanOrEqual(3);
    await act(async () => { await new Promise((r) => setTimeout(r, 350)); });
  });

  test("the session closed (sessionClose 174): the sheet closes", async () => {
    fake([first()]);
    await act(async () => { OPEN.openAgyRun("5", "bgx1"); });
    await waitFor(() => expect($("agy-run").hidden).toBe(false));
    await act(async () => { page.fns.get("sessionClose")!("5"); });
    await waitFor(() => expect($("agy-run").hidden).toBe(true));
  });
});
