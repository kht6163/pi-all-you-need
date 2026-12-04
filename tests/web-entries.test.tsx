// The hosts' adapters (Stage 8.5b, D422; design 8.5 §3.2-§3.5): entry slots (web/core/entries.ts, lib collectEntries),
// the DOM-append host place (web/core/host-slot.tsx HostSlot) and the menus' one opener (web/core/menus.ts), on the
// vanilla hub's own registry (lib hookRegistry, as app.js makes it) behind a stand-in PiaynBridge.
// Moved here: the act-twice throw of app.js fillMenu's builder (tests/hooks.test.ts pinned its source line).
// Run: bun test tests/web-entries.test.tsx
import { describe, expect, test } from "bun:test";
import { webEnv } from "./helpers/web.ts";

const W = await webEnv();
const { act, render } = W;
const E = await import("../web/core/entries.ts");
const { HostSlot, hostParts } = await import("../web/core/host-slot.tsx");
const menus = await import("../web/core/menus.ts");
const slots = await import("../web/core/slots.ts");

const g = globalThis as any;
const HOOKS = ["sessionMenu", "headMenu", "launcher", "sessionRow"];
/** A fresh vanilla hub (lib hookRegistry, as app.js's App) lent through a stand-in PiaynBridge; returns it. */
function hub(extra: Record<string, unknown> = {}) {
  const App = g.PiaynLib.hookRegistry(HOOKS);
  g.PiaynBridge = { ready: Promise.resolve(), resolve() {}, legacy: { on: App.on, emit: (n: string, ...a: unknown[]) => App.emit(n, ...a), handlers: (n: string) => App.handlers(n), ...extra } };
  return App;
}
const item = (act: string, more: object = {}) => (m: any) => m.item({ act, icon: "x", label: `k.${act}`, run: () => {}, ...more });

describe("entry slots (entries.ts, lib collectEntries)", () => {
  test("a fragment's App.on and a feature's entry() are one list with one numbering: collect gives them by order", () => {
    const App = hub();
    App.on("sessionMenu", item("rename"), 10);
    E.entry("sessionMenu", 56, item("pip"));
    App.on("sessionMenu", (m: any) => m.sep(), 70);
    App.on("sessionMenu", item("archive"), 20);
    E.entry("sessionMenu", 15, (m: any, s: any) => m.item({ act: "branch", icon: "git-branch", text: `for ${s.id}`, hidden: s.id === "2", run: () => {} }));
    App.on("sessionMenu", item("delete", { refocus: false, cls: "danger", labelClass: "l" }), 150);
    const got = E.collect("sessionMenu", { id: "1" }) as any[];
    expect(got.map((e) => e.sep ? "-" : e.act)).toEqual(["rename", "branch", "archive", "pip", "-", "delete"]);
    expect(got[1]).toMatchObject({ act: "branch", text: "for 1", hidden: false, refocus: true });
    expect(got[0]).toMatchObject({ label: "k.rename", hidden: false, refocus: true });
    expect(got.at(-1)).toMatchObject({ cls: "danger", labelClass: "l", refocus: false });
    expect((E.collect("sessionMenu", { id: "2" }) as any[])[1].hidden).toBe(true);
    // the same order the vanilla hub runs them by
    expect(App.orders("sessionMenu")).toEqual([10, 15, 20, 56, 70, 150]);
  });

  test("an act twice in one menu throws (two features taking one act); the launcher's add / act", () => {
    const App = hub();
    App.on("headMenu", item("files"), 17);
    E.entry("headMenu", 22, item("files"));
    expect(() => E.collect("headMenu", { id: "p" })).toThrow("headMenu: files twice");
    App.on("launcher", (L: any) => L.add({ kind: "session", icon: "message", label: "One", run: () => {} }), 10);
    E.entry("launcher", 46, (L: any) => L.act("PiP", "message", () => {}, { keys: "Alt P" }));
    App.on("launcher", (L: any) => L.act("Add", "folder-plus", () => {}), 80);
    expect(E.collect("launcher").map((e) => [e.kind, e.label, e.keys ?? ""])).toEqual([["session", "One", ""], ["action", "PiP", "Alt P"], ["action", "Add", ""]]);
  });

  test("useEntries: collected when the host opens (and for another arg), again on a language switch, none while closed", () => {
    const App = hub();
    let asked = 0;
    App.on("sessionMenu", (m: any) => { asked++; m.item({ act: "x", icon: "x", text: g.PiaynI18n.locale(), run: () => {} }); }, 10);
    function Host({ open, s }: { open: boolean; s: object }) {
      const got = E.useEntries("sessionMenu", s, open) as any[];
      return <i id="h">{got.map((e) => e.text).join(",")}</i>;
    }
    const s1 = { id: "1" };
    const r = render(<Host open={false} s={s1} />);
    expect([document.getElementById("h")!.textContent, asked]).toEqual(["", 0]);
    r.rerender(<Host open={true} s={s1} />);
    expect(asked).toBe(1);
    r.rerender(<Host open={true} s={s1} />);
    expect(asked).toBe(1); // (not per render)
    r.rerender(<Host open={true} s={{ id: "2" }} />);
    expect(asked).toBe(2);
    const before = g.PiaynI18n.locale(), other = before === "en" ? "ko" : "en";
    act(() => { g.PiaynI18n.setLocale(other, { persist: false }); });
    try {
      expect(asked).toBe(3);
      expect(document.getElementById("h")!.textContent).toBe(other);
    } finally { act(() => { g.PiaynI18n.setLocale(before, { persist: false }); }); }
  });

  test("without the vanilla hub: an Error naming the hook", () => {
    delete g.PiaynBridge;
    expect(() => E.collect("launcher")).toThrow("no vanilla hub for entries launcher");
  });
});

