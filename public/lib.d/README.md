# public/lib.d: lib.js fragments

Served after `public/lib.js` as one script (`/assets/lib.<hash>.js`; the order and the shared rules are in
`public/app.d/README.md`). lib.js's helpers live inside its IIFE, so a fragment cannot see them: it is one IIFE of its
own and declares no top-level names (lib.js and app.js share the page's global scope). It names PiaynLib `api` and
exports with `Object.assign(api, { … })`, the form `tests/lib-exports.test.ts` reads (a name exported twice fails
there; a new export needs no fixture edit: `tests/fixtures/lib-exports.txt` only keeps the names that must stay). The
registries take entries through the exported `registerCommand`, `registerErrors`, `registerSettingsTab` and `registerShortcut`:

```js
"use strict";
(function (root) {
  const api = root.PiaynLib;
  const t = (key, params) => (root.PiaynI18n ? root.PiaynI18n.t(key, params) : key);
  /** … */
  function myHelper(x) { return t("my.key", { x }); }
  api.registerCommand({ name: "mine", args: true, session: true }); // its runner: App.command("mine", …) in app.d (Stage 3.2b)
  api.registerErrors({ my_code: "my.err.code" }); // only a code whose text is not its err.<code> (Stage 5.8l: requestErrorText reads err.my_code)
  Object.assign(api, { myHelper });
})(typeof window !== "undefined" ? window : globalThis);
```

Tests load lib.js with its fragments through `loadLib()` (`tests/helpers/source.ts`), never `require("../public/lib.js")`.
