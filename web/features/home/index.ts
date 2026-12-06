// The home (Stage 10.0b, D469): the empty view's body in place main.home (web/core/Shell.tsx, in .empty) — what waits for
// the person, what runs, what finished and the recent sessions (./Home.tsx) — and, with no session open, the composer
// row's project and environment in #chip-host before the model chip (./Tools.tsx, in a host of its own drawn at the
// boot: a lazy part's elements would land after the chip's). One lazy chunk with home.css (asked for at the
// boot: .empty and the composer are drawn then): the first screen grows by these registrations only.
import { part } from "../../core/places.tsx";
import { lazyPart } from "../../core/lazy-part.tsx";
import { withCss } from "../../core/css.ts";

const load = (k: "Home" | "Tools") => lazyPart(() => withCss("home", import("./Home.tsx")).then((m) => m[k]));
part("main.home", load("Home"));
part("hm-tools", load("Tools")); // (#chip-host's neighbor: web/core/Shell.tsx)
