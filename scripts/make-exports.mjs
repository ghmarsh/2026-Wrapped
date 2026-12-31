// Copyright 2026 Grant.
// Makes the two linked exports with headless Chrome, using the export button on each site:
//   exports/movie-wrapped-2026.html   from ../Movie Wrapped/_site (2026 only)   + data/movie-stats.json (headline tiles, charts)
//   exports/strava-wrapped-2026.html  from ../Strava Wrapped (2026 tab)         + data/strava-stats.json (headline tiles)
// Run it after updating either site, then run build.mjs. Set CHROME to the Chrome path if it isn't the default.
// Usage: node scripts/make-exports.mjs
import { readdirSync, renameSync, rmSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { browser, sleep } from './cdp.mjs';

const YEAR = '2026';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'exports'), dataDir = join(root, 'data');
mkdirSync(outDir, { recursive: true }); mkdirSync(dataDir, { recursive: true });
const dl = join(tmpdir(), 'wrapped-2026-downloads');
rmSync(dl, { recursive: true, force: true }); mkdirSync(dl);

async function waitForDownload() {
  for (let i = 0; i < 60; i++) {
    await sleep(500);
    const f = readdirSync(dl).filter(f => f.endsWith('.html'));
    if (f.length) { await sleep(800); return join(dl, f[0]); }
  }
  throw new Error('the export did not download');
}
const tilesJs = `JSON.stringify([...document.querySelector('.tiles').querySelectorAll('.tile')].map(t => [t.querySelector('.v').innerHTML, t.querySelector('.l').textContent, t.querySelector('.dl') ? t.querySelector('.dl').textContent : '']))`;

const b = await browser({ downloads: dl });
try {
  // Movie Wrapped: keep only this year selected.
  await b.go(pathToFileURL(join(root, '..', 'Movie Wrapped', '_site', 'index.html')).href, 6000);
  for (const el of JSON.parse(await b.ev(`JSON.stringify([...document.querySelectorAll('[data-year]')].map(x => [x.dataset.year, x.getAttribute('aria-pressed')]))`)))
    if ((el[0] === YEAR) !== (el[1] === 'true')) { await b.ev(`document.querySelector('[data-year="${el[0]}"]').click()`); await sleep(800); }
  await sleep(1500);
  const movie = { tiles: JSON.parse(await b.ev(tilesJs)),
    // The first two tables are the data behind "Movies per month" and "Movies by day of the week".
    tables: JSON.parse(await b.ev(`JSON.stringify([...document.querySelectorAll('table')].slice(0, 2).map(t => [...t.querySelectorAll('tbody tr')].map(r => [...r.children].map(c => c.textContent))))`)) };
  writeFileSync(join(dataDir, 'movie-stats.json'), JSON.stringify(movie, null, 1));
  await b.ev(`document.querySelector('[data-act="export"]').click()`);
  renameSync(await waitForDownload(), join(outDir, 'movie-wrapped-' + YEAR + '.html'));
  console.log('Movie Wrapped: ' + movie.tiles.map(t => t[0] + ' ' + t[1]).join(', '));

  // Strava Wrapped: the year tab.
  await b.go(pathToFileURL(join(root, '..', 'Strava Wrapped', 'index.html')).href, 6000);
  await b.ev(`document.querySelector('[data-year="${YEAR}"]').click()`); await sleep(1500);
  const strava = { tiles: JSON.parse(await b.ev(tilesJs)) };
  writeFileSync(join(dataDir, 'strava-stats.json'), JSON.stringify(strava, null, 1));
  await b.ev(`document.querySelector('[data-export]').click()`);
  renameSync(await waitForDownload(), join(outDir, 'strava-wrapped-' + YEAR + '.html'));
  console.log('Strava Wrapped: ' + strava.tiles.map(t => t[0].replace(/<[^>]+>/g, '') + ' ' + t[1]).join(', '));
} finally {
  if (b.logs.length) console.log(b.logs.join('\n'));
  b.close();
}
// The Movie Wrapped export must never carry API keys from its local config.
const keys = [];
for (const f of ['config.js', join('_site', 'config.js')]) {
  try { for (const m of readFileSync(join(root, '..', 'Movie Wrapped', f), 'utf8').matchAll(/:\s*'([^']{12,})'/g)) keys.push(m[1]); } catch {}
}
const html = readFileSync(join(outDir, 'movie-wrapped-' + YEAR + '.html'), 'utf8');
if (keys.some(k => html.includes(k))) { rmSync(join(outDir, 'movie-wrapped-' + YEAR + '.html')); throw new Error('The movie export contained an API key, so it was deleted.'); }
