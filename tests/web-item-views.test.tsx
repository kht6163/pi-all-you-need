// The vanilla log's React places (Stage 8.6a, D424): a log item type's view (web/core/item-views.ts registerItemView,
// looked up by app.js makeItem / fillItem through PiaynBridge.itemView) and a host place in a vanilla node
// (web/core/host-slot.tsx hostSlotDom: fillTool's toolCard, fillUser's userCard), on the vanilla hub's own registry (lib
// hookRegistry, as app.js makes it) behind a stand-in PiaynBridge. app.js's own lines: tests/ui-item-types.test.ts,
// tests/ui-memory-call.test.ts, tests/ui-pip.test.ts. Chrome: tests/e2e.d/workflow.ts (the first view, "workflow").
// Run: bun test tests/web-item-views.test.tsx
import { describe, expect, test } from "bun:test";
import { webEnv } from "./helpers/web.ts";

const W = await webEnv();
const { act } = W;
const IV = await import("../web/core/item-views.ts");
const { hostSlotDom } = await import("../web/core/host-slot.tsx");
const slots = await import("../web/core/slots.ts");
const { stores } = await import("../web/core/store.ts");
const B = await import("../web/core/bridge.ts");

const g = globalThis as any;
function hub() {
  const App = g.PiaynLib.hookRegistry(["toolCard", "userCard"]);
  g.PiaynBridge = { ready: Promise.resolve(), resolve() {}, legacy: { on: App.on, emit: (n: string, ...a: unknown[]) => App.emit(n, ...a), handlers: (n: string) => App.handlers(n) } };
  return App;
}

describe("item views (registerItemView)", () => {
  test("the row's own class and data, then the view drawn in it before fill returns; a refill draws the new item in the same root", () => {
    IV.resetItemViews();
    const renders: string[] = [];
    function View({ item, host, sid }: { item: { text: string }; host: HTMLElement; sid: string | null }) {
      renders.push(item.text);
      return <p className="v" data-host={host.tagName} data-sid={sid ?? ""}>{item.text}</p>;
    }
    IV.registerItemView<{ text: string; n: number }>("probe", View, { tag: "section", row: (n, item) => { n.className = "probe-row"; n.dataset.n = String(item.n); } });
    act(() => { stores().session.setState({ sid: "7" }); });
    const v = IV.vanillaItemView("probe")!;
    expect(v.tag).toBe("section");
    const n = document.createElement(v.tag);
    document.body.append(n);
    let p!: HTMLElement;
    act(() => { v.fill(n, { text: "<b>one</b>", n: 1 }); p = n.querySelector("p.v") as HTMLElement; }); // (read inside: mountNow draws it at once, as reconcile reads the row)
    expect([n.className, n.dataset.n, p.textContent, p.dataset.host, p.dataset.sid, n.querySelector("b")]).toEqual(["probe-row", "1", "<b>one</b>", "SECTION", "7", null]);
    let again: Element | null = null;
    act(() => { v.fill(n, { text: "two", n: 2 }); again = n.querySelector("p.v"); });
    expect(again).toBe(p);
    expect([n.dataset.n, n.querySelector("p.v") === p, p.textContent, renders]).toEqual(["2", true, "two", ["<b>one</b>", "two"]]);
    act(() => { B.unmountAll(); n.remove(); stores().session.setState({ sid: null }); });
  });

  test("a type without a view: undefined (the vanilla type's); a type registered twice throws", () => {
    IV.resetItemViews();
    expect(IV.vanillaItemView("tool")).toBeUndefined();
    IV.registerItemView("x", () => null);
    expect(() => IV.registerItemView("x", () => null)).toThrow("item view x registered twice");
    expect(IV.itemViewTypes()).toEqual(["x"]);
    expect(IV.vanillaItemView("x")!.tag).toBe("div");
  });
});

describe("a host place in a vanilla node (hostSlotDom)", () => {
  test("the hub's handlers and React's parts in one order (an equal number: the vanilla one first); each React part in its own span, kept across calls", () => {
    slots.resetSlots();
    const App = hub();
    const ran: string[] = [];
    App.on("toolCard", (n: HTMLElement, item: { name: string }, body: HTMLElement) => { ran.push(`v47 ${item.name}`); body.append(Object.assign(document.createElement("i"), { className: "v47" })); }, 47);
    App.on("toolCard", () => { ran.push("v57"); }, 57);
    slots.contribute<{ args: unknown[] }>("toolCard", { order: 57, id: "mem", Component: ({ args }) => { ran.push(`r57 ${(args[1] as { name: string }).name}`); return <em className="r57">{(args[1] as { name: string }).name}</em>; } });
    slots.contribute<{ args: unknown[] }>("toolCard", { order: 20, Component: ({ args }) => { ran.push("r20"); return <u className="r20">{String((args[0] as HTMLElement).tagName)}</u>; } });
    const n = document.createElement("details"), body = document.createElement("div");
    n.append(body);
    document.body.append(n);
    let drawn = "";
    act(() => { hostSlotDom("toolCard", [n, { name: "read" }, body], body); drawn = body.querySelector(".r57")?.textContent ?? ""; });
    expect(drawn).toBe("read"); // (drawn before it returned)
    expect(ran).toEqual(["r20", "v47 read", "v57", "r57 read"]);
    expect([...body.children].map((c) => `${c.tagName.toLowerCase()}.${c.className}${(c as HTMLElement).dataset.part ? `[${(c as HTMLElement).dataset.part}]` : ""}`)).toEqual(["span.host-part[toolCard:r0]", "i.v47", "span.host-part[toolCard:mem]"]);
    expect([body.querySelector(".r20")!.textContent, body.querySelector(".r57")!.textContent]).toEqual(["DETAILS", "read"]);
    const parts = [...body.querySelectorAll(".host-part")];
    ran.length = 0;
    act(() => { hostSlotDom("toolCard", [n, { name: "bash" }, body], body); });
    expect(ran).toEqual(["r20", "v47 bash", "v57", "r57 bash"]);
    expect([[...body.querySelectorAll(".host-part")].every((x, i) => x === parts[i]), body.querySelectorAll(".host-part").length, body.querySelector(".r57")!.textContent]).toEqual([true, 2, "bash"]);
    act(() => { B.unmountAll(); n.remove(); });
    slots.resetSlots();
  });

  test("no React part: only the hub's handlers, with the arguments App.emit gave (nothing added to the node)", () => {
    slots.resetSlots();
    const App = hub();
    const got: unknown[][] = [];
    App.on("userCard", (...a: unknown[]) => got.push(a), 19);
    const n = document.createElement("div"), item = { type: "user" };
    hostSlotDom("userCard", [n, item], n);
    expect([got, n.childNodes.length]).toEqual([[[n, item]], 0]);
  });
});
