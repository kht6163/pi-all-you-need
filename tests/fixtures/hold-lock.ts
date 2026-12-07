// A pretend piayn server's hold of a home's lock (Stage 10.5a, D511): src/lock.ts acquireLock on the message file
// argv[2] (data/piayn.lock: the database data/lock/home.db beside it), "held" on stdout once it holds it, then 30 s (or
// argv[3] ms) and the end. tests/fixtures/fake-systemctl's server-lock runs it under flock (the unit's MainPID).
import { acquireLock } from "../../src/lock.ts";

acquireLock(process.argv[2]!);
console.log("held");
await Bun.sleep(Number(process.argv[3]) || 30_000);
