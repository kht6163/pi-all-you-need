# Archify in piayn

This folder is [Archify](https://github.com/tt-a1i/archify) 3.2.0 (MIT, see LICENSE and THIRD_PARTY_NOTICES.md),
the skill package `archify/` of upstream commit `25cf37080fc8b1dbe758a4efc3935b55f3327083`, imported by `scripts/vendor-archify.ts`. Do not edit it
by hand: change the script and run it again.

piayn mounts it read-only at `/run/piayn/archify` in every project's sandbox and lists it as a built-in skill (src/archify.ts,
Settings > Extensions > Archify). Changes from upstream:

- `examples/*.html` (rendered example pages, unused at run time) left out;
- commands in the .md files run `bun /run/piayn/archify/...` instead of `node bin/...` (36 commands);
- the update awareness section, its mentions and references/update-awareness.md removed (the sandbox sets
  `ARCHIFY_UPDATE_CHECK_DISABLED=1`: the version is piayn's);
- the explainer opt-in line goes to the project's AGENTS.md;
- finalize runs through piayn's `archify` tool (a repair passes the corrected candidate again);
- `disable-model-invocation: true`: only the user's `/skill:archify` starts it (not in the system prompt's skill list);
- artifacts go to the session's Archify folder on the piayn server (`$PIAYN_HOME/data/archify/<session>`, deleted with
  the session) through the `archify` tool, instead of `.archify/` in the working directory: nothing in the project;
- `bin/visual-check.mjs` closes its Chrome with the DevTools `Browser.close` before the signals (upstream's SIGTERM to
  the main process left Chrome's singleton folder `$TMPDIR/.com.google.Chrome.*` at every browser-check).
