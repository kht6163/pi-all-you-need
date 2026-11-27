// Loaded before every test file (Stage 5.8f, bunfig.toml [test] preload). Its afterAll runs after the file's own hooks,
// after each file of a --parallel run and after the last of a serial one, and also when a -t filter left out every
// test of the file (when the file's own hooks do not run): it removes the temp folders made at load that are still
// there (tests/helpers/env.ts tmpHome, removedAtEnd).
import { afterAll } from "bun:test";
import { removeLeftFolders } from "./env.ts";

afterAll(removeLeftFolders);
