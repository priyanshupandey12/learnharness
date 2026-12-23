import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dist = path.join(root, 'dist');
execFileSync(process.execPath, [path.join(root, 'scripts/build.mjs')], { cwd: root, stdio: 'pipe' });

const read = file => fs.readFileSync(path.join(dist, file), 'utf8');
const walk = dir => fs.readdirSync(dir, { withFileTypes: true })
  .flatMap(entry => (entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)]));

test('main.js stays small: Excalidraw lives in a lazy chunk', () => {
  const main = read('main.js');
  assert.ok(fs.statSync(path.join(dist, 'main.js')).size < 200 * 1024, 'main.js should be under 200 KB');
  // "Excalifont" appears only inside Excalidraw's own code, never in ours.
  assert.ok(!main.includes('Excalifont'), 'main.js should not contain Excalidraw');
  const chunks = fs.readdirSync(path.join(dist, 'assets/chunks')).filter(name => name.endsWith('.js'));
  assert.ok(chunks.some(name => fs.readFileSync(path.join(dist, 'assets/chunks', name), 'utf8').includes('Excalifont')));
});

test('Excalidraw fonts ship inside the plugin', () => {
  assert.ok(walk(path.join(dist, 'assets/fonts')).some(file => file.endsWith('.woff2')));
});

// The app serves only main.js, styles.css and files under assets/ (plugin-host allowlist).
test('every built file except main, styles, backend and metadata lives under assets/', () => {
  const allowed = new Set(['main.js', 'styles.css', 'backend.cjs', 'manifest.json', 'LICENSE', 'README.md']);
  const stray = walk(dist).map(file => path.relative(dist, file).split(path.sep).join('/'))
    .filter(rel => !allowed.has(rel) && !rel.startsWith('assets/'));
  assert.deepEqual(stray, []);
});

// styles.css is served at assets/styles.css's sibling path; the host only serves assets/**,
// so Excalidraw's "./fonts/…" must become "./assets/fonts/…" and point at shipped files.
test('Excalidraw CSS font URLs point at shipped files under assets/', () => {
  const css = read('styles.css');
  const urls = [...css.matchAll(/url\(["']?([^"')]+)["']?\)/g)].map(m => m[1]).filter(u => /fonts\//.test(u));
  assert.ok(urls.length > 0, 'Excalidraw CSS references its fonts');
  for (const url of urls) {
    assert.ok(url.startsWith('./assets/fonts/'), `${url} is served`);
    assert.ok(fs.existsSync(path.join(dist, url)), `${url} exists`);
  }
});

test('styles include Excalidraw CSS', () => {
  assert.ok(read('styles.css').includes('.excalidraw'));
});

test('built bundle names no CDN: the asset path is set before Excalidraw loads', () => {
  // Must be in main.js itself: the path is resolved against import.meta.url, which in a
  // chunk under assets/chunks/ would point at the wrong folder.
  const main = read('main.js');
  const assign = main.indexOf('EXCALIDRAW_ASSET_PATH');
  const load = main.indexOf('import(');
  assert.ok(assign >= 0, 'main.js should set window.EXCALIDRAW_ASSET_PATH');
  assert.ok(load >= 0, 'main.js should load Excalidraw with a dynamic import');
  assert.ok(assign < load, 'the asset path must be set before the dynamic import');
});
