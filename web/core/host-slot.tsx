// A React host's place for the parts features add to it (Stage 8.5b, D422; design 8.5 §3.3): the "DOM append" hooks
// (sessionRow, toolCard, userCard, settingsTab, ...), whose handlers get the host's nodes and add to them. A React host
// puts <HostSlot name args /> where those parts go; it draws, in one order:
//   - the React parts contributed to slot `name` (slots.ts contribute(name, { order, Component }): props { args }),
//   - the vanilla hub's handlers of hook `name` (App.on, through the bridge's legacy().handlers): each in a part of its
//     own, an empty <span class="host-part"> (display: contents, css.d/host-slot.css) emptied and handed to it after each
//     render with new args: fn(...args, part). Such a handler adds only inside its part; one that reaches for the host's
//     own nodes (a row's listener, its data-*) moves to React with its host (design 8.5 §3.3).
// An equal order: the vanilla handler first (its number was there first). Gone with the bridge in 8.8 (contribute stays).
import { createElement, Fragment, useLayoutEffect, useRef, type ReactNode } from "react";
import { legacy } from "./globals.ts";
import { list } from "./slots.ts";

type Handler = { fn: (...a: unknown[]) => unknown; order: number };

/** The vanilla hub's handlers of hook `name` ([] without the hub, or for a name it does not know). */
export function vanillaHandlers(name: string): Handler[] {
  const f = legacy().handlers as ((n: string) => Handler[]) | undefined;
  if (typeof f !== "function") return [];
  try { return f(name); } catch { return []; }
}

/** The parts of `name` in their order: React's ({ kind: "react" }) and the vanilla handlers' ({ kind: "vanilla" }). */
export function hostParts(name: string): ({ kind: "react"; order: number; Component: (p: { args: unknown[] }) => ReactNode; key: string } | { kind: "vanilla"; order: number; fn: Handler["fn"]; key: string })[] {
  const v = vanillaHandlers(name).map((h, i) => ({ kind: "vanilla" as const, order: h.order, fn: h.fn, key: `v${i}` }));
  const r = list<{ args: unknown[] }>(name).map((c, i) => ({ kind: "react" as const, order: c.order, Component: c.Component as (p: { args: unknown[] }) => ReactNode, key: c.id ?? `r${i}` }));
  const out: ReturnType<typeof hostParts> = [...v];
  for (const p of r) {
    let i = out.length;
    while (i > 0 && out[i - 1]!.order > p.order) i--;
    out.splice(i, 0, p);
  }
  return out;
}

/** One vanilla handler's part: emptied and handed to it after each render whose args changed. */
function VanillaPart({ fn, args }: { fn: Handler["fn"]; args: unknown[] }): ReactNode {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const part = ref.current;
    if (!part) return;
    part.replaceChildren();
    try { fn(...args, part); } catch (e) { queueMicrotask(() => { throw e; }); } // (one that throws stops no other part)
  }, [fn, ...args]);
  return createElement("span", { ref, className: "host-part" });
}

/** The parts features add to host place `name`, with the host's `args` (a vanilla handler gets them, then its part). */
export function HostSlot({ name, args }: { name: string; args: unknown[] }): ReactNode {
  const parts = hostParts(name);
  return createElement(Fragment, null, ...parts.map((p) => (p.kind === "react"
    ? createElement(p.Component, { key: p.key, args })
    : createElement(VanillaPart, { key: p.key, fn: p.fn, args }))));
}
