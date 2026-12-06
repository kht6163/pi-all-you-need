// The design canvas's System view (Stage 4.2d, D201; React since Stage 8.3k): the canvas (web/features/design, React
// since Stage 8.3l) draws its View (./View.tsx, a lazy chunk with its stylesheet since Stage 10.0z: store.ts systemView) in the board's place and imports what it
// reads from ./store.ts: dssLoad (with the design list), dssReset (a new canvas), dssSystem / sysStateFor (the picker,
// the title, window.__piayn.dsn.system / sysState), dssOptions (the picker's rows), dssClear (leaving the view: its
// sheet emptied), dssForget (a deleted session's memory). No registrations of its own: the canvas's hooks draw it again.
export {};
