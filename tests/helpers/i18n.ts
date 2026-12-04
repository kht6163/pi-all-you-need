// The page's i18n runtime for a test (Stage 8.8n, D432: web/core/i18n.ts, which lib.js makes on the page; was
// require("public/i18n.js")): globalThis.PiaynI18n, made once per process (the module cache), with the dictionaries a
// test file loaded before it (public/i18n/<locale>.js register in globalThis.PiaynLocales; a lookup reads them at call
// time, so ones loaded after count too).
import { installI18n } from "../../web/core/i18n.ts";

installI18n(globalThis as never);
