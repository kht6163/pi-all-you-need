// (Stage 9.8d, D461) The glass's two late parts, after the first screen (web/core/after-boot.ts; neither is in the first
// chunk): the content layer's filled faces faded under the glass (web/core/under-glass.ts) and the edge refraction
// (./refract.ts: Chromium on a real screen only).
import { afterBoot } from "../../core/after-boot.ts";
import { chunk } from "../../core/chunk.ts";

afterBoot(() => chunk(import("../../core/under-glass.ts")).then((m) => m.watchUnderGlass()));
afterBoot(() => chunk(import("./refract.ts")).then((m) => m.startRefraction()));
