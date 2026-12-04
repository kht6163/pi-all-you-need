// (Stage 8.8m, D429) The page before any feature (web/core/boot.ts imports this right after the i18n runtime): pageApp
// (web/core/page/app.ts) makes the head, the stores' names, the lists, the open session, /api/me and the composer, and
// registers the page's own hub handlers, as app.js did while it loaded before the module bundle.
// (Stage 8.8o, D433) lib.js (web/lib's classic IIFE with early.ts) is gone: web/lib and the page modules are this
// bundle's, one copy each (web/core/page/sessions.ts's module state, lib's registries and layerStack). window.PiaynLib
// is web/lib/index.ts's object (core's install puts it there) with early.ts's names on it, as lib.js made it: the code
// that still reads them through pageLib() / globalThis.PiaynLib (pageDeviceCache, followOpener, ...) until wave 8.8's
// L2a·L2b import them.
import { PiaynLib } from "../lib/index.ts";
import * as early from "./early.ts";

Object.assign(PiaynLib, early);
early.pageApp();
