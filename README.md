# Pi All You Need (`piayn`)

A web coding harness on Bun + [@earendil-works/pi-durable](https://www.npmjs.com/package/@earendil-works/pi-durable).
Stage 0: Bun smoke test only (no web UI yet).

## Stage 0 smoke test

Requires Bun 1.4.x and `~/.pi/agent/models.json` with a `cliproxyapi` provider
(its `apiKey` may be a literal or a `$ENV_VAR` reference; it is never printed or stored).

```bash
bun install --frozen-lockfile
bun scripts/smoke.ts ab                      # (a)+(b): real model call that runs a bash tool
KILL_MODE=proc ./scripts/crash-test.sh       # (c): kill -9 the Bun runtime mid tool call, restart, resume
KILL_MODE=tree ./scripts/crash-test.sh       # (c): same, also killing the tool's child processes
PIAYN_MODEL=gpt-5.4-mini bun scripts/smoke.ts ab   # another model from models.json
```

- Storage: `@earendil-works/pi-durable/storage/sqlite/node` (`node:sqlite`, works under Bun), in `data/` (dir 700, files 600).
- Bash tool (`src/bash-tool.ts`): fixed cwd `scratch/`, timeout capped at 30 s, output tail capped at 16 KB / 400 lines,
  scrubbed environment (no host env vars, `HOME=scratch/`). Not replay-safe, so an interrupted call is never rerun.
