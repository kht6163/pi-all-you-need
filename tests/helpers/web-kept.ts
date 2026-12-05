// (Stage 8.9f, D438) A place's parts drawn into an element of a test's own page for the whole file: for the files whose
// tests go on from one another's state (a dialog opened in one, closed in the next), as a feature's index used to mount
// its island there once. W.partsIn (tests/helpers/web.ts) draws them per test (rtl cleans up after each). The root is a
// web/core/dom-root.ts one in a hidden box at the body's end: webEnv's afterAll unmounts it (domUnmountAll) before the
// page goes. Imports inside: after webEnv() made the page (react-dom reads the DOM when it loads).

/** Draws place `place`'s parts into `host` (portals, from a root of their own) until the file ends. */
export async function keptParts(place: string, host: Element): Promise<void> {
  const { act } = await import("@testing-library/react");
  const { HostParts } = await import("../../web/core/places.tsx");
  const { domRender } = await import("../../web/core/dom-root.ts");
  const box = document.createElement("div");
  box.hidden = true;
  box.dataset.keptParts = place;
  document.body.append(box);
  await act(async () => { domRender(box, HostParts, { place, host: host as HTMLElement }); });
}
