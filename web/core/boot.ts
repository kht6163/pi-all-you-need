// The React side's boot (Stage 8.1d, D415): web/main.tsx imports this. Fills window.PiaynBridge, loads every
// feature (virtual:features, web/features/*/index.ts by name; their top level registers and mounts), then resolves
// PiaynBridge.ready, which app.js's boot waits for before /api/me's answer is applied and the page shows.
import { install } from "./bridge.ts";
import "virtual:features";

const bridge = install();
bridge.resolve();
