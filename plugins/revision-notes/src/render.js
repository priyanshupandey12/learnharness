// Turn a board into Excalidraw elements and a hand-drawn SVG. Excalidraw and the
// layout engine (elkjs) both load on demand, so opening the plugin stays light.
import { loadExcalidraw } from './excalidraw.js';

const BACKGROUND = '#ffffff';

/** The board's elements: the learner's saved edit when there is one, else the generated layout. */
export async function sceneElements(board, edited) {
  if (Array.isArray(edited) && edited.length) return edited;
  const [{ convertToExcalidrawElements }, { layoutBoard }] = await Promise.all([loadExcalidraw(), import('./layout.js')]);
  const { skeletons } = await layoutBoard(board);
  return convertToExcalidrawElements(skeletons, { regenerateIds: false });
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

export { BACKGROUND };
