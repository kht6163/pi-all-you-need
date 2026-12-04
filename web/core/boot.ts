// The React side's boot (Stage 8.1d, D415): web/main.tsx imports this. Fills window.PiaynBridge, loads every
// feature (virtual:features, web/features/*/index.ts by name; their top level registers and mounts), then resolves
// PiaynBridge.ready, which app.js's boot waits for before /api/me's answer is applied and the page shows.
import { install } from "./bridge.ts";
import "./chunk.ts"; // (Stage 8.8d, D435) a failed chunk import: "a new version" (its listener before any feature)
import { hostSlotDom } from "./host-slot.tsx";
import "virtual:features";

const bridge = install();
// (Stage 8.6a, D424) what the vanilla page calls: a host place's parts (toolCard, userCard)
Object.assign(bridge, { hostSlotDom });
bridge.resolve();
