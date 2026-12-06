// PR create from the Changes tab (Stage 9.9f, D477-D478; design 9.8 §6.2, mockup d4; the server: src/pr-create.ts,
// src/features/pr-create.ts): "Create PR" in the tab's band (place "changes.foot" 24, a text button: want 0, never the
// band's primary), shown while the switch "pr-create" is on (GET /pr says so). Pressed: a branch piayn has not pushed
// (or a folder ahead of its push) opens the push sheet first (web/features/push openPush(remote, {onPushed})), which
// goes on to the PR sheet once pushed; the PR sheet (place "layers" 114) previews and creates exactly what it showed.
// Its switch is on Settings > Extensions' GitHub card. All of it lazy (./parts.tsx with the tab, ./PrSheet.tsx on the
// first press): the first chunk holds these lines only (the first screen's budget).
import { createElement, lazy, useSyncExternalStore } from "react";
import { chunk } from "../../core/chunk.ts";
import { withCss } from "../../core/css.ts";
import { part } from "../../core/places.tsx";
import { registerExtensionGroup } from "../../lib/extensions.ts";

// whether the sheet's chunk is wanted in place "layers" (the band's first press; never unset: its frame then stays, hidden)
let wanted = false;
const subs = new Set<() => void>();
const sheetWanted = () => wanted;
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export function wantSheet(): void { if (!wanted) { wanted = true; for (const f of [...subs]) f(); } }

const Bar = lazy(() => chunk(withCss("pr-create", import("./parts.tsx"))));
const Sheet = lazy(() => chunk(withCss("pr-create", import("./PrSheet.tsx"))));
const SheetHost = () => (useSyncExternalStore(subscribe, sheetWanted, sheetWanted) ? createElement(Sheet) : null);

part("changes.foot", Bar as any, { order: 24 }); // (web/features/changes/slots.ts FOOT; its name here keeps slots.ts out of the first chunk)
part("layers", SheetHost, { order: 114 });
registerExtensionGroup("github", "pr-create"); // its switch on Settings > Extensions' GitHub card (Stage 5.6k, D294)
