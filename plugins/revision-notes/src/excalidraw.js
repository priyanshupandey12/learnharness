// Excalidraw and React are large, so they load only when a board is drawn.
// Fonts come from this plugin's own assets (dist/assets/fonts), never a CDN.
let loading;

/** @returns {Promise<{ React: any, createRoot: Function, Excalidraw: any, exportToSvg: Function, convertToExcalidrawElements: Function }>} */
export function loadExcalidraw() {
  if (!loading) {
    window.EXCALIDRAW_ASSET_PATH = new URL('./assets/', import.meta.url).href;
    loading = import('./excalidraw-entry.js');
    loading.catch(() => { loading = undefined; });
  }
  return loading;
}
