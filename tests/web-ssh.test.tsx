// SSH as React (Stage 3.9f, D166; 4.8g, 5.1p, 6.6u; React since Stage 8.2f): web/features/ssh in happy-dom with a fake
// api and a fake vanilla hub (App.on / onSse / overlay captured, confirmDanger answering, the projects, the picker).
// Replaces tests/ui-ssh.test.ts's "registrations at their orders" test and its "app.d/ssh.js on a fake DOM" tests (9),
// and the function-body part of its Stage 6.6u test. tests/e2e.d/ssh.ts drives it in Chrome against the fake ssh.
// Run: bun test tests/web-ssh.test.tsx
import { beforeEach, describe, expect, test } from "bun:test";
import { settingsTabIcon, settingsTabs, withLocale } from "./helpers/source.ts";
import { pageDoc } from "./helpers/sheet.ts";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";
import { stores as storesNow } from "../web/core/store.ts";

const W = await webEnv();
const { act, render, waitFor, fireEvent } = W;
const HID = "habcdefghij", HID2 = "hzzzzzzzzzz";
const SECRET = "SENTINELsecret-82f-" + "q".repeat(20);
const HASH = "0123456789ab" + "c".repeat(52);
const EVIL = `<img src=x onerror=alert(1)>`;
const host = (o: Record<string, any> = {}) => ({
  id: HID, name: "devbox", dest: "devbox", state: "idle", since: 1, projects: 0,
  platform: { os: "linux", arch: "x64", flavor: "posix", home: "/home/u", family: "posix", shell: "bash", runtime: { kind: "bun", path: "/usr/bin/bun", version: "1.2.3" } },
  approved: HASH, createdAt: 1, addedBy: "100.1.2.3", ...o,
});
const list = (hosts: any[], o: Record<string, any> = {}) => ({ enabled: true, auth: "off", rev: 4, boot: "b1", hosts, ...o });
const summary = (o: Record<string, any> = {}) => ({
  hostname: "dev.example", user: "u", port: 2222, proxyJump: [], proxyCommand: false, knownHostsCommand: false, pkcs11: false, matchExec: false,
  identityFiles: ["~/.ssh/id_ed25519"], userKnownHostsFiles: ["~/.ssh/known_hosts"], hash: HASH, ...o,
});
const coded = (code: string, params?: Record<string, unknown>) => Object.assign(new Error(code), { code, params });

// the fake hub, before the feature registers
const regs: string[] = [];
const fns: Record<string, (...a: any[]) => any> = {};
const ui: { confirms: any[]; answer: boolean; did: string[]; projects: any[]; current: string; pid: string; picker: boolean; overlay: any } = { confirms: [], answer: true, did: [], projects: [], current: "", pid: "", picker: false, overlay: null };
// (Stage 8.8r) the open session, the project list and the folder picker are the stores' (session sid, list projects,
// ui picker): ui's fields write them, W.keep puts them back after each test's fresh stores
const uiOwn = { current: ui.current, projects: ui.projects, picker: ui.picker };
Object.defineProperties(ui, {
  current: { get: () => uiOwn.current, set: (sid: string) => { uiOwn.current = sid; storesNow().session.setState({ sid }); } },
  projects: { get: () => uiOwn.projects, set: (projects: any[]) => { uiOwn.projects = projects; storesNow().list.setState({ projects }); } },
  picker: { get: () => uiOwn.picker, set: (picker: boolean) => { uiOwn.picker = picker; storesNow().ui.setState({ picker }); } },
});
W.keep(() => { storesNow().session.setState({ sid: uiOwn.current }); storesNow().list.setState({ projects: uiOwn.projects }); storesNow().ui.setState({ picker: uiOwn.picker }); });
const sched = document.createElement("button");
sched.id = "sched-chip";
document.body.append(sched);
setPage({
  on: (h: string, fn: any, o: number) => { regs.push(`on ${h} ${o}`); fns[`${h} ${o}`] = fn; },
  onSse: (e: string, fn: any, o: { stream: string; order: number }) => { regs.push(`sse ${e} ${o.order} ${o.stream}`); fns[`sse ${e}`] = fn; },
  overlay: (name: string, o: any) => { ui.overlay = { name, closeOn: o.closeOn }; fns.overlayClose = o.close; },
  backStack: { open: (k: string) => ui.did.push(`layer+${k}`), close: async (k: string) => { ui.did.push(`layer-${k}`); }, has: () => false },
  syncInert: () => {}, focusBack: () => {},
  confirmDanger: async (o: any) => { ui.confirms.push({ title: o.title(), body: o.body(), ok: o.ok() }); return ui.answer; },
  openSettings: (tab: string) => ui.did.push(`settings:${tab}`),
  projectById: (id: string) => ui.projects.find((p) => p.id === id),
  currentProjectId: () => ui.pid,
  reloadProjects: () => ui.did.push("projects again"),
  notice: (m: () => string, kind?: string) => ui.did.push(`notice ${kind ?? "error"}: ${m()}`),
});
await import("../web/features/ssh/index.ts");
const { default: SshPane } = await import("../web/features/ssh/SshPane.tsx");
// (Stage 8.8d: the tab's changes are edits.ts; Stage 9.1g: the list's GET and merge list.ts, the question's POSTs ask.ts —
// imported first, so the list's handler is plugged in and every request runs as it did)
const M = { ...(await import("../web/features/ssh/model.ts")), ...(await import("../web/features/ssh/list.ts")), ...(await import("../web/features/ssh/ask.ts")), ...(await import("../web/features/ssh/edits.ts")) };
const { stores } = await import("../web/core/store.ts");
const { setApi } = await import("../web/core/api.ts");
// (Stage 8.9h, D438) the dialog's box (place layers: at the body's end) and the chip (place topbar.beforeSched: a box
// right before #sched-chip here), drawn for each test (rtl cleans up after each)
const beforeSched = document.createElement("span"), layers = document.createElement("div");
sched.before(beforeSched);
const slots = await import("../web/core/slots.ts");
const { createElement } = await import("react");
// (Stage 8.5j) the picker's remote group is a part of slot "pickerPlaces": drawn here with a stand-in Place and Group
const FakePlaces = {
  Place: (p: any) => createElement("button", { className: "pk-place", "data-path": p.path, "data-icon": p.icon, "data-host": p.host ? p.host.id : "", title: p.title }, p.label, p.children),
  Group: (p: any) => (p.children.length ? createElement("div", { className: "pk-places-g" }, createElement("div", { className: "pk-places-h" }, p.title), p.children) : null),
};
const pickerGroups = () => qa(".pk-places-g").map((g) => [g.querySelector(".pk-places-h")!.textContent, [...g.querySelectorAll<HTMLElement>(".pk-place")].map((x) => [x.textContent, x.dataset.path, x.dataset.icon, x.dataset.host, x.querySelector(".ssh-dot")?.getAttribute("data-tone")])]);
const drawNote = () => render(createElement(slots.list<{ args: unknown[] }>("settingsProjects").find((c) => c.order === 19)!.Component, { args: [] }));
function drawPlaces() {
  const part = slots.list<{ args: unknown[] }>("pickerPlaces").find((c) => c.order === 19)!;
  return render(createElement(part.Component, { args: [FakePlaces] }));
}

let calls: { path: string; method: string; body: any; field?: string }[] = [];
let answer: (path: string, init?: RequestInit) => unknown = () => ({});
beforeEach(async () => {
  calls = [];
  Object.assign(ui, { confirms: [], answer: true, did: [], projects: [], current: "", pid: "", picker: false });
  Object.assign(M.S, { data: null, busy: false, msg: null, loadFailed: false, loading: false, failedAt: 0, switchOn: null, switchAsked: false, add: null, edit: null, aliases: null, want: null, ask: null, focus: null });
  for (const k of ["hostBusy", "autoKey", "prompts", "parked"] as const) M.S[k].clear();
  setApi(async (path, init) => {
    const field = (document.querySelector('#ssh-ask input[data-ui-key="ssh-ask"]') as HTMLInputElement | null)?.value;
    calls.push({ path, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined, field });
    const a = await answer(path, init);
    if (a instanceof Error) throw a;
    return a;
  });
  // the dialog's box and the chip again (rtl cleaned up after the last test)
  await W.partsIn("layers", layers);
  await W.partsIn("topbar.beforeSched", beforeSched);
});
const q = <E extends Element = HTMLElement>(s: string) => document.querySelector(s) as E | null;
const qa = (s: string) => [...document.querySelectorAll<HTMLElement>(s)];
const posts = () => calls.filter((c) => c.method === "POST").map((c) => [c.path, c.body]);
const flush = async () => { for (let i = 0; i < 8; i++) await act(() => new Promise((r) => setTimeout(r, 0))); };
async function pane(): Promise<void> {
  const sec = document.createElement("section");
  sec.id = "st-ssh";
  document.body.append(sec);
  render(<SshPane />, { container: sec });
  act(() => { stores().ui.setState((u) => ({ page: "settings", settingsTab: "ssh", tabShown: u.tabShown + 1 })); });
  await waitFor(() => expect(!!q("#ssh-list .ssh-card, #ssh-list .ssh-empty, #ssh-list .field-hint")).toBe(true));
  await flush();
}
const ev = (name: string, data: unknown) => act(() => { fns[`sse ${name}`]!({ data: JSON.stringify(data) }); });

