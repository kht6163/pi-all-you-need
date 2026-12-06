// The home (Stage 10.0b, D469): the empty view's body in place main.home (web/core/Shell.tsx, in .empty) — what waits for
// the person, what runs, what finished and the recent sessions (./Home.tsx, a lazy chunk with home.css, asked for after
// the boot: the first screen grows by this registration only).
import { part } from "../../core/places.tsx";
import { lazyPart } from "../../core/lazy-part.tsx";
import { withCss } from "../../core/css.ts";

part("main.home", lazyPart(() => withCss("home", import("./Home.tsx")).then((m) => m.Home), { early: true }));
