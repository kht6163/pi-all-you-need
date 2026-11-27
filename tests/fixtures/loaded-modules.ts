// A preload for a process a test runs (BUN_OPTIONS="--preload <this file>", Stage 5.9h): when the process exits
// (process.exit included) it writes the files it loaded (require.cache: Bun lists the ES modules there too) as one
// line on stderr, "loaded-modules: <JSON array of absolute paths>". tests/unit-home.test.ts reads it to see that an
// invalid serve setting exits before the server's modules load.
process.on("exit", () => {
  process.stderr.write(`\nloaded-modules: ${JSON.stringify(Object.keys(require.cache))}\n`);
});
