// Full-screen Excalidraw editor for one board: Save keeps the learner's drawing,
// Reset goes back to the generated board, Close leaves it as it was.
import { loadExcalidraw } from './excalidraw.js';
import { BACKGROUND } from './render.js';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** Saved boards keep no pictures (their files are never stored), so say so instead of dropping them. */
export function pictureWarning(elements) {
  return elements.some(e => e?.type === 'image' && !e.isDeleted)
    ? "Pictures can't be kept in saved boards. Remove them, then save."
    : null;
}

/**
 * @param ui ctx.ui (needs openSurface and mountButton)
 * @param {{ title: string, elements: object[], onSave(elements: object[]): Promise<void>, onReset(): Promise<void>, signal: AbortSignal }} options
 */
export function openBoardEditor(ui, { title, elements, onSave, onReset, signal }) {
  let handle;
  const close = () => handle?.dispose();
  handle = ui.openSurface({
    title: `Edit board: ${title}`,
    background: 'opaque',
    content(container, surfaceSignal) {
      const root = el('div', 'rn-editor'); container.append(root);
      const bar = el('div', 'rn-editor-bar'); root.append(bar);
      bar.append(el('span', 'rn-editor-title', title));
      const status = el('span', 'rn-editor-status'); bar.append(status);
      const canvas = el('div', 'rn-editor-canvas'); root.append(canvas);
      canvas.append(el('p', 'rn-muted', 'Opening the editor…'));
      let api, reactRoot, busy = false;
      const buttons = [];
      const action = (label, variant, run) => {
        const slot = el('span', 'rn-button'); bar.append(slot);
        buttons.push(ui.mountButton(slot, { label, size: 'sm', variant, onClick: async () => {
          if (busy) return;
          busy = true; status.textContent = '';
          try { await run(); } catch (error) { status.textContent = error?.message || String(error); } finally { busy = false; }
        } }, { signal: surfaceSignal }));
      };
      action('Save', 'default', async () => {
        if (!api) throw new Error('The editor is still opening.');
        const elements = api.getSceneElements().map(e => ({ ...e }));
        const warning = pictureWarning(elements);
        if (warning) { status.textContent = warning; return; }
        await onSave(elements);
        close();
      });
      action('Reset to generated', 'outline', async () => { await onReset(); close(); });
      action('Close', 'ghost', async () => close());

      loadExcalidraw().then(({ React, createRoot, Excalidraw }) => {
        if (surfaceSignal.aborted) return;
        canvas.replaceChildren();
        reactRoot = createRoot(canvas);
        reactRoot.render(React.createElement(Excalidraw, {
          initialData: { elements, appState: { viewBackgroundColor: BACKGROUND }, scrollToContent: true },
          theme: 'light',
          excalidrawAPI: value => { api = value; },
          UIOptions: { canvasActions: { loadScene: false, saveToActiveFile: false, export: false, saveAsImage: false }, tools: { image: false } },
        }));
      }, error => { if (!surfaceSignal.aborted) canvas.replaceChildren(el('p', 'rn-error', `The editor could not open: ${error?.message || error}`)); });

      return () => { reactRoot?.unmount(); for (const b of buttons) b.dispose(); root.remove(); };
    },
  }, { signal });
  return handle;
}
