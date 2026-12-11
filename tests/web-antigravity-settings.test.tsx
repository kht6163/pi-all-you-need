// Antigravity's settings sheet and run card (Stage 9.5l, D451; web/features/antigravity: index.ts's registrations,
// set-open.ts's door, the lazy SettingsSheet.tsx + set-store.ts, asks.ts's store, the lazy Card.tsx) in happy-dom with a
// fake api and a fake vanilla page: registered at extCard 14, toolCard 54, state 204 and the overlay agy-settings,
// nothing of the sheet before it opens; the switch's card gets its Settings button (only antigravity's); opened: the
// warning, agy found with its version, the settings (plan, isolation, a card for each run), agy's models by family and
// agents; a mode saved at once (the spec read again); Approve posts the spec's hash; the worker's Install shows its
// folder, files, hashes and hook commands first and posts that hash; Refresh asks agy again; a refused lookup says why;
// the run card on an antigravity call's tool card while the state has it (task, folder, mode, isolation), Allow and
// Decline posting its id, a card gone said in words, nothing for another call. Server: tests/antigravity.test.ts;
// in the browser: tests/e2e.d/ext-switches.ts. Run: bun run t tests/web-antigravity-settings.test.tsx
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
  overlays: [] as [string, Record<string, number>][],
  layers: [] as [string, () => void][],
};
setPage({
  on: (name: string, fn: any, order: number) => { page.hooks.push([name, order]); page.fns.set(`${name}:${order}`, fn); },
  onSse: () => {},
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
const SET = await import("../web/features/antigravity/set-open.ts");
const { setApi } = await import("../web/core/api.ts");
const { stores } = await import("../web/core/store.ts");

const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);
const $ = (id: string) => document.getElementById(id) as HTMLElement;
const q = <T extends Element = HTMLElement>(s: string) => document.querySelector<T>(s)!;
const HASH = "a".repeat(64), HASH2 = "b".repeat(64), WHASH = "c".repeat(64);
const SETTINGS = { path: "", mode: "plan", sandbox: true, approveEachRun: true, agent: "", useWorker: true, autoResume: true, model: "", effort: "", timeLimitMinutes: 30, autoCompact: "" };
const VIEW = (more: Record<string, unknown> = {}) => ({ enabled: true, background: true, settings: SETTINGS, hash: HASH, approval: "none", worker: "none", ...more });
const SPEC = (hash = HASH) => ({ hash, path: "", binary: "/opt/agy/bin/agy", version: "agy 1.2.3", argv: ["setpriv", "--pdeathsig", "KILL", "--", "/opt/agy/bin/agy", "-p", "<task>", "--mode", "plan", "--sandbox"], env: ["AGY_CLI_NO_UPDATE", "PIAYN_AGY_INBOX"], cwd: "the session's folder, or a folder inside it", mode: "plan", sandbox: true, approveEachRun: true, agent: "", useWorker: true, autoResume: true, worker: "none" });
const WORKER = (state = "none") => ({ state, dir: "/home/u/.gemini/config/agents/piayn-worker", hash: WHASH, bun: "/usr/local/bin/bun", hooks: ["/usr/local/bin/bun pre-invocation.mjs", "/usr/local/bin/bun stop.mjs", "/usr/local/bin/bun pre-tool-use.mjs"], mark: ".piayn", files: [{ path: "agent.md", sha256: "d".repeat(64), bytes: 812 }, { path: "hooks.json", sha256: "e".repeat(64), bytes: 300 }] });
const MODELS = [{ id: "gemini-4-neon-high", label: "Gemini 4 Neon (High)", family: "gemini-4-neon", variant: "high", orchestrator: false, bakedEffort: true }, { id: "gemini-4-flash", label: "Gemini 4 Flash", family: "gemini-4-flash", variant: "", orchestrator: false, bakedEffort: false }];
const AGENTS = [{ id: "default", description: "The default agent" }, { id: "piayn-worker", description: "piayn's worker" }];
type Asked = { path: string; method: string; body?: any };
/** A fake api over `routes` (path prefix -> answer or a function of the body; an Error thrown); the requests asked. */
function fake(routes: Record<string, unknown>) {
  const asked: Asked[] = [];
  setApi(async (path, init) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    asked.push({ path, method: init?.method ?? "GET", ...(body !== undefined ? { body } : {}) });
    const key = Object.keys(routes).filter((k) => path === k || path.startsWith(`${k}?`)).sort((a, b) => b.length - a.length)[0];
    const r = key ? routes[key] : { ok: true };
    const v = typeof r === "function" ? (r as (b: any, p: string) => unknown)(body, path) : r;
    if (v instanceof Error) throw v;
    return v;
  });
  return asked;
}
const err = (code: string, message: string, params?: Record<string, unknown>) => Object.assign(new Error(message), { code, params });
const base = (more: Record<string, unknown> = {}) => ({
  "/api/antigravity": VIEW(), "/api/antigravity/spec": SPEC(), "/api/antigravity/worker": WORKER(),
  "/api/antigravity/models": { models: MODELS, at: 1 }, "/api/antigravity/agents": { agents: AGENTS, at: 1 }, ...more,
});
async function openSheet(routes = base()) {
  const asked = fake(routes);
  await act(async () => { SET.openAgySettings(); });
  await waitFor(() => expect($("agy-set")?.hidden).toBe(false));
  await waitFor(() => expect(q("#agy-set-model").querySelectorAll("option").length).toBe(3));
  return asked;
}
async function closeSheet() {
  await act(async () => { q("#agy-set-close").click(); });
  await waitFor(() => expect($("agy-set").hidden).toBe(true));
}
const select = async (sel: string, value: string) => act(async () => { W.fireEvent.change(q(sel), { target: { value } }); });

