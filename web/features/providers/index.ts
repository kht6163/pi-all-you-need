// Settings > Providers as a React settings tab (Stage 8.7h: was index.html's #st-providers and app.js's providers and
// sign-in sections; the pane is the tab's lazy chunk). The page's ports (Stage 8.9h, D438: web/core/ports.ts): the
// built-in providers list's load (after a provider change) and whether a sign-in runs (its `event: providers` handler
// leaves the refresh to the sign-in's end).
import { chunk } from "../../core/chunk.ts";
import { fill } from "../../core/ports.ts";
import { settingsPane } from "../../core/settings.tsx";
import { flowActive } from "./state.ts";

settingsPane("providers", () => import("./ProvidersPane.tsx"));
fill({
  flowActive,
  loadProviders: () => { void chunk(import("./store.ts")).then((m) => m.loadProviders()); }, // (the list: the pane's chunk)
});
