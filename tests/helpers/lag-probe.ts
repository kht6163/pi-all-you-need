// An event-loop lag probe for test servers (Stage 4.8b): startServer({lagProbe: true}) runs `bun --preload <this file>
// bin/piayn.ts serve ...`, and this timer, every TICK_MS, measures how late it fired. A lateness of at least LAG_MS (the
// server's event loop was blocked by synchronous work, or the process got no CPU) is printed on stdout as one line,
// `piayn-lag <ms> ms at <ISO time>`, which the test reads back through srv.log() (tests/helpers/e2e.ts lagSummary: a
// failing e2e step says whether its server stalled). The timer is unref'd: it never keeps the server alive. Never
// import this file from a test: it would start the probe in the test's own process.

const TICK_MS = 100, LAG_MS = 200;
let last = performance.now();
const timer = setInterval(() => {
  const now = performance.now(), late = Math.round(now - last - TICK_MS);
  last = now;
  if (late >= LAG_MS) process.stdout.write(`piayn-lag ${late} ms at ${new Date().toISOString()}\n`);
}, TICK_MS);
(timer as any).unref?.();