describe("Antigravity's settings sheet (React)", () => {
  test("registered: extCard 14, toolCard 54, state 204, the overlay agy-settings, openAgySettings by name; no chunk before one is needed", async () => {
    expect(page.hooks.filter(([n]) => n !== "sessionClose")).toEqual([["extCard", 14], ["toolCard", 54], ["state", 204]]);
    expect(page.overlays.find(([n]) => n === "agy-settings")).toEqual(["agy-settings", { login: 94, hashchange: 64, "open:overlay": 64, "open:launcher": 74, settings: 74 }]);
    expect(typeof TW.exposed().openAgySettings).toBe("function");
    expect([SET.setMod(), SET.setGate.getState().on, $("agy-set")]).toEqual([null, false, null]);
    // a state with no card, a call of another tool: still none
    await act(async () => { page.fns.get("state:204")!({ items: [] }); page.fns.get("toolCard:54")!(document.createElement("details"), { name: "bash", id: "c0" }, document.createElement("div")); });
    expect(SET.setMod()).toBeNull();
  });

  test("the switch's card: a host at once (the chunk fetched now), then its Settings…; antigravity's only", async () => {
    const card = document.createElement("section"), other = document.createElement("section");
    document.body.append(card, other);
    await act(async () => {
      page.fns.get("extCard:14")!({ id: "antigravity" }, card);
      page.fns.get("extCard:14")!({ id: "background" }, other);
    });
    expect([card.children.length, card.firstElementChild!.className, other.children.length]).toEqual([1, "agy-ext", 0]);
    await waitFor(() => expect(card.querySelector("#agy-set-open")?.textContent).toBe(tt("agy.set.open")));
    expect(SET.setGate.getState().on).toBe(true);
    card.remove();
    other.remove();
  });

  test("opened: the warning, agy with its version, the settings, agy's models by family and agents; a mode saved at once and the spec read again", async () => {
    const asked = await openSheet();
    expect($("agy-set-title").textContent).toBe(tt("agy.set.title"));
    expect(q("#agy-set .agy-set-warn").textContent).toBe(tt("agy.set.warnShare") + tt("agy.set.warnGoogle"));
    expect(q("#agy-set .agy-set-found").textContent).toBe(tt("agy.set.found", { path: "/opt/agy/bin/agy", version: "agy 1.2.3" }));
    expect(q<HTMLSelectElement>("#agy-set-mode").value).toBe("plan");
    expect([...document.querySelectorAll<HTMLInputElement>("#agy-set .ui-check-input")].map((c) => [c.dataset.uiKey, c.checked])).toEqual([["agy-isolate", true], ["agy-each", true], ["agy-resume", true], ["agy-worker", true]]);
    expect(document.body.textContent).toContain("--sandbox");
    expect([...q("#agy-set-model").querySelectorAll("optgroup")].map((g) => [g.label, g.children.length])).toEqual([["gemini-4-neon", 1], ["gemini-4-flash", 1]]);
    expect([...document.querySelectorAll<HTMLOptionElement>("#agy-set-agents option")].map((o) => o.value)).toEqual(["default", "piayn-worker"]);
    expect(q("#agy-set .agy-set-argv").textContent).toBe(SPEC().argv.join(" "));
    expect(q("#agy-set .agy-set-approval").textContent).toBe(tt("agy.set.approval.none"));
    expect(asked.map((a) => a.path).sort()).toEqual(["/api/antigravity", "/api/antigravity/agents", "/api/antigravity/models", "/api/antigravity/spec", "/api/antigravity/worker"]);
    // skip-permissions: saved at once, its red badge; the spec read again (its hash changed)
    const now = fake(base({ "/api/antigravity/settings": (b: any) => VIEW({ settings: { ...SETTINGS, ...b } }), "/api/antigravity/spec": SPEC(HASH2) }));
    await select("#agy-set-mode", "skip-permissions");
    await waitFor(() => expect(q("#agy-set .agy-set-skip").textContent).toBe(tt("agy.set.skipBadge")));
    await waitFor(() => expect(q("#agy-set .agy-set-hash").title).toBe(HASH2));
    expect(now.filter((a) => a.method === "POST")).toEqual([{ path: "/api/antigravity/settings", method: "POST", body: { mode: "skip-permissions" } }]);
    expect(q("#agy-set .agy-set-msg").textContent).toBe(tt("agy.set.saved"));
    // a baked model: its effort control goes (and the effort is cleared with it)
    const m2 = fake(base({ "/api/antigravity/settings": (b: any) => VIEW({ settings: { ...SETTINGS, ...b } }) }));
    await select("#agy-set-model", "gemini-4-neon-high");
    await waitFor(() => expect(q("#agy-set .agy-set-baked").textContent).toBe(tt("agy.set.effortBaked")));
    expect([m2.find((a) => a.method === "POST")?.body, $("agy-set-effort")]).toEqual([{ model: "gemini-4-neon-high", effort: "" }, null]);
    await closeSheet();
  });

  test("a typed setting is saved with Save; a refused one says why and shows the server's value again", async () => {
    await openSheet();
    const asked = fake(base({ "/api/antigravity/settings": () => err("bad_agy_setting", "path: an absolute path", { setting: "path" }) }));
    const input = q<HTMLInputElement>("#agy-set-path");
    await act(async () => { W.fireEvent.change(input, { target: { value: "relative/agy" } }); });
    const save = input.closest(".agy-set-field")!.querySelector<HTMLButtonElement>(".agy-set-save")!;
    expect(save.disabled).toBe(false);
    await act(async () => { save.click(); });
    await waitFor(() => expect(q("#agy-set .agy-set-msg").textContent).toBe(tt("agy.err.badSetting", { setting: "path" })));
    await waitFor(() => expect(q<HTMLInputElement>("#agy-set-path").value).toBe(""));
    expect(asked.filter((a) => a.method === "POST")).toEqual([{ path: "/api/antigravity/settings", method: "POST", body: { path: "relative/agy" } }]);
    await closeSheet();
  });

  test("Approve posts the spec's hash; then Withdraw posts null", async () => {
    await openSheet();
    const asked = fake(base({ "/api/antigravity/approve": (b: any) => VIEW({ approval: b.hash ? "approved" : "none" }) }));
    await act(async () => { q<HTMLButtonElement>("#agy-set .agy-set-approve").click(); });
    await waitFor(() => expect(q("#agy-set .agy-set-approval").textContent).toBe(tt("agy.set.approval.approved")));
    expect([q<HTMLButtonElement>("#agy-set .agy-set-approve").disabled, q("#agy-set .agy-set-msg").textContent]).toEqual([true, tt("agy.set.approvedNow")]);
    await act(async () => { q<HTMLButtonElement>("#agy-set .agy-set-withdraw").click(); });
    await waitFor(() => expect(q("#agy-set .agy-set-approval").textContent).toBe(tt("agy.set.approval.none")));
    expect(asked.filter((a) => a.method === "POST").map((a) => a.body)).toEqual([{ hash: HASH }, { hash: null }]);
    await closeSheet();
  });

  test("the worker: Install shows its folder, files with hashes and hook commands first, then posts that hash; Cancel posts nothing; Remove", async () => {
    await openSheet();
    expect(q("#agy-set .agy-set-worker-state").textContent).toBe(tt("agy.set.worker.none"));
    let asked = fake(base());
    await act(async () => { q<HTMLButtonElement>("#agy-set .agy-set-install").click(); });
    await waitFor(() => expect(document.querySelector("#agy-set .agy-set-confirm")).not.toBeNull());
    expect([...document.querySelectorAll("#agy-set .agy-set-files code")].map((c) => c.textContent)).toEqual(["agent.md", "hooks.json"]);
    expect([...document.querySelectorAll("#agy-set .agy-set-files .agy-set-sha")].map((c) => (c as HTMLElement).title)).toEqual(["d".repeat(64), "e".repeat(64)]);
    expect([...document.querySelectorAll("#agy-set .agy-set-hooks code")].map((c) => c.textContent)).toEqual(WORKER().hooks);
    expect(q("#agy-set .agy-set-confirm .agy-set-dir").textContent).toBe(WORKER().dir);
    await act(async () => { q<HTMLButtonElement>("#agy-set .agy-set-install-no").click(); });
    await waitFor(() => expect(document.querySelector("#agy-set .agy-set-confirm")).toBeNull());
    expect(asked.filter((a) => a.method === "POST")).toEqual([]);
    await act(async () => { q<HTMLButtonElement>("#agy-set .agy-set-install").click(); });
    await waitFor(() => expect(document.querySelector("#agy-set .agy-set-install-ok")).not.toBeNull());
    asked = fake(base({ "/api/antigravity/worker": (b: any) => (b ? WORKER(b.action === "install" ? "installed" : "none") : WORKER("installed")) }));
    await act(async () => { q<HTMLButtonElement>("#agy-set .agy-set-install-ok").click(); });
    await waitFor(() => expect(q("#agy-set .agy-set-worker-state").textContent).toBe(tt("agy.set.worker.installed")));
    expect(asked.filter((a) => a.method === "POST")).toEqual([{ path: "/api/antigravity/worker", method: "POST", body: { action: "install", hash: WHASH } }]);
    asked = fake(base({ "/api/antigravity/worker": (b: any) => WORKER(b ? "none" : "none") }));
    await act(async () => { q<HTMLButtonElement>("#agy-set .agy-set-remove").click(); });
    await waitFor(() => expect(q("#agy-set .agy-set-worker-state").textContent).toBe(tt("agy.set.worker.none")));
    expect(asked.filter((a) => a.method === "POST").map((a) => a.body)).toEqual([{ action: "remove" }]);
    await closeSheet();
  });

  test("Refresh asks agy again (refresh=1); a lookup agy failed says agy's words; with the switch off nothing is looked up", async () => {
    await openSheet();
    const asked = fake(base({ "/api/antigravity/models": () => err("agy_lookup_failed", "agy models: exit 3"), "/api/antigravity/agents": () => err("agy_lookup_failed", "agy models: exit 3") }));
    await act(async () => { q<HTMLButtonElement>("#agy-set .agy-set-refresh").click(); });
    await waitFor(() => expect(q("#agy-set .agy-set-lookup-msg").textContent).toBe(tt("agy.set.lookupFailed", { error: "agy models: exit 3" })));
    expect(asked.map((a) => a.path).sort()).toEqual(["/api/antigravity/agents?refresh=1", "/api/antigravity/models?refresh=1"]);
    await closeSheet();
    const off = fake(base({ "/api/antigravity": VIEW({ enabled: false }) }));
    await act(async () => { SET.openAgySettings(); });
    await waitFor(() => expect(q("#agy-set .agy-set-note").textContent).toBe(tt("agy.set.offNote")));
    await waitFor(() => expect(document.querySelector("#agy-set .agy-set-hash")).not.toBeNull());
    expect([off.some((a) => a.path.includes("/models") || a.path.includes("/agents")), q<HTMLButtonElement>("#agy-set .agy-set-refresh").disabled]).toEqual([false, true]);
    await closeSheet();
  });

  test("(Stage 11.6c, RV2 #7) the opening's spec, landing after a saved setting's: the newer spec (its hash) stays; so do the newer lookups", async () => {
    const h = { spec: 0, look: 0, late: [] as (() => void)[] };
    const held = <T,>(v: T) => new Promise<T>((r) => { h.late.push(() => r(v)); });
    fake(base({
      "/api/antigravity/spec": () => (++h.spec === 1 ? held(SPEC(HASH)) : SPEC(HASH2)),
      "/api/antigravity/settings": (b: any) => VIEW({ settings: { ...SETTINGS, ...b } }),
      "/api/antigravity/models": () => (++h.look === 1 ? held({ models: MODELS.slice(0, 1) }) : { models: MODELS }),
    }));
    await act(async () => { SET.openAgySettings(); });
    await waitFor(() => expect(document.querySelector("#agy-set-mode")).not.toBeNull());
    await select("#agy-set-mode", "skip-permissions");
    await waitFor(() => expect(q("#agy-set .agy-set-hash").title).toBe(HASH2));
    await act(async () => { h.late.shift()!(); }); // the opening's spec
    await waitFor(() => expect(h.late.length).toBe(1)); // the opening's lookups asked
    await act(async () => { await import("../web/features/antigravity/set-store.ts").then((m) => m.lookups(true)); });
    await act(async () => { h.late.shift()!(); }); // the opening's models, after Refresh's
    expect([q("#agy-set .agy-set-hash").title, q("#agy-set-model").querySelectorAll("option").length]).toEqual([HASH2, 3]);
    await closeSheet();
  });
});

