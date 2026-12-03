// OpenAI-compatible endpoints as a React island (Stage 8.2d): the card (index.html's <details id="ep-card"> right under
// the CLIProxyAPI card, hidden until drawn) is a lazy chunk fetched the first time Settings > Providers shows (D417's
// paneHost on another tab's card).
import { mountById, registerIsland } from "../../core/bridge.ts";
import { paneHost } from "../../core/settings.tsx";

registerIsland("endpoints", paneHost("providers", () => import("./EndpointsCard.tsx")));
mountById("ep-card", "endpoints");
