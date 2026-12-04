// The folder picker (#picker; Stage 3.0j, 3.9f D166, 6.5i D354; React since Stage 8.5j). In the first chunk: the store
// with open / close, the frame (island "picker" in index.html's <div id="picker">) and the overlay's occasions (login 10:
// every overlay closes before the login form shows; hashchange 10); the panel and its requests are a lazy chunk. The
// vanilla app opens it through bridgeCall("openPicker", mode, opts) (app.js openPicker) and reads `pk` (ui.picker).
// A feature's places (SSH's hosts) are parts of slot "pickerPlaces" (props { args: [{ Place, Group }] }).
import { mountById, overlay, provide, registerIsland } from "../../core/bridge.ts";
import { page } from "../../core/page-ref.ts";
import { PickerFrame } from "./Frame.tsx";
import { closePicker, openPicker, pickerOpen } from "./store.ts";

registerIsland("picker", PickerFrame);
if (typeof document !== "undefined") { const el = document.getElementById("picker"); if (el) mountById("picker", "picker", { el }); }
provide("openPicker", openPicker);
provide("closePicker", closePicker);
provide("pickerOpen", pickerOpen);
if (page.has("overlay")) overlay("picker", () => { void closePicker(); }, { login: 10, hashchange: 10 });
