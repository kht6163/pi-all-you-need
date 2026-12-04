// Settings > Models as a React settings tab (Stage 8.7h: was index.html's #st-models and app.js's settings > models
// sections; the pane is the tab's lazy chunk). app.js's loadModels hands each GET /api/models answer to the tab's store.
import { provide } from "../../core/bridge.ts";
import { settingsPane } from "../../core/settings.tsx";
import { modelsTaken } from "./store.ts";

settingsPane("models", () => import("./ModelsPane.tsx"));
provide("modelsTaken", modelsTaken);