describe("Stage 8.2f: SSH (React)", () => {
  test("the page and the hub: an empty panel, the dialog's box and the chip (the feature's parts); the registrations at ssh.js's orders", () => {
    expect(pageDoc().getElementById("st-ssh")).toBeNull(); // (Stage 8.7g, D426: the settings dialog draws the tab's section)
    expect([slots.list("pickerPlaces").map((c) => c.order), slots.list("settingsProjects").map((c) => c.order)]).toEqual([[19], [19]]); // (slot parts since Stage 8.5j / 8.5k)
    expect(regs.sort()).toEqual(["on sessionOpen 199", "sse extensions 169 both", "sse open 179 both", "sse ssh 159 both", "sse ssh-auth 189 both"]);
    expect(ui.overlay).toEqual({ name: "ssh-auth", closeOn: { login: 79, hashchange: 39, "open:overlay": 29, settings: 49, "open:settings": 59 } });
    const box = q("#ssh-ask")!;
    expect([box.className, box.hidden, box.parentElement === document.body]).toEqual(["confirm ssh-ask", true, true]);
    const chip = q<HTMLButtonElement>("#ssh-chip")!;
    expect([chip.className, chip.type, chip.parentElement === beforeSched && beforeSched.nextElementSibling?.id, chip.hidden]).toEqual(["pill ssh-chip", "button", "sched-chip", true]);
  });

  test("the cards: a host's strings stay text, nothing the server must not send is drawn, each state's buttons and tone; the switch-off banner", async () => {
    answer = (p) => (p === "/api/ssh" ? list([
      host({ name: EVIL, dest: "dev.example", user: "u", port: 2222, state: "latched", reason: "os_unsupported", params: { os: EVIL }, password: SECRET }),
      host({ id: HID2, name: "b", dest: "b", state: "ready", login: "password", runtime: "/opt/bun", projects: 2 }),
    ], { token: SECRET, publicKey: { type: "ssh-ed25519", sha256: "SHA256:pk", private: SECRET } }) : {});
    await pane();
    const html = q("#st-ssh")!.innerHTML;
    expect([html.includes(SECRET), html.includes("&lt;img src=x onerror=alert(1)&gt;"), qa("#ssh-list img").length]).toEqual([false, true, 0]);
    expect(qa("#ssh-list button").map((b) => b.dataset.uiKey)).toEqual([`retry:${HID}`, `edit:${HID}`, `remove:${HID}`, `disconnect:${HID2}`, `installKey:${HID2}`, `edit:${HID2}`, `remove:${HID2}`]);
    const text = q("#ssh-list")!.textContent!;
    for (const s of ["u@dev.example:2222", W.I18N.t("ssh.noSandbox"), W.I18N.t("ssh.projects", { count: 2 }), W.I18N.t("ssh.ik.hint")]) expect([s, text.includes(s)]).toEqual([s, true]);
    expect(qa("#ssh-list [data-ssh-id]").map((x) => x.dataset.tone)).toEqual(["danger", "ok"]);
    expect([q("#ssh-off")!.hidden, q<HTMLButtonElement>("#ssh-add-btn")!.disabled]).toEqual([true, false]);
    // the switch off: the banner with its link to the Extensions card, Add off
    answer = () => list([host()], { enabled: false });
    await act(() => M.loadSsh());
    expect([q("#ssh-off")!.hidden, q<HTMLButtonElement>("#ssh-add-btn")!.disabled]).toEqual([false, true]);
    fireEvent.click(q("#ssh-off .link-btn")!);
    expect(ui.did.at(-1)).toBe("settings:extensions"); // (web/features/extensions openExtension: the Extensions tab, its card wanted)
  });

  test("add: the aliases offered, a bad destination sends nothing, then resolve, the summary in the confirm, saved with its hash (ssh_stale: once more); a field refusal; No sends nothing", async () => {
    let stale = true;
    answer = (p) => {
      if (p === "/api/ssh") return list([]);
      if (p === "/api/ssh/aliases") return { aliases: ["devbox", "dev2", "bad alias"] };
      if (p === "/api/ssh/resolve") return summary();
      if (p === "/api/ssh/hosts") { if (stale) { stale = false; return coded("ssh_stale"); } return { id: HID }; }
      return {};
    };
    await pane();
    fireEvent.click(q("#ssh-add-btn")!);
    await waitFor(() => expect(document.activeElement?.getAttribute("data-ui-key")).toBe("add-dest"));
    expect([q("#ssh-add")!.hidden, q("#ssh-add-btn")!.getAttribute("aria-expanded")]).toEqual([false, "true"]);
    fireEvent.change(q('[data-ui-key="add-dest"]')!, { target: { value: "de" } });
    await waitFor(() => expect(qa("#ssh-aliases .ssh-alias").map((b) => b.textContent)).toEqual(["devbox", "dev2"]));
    fireEvent.change(q('[data-ui-key="add-dest"]')!, { target: { value: "fe80::1" } });
    const before = calls.length;
    await act(() => M.addSubmit());
    expect(calls.length).toBe(before);
    expect([q("#ssh-add .ssh-hint-error")?.textContent, q('[data-ui-key="add-dest"]')!.getAttribute("aria-invalid")]).toEqual([W.I18N.t("err.bad_dest"), "true"]);
    fireEvent.change(q('[data-ui-key="add-dest"]')!, { target: { value: " u@dev.example:2222 " } });
    fireEvent.change(q('[data-ui-key="add-name"]')!, { target: { value: "dev" } });
    fireEvent.click(q('[data-ui-key="add-check"]')!);
    await waitFor(() => expect(M.S.add).toBe(null));
    await flush();
    const body = { dest: "dev.example", user: "u", port: 2222 };
    expect(posts()).toEqual([["/api/ssh/resolve", body], ["/api/ssh/hosts", { ...body, name: "dev", expect: HASH }], ["/api/ssh/resolve", body], ["/api/ssh/hosts", { ...body, name: "dev", expect: HASH }]]);
    const rows = ui.confirms[0].body.map((r: string[]) => r[1]);
    expect([ui.confirms.length, rows.includes(W.I18N.t("ssh.cf.noSandbox")), rows.includes(W.I18N.t("ssh.cf.authOff")), rows.at(-1)]).toEqual([2, true, true, HASH.slice(0, 12)]);
    expect([M.S.autoKey.has(HID), calls.at(-1)!.path, q("#ssh-msg")!.textContent, document.activeElement?.id]).toEqual([true, "/api/ssh", W.I18N.t("ssh.added", { name: "dev" }), "ssh-add-btn"]);
    // a refusal for a field puts it there; No in the confirm sends nothing more
    answer = (p) => (p === "/api/ssh" ? list([]) : p === "/api/ssh/resolve" ? coded("bad_user") : {});
    act(() => M.addOpen());
    M.S.add!.dest = "u@h";
    await act(() => M.addSubmit());
    expect(M.S.add!.err).toMatchObject({ error: "bad_user", field: "dest" });
    answer = (p) => (p === "/api/ssh" ? list([]) : p === "/api/ssh/resolve" ? summary() : {});
    ui.answer = false;
    calls = [];
    M.S.add!.dest = "h";
    await act(() => M.addSubmit());
    expect(posts().map((p) => p[0])).toEqual(["/api/ssh/resolve"]);
  });

  test("the login question: the host's text as text, a password box, the answer posted once and gone from the DOM at once; done, put aside, Answer, Cancel, expired, refused", async () => {
    answer = (p) => (p === "/api/ssh" ? list([host({ state: "auth" })]) : { ok: true });
    await pane();
    ev("ssh-auth", { id: "q1", hostId: HID, prompt: `${EVIL} Password:`, echo: false, expires: Date.now() + 60_000 });
    const box = q("#ssh-ask")!;
    await waitFor(() => expect(box.hidden).toBe(false));
    expect([q("#ssh-ask .ssh-ask-prompt")!.textContent, qa("#ssh-ask img").length, ui.did.includes("layer+ssh-auth")]).toEqual([`${EVIL} Password:`, 0, true]);
    const field = q<HTMLInputElement>('#ssh-ask input[data-ui-key="ssh-ask"]')!;
    expect([field.type, field.autocomplete, document.activeElement === field]).toEqual(["password", "new-password", true]);
    field.value = SECRET;
    fireEvent.keyDown(field, { key: "Enter" });
    await act(() => M.askSend(field)); // (a second press: the question is gone, nothing more is sent)
    await waitFor(() => expect(box.hidden).toBe(true));
    expect(posts()).toEqual([["/api/ssh/auth/q1", { answer: SECRET }]]);
    expect(calls.find((c) => c.path === "/api/ssh/auth/q1")!.field).toBe(""); // emptied before the request went
    expect([field.value, !!q("#ssh-ask input"), M.S.ask, M.S.prompts.size, box.innerHTML.includes(SECRET), ui.did.includes("layer-ssh-auth")]).toEqual(["", false, null, 0, false, true]);
    // an echoing question: a plain box; another tab answered it: closed here with no request
    ev("ssh-auth", { id: "q2", hostId: HID, prompt: "Code:", echo: true, expires: Date.now() + 60_000 });
    await waitFor(() => expect(q<HTMLInputElement>("#ssh-ask input")?.type).toBe("text"));
    ev("ssh-auth", { id: "q2", done: true });
    await waitFor(() => expect([box.hidden, !!q("#ssh-ask input"), posts().length]).toEqual([true, false, 1]));
    // put aside (Esc): its card offers [Answer], which opens it again; Cancel posts the cancel
    ev("ssh-auth", { id: "q3", hostId: HID, prompt: "Password:", echo: false, expires: Date.now() + 60_000 });
    await waitFor(() => expect(box.hidden).toBe(false));
    fireEvent.keyDown(q("#ssh-ask input")!, { key: "Escape" });
    await waitFor(() => expect(!!q(`[data-ui-key="answer:${HID}"]`)).toBe(true));
    expect([box.hidden, M.S.prompts.has("q3")]).toEqual([true, true]);
    fireEvent.click(q(`[data-ui-key="answer:${HID}"]`)!);
    await waitFor(() => expect(M.S.ask?.q.id).toBe("q3"));
    fireEvent.click(qa("#ssh-ask .cf-actions button")[0]!);
    await flush();
    expect([posts().at(-1)![0], M.S.ask, M.S.prompts.size]).toEqual(["/api/ssh/auth/q3/cancel", null, 0]);
    // an expired question never opens; a refused answer (already answered elsewhere) closes with the reason
    ev("ssh-auth", { id: "q4", hostId: HID, prompt: "x", echo: false, expires: Date.now() - 1 });
    expect(M.S.ask).toBe(null);
    answer = (p) => (p === "/api/ssh" ? list([host()]) : coded("no_such_prompt"));
    ev("ssh-auth", { id: "q5", hostId: HID, prompt: "x", echo: false, expires: Date.now() + 60_000 });
    await waitFor(() => expect(!!q("#ssh-ask input")).toBe(true));
    q<HTMLInputElement>("#ssh-ask input")!.value = "pw";
    fireEvent.click(qa("#ssh-ask .cf-actions button")[1]!);
    await waitFor(() => expect([M.S.ask, M.S.msg?.kind]).toEqual([null, "warn"]));
  });

  test("(Stage 11.0i) a question that arrives between the shared clock's ticks: its seconds left read the clock afresh (never more than the real ones)", async () => {
    const { setClock, useNow } = await import("../web/core/tick.ts");
    const Other = () => <i>{useNow()}</i>; // (another clock on the page: the shared tick runs before the question comes)
    answer = (p) => (p === "/api/ssh" ? list([host({ state: "auth" })]) : { ok: true });
    await pane();
    let at = Date.now();
    act(() => { setClock(() => at); });
    const other = W.render(<Other />, { container: document.body.appendChild(document.createElement("div")) });
    try {
      at += 900; // (0.9 s after the shared tick read the clock)
      ev("ssh-auth", { id: "q7", hostId: HID, prompt: "Password:", echo: false, expires: at + 30_000 });
      await waitFor(() => expect(!!q("#ssh-ask .ssh-ask-left")).toBe(true));
      expect(q("#ssh-ask .ssh-ask-left")!.textContent).toBe(W.I18N.t("ssh.ask.left", { sec: 30 }));
    } finally { other.unmount(); act(() => { setClock(null); }); }
  });

  test("(Stage 4.8g, D243; 5.1p) an event heard while GET /api/ssh is on its way is merged into its answer; a load overtaken ends with the newer answer, and Connect says connected", async () => {
    let hold: (() => void)[] | null = null;
    let state = "connecting";
    answer = (p) => (p === "/api/ssh" ? (hold ? new Promise((go) => hold!.push(() => go(list([host({ state: "connecting" })])))) : list([host({ state })])) : {});
    await act(() => M.loadSsh());
    hold = [];
    const p = M.fetchList();
    await flush();
    ev("ssh", { hosts: [{ id: HID, state: "ready", since: 5 }], rev: 4, boot: "b1" });
    hold.shift()!();
    await act(() => p);
    expect(M.S.data!.hosts[0]!.state).toBe("ready");
    ev("ssh", { hosts: [{ id: HID, state: "failed", reason: "unreachable", since: 6 }], rev: 4, boot: "b1" });
    const p2 = M.fetchList();
    await flush();
    hold.shift()!();
    await act(() => p2);
    expect(M.S.data!.hosts[0]!.state).toBe("connecting");
    // 5.1p: Connect's own load is overtaken by the one a newer revision started
    const states = ["connecting", "ready"];
    const held: (() => void)[] = [];
    answer = (pp) => {
      if (pp !== "/api/ssh") return { ok: true };
      const [st, rev] = [states.shift()!, 5 - states.length];
      return new Promise((go) => held.push(() => go(list([host({ state: st, since: 2 })], { rev }))));
    };
    const tested = M.test(M.S.data!.hosts[0]!);
    await flush();
    ui.picker = true; // (something shows the list: the event loads it again)
    ev("ssh", { hosts: [{ id: HID, state: "ready", since: 2 }], rev: 5, boot: "b1" });
    await flush();
    expect(held.length).toBe(2);
    held.shift()!();
    await flush();
    held.shift()!();
    await act(() => tested);
    expect([M.S.data!.hosts[0]!.state, M.S.msg && M.S.msg.fn()]).toEqual(["ready", W.I18N.t("ssh.connected", { name: "devbox" })]);
    void state;
  });

  test("events: the same revision updates a card with no request, a newer one loads; the switch follows; a host this tab added opens its key check; an owner's changed key blocks; nothing loads while hidden", async () => {
    let keys: any[] = [{ host: "devbox:22", type: "ssh-ed25519", sha256: "SHA256:k1", known: "no" }];
    answer = (p) => (p === "/api/ssh" ? list([host()]) : p.endsWith("/scan") ? { keys } : { ok: true });
    await pane();
    const n = calls.length;
    ev("ssh", { hosts: [{ id: HID, state: "connecting", since: 2 }], rev: 4, boot: "b1" });
    await flush();
    expect([calls.length, q("#ssh-list .ssh-status-text")!.textContent!.startsWith(W.I18N.t("ssh.st.connecting"))]).toEqual([n, true]);
    ev("ssh", { hosts: [], rev: 5, boot: "b1" });
    await flush();
    expect(calls.length).toBe(n + 1);
    ev("extensions", { extensions: [{ id: "ssh", on: false }] });
    await flush();
    expect(calls.length).toBe(n + 2);
    M.S.autoKey.add(HID);
    ev("ssh", { hosts: [{ id: HID, state: "latched", reason: "host_key_unknown", since: 3 }], rev: 4, boot: "b1" });
    await flush();
    expect(posts().map((p) => p[0])).toEqual([`/api/ssh/hosts/${HID}/scan`, `/api/ssh/hosts/${HID}/trust`, `/api/ssh/hosts/${HID}/test`]);
    expect([posts()[1]![1], ui.confirms[0].title]).toEqual([{ keys: ["SHA256:k1"] }, W.I18N.t("ssh.key.title", { name: "devbox" })]);
    keys = [{ host: "devbox:22", type: "ssh-ed25519", sha256: "SHA256:k2", known: "changed" }];
    const c = ui.confirms.length;
    await act(() => M.hostKey(M.S.data!.hosts[0]!));
    expect([ui.confirms.length, M.S.msg!.kind]).toEqual([c, "error"]);
    // another tab shows: a stream's open loads nothing, a newer revision forgets the list (the next use loads it)
    act(() => { stores().ui.setState({ settingsTab: "mcp" }); });
    calls = [];
    act(() => { fns["sse open"]!(); });
    ev("ssh", { hosts: [], rev: 9, boot: "b1" });
    await flush();
    expect([calls, M.S.data]).toEqual([[], null]);
  });

  test("(Stage 10.5j) a load whose answer is already latched (host_key_unknown) opens the key check of a host this tab added; after Trust it does not open again", async () => {
    // the state changed before GET /api/ssh answered (a slow server: no `ssh` event left to say so) — the answer is all there is
    answer = (p) => (p === "/api/ssh" ? list([host({ state: "latched", reason: "host_key_unknown", since: 3 })]) : p.endsWith("/scan") ? { keys: [{ host: "devbox:22", type: "ssh-ed25519", sha256: "SHA256:k1", known: "no" }] } : { ok: true });
    M.S.autoKey.add(HID);
    await act(() => M.fetchList());
    await flush();
    expect([posts().map((p) => p[0]), ui.confirms.map((c) => c.title)]).toEqual([[`/api/ssh/hosts/${HID}/scan`, `/api/ssh/hosts/${HID}/trust`, `/api/ssh/hosts/${HID}/test`], [W.I18N.t("ssh.key.title", { name: "devbox" })]]);
    // Trust's connect loaded the list, still latched (and an event says so): no second dialog, no second scan
    ev("ssh", { hosts: [{ id: HID, state: "latched", reason: "host_key_unknown", since: 4 }], rev: 4, boot: "b1" });
    await act(() => M.fetchList());
    await flush();
    expect([posts().length, ui.confirms.length, M.S.autoKey.has(HID)]).toEqual([3, 1, false]);
    // Connect itself (not after Trust) still opens it once
    await act(() => M.test(M.S.data!.hosts[0]!));
    await flush();
    expect([posts().map((p) => p[0]).slice(3), ui.confirms.length]).toEqual([[`/api/ssh/hosts/${HID}/test`, `/api/ssh/hosts/${HID}/scan`, `/api/ssh/hosts/${HID}/trust`, `/api/ssh/hosts/${HID}/test`], 2]);
  });

  test("approve, install the key, edit (checked first; only what changed), remove: what each sends", async () => {
    answer = (p) => {
      if (p === "/api/ssh") return list([host({ state: "latched", reason: "config_changed", user: "u", summary: summary() }), host({ id: HID2, name: "pw", dest: "pw", state: "ready", login: "password", projects: 1 })], { publicKey: { type: "ssh-ed25519", sha256: "SHA256:pub" } });
      if (p === "/api/ssh/resolve") return summary({ port: 22, hash: "f".repeat(64) });
      return { ok: true };
    };
    await pane();
    const [a, b] = M.S.data!.hosts as any[];
    fireEvent.click(q(`[data-ui-key="approve:${HID}"]`)!);
    await waitFor(() => expect(posts().length).toBe(3));
    expect(posts()).toEqual([["/api/ssh/resolve", { dest: "devbox", user: "u" }], [`/api/ssh/hosts/${HID}/approve`, { expect: "f".repeat(64) }], [`/api/ssh/hosts/${HID}/test`, {}]]);
    expect(ui.confirms[0].body.filter((r: string[]) => r[0].includes("ssh-cf-changed")).map((r: string[]) => r[1])).toEqual([W.I18N.t("ssh.cf.port"), "22"]);
    await act(() => M.installKey(b));
    expect(posts().at(-1)).toEqual([`/api/ssh/hosts/${HID2}/install-key`, { expect: "SHA256:pub" }]);
    expect(ui.confirms.at(-1).body.map((r: string[]) => r[1])).toEqual(expect.arrayContaining(["ssh-ed25519 SHA256:pub", "~/.ssh/authorized_keys"]));
    fireEvent.click(q(`[data-ui-key="edit:${HID2}"]`)!);
    await waitFor(() => expect(document.activeElement?.getAttribute("data-ui-key")).toBe(`edit-name:${HID2}`));
    fireEvent.change(q(`[data-ui-key="edit-name:${HID2}"]`)!, { target: { value: "renamed" } });
    M.S.edit!.channels = "99";
    fireEvent.click(q(`[data-ui-key="edit-save:${HID2}"]`)!);
    await waitFor(() => expect(M.S.edit!.err).toMatchObject({ error: "bad_channels", field: "channels" }));
    M.S.edit!.channels = "5";
    await act(() => M.saveEdit(b));
    expect(posts().at(-1)).toEqual([`/api/ssh/hosts/${HID2}`, { name: "renamed", channels: 5 }]);
    await act(() => M.remove(b));
    expect([posts().at(-1), ui.confirms.at(-1).body.map((r: string[]) => r[1])]).toEqual([[`/api/ssh/hosts/${HID2}/remove`, {}], [W.I18N.t("ssh.removeInUse", { count: 1 })]]);
    // (Stage 13.1f) one no project uses: its own MCP servers named (not a global one, which stays); they could not be read: said, not asked
    const body = async (servers: unknown) => {
      const was = answer;
      answer = (p) => (p === `/api/mcp?host=${HID}` ? servers : was(p));
      await act(() => M.remove(a));
      answer = was;
      return ui.confirms.at(-1).body;
    };
    const own = (name: string) => ({ name, scope: "host", host: { id: HID, name: "devbox" } });
    expect(await body({ servers: [{ name: "everywhere", scope: "global", host: null }, own("files"), own("db")] })).toEqual([["", W.I18N.t("ssh.removeBody")], ["cf-warn", W.I18N.t("ssh.removeMcp", { count: 2, names: "files, db" })]]);
    expect(posts().at(-1)).toEqual([`/api/ssh/hosts/${HID}/remove`, {}]);
    expect(await body({ servers: [] })).toEqual([["", W.I18N.t("ssh.removeBody")]]);
    const [asked, sent] = [ui.confirms.length + 1, posts().length];
    ui.answer = false;
    await body({ servers: [] });
    await waitFor(() => expect(document.activeElement?.getAttribute("data-ui-key")).toBe(`remove:${HID}`));
    await body(coded("io_failed"));
    expect([ui.confirms.length, posts().length]).toEqual([asked, sent]);
  });

  test("elsewhere: the session's host chip (name, tone, opens the card), the picker's remote group, the projects tab's line; with the switch off no SSH request", async () => {
    answer = (p) => (p === "/api/ssh" ? list([host({ state: "ready", name: EVIL })]) : {});
    ui.projects = [{ id: "p1", path: "/home/u/proj", display: "/home/u/proj", host: { id: HID, name: "devbox" } }];
    ui.current = "s1"; ui.pid = "p1";
    act(() => { fns["sessionOpen 199"]!(); });
    const chip = q<HTMLButtonElement>("#ssh-chip")!;
    await waitFor(() => expect([chip.hidden, chip.dataset.tone, q("#ssh-chip .ssh-chip-text")!.textContent]).toEqual([false, "ok", EVIL]));
    expect([qa("#ssh-chip img").length, chip.getAttribute("aria-label")!.includes(EVIL)]).toEqual([0, true]);
    fireEvent.click(chip);
    expect(ui.did.at(-1)).toBe("settings:ssh");
    expect(M.S.want).toBe(HID);
    const pl = drawPlaces();
    await waitFor(() => expect(pickerGroups()).toEqual([[W.I18N.t("ssh.picker.group"), [[EVIL, "~", "remote", HID, "ok"]]]])); // (Stage 12.1e: Outside.tsx is a lazy chunk)
    pl.unmount();
    // a local session: no chip
    ui.projects = [{ id: "p2", path: "/w" }]; ui.pid = "p2";
    act(() => { fns["sessionOpen 199"]!(); });
    await waitFor(() => expect(chip.hidden).toBe(true));
    // Settings > Projects: the line before the list, with its link
    const nv = drawNote();
    await waitFor(() => expect(q("#ssh-proj-note")).not.toBeNull());
    const note = q("#ssh-proj-note")!;
    await waitFor(() => expect([note.hidden, note.className, note.textContent!.includes(W.I18N.t("ssh.projNoteGo"))]).toEqual([false, "field-hint ssh-proj-note", true]));
    nv.unmount();
    // the switch off (or no "ssh" switch: an older server): the picker and the projects tab send no SSH request
    for (const ext of [{ extensions: [{ id: "ssh", on: false }] }, { extensions: [{ id: "spend", on: true }] }]) {
      Object.assign(M.S, { data: null, switchOn: null, switchAsked: false, failedAt: 0 });
      ui.projects = [];
      calls = [];
      answer = (p) => (p === "/api/extensions" ? ext : list([host()]));
      const n1 = drawNote();
      const a1 = drawPlaces();
      await flush();
      a1.unmount();
      const a2 = drawPlaces();
      await flush();
      expect([pickerGroups(), q("#ssh-proj-note")!.hidden]).toEqual([[], true]);
      a2.unmount();
      n1.unmount();
      expect(calls.map((c) => c.path)).toEqual(["/api/extensions"]);
    }
  });

  test("loadSsh sends nothing under an open edit or a change in flight; a failed list says so; (Stage 6.6u) a form's error line carries the ProxyJump fix", async () => {
    answer = () => list([host()]);
    await act(() => M.loadSsh());
    M.startEdit(M.S.data!.hosts[0]!);
    calls = [];
    await act(() => M.loadSsh());
    expect(calls.length).toBe(0);
    M.cancelEdit();
    M.S.data = null; // (a page whose first list failed)
    answer = () => coded("not_found");
    await pane();
    expect(q("#ssh-list")!.textContent).toBe(W.I18N.t("ssh.loadFailed"));
    withLocale("en", () => {
      expect(M.errText("ssh_config_error", { jump: "form" })).toBe(`${W.lib.requestErrorText("ssh_config_error", "", { jump: "form" })} ${W.I18N.t("ssh.fix.jumpForm")}`);
      expect(M.errText("ssh_dns")).toBe(W.lib.requestErrorText("ssh_dns", "", undefined));
    });
  });
});

