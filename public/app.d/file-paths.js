// ---- paths in the transcript open the file viewer (Stage 2.4a; the viewer itself is React since Stage 8.3d,
// web/features/viewer). Inline code in an answer that looksLikePath (marked by lib.js renderMarkdown) and the read /
// write / edit cards' paths (app.js fillTool / fillCall: markPath) open it, relative to the session's folder: a click
// (app.js's delegated click on #log calls openPathFrom) or Enter / Space. The names the vanilla page calls the viewer by
// (app.js, archify.js, design.js, window.__piayn) reach the React feature through the bridge.
const { markPath, splitLine, viewUrl, toolImages } = window.PiaynLib;
const PATH_TOOLS = new Set(["read", "write", "edit"]);
/** Opens `path` of the open session in the viewer (`line` > 1: scrolled to it). */
function openFileViewer(path, line = 0) { bridgeCall("viewerOpen", path, line); }
function closeFileViewer() { bridgeCall("viewerClose"); }
// (Stage 8.3f) the Files tile is React (web/features/files): panels.js and window.__piayn open and close it by these names
function openFiles(o) { bridgeCall("filesOpen", o); }
function closeFiles(refocus) { bridgeCall("filesClose", refocus); }
/** A path in the transcript (an answer's inline code, a tool card's path): relative to the session's folder. */
function openPathFrom(e, p) {
  e.preventDefault(); // a tool card's path is inside its <summary>: no toggle
  const sel = getSelection();
  if (sel && sel.toString() && sel.containsNode(p, true)) return; // selecting the text, not opening it
  e.stopPropagation();
  const { path, line } = splitLine(p.dataset.path);
  openFileViewer(path, line);
}
$("log").addEventListener("keydown", (e) => {
  if ((e.key !== "Enter" && e.key !== " ") || e.repeat || e.isComposing) return;
  const p = e.target.closest && e.target.closest("code[data-path], img[data-path]");
  if (p && !p.closest("a")) openPathFrom(e, p);
});
