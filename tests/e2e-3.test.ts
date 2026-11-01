// Browser e2e module file 3 (Stage 4.6g): its share of the feature modules tests/e2e.d/*.ts (e2eShare: in byte order of
// their names, every E2E_FILES-th from the 3rd one), on its own headless Chrome and stub servers, then the console
// check (tests/helpers/e2e-suite.ts e2eModuleFile; the module rules: tests/e2e.d/README.md). One module wherever it is:
// bun test tests/e2e -t '<module>:' (only the file that has it starts Chrome).
import { e2eModuleFile } from "./helpers/e2e-suite.ts";

e2eModuleFile(3);
