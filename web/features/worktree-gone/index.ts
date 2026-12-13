// The gone worktree folder's banner (Stage 11.9w, D605; design-worktree-life §4.10, mock MKW gone-1280-light /
// gone-390-dark): while the open session's state says its own worktree folder is gone (worktreeGone, deleted outside
// piayn — its tools then all end with one sentence, nothing runs), a card at the top of the log (#wt-gone, after
// #forked; sticky) says so with its two ways on, [Continue without a worktree] and [Make it again (branch)]
// (POST /api/sessions/:id/worktree {action}). Only this check is on the first screen: the card's code and rules are a
// lazy chunk, fetched once a session's folder is gone (it shows its host while it is drawn).
import { createElement, type ReactNode } from "react";
import { hostPart } from "../../core/places.tsx";
import { stores, useStore } from "../../core/store.ts";
import { lazyPart } from "../../core/lazy-part.tsx";
import { withCss } from "../../core/css.ts";

const Banner = lazyPart(() => withCss("worktree-gone", import("./Banner.tsx")).then((m) => m.GoneBanner));

function Gone({ host }: { host: HTMLElement }): ReactNode {
  const sid = useStore(stores().session, (x) => x.sid), gone = useStore(stores().session, (x) => (x.sid && x.state ? x.state.worktreeGone : null));
  return sid && gone ? createElement(Banner, { host, sid, gone }) : null;
}

hostPart("log.afterForked", { tag: "div", id: "wt-gone", className: "col wt-gone-host", hidden: true }, Gone, { order: 5 });
