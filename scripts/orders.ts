// The order numbers in use per registry, and the free ones ending in a digit (Stage 5.1d): for the plan of a wave
// (AGENTS.md 1c, docs/coding-rules.md §5). Read from the registrations (tests/helpers/orders.ts): the page's from its
// runtime lists (Stage 8.8k: the page loaded in happy-dom in a child process, tests/helpers/web-registries.ts), the
// server's from src/.
// Run: bun run orders [--digit N] [--registry <part of a name>] [--who]
import { ordersReport } from "../tests/helpers/orders.ts";

const args = process.argv.slice(2);
const usage = "usage: bun run orders [--digit 0-9] [--registry <part of a name>] [--who]";
const o: { digit?: number; only?: string; who?: boolean } = {};
for (let i = 0; i < args.length; i++) {
  const a = args[i]!;
  if (a === "--digit" && /^\d$/.test(args[i + 1] ?? "")) o.digit = Number(args[++i]);
  else if (a === "--registry" && args[i + 1]) o.only = args[++i];
  else if (a === "--who") o.who = true;
  else { console.error(usage); process.exit(2); }
}
console.log(ordersReport(o));
process.exit(0); // (src/server.ts's modules were loaded for their switches: nothing of theirs keeps running)
