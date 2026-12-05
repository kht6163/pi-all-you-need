// (Stage 9.7a, D454) Whether the server's code on disk loads: Settings > General > Restart server runs this file in a
// child bun (src/deps.ts prepareRestart) before it restarts, and restarts only when it exits 0. It imports what
// `piayn serve [--supervise]` imports (bin/piayn.ts) and nothing runs: a module or package that is not there, a syntax
// error, an import of a name a module does not export end it non-zero with bun's message.
await import("./cli-help.ts");
await import("./home.ts");
await import("./serve-settings.ts");
await import("./supervise.ts");
await import("./service-cgroup.ts");
await import("./service-ctl.ts");
await import("./bun-env.ts");
await import("./deps.ts");
await import("./lock.ts");
await import("./server.ts");
process.exit(0);
