// The right panel #aside (Stage 9.8d, D459): the registry (./aside.ts: asideTab, openAside, closeAside) is in the first
// chunk; the panel itself (./Panel.tsx) is fetched when a tab first opens. Until then #aside draws nothing and stays hidden.
import { createElement, lazy, Suspense, useSyncExternalStore } from "react";
import { chunk } from "../../core/chunk.ts";
import { part } from "../../core/places.tsx";
import { asideOpen, asideVersion, subscribeAside } from "./aside.ts";

const Panel = lazy(() => chunk(import("./Panel.tsx")));

function AsidePart({ host }: { host: HTMLElement }) {
  useSyncExternalStore(subscribeAside, asideVersion);
  return asideOpen() === null ? null : createElement(Suspense, { fallback: null }, createElement(Panel, { host }));
}

part("aside", AsidePart);
