import { build } from 'esbuild';
import { mkdir, copyFile, cp, lstat, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const out = path.join(root, 'dist');
try {
  if ((await lstat(out)).isSymbolicLink()) throw new Error('Refusing to build into a linked directory.');
  try { await lstat(path.join(out, 'data')); throw new Error('Refusing to build over plugin data. Move it to a safe location first.'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
} catch (error) { if (error.code !== 'ENOENT') throw error; }
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await Promise.all([
  // The app serves only main, styles and files under assets/ (plugin-host allowlist).
  // Split so Excalidraw + React (excalidraw-entry.js) load only when a board is drawn.
  build({
    entryPoints: [path.join(root, 'src/main.js')], outdir: out, entryNames: '[name]', chunkNames: 'assets/chunks/[name]-[hash]',
    bundle: true, splitting: true, format: 'esm', platform: 'browser', target: 'es2022',
    define: { 'process.env.NODE_ENV': '"production"', 'process.env.IS_PREACT': '"false"' },
  }),
  build({ entryPoints: [path.join(root, 'src/backend.cjs')], outfile: path.join(out, 'backend.cjs'), bundle: true, format: 'cjs', platform: 'node', target: 'node22' }),
  ...['manifest.json', 'LICENSE', 'README.md'].map(file => copyFile(path.join(root, file), path.join(out, file))),
  // The plugin's styles plus Excalidraw's own; the fonts it loads from EXCALIDRAW_ASSET_PATH.
  (async () => {
    const excalidraw = path.join(root, 'node_modules/@excalidraw/excalidraw/dist/prod');
    const [own, theirs] = await Promise.all([readFile(path.join(root, 'src/styles.css'), 'utf8'), readFile(path.join(excalidraw, 'index.css'), 'utf8')]);
    // Excalidraw's CSS loads its UI fonts from "./fonts/…"; ours live under assets/.
    await writeFile(path.join(out, 'styles.css'), `${own}\n${theirs.replaceAll('url("./fonts/', 'url("./assets/fonts/')}`);
    await cp(path.join(excalidraw, 'fonts'), path.join(out, 'assets/fonts'), { recursive: true });
  })(),
]);
console.log(`Built ${out}`);
