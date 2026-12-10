// Settings > General as a React settings tab (Stage 8.7g, D426: was index.html's #st-general and app.js's general
// section), with web/features/about's card in it. (Stage 9.1f, D442) Its pane is a lazy chunk, fetched at the first idle
// after boot; the tab's section shows once the pane has drawn (the language picker is there when the tab shows).
// (Stage 10.2b, D483) its own rules (./general.css: the rows, About's list) come with it, out of the first stylesheet.
import { withCss } from "../../core/css.ts";
import { settingsPane } from "../../core/settings.tsx";
import { page } from "../../core/page-ref.ts";
import { sse } from "../../core/sse.ts";
import { onDrainEvent } from "./drain-store.ts";

settingsPane("general", () => withCss("general", import("./GeneralPane.tsx")), { whenDrawn: true });
if (page.has("on")) sse("drain", onDrainEvent, 193, "both"); // (Stage 11.2a, D565) an update / restart that waits for the work to end, or its end