describe("HostSlot (host-slot.tsx)", () => {
  test("React parts and vanilla handlers in one order (an equal order: the vanilla one first); a vanilla handler gets the args and its own part", () => {
    slots.resetSlots();
    const App = hub();
    const R = (name: string) => ({ args }: { args: unknown[] }) => <b className="r">{`${name}:${(args[0] as any).id}`}</b>;
    slots.contribute("sessionRow", { order: 5, Component: R("r5"), id: "r5" });
    slots.contribute("sessionRow", { order: 30, Component: R("r30"), id: "r30" });
    const calls: string[] = [];
    App.on("sessionRow", (s: any, part: HTMLElement) => { calls.push(`v10 ${s.id}`); part.append(Object.assign(document.createElement("u"), { textContent: `v10:${s.id}` })); }, 10);
    App.on("sessionRow", (s: any, part: HTMLElement) => { calls.push(`v30 ${s.id}`); part.append(Object.assign(document.createElement("u"), { textContent: `v30:${s.id}` })); }, 30);
    expect(hostParts("sessionRow").map((p) => `${p.kind} ${p.order}`)).toEqual(["react 5", "vanilla 10", "vanilla 30", "react 30"]);
    const r = render(<div id="line"><HostSlot name="sessionRow" args={[{ id: "1" }]} /></div>);
    const line = document.getElementById("line")!;
    expect([...line.querySelectorAll("b, u")].map((n) => n.textContent)).toEqual(["r5:1", "v10:1", "v30:1", "r30:1"]);
    expect(line.querySelectorAll("span.host-part").length).toBe(2);
    expect(calls).toEqual(["v10 1", "v30 1"]);
    // new args (a new object, then another): each vanilla part emptied and handed over again; the same args again: nothing
    r.rerender(<div id="line"><HostSlot name="sessionRow" args={[{ id: "1" }].map((x) => x)} /></div>);
    const same = { id: "2" };
    r.rerender(<div id="line"><HostSlot name="sessionRow" args={[same]} /></div>);
    r.rerender(<div id="line"><HostSlot name="sessionRow" args={[same]} /></div>);
    expect([...line.querySelectorAll("b, u")].map((n) => n.textContent)).toEqual(["r5:2", "v10:2", "v30:2", "r30:2"]);
    expect(calls).toEqual(["v10 1", "v30 1", "v10 1", "v30 1", "v10 2", "v30 2"]);
    slots.resetSlots();
  });

  test("no vanilla hub, or a name it does not know: the React parts alone", () => {
    slots.resetSlots();
    delete g.PiaynBridge;
    slots.contribute("pickerPlaces", { order: 19, Component: () => <b>ssh</b>, id: "ssh" });
    expect(hostParts("pickerPlaces").map((p) => p.kind)).toEqual(["react"]);
    hub();
    expect(hostParts("pickerPlaces").map((p) => p.kind)).toEqual(["react"]);
    slots.resetSlots();
  });
});

describe("menus.open (menus.ts)", () => {
  test("the session menu at its button or a point, a project header's at its button: the menus' store (its host: tests/web-menus.test.tsx); the entries collected once", () => {
    const occasions: string[] = [];
    const App = hub({ closeOverlays: (o: string) => occasions.push(o) });
    let asked = 0;
    App.on("sessionMenu", (m: any, s: any) => { asked++; m.item({ act: "x", icon: "x", text: s.id, run: () => {} }); }, 10);
    App.on("headMenu", item("model"), 10);
    const b = document.createElement("button");
    act(() => menus.open("session", { id: "1" }, { button: b }));
    expect([menus.openMenu()!.kind, menus.openMenu()!.arg, menus.openMenu()!.button === b, menus.openMenu()!.at, asked, b.getAttribute("aria-expanded")]).toEqual(["session", { id: "1" }, true, null, 1, "true"]);
    act(() => menus.open("session", { id: "1" }, { button: b, at: { x: 3, y: 4 } }));
    expect([menus.openMenu()!.at, asked]).toEqual([{ x: 3, y: 4 }, 2]);
    act(() => menus.open("head", { id: "p" }, { button: b }));
    expect([menus.openMenu()!.kind, (menus.openMenu()!.entries[0] as any).act, occasions]).toEqual(["head", "model", ["open:overlay"]]);
    act(() => menus.close());
    expect([menus.openMenu(), b.getAttribute("aria-expanded")]).toEqual([null, "false"]);
    delete g.PiaynBridge;
    expect(() => menus.open("head", {})).toThrow("no vanilla hub for entries headMenu");
  });
});
