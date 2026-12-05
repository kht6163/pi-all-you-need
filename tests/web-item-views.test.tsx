// A host place in a vanilla node (Stage 8.6a, D424; web/core/host-slot.tsx hostSlotDom: a tool card's toolCard, a user
// row's userCard), on the vanilla hub's own registry (lib hookRegistry, as app.js makes it) behind a stand-in page (setPage).
// (The item views of the same stage, registerItemView in a vanilla row, went in Stage 8.8a: every log item type is a row
// view — tests/web-transcript.test.tsx, web-workflows, web-teams.) app.js's own lines: tests/ui-memory-call.test.ts,
// tests/ui-pip.test.ts.
// Run: bun test tests/web-item-views.test.tsx
import { describe, expect, test } from "bun:test";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";

const W = await webEnv();
const { act } = W;
const { hostSlotDom } = await import("../web/core/host-slot.tsx");
const slots = await import("../web/core/slots.ts");
const { domUnmountAll } = await import("../web/core/dom-root.ts");

const g = globalThis as any;
function hub() {
  const App = g.PiaynLib.hookRegistry(["toolCard", "userCard"]);
  setPage({ on: App.on, emit: (n: string, ...a: unknown[]) => App.emit(n, ...a), handlers: (n: string) => App.handlers(n) });
  return App;
}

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
    act(() => { domUnmountAll(); n.remove(); });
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
