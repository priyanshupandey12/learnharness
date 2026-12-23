// Turn a board into Excalidraw elements and a hand-drawn SVG. Excalidraw and the
// layout engine (elkjs) both load on demand, so opening the plugin stays light.
import { loadExcalidraw } from './excalidraw.js';

const BACKGROUND = '#ffffff';

/** The board's elements: the learner's saved edit when there is one, else the generated layout. */
export async function sceneElements(board, edited) {
  if (Array.isArray(edited) && edited.length) return edited;
  const [{ convertToExcalidrawElements }, { layoutBoard }] = await Promise.all([loadExcalidraw(), import('./layout.js')]);
  // Two passes: Excalidraw re-measures text with the real fonts and may grow boxes,
  // so lay out again with those sizes to keep boxes from overlapping.
  const convert = skeletons => convertToExcalidrawElements(skeletons, { regenerateIds: false });
  const first = convert((await layoutBoard(board)).skeletons);
  const sizes = Object.fromEntries(first.filter(e => e.type !== 'arrow' && !e.containerId).map(e => [e.id, { width: e.width, height: e.height }]));
  return convert((await layoutBoard(board, { sizes })).skeletons);
}

/** The board drawn as a standalone SVG document (fonts embedded), on a white background. */
export async function renderBoardSvg(board, edited) {
  const [{ exportToSvg }, elements] = await Promise.all([loadExcalidraw(), sceneElements(board, edited)]);
  const svg = await exportToSvg({
    elements,
    appState: { exportBackground: true, viewBackgroundColor: BACKGROUND, exportWithDarkMode: false },
    files: null,
    exportPadding: 16,
  });
  return new XMLSerializer().serializeToString(svg);
}

/** Wide boards shrink to the column but never below this share of their size; the rest scrolls. */
export const MIN_SCALE = 0.8;

/** The width to show a board at, given its natural width and the column's width. */
export function displayWidth(natural, available) {
  if (!(available > 0)) return natural;
  return Math.min(natural, Math.max(available, Math.round(natural * MIN_SCALE)));
}

/**
 * Draw boards one after another, top to bottom, so the first ones appear quickly instead
 * of every board waiting on the others. A failing board doesn't stop the rest (its draw
 * shows its own error); leaving the page (signal) stops the remaining ones.
 */
export async function drawInOrder(items, draw, signal) {
  for (const item of items) {
    if (signal?.aborted) return;
    try { await draw(item); } catch { /* the board shows its own error */ }
  }
}

export { BACKGROUND };
