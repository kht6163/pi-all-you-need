// Settings > General as a React settings tab (Stage 8.7g, D426: was index.html's #st-general and app.js's general
// section), with web/features/about's card in it. (Stage 9.1f, D442) Its pane is a lazy chunk, fetched at the first idle
// after boot; the tab's section shows once the pane has drawn (the language picker is there when the tab shows).
import { settingsPane } from "../../core/settings.tsx";

settingsPane("general", () => import("./GeneralPane.tsx"), { whenDrawn: true });
