// The app's one root and its places (Stage 8.9e, D438; design 8.9 S1 §2, §5.3): web/core/app-root.tsx draws the frame
// and the layers, web/core/places.tsx part / hostPart / HostPart / Place put a feature's part into its place. Here with
// test parts (the moved features' own tests use W.shell): a part is drawn INTO its host (a portal: its handler runs
// when the event reaches the host, before a listener on an ancestor), places keep their order, a part that throws or
// suspends leaves the others, a language switch keeps a part's state, nothing is drawn before drawParts.
// Run: bun run t tests/web-app-root.test.tsx
import { describe, expect, test } from "bun:test";
import { createElement, lazy, useState, type ReactNode } from "react";
import { webEnv } from "./helpers/web.ts";

const W = await webEnv();
const { act } = W;
const { part, hostPart, partsOf } = await import("../web/core/places.tsx");
const { appRoot } = await import("../web/core/app-root.tsx");

const order: string[] = [];
let counted = 0;
function Counter({ host }: { host: HTMLElement }) {
  const [n, setN] = useState(0);
  counted++;
  return <button type="button" className="t-count" data-host={host.id} onClick={() => { order.push("part"); setN(n + 1); }}>{n}</button>;
}
const Text = (s: string) => function Part() { return <i className="t-part">{s}</i>; };
let boom = true;
function Throws(): ReactNode { if (boom) throw new Error("t-boom"); return null; }
const Never = lazy(() => new Promise<never>(() => {}));

part("queue-bar", Counter);
part("notice-host", Text("b"), { order: 20 });
part("notice-host", Text("a"), { order: 10 });
part("notice-host", Throws, { order: 15 });
part("notice-host", Never as any, { order: 16 });
hostPart("topbar.beforeSched", { tag: "button", id: "t-two", className: "pill", type: "button", hidden: true }, Text("two"), { order: 20 });
hostPart("topbar.beforeSched", { tag: "button", id: "t-one", className: "pill", type: "button", hidden: true }, Text("one"), { order: 10 });
// (Stage 11.2e) a host's own handler (then the phone's #lp-line: onClick opened its sheet)
hostPart("topbar.beforeSched", { tag: "button", id: "t-press", className: "pill", type: "button", onClick: () => order.push("host") }, Text("press"), { order: 30 });
part("layers", Text("sheet"));

describe("web/core/app-root.tsx + places.tsx (Stage 8.9e, D438)", () => {
  test("one root; parts in their hosts (portals), in order; a part that throws or suspends leaves the others", async () => {
    const errors: unknown[] = [];
    const ce = console.error;
    console.error = (...a: unknown[]) => { errors.push(a); };
    try { await W.shell(); } finally { console.error = ce; }
    const { el } = appRoot();
    expect(el?.id).toBe("root");
    // one React root container in the page: #root (a portal's host is not a root)
    const roots = [...document.querySelectorAll("*")].filter((n) => Object.keys(n).some((k) => k.startsWith("__reactContainer$")));
    expect(roots.map((n) => n.id)).toEqual(["root"]);
    expect(document.querySelector("#queue-bar > .t-count")).not.toBeNull();
    expect([...document.querySelectorAll("#notice-host > .t-part")].map((n) => n.textContent)).toEqual(["a", "b"]);
    expect(errors.some((a) => String(a).includes("t-boom"))).toBe(true);
    // a pill's own host element, before #sched-chip, by order; the same attributes as the markup's
    const pills = [...document.querySelectorAll("header.topbar > button.pill")].map((n) => n.id);
    expect(pills.slice(pills.indexOf("t-one"), pills.indexOf("sched-chip") + 1)).toEqual(["t-one", "t-two", "t-press", "sched-chip"]);
    expect([(document.getElementById("t-one") as HTMLButtonElement).hidden, document.getElementById("t-one")!.textContent]).toEqual([true, "one"]);
    // the layers: under #layers
    expect(document.querySelector("#layers .t-part")?.textContent).toBe("sheet");
    expect(partsOf("notice-host").length).toBe(4);
    boom = false; // (the next tests draw the frame again: quiet)
  });

  test("an event in a part reaches its handler at the host, before an ancestor's native listener (#form, #log keep their turn)", async () => {
    await W.shell();
    order.length = 0;
    const wrap = document.querySelector(".composer-wrap")!;
    const listen = () => order.push("ancestor");
    wrap.addEventListener("click", listen);
    act(() => { (document.querySelector("#queue-bar > .t-count") as HTMLElement).click(); });
    wrap.removeEventListener("click", listen);
    expect(order).toEqual(["part", "ancestor"]);
  });

  test("(Stage 11.2e) a host's own handler runs for a press on its part's words, not only on its padding", async () => {
    await W.shell();
    order.length = 0;
    act(() => { (document.querySelector("#t-press > .t-part") as HTMLElement).click(); });
    act(() => { (document.getElementById("t-press") as HTMLElement).click(); });
    expect(order).toEqual(["host", "host"]);
  });

  test("a language switch draws the frame again, not the parts (their state stays)", async () => {
    await W.shell();
    const btn = () => document.querySelector("#queue-bar > .t-count") as HTMLElement;
    act(() => { btn().click(); });
    expect(btn().textContent).toBe("1");
    const before = counted;
    const label = () => document.getElementById("sidebar")!.getAttribute("aria-label");
    const ko = label();
    act(() => { W.I18N.setLocale(W.I18N.locale() === "en" ? "ko" : "en", { persist: false }); });
    expect(label()).not.toBe(ko);
    expect([btn().textContent, counted]).toEqual(["1", before]);
  });
});
