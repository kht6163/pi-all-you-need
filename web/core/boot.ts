// The React side's boot (Stage 8.1d, D415): web/main.tsx imports this. Fills window.PiaynBridge, loads every
// feature (virtual:features, web/features/*/index.ts by name; their top level registers and mounts), then resolves
// PiaynBridge.ready, which app.js's boot waits for before /api/me's answer is applied and the page shows.
import { install } from "./bridge.ts";
import { hostSlotDom } from "./host-slot.tsx";
import { vanillaItemView } from "./item-views.ts";
import "virtual:features";

const bridge = install();
// (Stage 8.6a, D424) what the vanilla log calls: a log item type's React view (makeItem / fillItem), a host place's
// parts (fillTool's toolCard, fillUser's userCard)
Object.assign(bridge, { itemView: vanillaItemView, hostSlotDom });
bridge.resolve();
