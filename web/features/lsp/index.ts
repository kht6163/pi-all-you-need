// Settings > LSP as a React settings tab (Stage 8.2a, D417): drawn into index.html's #st-lsp, its code fetched when
// the tab first shows. (The tab's name in SETTINGS_TABS stays web/lib/lsp.ts's registerSettingsTab.)
import { settingsPane } from "../../core/settings.tsx";
import { withCss } from "../../core/css.ts";

settingsPane("lsp", () => withCss("lsp", import("./LspPane.tsx")));
