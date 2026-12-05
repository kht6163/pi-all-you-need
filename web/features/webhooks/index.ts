// Settings > Webhooks as a React island (Stage 8.2d; D417's shape): the pane is a lazy chunk drawn into index.html's
// #st-webhooks the first time the tab shows; the links into it (a session's incoming sheet) import ./want.ts.
import { settingsPane } from "../../core/settings.tsx";
import { withCss } from "../../core/css.ts";

settingsPane("webhooks", () => withCss("webhooks", import("./WebhooksPane.tsx")));
