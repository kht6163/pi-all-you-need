// The agent map (Stage 11.9y, D607; design-dag-todo §4.7, design-dag-view §4.4–4.7): one sheet over the app with the
// open session's to-do plan as a graph, the workflow runs a node handed work to (under it), the other runs, the agents no
// node names and the ended runs; a card of a linked session previews it (data-peek: the peek opens over the sheet).
// Registered here: the sheet's frame (#amap-map, a part of place "layers" at 153: its chunk fetched at the first idle, its
// inside a chunk of its own) and its layer's occasions (orders ending in 3: login, hashchange, open:overlay,
// open:launcher, open:settings 13). Its ways in: a workflow card's Graph (web/features/workflows), the Agents group's
// Graph (web/features/subagents Area), the overview's to-do line (DG.T3) — each calls ./store.ts openAgentMap.
import { overlay } from "../../core/layers.ts";
import { part } from "../../core/places.tsx";
import { lazyPart } from "../../core/lazy-part.tsx";
import { withCss } from "../../core/css.ts";
import { page } from "../../core/page-ref.ts";
import { closeAgentMap } from "./store.ts";

part("layers", lazyPart(() => withCss("agent-graph", import("./Sheet.tsx")).then((m) => m.AgSheet), { early: true }), { order: 153 });

if (page.has("on")) overlay("agent-map", () => closeAgentMap(), { login: 13, hashchange: 13, "open:overlay": 13, "open:launcher": 13, "open:settings": 13 });
