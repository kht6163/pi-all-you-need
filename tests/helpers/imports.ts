// (Stage 9.0b) The names one feature imports from another that the page lent until then (page.extSwitches, ...): a
// web test that stood them in with setPage puts the same functions in the providing modules' test setters instead.
//   await standInPage({ ..., extSwitches: async () => LIST });  // setPage(o) and standInImports(o)
// A name `o` does not have: the real one. The file's afterAll puts the real ones back (also standInImports(null)).
// Dynamic imports: the modules load after webEnv (react-dom), only those `o` names.
import { afterAll } from "bun:test";
import { setPage } from "../../web/core/page-ref.ts";

type Fn = (...a: any[]) => any;
const resets = new Set<() => void>();
let registered = false;

/** Stand-ins from `o` for extSwitches, extEventBody, openExtension, pnlNote, showProject, renderConfirm; null: all real. */
export async function standInImports(o: Record<string, any> | null): Promise<void> {
  for (const r of resets) r();
  resets.clear();
  if (!registered) { registered = true; afterAll(() => { for (const r of resets) r(); resets.clear(); }); }
  if (!o) return;
  const fn = (k: string): Fn | undefined => (typeof o[k] === "function" ? (o[k] as Fn) : undefined);
  if (fn("extSwitches") || fn("extEventBody")) {
    const m = await import("../../web/features/extensions/switches.ts");
    m.setSwitchesStandIn({ extSwitches: fn("extSwitches"), extEventBody: fn("extEventBody") });
    resets.add(() => m.setSwitchesStandIn(null));
  }
  if (fn("openExtension")) {
    const m = await import("../../web/features/extensions/shared.ts");
    m.setOpenExtensionStandIn(fn("openExtension")!);
    resets.add(() => m.setOpenExtensionStandIn(null));
  }
  if (fn("pnlNote")) {
    const m = await import("../../web/features/panels/note.ts");
    m.setNoteStandIn(fn("pnlNote")!);
    resets.add(() => m.setNoteStandIn(null));
  }
  if (fn("showProject")) {
    const m = await import("../../web/features/topbar/actions.ts");
    m.setShowProjectStandIn(fn("showProject")!);
    resets.add(() => m.setShowProjectStandIn(null));
  }
  if (fn("renderConfirm")) {
    const m = await import("../../web/features/frame/confirm.ts");
    m.setRenderConfirmStandIn(fn("renderConfirm")!);
    resets.add(() => m.setRenderConfirmStandIn(null));
  }
}

/** setPage(o) and standInImports(o): the page's names and the imported ones from one stand-in object. */
export async function standInPage(o: Record<string, any> | null): Promise<void> {
  setPage(o);
  await standInImports(o);
}