// (Stage 10.6s, D527; the keychain design §3.2, §3.4) a macOS host's login keychain on its connection: the card's line and
// buttons, the question's dialog (its words the dictionary's, the password the DOM's only), the edit form's switch, the chip
describe("Stage 10.6s: the Mac keychain (web)", () => {
  const MAC = { os: "darwin", arch: "arm64", flavor: "posix", home: "/Users/u", family: "posix", shell: "zsh", runtime: { kind: "bun", path: "/opt/bun", version: "1.2.3" } };
  // (Stage 10.6v, D529: pinned darwin — the first OS seen — and the account trusted, unless a test says otherwise)
  const mac = (o: Record<string, any> = {}) => host({ name: "mac", state: "ready", login: "key", platform: MAC, osPin: "darwin", keychainTrustedAt: 1, idleMin: 30, keychain: "locked", ...o });
  const kcAsk = (o: Record<string, any> = {}) => ({ id: "k1", hostId: HID, kind: "keychain", prompt: `${EVIL} type it here`, echo: true, expires: Date.now() + 600_000, ...o });
  const line = (id = HID) => q(`[data-ssh-id="${id}"] .ssh-kc`);

  test("the card: locked (its one filled button), unlocked (when it locks again), not known ([Check again]); none for Linux or a host not connected; the chip warns", async () => {
    answer = (p) => (p === "/api/ssh" ? list([mac(), host({ id: HID2, state: "ready", keychain: "locked" })]) : { ok: true });
    await pane();
    expect([line()!.dataset.kc, q(`[data-ssh-id="${HID}"] .ssh-kc-text`)!.textContent, line(HID2)]).toEqual(["locked", W.I18N.t("ssh.kc.locked"), null]);
    const b = q<HTMLButtonElement>(`[data-ui-key="unlockKeychain:${HID}"]`)!;
    expect([b.textContent, b.className.includes("btn-primary"), qa(`[data-ssh-id="${HID}"] .btn-primary`).length]).toEqual([W.I18N.t("ssh.kc.unlock"), true, 1]);
    // the `ssh` event moves it: unlocked, locking again after 5 idle minutes and on sleep; then not known
    ev("ssh", { hosts: [{ id: HID, state: "ready", since: 1, keychain: "unlocked", keychainTimeout: 300, keychainSleep: true }, { id: HID2, state: "ready", since: 1 }], rev: 4, boot: "b1" });
    await flush();
    const when = `${W.I18N.t("ssh.kc.relockIdle", { min: 5 })} · ${W.I18N.t("ssh.kc.relockSleep")}`;
    // (Stage 10.6v) the whole connection's, when it locks again, and [Lock again] (a plain button: not the screen's filled one)
    expect([line()!.dataset.kc, q(`[data-ssh-id="${HID}"] .ssh-kc-text`)!.textContent, q(`[data-ssh-id="${HID}"] .ssh-kc-detail`)!.textContent, [...line()!.querySelectorAll("button")].map((b) => [b.textContent, b.className.includes("btn-primary")])])
      .toEqual(["unlocked", W.I18N.t("ssh.kc.unlocked"), W.I18N.t("ssh.kc.relockWhen", { when }), [[W.I18N.t("ssh.kc.lock"), false]]]);
    ev("ssh", { hosts: [{ id: HID, state: "ready", since: 1, keychain: "unknown" }, { id: HID2, state: "ready", since: 1 }], rev: 4, boot: "b1" });
    await flush();
    fireEvent.click(q(`[data-ui-key="checkKeychain:${HID}"]`)!);
    await flush();
    expect(posts().at(-1)).toEqual([`/api/ssh/hosts/${HID}/keychain-check`, {}]);
    // not connected: no line (the server sends no state then, and an idle card says nothing of it)
    ev("ssh", { hosts: [{ id: HID, state: "idle", since: 2, keychain: "locked" }, { id: HID2, state: "ready", since: 1 }], rev: 4, boot: "b1" });
    await flush();
    expect(line()).toBe(null);
    // the session's chip: a locked keychain is tone warn and its title says so
    ev("ssh", { hosts: [{ id: HID, state: "ready", since: 3, keychain: "locked" }, { id: HID2, state: "ready", since: 1 }], rev: 4, boot: "b1" });
    ui.projects = [{ id: "p1", path: "/Users/u/p", host: { id: HID, name: "mac" } }];
    ui.current = "s1"; ui.pid = "p1";
    act(() => { fns["sessionOpen 199"]!(); });
    const chip = q<HTMLButtonElement>("#ssh-chip")!;
    await waitFor(() => expect([chip.hidden, chip.dataset.tone]).toEqual([false, "warn"]));
    expect(chip.title.includes(W.I18N.t("ssh.kc.lockedShort"))).toBe(true);
  });

  test("the question: [Unlock keychain] asks the server, the dialog's own words (not the host's), a wrong password keeps it open with the tries left, the right one closes it; the password only ever in the field", async () => {
    answer = (p) => (p === "/api/ssh" ? list([mac()]) : p.endsWith("/keychain") ? { ok: true, id: "k1" } : { ok: true });
    await pane();
    fireEvent.click(q(`[data-ui-key="unlockKeychain:${HID}"]`)!);
    await flush();
    expect(posts()).toEqual([[`/api/ssh/hosts/${HID}/keychain`, {}]]);
    ev("ssh-auth", kcAsk());
    const box = q("#ssh-ask")!;
    await waitFor(() => expect(box.hidden).toBe(false));
    const panel = q("#ssh-ask .cf-panel")!;
    expect([panel.dataset.kind, q("#ssh-ask-title")!.textContent, q("#ssh-ask .ssh-kc-warn")!.textContent, q("#ssh-ask .ssh-kc-scope")!.textContent, q("#ssh-ask-prompt")!.textContent])
      .toEqual(["keychain", W.I18N.t("ssh.kc.title", { name: "mac" }), W.I18N.t("ssh.kc.warn"), W.I18N.t("ssh.kc.scope"), W.I18N.t("ssh.kc.lede")]);
    expect([panel.textContent!.includes("type it here"), qa("#ssh-ask img").length, q("#ssh-ask .ssh-kc-hint")!.textContent, q(`#ssh-ask [data-ui-key="ssh-kc-trust"]`)]).toEqual([false, 0, W.I18N.t("ssh.kc.hint", { min: 30 }), null]); // (trusted: no box)
    expect(qa("#ssh-ask .cf-actions button").map((b) => b.textContent)).toEqual([W.I18N.t("ssh.kc.later"), W.I18N.t("ssh.kc.unlockOk")]);
    expect(q("#ssh-ask .ssh-ask-left")).toBe(null); // (ten minutes: the seconds show in the last one only)
    const field = q<HTMLInputElement>('#ssh-ask input[data-ui-key="ssh-ask"]')!;
    // (Stage 10.6v, S2) masked by CSS in a text field (no browser offers to save it as a password): -webkit-text-security
    expect([field.type, field.autocomplete, field.dataset.mask, field.getAttribute("aria-label"), document.activeElement === field]).toEqual(["text", "off", "disc", W.I18N.t("ssh.kc.password"), true]); // (echo: true from a host is not heeded)
    fireEvent.click(q("#ssh-ask .ui-eye")!);
    await flush();
    expect([field.type, field.dataset.mask]).toEqual(["text", "shown"]); // (the eye changes the CSS only)
    fireEvent.click(q("#ssh-ask .ui-eye")!);
    await flush();
    // wrong: open, the error line with the tries left, the field empty
    answer = (p) => (p === "/api/ssh/auth/k1" ? coded("keychain_wrong_password", { left: 4 }) : list([mac()]));
    field.value = SECRET;
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(q("#ssh-ask .ssh-ask-err")!.hidden).toBe(false));
    expect([box.hidden, field.value, q("#ssh-ask .ssh-ask-err")!.textContent]).toEqual([false, "", `${W.I18N.t("ssh.kc.wrong")} ${W.I18N.t("ssh.kc.left", { count: 4 })}`]);
    expect(calls.find((c) => c.path === "/api/ssh/auth/k1")!.field).toBe(""); // emptied before the request went
    // typing again clears the line; right: closed, the card's message
    fireEvent.input(field, { target: { value: "x" } });
    await waitFor(() => expect(q("#ssh-ask .ssh-ask-err")!.hidden).toBe(true));
    answer = (p) => (p === "/api/ssh/auth/k1" ? { ok: true, keychain: "unlocked" } : list([mac()]));
    field.value = SECRET;
    fireEvent.click(qa("#ssh-ask .cf-actions button")[1]!);
    await waitFor(() => expect(box.hidden).toBe(true));
    expect(posts().filter((p) => p[0] === "/api/ssh/auth/k1")).toEqual([["/api/ssh/auth/k1", { answer: SECRET }], ["/api/ssh/auth/k1", { answer: SECRET }]]);
    expect([M.S.ask, M.S.prompts.size, M.S.msg!.fn(), field.value, document.body.innerHTML.includes(SECRET)]).toEqual([null, 0, W.I18N.t("ssh.kc.done", { name: "mac" }), "", false]);
    expect(JSON.stringify({ ...M.S, prompts: [...M.S.prompts.values()] })).not.toContain(SECRET);
  });

  test("(Stage 11.6g, RV4 #5) a Cancel the server did not hear says so (neutral; the dialog is closed); one already gone (no_such_prompt) says nothing", async () => {
    await pane();
    for (const [id, refusal] of [["c1", new Error("HTTP 502")], ["c2", coded("no_such_prompt")]] as const) {
      answer = (p) => (p === "/api/ssh" ? list([host({ state: "auth" })]) : p.endsWith("/cancel") ? refusal : { ok: true });
      ev("ssh-auth", { id, hostId: HID, prompt: "Password:", echo: false, expires: Date.now() + 60_000 });
      await waitFor(() => expect(M.S.ask?.q.id).toBe(id));
      fireEvent.click(qa("#ssh-ask .cf-actions button")[0]!);
      await flush();
      expect([posts().at(-1)![0], M.S.ask]).toEqual([`/api/ssh/auth/${id}/cancel`, null]);
    }
    expect(ui.did.filter((d) => d.startsWith("notice"))).toEqual([`notice info: ${W.I18N.t("ssh.ask.cancelFailed", { error: W.I18N.t("ssh.failed") })}`]);
  });

  test("Esc puts it aside (the card's button opens it again, no request); [Later] cancels; too many tries closes it with the reason", async () => {
    answer = (p) => (p === "/api/ssh" ? list([mac()]) : { ok: true });
    await pane();
    ev("ssh-auth", kcAsk());
    const box = q("#ssh-ask")!;
    await waitFor(() => expect(box.hidden).toBe(false));
    fireEvent.keyDown(q("#ssh-ask input")!, { key: "Escape" });
    await waitFor(() => expect(box.hidden).toBe(true));
    calls = [];
    fireEvent.click(q(`[data-ui-key="unlockKeychain:${HID}"]`)!);
    await waitFor(() => expect(M.S.ask?.q.id).toBe("k1"));
    expect(posts()).toEqual([]);
    fireEvent.click(qa("#ssh-ask .cf-actions button")[0]!); // [Later]
    await flush();
    expect([posts(), M.S.ask, M.S.prompts.size]).toEqual([[["/api/ssh/auth/k1/cancel", {}]], null, 0]);
    // the fifth wrong one: the server ends it (keychain_rate) — closed, the reason in the tab's line
    answer = (p) => (p === "/api/ssh/auth/k2" ? coded("keychain_rate") : list([mac()]));
    ev("ssh-auth", kcAsk({ id: "k2" }));
    await waitFor(() => expect(box.hidden).toBe(false));
    q<HTMLInputElement>("#ssh-ask input")!.value = "pw";
    fireEvent.click(qa("#ssh-ask .cf-actions button")[1]!);
    await waitFor(() => expect([M.S.ask, M.S.msg?.kind]).toEqual([null, "warn"]));
    // a question opened before this page loaded (its event gone): the button's answer names it, GET's questions have it
    answer = (p) => (p === "/api/ssh" ? list([mac()], { questions: [{ id: "k9", hostId: HID, kind: "keychain", prompt: "", echo: false, expires: Date.now() + 600_000 }] }) : p.endsWith("/keychain") ? { ok: true, id: "k9" } : { ok: true });
    fireEvent.click(q(`[data-ui-key="unlockKeychain:${HID}"]`)!);
    await waitFor(() => expect([M.S.ask?.q.id, M.S.ask?.q.kind, box.hidden]).toEqual(["k9", "keychain", false]));
  });

  test("the edit form: a macOS host's switch (on by default) sends keychainAsk only when it changed; none for another OS", async () => {
    answer = (p) => (p === "/api/ssh" ? list([mac(), host({ id: HID2, name: "lin", state: "ready" })]) : { ok: true });
    await pane();
    const [m, l] = M.S.data!.hosts as any[];
    expect([m.keychainAsk, l.keychainAsk, l.keychain]).toEqual([true, true, null]);
    fireEvent.click(q(`[data-ui-key="edit:${HID}"]`)!);
    const kcBox = () => q<HTMLInputElement>(`[data-ui-key="edit-kc:${HID}"]`);
    await waitFor(() => expect(kcBox()).not.toBe(null));
    const box = kcBox()!;
    expect([box.checked, box.closest("label")!.textContent!.includes(W.I18N.t("ssh.kc.ask"))]).toEqual([true, true]);
    await act(() => M.saveEdit(m));
    expect(posts()).toEqual([]); // (nothing changed)
    fireEvent.click(q(`[data-ui-key="edit:${HID}"]`)!);
    await waitFor(() => expect(kcBox()).not.toBe(null));
    fireEvent.click(kcBox()!);
    await act(() => M.saveEdit(m));
    expect(posts()).toEqual([[`/api/ssh/hosts/${HID}`, { keychainAsk: false }]]);
    fireEvent.click(q(`[data-ui-key="edit:${HID2}"]`)!);
    await waitFor(() => expect(!!q(`[data-ui-key="edit-name:${HID2}"]`)).toBe(true));
    expect(q(`[data-ui-key="edit-kc:${HID2}"]`)).toBe(null);
  });

  test("(Stage 10.6v, D529) not trusted yet: the card's note; the dialog's trust box — [Unlock] off until it is checked (Enter sends nothing), then the answer carries trust: true; without -webkit-text-security a password field", async () => {
    answer = (p) => (p === "/api/ssh" ? list([mac({ keychainTrustedAt: undefined })]) : { ok: true });
    await pane();
    expect(q(`[data-ssh-id="${HID}"] .ssh-kc-detail`)!.textContent).toBe(W.I18N.t("ssh.kc.untrusted"));
    // (a browser without -webkit-text-security: happy-dom's CSS is a getter, so the global is replaced for this test)
    const real = Object.getOwnPropertyDescriptor(globalThis, "CSS");
    Object.defineProperty(globalThis, "CSS", { value: { supports: () => false }, configurable: true, writable: true });
    try {
      ev("ssh-auth", kcAsk());
      await waitFor(() => expect(q("#ssh-ask")!.hidden).toBe(false));
      const field = q<HTMLInputElement>('#ssh-ask input[data-ui-key="ssh-ask"]')!;
      expect([field.type, field.autocomplete, field.dataset.mask]).toEqual(["password", "off", undefined]);
      const box = q<HTMLInputElement>('#ssh-ask [data-ui-key="ssh-kc-trust"]')!;
      const unlock = qa("#ssh-ask .cf-actions button")[1] as HTMLButtonElement;
      expect([box.checked, box.closest("label")!.textContent, unlock.disabled]).toEqual([false, W.I18N.t("ssh.kc.trustCheck"), true]);
      field.value = SECRET;
      fireEvent.keyDown(field, { key: "Enter" });
      await flush();
      expect([posts().filter((p) => p[0].startsWith("/api/ssh/auth")), field.value, q("#ssh-ask .ssh-ask-err")!.textContent]).toEqual([[], SECRET, W.I18N.t("ssh.kc.trustFirst")]);
      fireEvent.click(box);
      await flush();
      expect(unlock.disabled).toBe(false);
      answer = (p) => (p === "/api/ssh/auth/k1" ? { ok: true, keychain: "unlocked" } : list([mac()]));
      fireEvent.click(unlock);
      await waitFor(() => expect(q("#ssh-ask")!.hidden).toBe(true));
      expect(posts().filter((p) => p[0] === "/api/ssh/auth/k1")).toEqual([["/api/ssh/auth/k1", { answer: SECRET, trust: true }]]);
    } finally { if (real) Object.defineProperty(globalThis, "CSS", real); else delete (globalThis as any).CSS; }
  });

  test("(Stage 10.6v) [Lock again], since when and last looked at; a host pinned another OS that says macOS: the note, no keychain line, the edit's box sends acceptOs; the edit's trust box turns it off only", async () => {
    const since = Date.UTC(2026, 11, 8, 3, 4), checked = since + 60_000;
    answer = (p) => (p === "/api/ssh" ? list([mac({ keychain: "unlocked", keychainSince: since, keychainChecked: checked }), host({ id: HID2, name: "flip", state: "ready", platform: MAC, osPin: "linux", keychain: "locked" })]) : p.endsWith("/keychain-lock") ? { ok: true, keychain: "locked" } : { ok: true });
    await pane();
    const { fmtClock } = await import("../web/lib/core-sessions.ts");
    expect(q(`[data-ssh-id="${HID}"] .ssh-kc-detail`)!.textContent).toBe(W.I18N.t("ssh.kc.since", { time: fmtClock(since), checked: fmtClock(checked) }));
    fireEvent.click(q(`[data-ui-key="lockKeychain:${HID}"]`)!);
    await flush();
    expect(posts()).toEqual([[`/api/ssh/hosts/${HID}/keychain-lock`, {}]]);
    expect(M.S.msg!.fn()).toBe(W.I18N.t("ssh.kc.lockDone", { name: "mac" }));
    // pinned linux, says macOS now: no keychain line, the note; the edit's box sends acceptOs
    expect([line(HID2), q(`[data-ssh-id="${HID2}"] .ssh-os-changed`)!.textContent]).toEqual([null, W.I18N.t("ssh.kc.osChanged", { first: W.I18N.t("ssh.os.linux"), now: W.I18N.t("ssh.os.darwin") })]);
    fireEvent.click(q(`[data-ui-key="edit:${HID2}"]`)!);
    await waitFor(() => expect(!!q(`[data-ui-key="edit-os:${HID2}"]`)).toBe(true));
    expect([q(`[data-ui-key="edit-kc:${HID2}"]`), q(`[data-ui-key="edit-trust:${HID2}"]`)]).toEqual([null, null]);
    fireEvent.click(q(`[data-ui-key="edit-os:${HID2}"]`)!);
    calls = [];
    await act(() => M.saveEdit(M.S.data!.hosts[1] as any));
    expect(posts()).toEqual([[`/api/ssh/hosts/${HID2}`, { acceptOs: true }]]);
    // the trust: checked while trusted, unchecking it sends keychainTrust false
    fireEvent.click(q(`[data-ui-key="edit:${HID}"]`)!);
    const tb = () => q<HTMLInputElement>(`[data-ui-key="edit-trust:${HID}"]`);
    await waitFor(() => expect(tb()).not.toBe(null));
    expect([tb()!.checked, tb()!.disabled]).toEqual([true, false]);
    fireEvent.click(tb()!);
    calls = [];
    await act(() => M.saveEdit(M.S.data!.hosts[0] as any));
    expect(posts()).toEqual([[`/api/ssh/hosts/${HID}`, { keychainTrust: false }]]);
  });

  // (Stage 10.7c, review SR7 O4) the server looks again only on a person's request to that host, not when the card is read:
  // past the auto-lock time since the last look, the card does not say "unlocked" but when it last was, and asks again
  test("(Stage 10.7c) unlocked but its auto-lock time passed since the last look: 'unlocked at the last look', may be locked now, [Check again]", async () => {
    const checked = Date.now() - 6 * 60_000, since = checked - 60_000;
    answer = (p) => (p === "/api/ssh" ? list([mac({ keychain: "unlocked", keychainTimeout: 300, keychainSince: since, keychainChecked: checked }), host({ id: HID2, name: "mac2", state: "ready", platform: MAC, osPin: "darwin", keychainTrustedAt: 1, keychain: "unlocked", keychainTimeout: 300, keychainSince: Date.now() - 60_000, keychainChecked: Date.now() - 60_000 })]) : { ok: true, keychain: "locked" });
    await pane();
    const { fmtClock } = await import("../web/lib/core-sessions.ts");
    const text = (id: string) => q(`[data-ssh-id="${id}"] .ssh-kc-text`)!.textContent;
    expect([line()!.dataset.kc, q<HTMLElement>(`[data-ssh-id="${HID}"] .ssh-kc-text`)!.dataset.tone, text(HID), q(`[data-ssh-id="${HID}"] .ssh-kc-detail`)?.textContent ?? ""])
      .toEqual(["stale", "muted", W.I18N.t("ssh.kc.stale", { checked: fmtClock(checked) }), W.I18N.t("ssh.kc.staleDetail", { min: 5 })]);
    expect([...line()!.querySelectorAll("button")].map((b) => b.textContent)).toEqual([W.I18N.t("ssh.kc.check")]);
    fireEvent.click(q(`[data-ui-key="checkKeychain:${HID}"]`)!);
    await flush();
    expect(posts().at(-1)).toEqual([`/api/ssh/hosts/${HID}/keychain-check`, {}]);
    // looked at a minute ago (inside its 5 minutes): unlocked, since when and the last look, [Lock again]
    expect([line(HID2)!.dataset.kc, text(HID2), [...line(HID2)!.querySelectorAll("button")].map((b) => b.textContent)]).toEqual(["unlocked", W.I18N.t("ssh.kc.unlocked"), [W.I18N.t("ssh.kc.lock")]]);
    // every dictionary has the two words (its own, not the English one)
    for (const k of ["ssh.kc.stale", "ssh.kc.staleDetail"]) {
      const all = await Promise.all(["ko", "en", "ja", "zh-CN"].map(async (l) => (await Bun.file(`${import.meta.dir}/../public/i18n/${l}.js`).text()).includes(`"${k}":`)));
      expect([k, all]).toEqual([k, [true, true, true, true]]);
    }
  });

  // (Stage 10.7h; SF9's O2 measure on a Mac, the user's "only the words, as they are") the unlock is the connection's
  // security session: what was started on it still reads the keychain after it ended, and [Lock again] reaches it only
  // while that connection is live. An unlocked card says so under [Lock again]; a later connection's card (any state)
  // says an earlier one was unlocked (keychainEarlier: when piayn last saw it so)
  test("(Stage 10.7h) an unlocked card: [Lock again] works while the connection is live; a later connection's card: what the earlier one started may still read it", async () => {
    const { fmtClock } = await import("../web/lib/core-sessions.ts");
    const earlier = Date.UTC(2026, 11, 9, 1, 2);
    answer = (p) => (p === "/api/ssh" ? list([mac({ keychain: "unlocked" }), host({ id: HID2, name: "mac2", state: "ready", platform: MAC, osPin: "darwin", keychainTrustedAt: 1, keychain: "locked", keychainEarlier: earlier })]) : { ok: true });
    await pane();
    const notes = (id: string) => [...line(id)!.querySelectorAll(".ssh-kc-note")].map((n) => n.textContent);
    const was = W.I18N.t("ssh.kc.earlier", { time: fmtClock(earlier) });
    expect([notes(HID), notes(HID2), line(HID2)!.dataset.kc]).toEqual([[W.I18N.t("ssh.kc.lockNote")], [was], "locked"]);
    // the later connection unlocked too, or not known: both notes / the earlier one alone
    ev("ssh", { hosts: [{ id: HID, state: "ready", since: 1, keychain: "unknown", keychainEarlier: earlier }, { id: HID2, state: "ready", since: 1, keychain: "unlocked", keychainEarlier: earlier }], rev: 4, boot: "b1" });
    await flush();
    expect([notes(HID), notes(HID2)]).toEqual([[was], [W.I18N.t("ssh.kc.lockNote"), was]]);
    // every dictionary has its own words for the two
    for (const k of ["ssh.kc.lockNote", "ssh.kc.earlier"]) {
      const all = await Promise.all(["ko", "en", "ja", "zh-CN"].map(async (l) => (await Bun.file(`${import.meta.dir}/../public/i18n/${l}.js`).text()).includes(`"${k}":`)));
      expect([k, all]).toEqual([k, [true, true, true, true]]);
    }
    // the dialog's hint no longer says the connection's end locks it, nor that [Lock again] works any time
    expect([/any time/i.test(W.I18N.t("ssh.kc.hint", { min: 10 })), /after.*end/i.test(W.I18N.t("ssh.kc.scope"))]).toEqual([false, true]);
  });

  // (Stage 11.1o) the Korean input method on: the Mac's password field (a text field, so the input method composes in it)
  // takes the keys pressed (두벌식 ㅂ → q, ㅃ → Q, Shift with ㅁ → A), where the caret was; what is being composed is
  // left alone; a paste stays as it came; Enter sends the keys. A host's secret question too, the eye on or off; an
  // echoing question takes Hangul as typed.
  test("(Stage 11.1o) the Korean input method: a secret field takes the keys pressed, at the caret; a paste as it came", async () => {
    answer = (p) => (p === "/api/ssh" ? list([mac()]) : { ok: true });
    await pane();
    ev("ssh-auth", kcAsk());
    await waitFor(() => expect(q("#ssh-ask")!.hidden).toBe(false));
    const field = q<HTMLInputElement>('#ssh-ask input[data-ui-key="ssh-ask"]')!;
    const win = window as any;
    // one composition: keydowns (the input method's: keyCode 229), the text the method writes, its end
    const compose = (el: HTMLInputElement, keys: [string, boolean][], text: string) => {
      const at = el.selectionStart ?? el.value.length, to = el.selectionEnd ?? at;
      el.dispatchEvent(new win.Event("compositionstart", { bubbles: true }));
      for (const [code, shift] of keys) el.dispatchEvent(new win.KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Process", code, shiftKey: shift, keyCode: 229, isComposing: true }));
      el.value = el.value.slice(0, at) + text + el.value.slice(to);
      el.setSelectionRange(at + text.length, at + text.length);
      el.dispatchEvent(new win.InputEvent("input", { bubbles: true, inputType: "insertCompositionText", data: text, isComposing: true }));
      expect(el.value.includes(text)).toBe(true); // (nothing changed while composing)
      el.dispatchEvent(Object.assign(new win.Event("compositionend", { bubbles: true }), { data: text }));
    };
    compose(field, [["KeyQ", false]], "ㅂ");
    expect([field.value, field.selectionStart]).toEqual(["q", 1]);
    compose(field, [["KeyQ", true], ["KeyK", false]], "빠");
    compose(field, [["KeyA", true]], "ㅁ");
    expect([field.value, field.selectionStart]).toEqual(["qQkA", 4]);
    // the caret in the middle, a selection typed over (an insertText outside a composition: some platforms)
    field.setSelectionRange(1, 1);
    compose(field, [["KeyD", false], ["KeyK", false], ["KeyS", false]], "안");
    expect([field.value, field.selectionStart, field.selectionEnd]).toEqual(["qdksQkA", 4, 4]);
    field.setSelectionRange(4, 6);
    field.value = "qdksㅎA";
    field.setSelectionRange(5, 5);
    field.dispatchEvent(new win.InputEvent("input", { bubbles: true, inputType: "insertText", data: "ㅎ" }));
    expect([field.value, field.selectionStart]).toEqual(["qdksgA", 5]);
    // a paste stays as it came
    field.value = "qdksgA한";
    field.setSelectionRange(7, 7);
    field.dispatchEvent(new win.InputEvent("input", { bubbles: true, inputType: "insertFromPaste", data: "한" }));
    expect(field.value).toBe("qdksgA한");
    field.value = "";
    // the eye on (still a text field): the same; Enter sends the keys
    fireEvent.click(q("#ssh-ask .ui-eye")!);
    await flush();
    compose(field, [["KeyP", false], ["KeyK", false]], "ㅔㅏ");
    compose(field, [["KeyT", true]], "ㅆ");
    expect(field.value).toBe("pkT");
    answer = (p) => (p === "/api/ssh/auth/k1" ? { ok: true, keychain: "unlocked" } : list([mac()]));
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(q("#ssh-ask")!.hidden).toBe(true));
    expect(posts().filter((p) => p[0] === "/api/ssh/auth/k1")).toEqual([["/api/ssh/auth/k1", { answer: "pkT" }]]);
    // a host's secret question (a password field; its eye makes it text): the keys; an echoing one: Hangul as typed
    ev("ssh-auth", { id: "q8", hostId: HID, prompt: "Password:", echo: false, expires: Date.now() + 60_000 });
    await waitFor(() => expect(q<HTMLInputElement>('#ssh-ask input[data-ui-key="ssh-ask"]')?.type).toBe("password"));
    const pw = q<HTMLInputElement>('#ssh-ask input[data-ui-key="ssh-ask"]')!;
    fireEvent.click(q("#ssh-ask .ui-eye")!);
    await flush();
    expect(pw.type).toBe("text");
    compose(pw, [["KeyR", false], ["KeyK", false]], "가");
    expect(pw.value).toBe("rk");
    act(() => M.closeAsk(true));
    ev("ssh-auth", { id: "q9", hostId: HID, prompt: "Name:", echo: true, expires: Date.now() + 60_000 });
    await waitFor(() => expect(M.S.ask?.q.id).toBe("q9"));
    await flush();
    const plain = q<HTMLInputElement>('#ssh-ask input[data-ui-key="ssh-ask"]')!;
    compose(plain, [["KeyR", false], ["KeyK", false]], "가");
    expect(plain.value).toBe("가");
  });
});

