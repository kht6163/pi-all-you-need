// The trash (Stage 9.5g3, D449; the server side: src/features/deleted.ts): its sheet (#tr-sheet: its frame and its
// inside lazy chunks) with its layer's occasions, its ways in — Settings > Projects' card after the archived sessions' one (a part of
// slot settingsProjects at 36, a lazy chunk: the trash and the database line) and the launcher (96) — and the page's
// streams' `event: trash` and `open` (SSE 116, 126, both streams): whatever shows the trash reads it again.
import { overlay } from "../../core/layers.ts";
import { part } from "../../core/places.tsx";
import { contribute } from "../../core/slots.ts";
import { entry } from "../../core/entries.ts";
import { sse } from "../../core/sse.ts";
import { t } from "../../core/i18n.ts";
import { lazyPart } from "../../core/lazy-part.tsx";
import { withCss } from "../../core/css.ts";
import { page } from "../../core/page-ref.ts";
import { closeTrash, openTrash, trashChanged } from "./store.ts";

// (its frame too is a lazy chunk, fetched at the first idle after boot: the first screen keeps only these registrations)
part("layers", lazyPart(() => import("./TrashSheet.tsx").then((m) => m.TrashSheet), { early: true }), { order: 156 });
contribute("settingsProjects", { order: 36, Component: lazyPart(() => withCss("trash", import("./TrashCard.tsx")).then((m) => m.TrashCardPart)) });

if (page.has("on")) {
  entry("launcher", 96, (L: { act: (label: string, icon: string, run: () => void, more: object) => void }) => L.act(t("trash.title"), "trash", () => { page.leaveSettings(); openTrash(); }, { keywords: "trash deleted sessions restore undelete delete for good database compact" }));
  overlay("trash", () => closeTrash(), { login: 96, hashchange: 56, "open:overlay": 56, "open:launcher": 66, "open:settings": 66, settings: 76 });
  sse("trash", () => trashChanged(), 116); // a session went to the trash, was restored or is being deleted for good
  sse("open", () => trashChanged(), 126); // a stream (re)opened: an event sent while it was down is not replayed
}
