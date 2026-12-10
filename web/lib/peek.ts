// ---- the preview of a linked session (Stage 5.8s, D320): plainClick tells a link's plain click (the preview) from one
// the browser keeps (a new tab or window: Ctrl, ⌘, Shift, Alt, another button). (Stage 10.9c) plainClick is
// core-ui.ts's (the first chunk's link click asks it). (Stage 11.3j, D574) The preview draws its session as the main log
// does (web/features/peek Body.tsx): peekRows / peekMore (PiP's rows with the parent's brief, a team's messages and a
// report batch) went.
import { plainClick } from "./core-ui";
export { plainClick };

export function install(root: any): void {
  const api = root.PiaynLib;
  Object.assign(api, { plainClick });
}