// (Stage 10.8f) An edit of a host's runtime whose answer names the MCP servers that lost their approval (mcpChanged,
// Stage 10.7a, D531): the line says how many need approving again, not only "saved"
describe("Stage 10.8f: a host's edit that took MCP approvals", () => {
  test("mcpChanged in the edit's answer: the line says the host's MCP servers need approving again; none: saved", async () => {
    let changed: string[] = ["mabcdefghij", "mbcdefghijk"];
    answer = (p) => (p === "/api/ssh" ? list([host({ state: "ready" })]) : p === `/api/ssh/hosts/${HID}` ? { ...host({ state: "ready", runtime: "/opt/bun" }), ...(changed.length ? { mcpChanged: changed } : {}) } : { ok: true });
    await pane();
    for (const [rt, want] of [["/opt/bun", W.I18N.t("mcp.rt.hostSaved", { name: "devbox", count: 2 })], ["", W.I18N.t("ssh.saved", { name: "devbox" })]] as const) {
      fireEvent.click(q(`[data-ui-key="edit:${HID}"]`)!);
      await waitFor(() => expect(M.S.edit).not.toBe(null));
      M.S.edit!.runtime = rt;
      await act(() => M.saveEdit(M.S.data!.hosts[0] as any));
      expect(M.S.msg!.fn()).toBe(want);
      changed = [];
      M.S.data!.hosts[0]!.runtime = "/opt/bun";
    }
  });
});

