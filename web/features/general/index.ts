// Settings > General as a React settings tab (Stage 8.7g, D426: was index.html's #st-general and app.js's general
// section), with web/features/about's card in it. Not lazy and drawn from the start, hidden with the dialog, as its
// markup was: the language picker and the choices are in the page before the tab first shows.
import { settingsPaneNow } from "../../core/settings.tsx";
import GeneralPane from "./GeneralPane.tsx";

settingsPaneNow("general", GeneralPane);
