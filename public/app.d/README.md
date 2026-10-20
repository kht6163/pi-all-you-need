# public/app.d: app.js fragments

`src/static.ts` serves `public/app.js` followed by every `*.js` file here (sorted by the bytes of the name, dot files
left out) as one script, `/assets/app.<hash>.js` (`assetBody`, `fragmentFiles`). The same holds for `public/lib.d/`
(after `lib.js`) and `public/css.d/` (`*.css`, after `app.css`). With no fragments the asset is the file as is.
Between two script parts comes a newline (when the part lacks one) and a `;` line, so a fragment whose last statement
has no semicolon never runs into the next one's leading `(`, `[` or `` ` ``. A directory or a dangling link named like a
fragment is skipped.

A new feature can put its UI code in its own fragment (`app.d/<feature>.js`) instead of the middle of `app.js`, so two
branches that add features rarely edit the same lines. Rules (checked by `tests/fragments.test.ts`):

- A fragment is part of app.js's script: it shares its top-level scope and `"use strict"`, and may call any app.js
  function and read its variables from inside functions.
- No top-level name (function, `let`, `const`, `class`) declared twice across app.js, lib.js and their fragments. To
  use a `PiaynLib` export that app.js already destructures, use that name; destructure only names nobody has yet.
- Load-time references across files only through function calls: top-level code of a fragment never reads another
  fragment's `let`/`const` (the order between fragments is by name; a read before the declaration throws).
- Boot runs after every fragment (app.js ends with `queueMicrotask(async () => { ... })`), so registrations made at a
  fragment's top level are in place before the first `/api/me`.
- The source-check tests read the served bytes (`appSource()` in `tests/helpers/source.ts`), so they see fragments too.