// (Stage 10.8n, SR10 O3) A host's runtime edit takes the approval of that host's MCP servers (D531): asked first, as
// Settings > MCP's runtime paths are — POST /api/ssh/hosts/<id> {…, dry: true} names them (mcpChanged, mcpNames), #confirm
// before the save (cancel: nothing saved, the form stays); none: no question; an edit that leaves the runtime: no dry run.
// (The Stage 10.8f test above: a server that answers the dry run without dry: true saved it — taken as saved.)
describe("Stage 10.8n: a host's runtime edit asked first", () => {
  test("the dry run, #confirm with the MCP servers it would take (cancel: nothing saved); none: no question; another field: no dry run", async () => {
    let names: string[] = ["fs", "<b>git</b>"], rt: string | null = null;
    const P = `/api/ssh/hosts/${HID}`;
    answer = (p, init) => {
      if (p === "/api/ssh") return list([host({ state: "ready", ...(rt ? { runtime: rt } : {}) })]);
      if (p !== P) return { ok: true };
      const b = JSON.parse(String(init!.body));
      const ids = names.map((_, i) => `m${i}bcdefghij`);
      if (b.dry === true) return { ok: true, dry: true, mcpChanged: ids, mcpNames: names };
      if ("runtime" in b) rt = b.runtime;
      return { ...host({ state: "ready", ...(rt ? { runtime: rt } : {}) }), ...("runtime" in b && ids.length ? { mcpChanged: ids } : {}) };
    };
    await pane();
    const T = (k: string, o?: Record<string, unknown>) => W.I18N.t(k, o) as string;
    const open = async (patch: Record<string, unknown>) => {
      fireEvent.click(q(`[data-ui-key="edit:${HID}"]`)!);
      await waitFor(() => expect(M.S.edit).not.toBe(null));
      Object.assign(M.S.edit!, patch);
      calls = []; ui.confirms = [];
    };
    const save = () => act(() => M.saveEdit(M.S.data!.hosts[0] as any));
    ui.answer = false;
    await open({ runtime: "/opt/node/bin/node" });
    await save();
    expect(posts()).toEqual([[P, { runtime: "/opt/node/bin/node", dry: true }]]);
    expect(ui.confirms.map((c) => [c.title, c.ok, c.body.map((r: string[]) => r[1]), c.body[0][0]])).toEqual([[T("mcp.rt.hostTitle", { name: "devbox" }), T("ssh.save"), [T("mcp.rt.hostLose", { count: 2, names: "fs, <b>git</b>" }), "/opt/node/bin/node"], "cf-warn"]]);
    expect([rt, M.S.edit !== null]).toEqual([null, true]);
    ui.answer = true;
    calls = []; ui.confirms = [];
    await save();
    expect([posts(), ui.confirms.length, rt, M.S.edit]).toEqual([[[P, { runtime: "/opt/node/bin/node", dry: true }], [P, { runtime: "/opt/node/bin/node" }]], 1, "/opt/node/bin/node", null]);
    expect(M.S.msg!.fn()).toBe(T("mcp.rt.hostSaved", { name: "devbox", count: 2 }));
    // cleared: the note says the runtime piayn finds is used; nothing would be taken: no question
    names = [];
    await open({ runtime: "" });
    await save();
    expect([posts(), ui.confirms.length, rt]).toEqual([[[P, { runtime: null, dry: true }], [P, { runtime: null }]], 0, null]);
    expect(M.S.msg!.fn()).toBe(T("ssh.saved", { name: "devbox" }));
    names = ["fs"];
    rt = "/opt/node/bin/node";
    await act(() => M.fetchList());
    ui.answer = false;
    await open({ runtime: "" });
    await save();
    expect(ui.confirms.map((c) => c.body.map((r: string[]) => r[1]))).toEqual([[T("mcp.rt.hostLose", { count: 1, names: "fs" }), T("mcp.rt.hostProbe")]]);
    // another field only: saved with no dry run
    ui.answer = true;
    act(() => M.cancelEdit());
    await open({ name: "box2" });
    await save();
    expect([posts(), ui.confirms.length]).toEqual([[[P, { name: "box2" }]], 0]);
  });
});

describe("(Stage 11.6x) a host's change", () => {
  test("a GET of the projects on its way before it is not taken (projectsWritten); the page loads them again", async () => {
    const { afterChange } = await import("../web/features/ssh/model.ts");
    const { pageList } = await import("../web/core/list.ts");
    const g = globalThis as any, had = g.__piaynPageList;
    delete g.__piaynPageList;
    try {
      const held: ((v: unknown) => void)[] = [];
      let taken = 0;
      const L = pageList({ api: () => new Promise((go) => held.push(go)), storage: () => null, onProjects: () => { taken++; } } as any);
      ui.projects = [{ id: "p1", path: "/r", host: { id: HID, name: "devbox" } }];
      const before = L.loadProjects();
      ui.did.length = 0;
      afterChange([HID]);
      held[0]!({ projects: [] }); // the answer from before the change
      await before;
      expect([taken, ui.did]).toEqual([0, ["projects again"]]);
    } finally { g.__piaynPageList = had; ui.projects = []; }
  });
});