describe("Antigravity's run card (React)", () => {
  const CARD = { id: "bgq1:call-1", callId: "call-1", createdAt: 1, action: "start", task: "Look at the notes and report.", taskChars: 2600, folder: "", mode: "skip-permissions", sandbox: true, model: "gemini-4-flash", agent: "" };
  const toolCard = async (id: string, name = "antigravity") => {
    const n = document.createElement("details"), body = document.createElement("div");
    n.className = "tool";
    n.append(body);
    document.body.append(n);
    await act(async () => { page.fns.get("toolCard:54")!(n, { name, id }, body); });
    return body;
  };
  const state = (cards: unknown[]) => act(async () => { page.fns.get("state:204")!(cards.length ? { items: [], agyAsks: cards } : { items: [] }); });

  test("on an antigravity call's card while the state has it: what would run, Allow posts its id; the card leaves with the state", async () => {
    stores().session.setState({ sid: "5" });
    const body = await toolCard("call-1"), other = await toolCard("call-2"), notAgy = await toolCard("call-1", "bash");
    await state([CARD]);
    await waitFor(() => expect(body.querySelector(".agy-card")).not.toBeNull());
    expect(body.querySelector(".agy-card-title")!.textContent).toBe(tt("agy.card.title"));
    expect(body.querySelector(".agy-card-folder")!.textContent).toBe(tt("agy.card.folderSession"));
    expect(body.querySelector(".agy-card .st-fail")!.textContent).toBe(tt("agy.set.skipBadge"));
    expect(body.querySelector(".agy-card-isolate")!.textContent).toBe(tt("agy.card.isolated", { flag: "--sandbox" }));
    expect(body.querySelector(".agy-card-pre")!.textContent).toBe(CARD.task);
    expect(body.querySelector(".agy-card-task .field-hint")!.textContent).toBe(tt("agy.card.taskMore", { count: 2600 - CARD.task.length }));
    expect([other.querySelector(".agy-card"), notAgy.children.length]).toEqual([null, 0]);
    // (Stage 10.9x, D553: tool cards stay folded while they run) the waiting run opens its card; the others stay folded
    expect([body, other, notAgy].map((b) => (b.parentElement as HTMLDetailsElement).open)).toEqual([true, false, false]);
    const asked = fake({ "/api/sessions/5/antigravity/allow": { ok: true } });
    await act(async () => { body.querySelector<HTMLButtonElement>(".agy-card-allow")!.click(); });
    await waitFor(() => expect(asked).toEqual([{ path: "/api/sessions/5/antigravity/allow", method: "POST", body: { card: CARD.id, allow: true } }]));
    expect(body.querySelector<HTMLButtonElement>(".agy-card-decline")!.disabled).toBe(true);
    await state([]);
    await waitFor(() => expect(body.querySelector(".agy-card")).toBeNull());
    for (const b of [body, other, notAgy]) b.parentElement!.remove();
  });

  test("a resume: its conversation; Decline posts allow false; a card gone is said in words and the buttons come back", async () => {
    stores().session.setState({ sid: "5" });
    const body = await toolCard("call-3");
    (body.parentElement as HTMLDetailsElement).dataset.user = "1"; // (folded by hand: stays folded)
    await state([{ ...CARD, id: "bgq2:call-3", callId: "call-3", action: "resume", taskChars: CARD.task.length, mode: "plan", sandbox: false, conversation: "0b8d5a3e-1f2a-4c3b-9d8e-7f6a5b4c3d2e", resumes: "bgold1" }]);
    await waitFor(() => expect(body.querySelector(".agy-card-title")?.textContent).toBe(tt("agy.card.titleResume")));
    expect([body.querySelector(".agy-card-isolate")!.textContent, body.querySelector(".agy-card-task .field-hint"), body.querySelector(".agy-card .st-fail")]).toEqual([tt("agy.card.notIsolated", { flag: "--sandbox" }), null, null]);
    expect([body.querySelector(".agy-card-facts")!.textContent!.includes("0b8d5a3e (bgold1)"), (body.parentElement as HTMLDetailsElement).open]).toEqual([true, false]);
    const asked = fake({ "/api/sessions/5/antigravity/allow": () => err("agy_card_gone", "no such Antigravity run waits in this session") });
    await act(async () => { body.querySelector<HTMLButtonElement>(".agy-card-decline")!.click(); });
    await waitFor(() => expect(body.querySelector(".agy-card-msg")!.textContent).toBe(tt("agy.err.cardGone")));
    expect([asked[0]!.body, body.querySelector<HTMLButtonElement>(".agy-card-allow")!.disabled]).toEqual([{ card: "bgq2:call-3", allow: false }, false]);
    await state([]);
    body.parentElement!.remove();
  });
});
