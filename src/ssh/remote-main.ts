// The SSH remote helper bundle's entry (Stage 3.9d): src/ssh/remote-helper.ts main(), run once. A separate file so
// that importing remote-helper.ts (the server's tests of its pure parts) never starts a helper.
import { main } from "./remote-helper.ts";

main().catch(() => process.exit(70));
