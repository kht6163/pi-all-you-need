// The menus' one opener (Stage 8.5b, D422; design 8.5 §3.2, §4.2): a row's ⋯, a row's right click or long press
// (wave 8.5 S1) and every other caller open the session menu or a project header's menu through open(); wave 8.5 S2
// moves the menu host to React behind it, and the callers do not change. Bridge period: app.js's openMenu /
// openHeadMenu (the shared #session-menu / #project-head-menu, their entries from the entry hooks, web/core/entries.ts).
import { legacy } from "./globals.ts";

export type MenuKind = "session" | "head";
/** Where it opens: the button that opened it (focus back there on close), and for the session menu a point instead. */
export type MenuAnchor = { button?: Element | null; at?: { x: number; y: number } | null };

/**
 * Opens menu `kind` for `arg` (the session row; the project) at `anchor`. The same button again closes it (a toggle,
 * as a ⋯ click). Without a page host: an Error naming it.
 */
export function open(kind: MenuKind, arg: unknown, anchor: MenuAnchor = {}): void {
  const L = legacy() as Record<string, unknown>;
  const f = (kind === "session" ? L.openMenu : L.openHeadMenu) as ((a: unknown, b: Element | null | undefined, at?: unknown) => void) | undefined;
  if (typeof f !== "function") throw new Error(`no menu host for ${kind}`);
  if (kind === "session") f(arg, anchor.button ?? null, anchor.at ?? undefined);
  else f(arg, anchor.button ?? null);
}
