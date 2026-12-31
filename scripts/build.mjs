// Copyright 2026 Grant.
// Builds data/wrapped-data.js (window.WRAPPED) for index.html from:
//   content.json                        - the hand-entered parts: states, Spotify stats, top lists, highlights
//   Map Data/<Place, State>/*.jpg       - trip photos (one folder per trip)
//   Book Data/*.csv                     - Goodreads export ("Date Added" is the date I finished the book)
//   ../Movie Wrapped/data/<year>*.csv   - IMDb lists, plus posters from ../Movie Wrapped/details-cache.js
//   ../Strava Wrapped/data/strava-data.js and images/races - the year's races
//   data/movie-stats.json, data/strava-stats.json - headline tiles, written by scripts/make-exports.mjs
// Downloads once and caches: US state and country outlines (data/geo, from us-atlas and world-atlas),
// posters (images/posters, from TMDb) and book covers (images/books, from Open Library).
// Usage: node scripts/build.mjs
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, copyFileSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const parent = join(root, '..');
const C = JSON.parse(readFileSync(join(root, 'content.json'), 'utf8'));
const YEAR = String(C.year);
const UA = { 'User-Agent': 'wrapped-site-build' };
const readJson = (f, d) => existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : d;
const url = p => relative(root, p).split(/[\\/]/).map(encodeURIComponent).join('/');   // page-relative URL of a file
const natural = (a, b) => a.localeCompare(b, undefined, { numeric: true });
const warn = [];

async function download(src, file, quiet = false) {
  if (existsSync(file) && statSync(file).size > 0) return true;
  try {
    const r = await fetch(src, { headers: UA, redirect: 'follow' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, Buffer.from(await r.arrayBuffer()));
    return true;
  } catch (e) { if (!quiet) warn.push('Download failed: ' + src + ' (' + e.message + ')'); return false; }
}

// Minimal CSV parser (quoted fields, doubled quotes, newlines inside quotes).
function csv(text) {
  const rows = []; let row = [], f = '', q = false;
  text = text.replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  const head = rows.shift();
  return rows.filter(r => r.length > 1).map(r => Object.fromEntries(head.map((h, i) => [h, (r[i] || '').trim()])));
}

// ---------- map: TopoJSON to SVG paths ----------
function topoPaths(topo, object, project = p => p) {
  const t = topo.transform;
  const arcs = topo.arcs.map(arc => { let x = 0, y = 0;
    return arc.map(p => t ? (x += p[0], y += p[1], [x * t.scale[0] + t.translate[0], y * t.scale[1] + t.translate[1]]) : p).map(project); });
  const ring = idx => { const pts = [];
    idx.forEach((i, k) => { const a = i < 0 ? arcs[~i].slice().reverse() : arcs[i]; pts.push(...(k ? a.slice(1) : a)); });
    let d = '', last = '';
    for (const p of pts) { const s = p[0].toFixed(1) + ',' + p[1].toFixed(1); if (s !== last) d += (d ? 'L' : 'M') + s; last = s; }
    return d + 'Z'; };
  const out = {};
  for (const g of topo.objects[object].geometries) {
    const polys = g.type === 'Polygon' ? [g.arcs] : g.type === 'MultiPolygon' ? g.arcs : [];
    out[g.properties && g.properties.name || g.id] = { id: g.id, d: polys.map(p => p.map(ring).join('')).join('') };
  }
  return out;
}
const geoDir = join(root, 'data', 'geo');
await download('https://unpkg.com/us-atlas@3/states-albers-10m.json', join(geoDir, 'states-albers-10m.json'));
await download('https://unpkg.com/world-atlas@2/countries-50m.json', join(geoDir, 'countries-50m.json'));
const usTopo = readJson(join(geoDir, 'states-albers-10m.json'));
const STATES = topoPaths(usTopo, 'states');          // already projected to a 975 x 610 Albers USA frame
// Foreign trips go in an inset box in the open water east of Florida. Only the Dominican Republic is set up
// (with Haiti for context); another country would need its own box.
const INSET = { x: 838, y: 470, w: 128, h: 82 };
const lon0 = -74.6, lon1 = -68.2, lat0 = 20.15, lat1 = 17.4, k = Math.cos(19 * Math.PI / 180);
const sc = Math.min((INSET.w - 12) / ((lon1 - lon0) * k), (INSET.h - 22) / (lat0 - lat1));
const ox = INSET.x + (INSET.w - (lon1 - lon0) * k * sc) / 2, oy = INSET.y + 18;
const world = topoPaths(readJson(join(geoDir, 'countries-50m.json')), 'countries', ([lon, lat]) => [ox + (lon - lon0) * k * sc, oy + (lat0 - lat) * sc]);

// ---------- trips ----------
const DC = 'District of Columbia';
const regionOf = folder => {
  if (/washington,?\s*d\.?c\.?/i.test(folder)) return { place: 'Washington, DC', region: DC };
  const m = /^(.*),\s*([^,]+)$/.exec(folder);
  return m ? { place: m[1].trim(), region: m[2].trim() } : { place: folder, region: folder };
};
const mapDir = join(root, 'Map Data');
const trips = (existsSync(mapDir) ? readdirSync(mapDir, { withFileTypes: true }) : []).filter(d => d.isDirectory()).map(d => {
  const { place, region } = regionOf(d.name);
  const files = readdirSync(join(mapDir, d.name)).filter(f => /\.(jpe?g|png|webp|gif)$/i.test(f)).sort(natural);
  const cover = (C.travel.coverPhotos || {})[d.name];   // content.json can pick the photo that goes first
  if (cover) { if (files.includes(cover)) files.unshift(...files.splice(files.indexOf(cover), 1)); else warn.push('Cover photo not found: ' + d.name + '/' + cover); }
  const photos = files.map(f => url(join(mapDir, d.name, f)));
  if (!STATES[region] && !C.travel.countries.includes(region)) warn.push('Trip folder "' + d.name + '": "' + region + '" is not a state or a listed country');
  if (!photos.length) { warn.push('No photos in Map Data/' + d.name + ' (skipped)'); return null; }
  // The home folder (content.json travel.homeFolder) shows on the map like a trip, but gets its own section instead of a trip card.
  return { place, region, photos, home: d.name === C.travel.homeFolder || undefined };
}).filter(Boolean).sort((a, b) => natural(a.region + a.place, b.region + b.place));
const thisYear = new Set(C.travel.thisYear), ever = new Set(C.travel.ever.concat(C.travel.thisYear));
for (const s of ever) if (!STATES[s]) warn.push('Unknown state in content.json: ' + s);
const states = Object.entries(STATES).map(([name, g]) => ({ name, d: g.d,
  status: thisYear.has(name) || (name === DC && trips.some(t => t.region === DC)) ? 'year' : ever.has(name) ? 'ever' : 'none' }));
const travel = {
  home: C.travel.home, trips, states, viewBox: '0 0 975 610',
  inset: { box: INSET, countries: [{ name: 'Haiti', d: world.Haiti.d, status: 'none' },
    { name: 'Dominican Republic', d: world['Dominican Rep.'] ? world['Dominican Rep.'].d : (world['Dominican Republic'] || {}).d, status: C.travel.countries.includes('Dominican Republic') ? 'year' : 'none' }] },
  counts: { year: C.travel.thisYear.length, ever: ever.size, countries: C.travel.countries.length, trips: trips.filter(t => !t.home).length, photos: trips.reduce((s, t) => s + t.photos.length, 0) },
};

// ---------- movies & TV ----------
const mwDir = join(parent, 'Movie Wrapped');
const movieRows = csv(readFileSync(join(mwDir, 'data', YEAR + 'Movies.csv'), 'utf8'));
const tvRows = csv(readFileSync(join(mwDir, 'data', YEAR + 'TVShows.csv'), 'utf8'));
globalThis.window = {}; (0, eval)(readFileSync(join(mwDir, 'details-cache.js'), 'utf8'));
const CACHE = globalThis.window.WRAPPED_SEED_CACHE || {};
// The cached TMDb overviews are cut at 400 characters; a cut one needs the full text in content.json movies.overviews.
const overviewOf = (name, s = '') => { if (s.length >= 400 && !/[.!?"”)]$/.test(s.trim())) warn.push('Overview looks cut off for ' + name + ' (add it to movies.overviews)'); return s; };
const norm = s => s.toLowerCase().replace(/[’']/g, "'").replace(/[^a-z0-9' ]/g, ' ').replace(/\s+/g, ' ').trim();
const findTitle = (rows, title) => rows.find(r => norm(r.Title) === norm(title)) || rows.find(r => norm(r.Title).startsWith(norm(title))) || rows.find(r => norm(r.Title).includes(norm(title)));
async function title(rows, name, kind) {
  const r = findTitle(rows, name);
  if (!r) { warn.push('Not in the ' + kind + ' list: ' + name); return { title: name }; }
  const tm = (CACHE[r.Const] || {}).tmdb || {};
  const poster = tm.poster && await download('https://image.tmdb.org/t/p/w500' + tm.poster, join(root, 'images', 'posters', r.Const + '.jpg')) ? url(join(root, 'images', 'posters', r.Const + '.jpg')) : null;
  const backdrop = tm.backdrop && await download('https://image.tmdb.org/t/p/w1280' + tm.backdrop, join(root, 'images', 'posters', r.Const + '-bg.jpg')) ? url(join(root, 'images', 'posters', r.Const + '-bg.jpg')) : null;
  const om = (CACHE[r.Const] || {}).omdb || {};
  // Cast photos for the details popup (same fields as the Movie Wrapped popup).
  const person = async c => { const f = join(root, 'images', 'people', c.id + '.jpg');
    return { n: c.n, c: c.c || '', p: c.p && await download('https://image.tmdb.org/t/p/w185' + c.p, f) ? url(f) : null }; };
  const cast = []; for (const c of (tm.cast || []).slice(0, 12)) cast.push(await person(c));
  const box = tm.revenue > 0 ? { v: tm.revenue, w: 'worldwide' } : om.box ? { v: om.box, w: 'US box office' } : null;
  return { id: r.Const, title: name, fullTitle: r.Title, year: r.Year,
    runtime: +r['Runtime (mins)'] || null, genres: r.Genres, directors: r.Directors, imdb: r['IMDb Rating'], votes: +r['Num Votes'] || null, yourRating: +r['Your Rating'] || null,
    letterboxd: +(C.movies.letterboxd || {})[name] || null, watched: r.Created, seasons: kind === 'TV' ? r.Description : undefined, kind: kind === 'TV' ? 'tv' : 'movie',
    tagline: tm.tagline || '', overview: (C.movies.overviews || {})[name] || overviewOf(name, tm.overview), plot: om.plot || '', rated: om.rated || '', rt: om.rt == null ? null : om.rt, meta: om.meta == null ? null : om.meta,
    awards: om.awards && om.awards !== 'N/A' ? om.awards : '', box, lang: tm.lang || '', countries: tm.countries || [], networks: tm.networks || [],
    people: kind === 'TV' ? (tm.creators || []).map(p => p.n) : (tm.dir || []).map(p => p.n), epRuntime: tm.epRuntime || null, cast, poster, backdrop };
}
// Posters for the title-slide collages: titles I watched that are NOT on any list, so the background spoils nothing.
async function collage(rows, exclude, n) {
  const out = [];
  for (const r of rows.filter(r => !exclude.has(r.Const) && ((CACHE[r.Const] || {}).tmdb || {}).poster).sort((a, b) => (+b['IMDb Rating'] || 0) - (+a['IMDb Rating'] || 0)).slice(0, n)) {
    const f = join(root, 'images', 'posters', 'collage', r.Const + '.jpg');
    if (await download('https://image.tmdb.org/t/p/w342' + CACHE[r.Const].tmdb.poster, f)) out.push(url(f));
  }
  return out;
}
const list = async (names, rows, kind) => { const out = []; for (const n of names) out.push(await title(rows, n, kind)); return out; };
const movieStats = readJson(join(root, 'data', 'movie-stats.json'), { tiles: [], tables: [] });
const movies = {
  tiles: movieStats.tiles, byMonth: (movieStats.tables[0] || []).map(r => [r[0], +r[1]]), byDay: (movieStats.tables[1] || []).map(r => [r[0], +r[1]]),
  honorable: await list(C.movies.honorable, movieRows, 'movie'), top: await list(C.movies.top, movieRows, 'movie'),
  worst: (await list([C.movies.worst], movieRows, 'movie'))[0], tv: await list(C.movies.topTv, tvRows, 'TV'),
  export: existsSync(join(root, 'exports', 'movie-wrapped-' + YEAR + '.html')) ? 'exports/movie-wrapped-' + YEAR + '.html' : null,
};
const listed = new Set([...movies.honorable, ...movies.top, movies.worst, ...movies.tv].map(t => t && t.id).filter(Boolean));
movies.collage = { movies: await collage(movieRows, listed, 18), tv: await collage(tvRows, listed, 18) };
if (!movieStats.tiles.length) warn.push('No data/movie-stats.json: run scripts/make-exports.mjs');

// ---------- books ----------
const bookDir = join(root, 'Book Data');
const bookRows = readdirSync(bookDir).filter(f => /\.csv$/i.test(f)).flatMap(f => csv(readFileSync(join(bookDir, f), 'utf8')));
const isbn = v => (v || '').replace(/[^0-9X]/gi, '');
const books = [];
for (const r of bookRows) {
  if (r['Exclusive Shelf'] && r['Exclusive Shelf'] !== 'read') continue;
  const m = /^(.*?)\s*\(([^()]*?),?\s*#([\d.]+)\)\s*$/.exec(r.Title);
  const file = join(root, 'images', 'books', r['Book Id'] + '.jpg');
  let cover = null;
  for (const n of [isbn(r.ISBN13), isbn(r.ISBN)].filter(Boolean)) {
    if (existsSync(file) || await download('https://covers.openlibrary.org/b/isbn/' + n + '-L.jpg?default=false', file, true)) { cover = url(file); break; }
  }
  if (!cover) {   // not listed under its ISBN: search by title and author instead
    try {
      const t = (m ? m[1] : r.Title).replace(/:.*$/, ''), api = 'https://openlibrary.org/search.json?limit=5&fields=cover_i&';
      const docs = async q => (await (await fetch(api + q, { headers: UA })).json()).docs || [];
      // Exact title and author first; then a looser search (e.g. "Mind Hunter" is "Mindhunter"), trusting only its top result.
      const hit = (await docs('title=' + encodeURIComponent(t) + '&author=' + encodeURIComponent(r.Author))).find(d => d.cover_i) ||
        (await docs('q=' + encodeURIComponent(t + ' ' + r.Author.split(/\s+/).pop())))[0];
      if (hit && await download('https://covers.openlibrary.org/b/id/' + hit.cover_i + '-L.jpg', file)) cover = url(file);
    } catch (e) { warn.push('Open Library search failed for ' + r.Title + ': ' + e.message); }
  }
  if (!cover) warn.push('No cover for ' + r.Title);
  const base = m ? m[1] : r.Title;
  books.push({ id: r['Book Id'], title: base.replace(/:\s.*$/, ''), subtitle: (base.match(/:\s(.*)$/) || [])[1] || '', series: m ? m[2] + ' #' + m[3] : '',
    author: r.Author.replace(/\s+/g, ' '), rating: +r['My Rating'] || 0, pages: +r['Number of Pages'] || 0, finished: (r['Date Read'] || r['Date Added']).replace(/\//g, '-'),
    audiobook: /audiobook/i.test(r.Bookshelves), published: +r['Original Publication Year'] || +r['Year Published'] || null, cover });
}
books.sort((a, b) => a.finished.localeCompare(b.finished));
// Descriptions for the top books, from Open Library (cached in data/book-info.json).
const infoFile = join(root, 'data', 'book-info.json'), bookInfo = readJson(infoFile, {});
const olJson = async path => { const r = await fetch('https://openlibrary.org' + path, { headers: UA, redirect: 'follow' }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); };
async function describe(b, row) {
  if (bookInfo[b.id]) return bookInfo[b.id];
  let d = '';
  try {
    // The edition's work first, then the top search results, until one has a description.
    const works = [];
    for (const n of [isbn(row.ISBN13), isbn(row.ISBN)].filter(Boolean)) { try { works.push((await olJson('/isbn/' + n + '.json')).works[0].key); break; } catch {} }
    works.push(...(await olJson('/search.json?limit=3&fields=key&title=' + encodeURIComponent(b.title) + '&author=' + encodeURIComponent(b.author))).docs.map(x => x.key));
    for (const k of [...new Set(works)]) { const w = await olJson(k + '.json'); d = typeof w.description === 'string' ? w.description : (w.description || {}).value || ''; if (d) break; }
  } catch (e) { warn.push('No description for ' + b.title + ': ' + e.message); }
  d = d.replace(/\r/g, '').split(/\n\s*\n|\n?-{3,}|\(\[source\]/)[0].replace(/\s+/g, ' ').trim();
  return bookInfo[b.id] = d;
}
// A top-3 entry is [rank, title] or [rank, [titles]] for books of one series that share a slide.
const findBook = t => books.find(b => norm(b.title) === norm(t)) || books.find(b => norm(b.title).includes(norm(t)));
// content.json can give descriptions (keyed by book title or series name) and Goodreads ratings (by title); otherwise the description comes from Open Library.
const pick = (obj, name) => Object.entries(obj || {}).find(([k]) => norm(k) === norm(name))?.[1];
const topBooks = [];
for (const [rank, t] of C.books.top) {
  const group = [].concat(t).map(x => findBook(x) || (warn.push('Top book not in the CSV: ' + x), null)).filter(Boolean);
  if (!group.length) continue;
  for (const b of group) b.goodreads = +pick(C.books.goodreads, b.title) || null;
  const entry = { rank, ids: group.map(b => b.id) };
  if (group.length > 1) {
    entry.series = group[0].series.replace(/\s*#[\d.]+$/, '') || group.map(b => b.title).join(' & ');
    entry.description = pick(C.books.descriptions, entry.series) || '';
    if (!entry.description) warn.push('No description for the series ' + entry.series + ' (add it to books.descriptions)');
  } else {
    const b = group[0];
    b.description = pick(C.books.descriptions, b.title) || (await describe(b, bookRows.find(r => r['Book Id'] === b.id))).replace(/\*+([^*]+)\*+/g, '$1');   // drop Markdown emphasis
  }
  topBooks.push(entry);
}
writeFileSync(infoFile, JSON.stringify(bookInfo, null, 1));

// ---------- running ----------
const swDir = join(parent, 'Strava Wrapped');
globalThis.window = {}; (0, eval)(readFileSync(join(swDir, 'data', 'strava-data.js'), 'utf8'));
const SD = globalThis.window.STRAVA_DATA;
// Google encoded polyline -> [lat, lng] points.
function decodePoly(s) {
  const pts = []; let i = 0, lat = 0, lng = 0;
  while (i < s.length) {
    for (const k of [0, 1]) {
      let b, shift = 0, res = 0;
      do { b = s.charCodeAt(i++) - 63; res |= (b & 31) << shift; shift += 5; } while (b >= 32);
      const d = res & 1 ? ~(res >> 1) : res >> 1;
      if (k) lng += d; else lat += d;
    }
    pts.push([lat / 1e5, lng / 1e5]);
  }
  return pts;
}
// The race route as an SVG path in a 100-unit box (equirectangular, so it keeps its shape).
function routePath(poly) {
  if (!poly) return null;
  const pts = decodePoly(poly); if (pts.length < 2) return null;
  const k = Math.cos(pts[0][0] * Math.PI / 180), xs = pts.map(p => p[1] * k), ys = pts.map(p => -p[0]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, h = Math.max(...ys) - y0, sc = 100 / Math.max(w, h);
  return { w: +(w * sc).toFixed(1), h: +(h * sc).toFixed(1), d: 'M' + xs.map((x, j) => ((x - x0) * sc).toFixed(1) + ' ' + ((ys[j] - y0) * sc).toFixed(1)).join('L') };
}
const races = [];
for (const a of SD.activities.filter(a => a.race && a.d.startsWith(YEAR)).sort((x, y) => x.d.localeCompare(y.d))) {
  let img = null;
  if (a.img) { const to = join(root, 'images', 'races', a.id + '.jpg'); mkdirSync(dirname(to), { recursive: true }); copyFileSync(join(swDir, a.img), to); img = url(to); }
  races.push({ id: a.id, name: a.n, date: a.d.slice(0, 10), start: a.d, mi: a.dist / 1609.344, time: a.et, moving: a.mt, place: SD.places && SD.places[a.pl] || '', img,
    elev: a.el || 0, hr: a.hr || null, hrMax: a.hrx || null, cal: a.cal || null, splits: a.sp || [], best: a.best || [], route: routePath(a.poly) });
}
const strava = { tiles: readJson(join(root, 'data', 'strava-stats.json'), { tiles: [] }).tiles, races,
  export: existsSync(join(root, 'exports', 'strava-wrapped-' + YEAR + '.html')) ? 'exports/strava-wrapped-' + YEAR + '.html' : null };

// ---------- highlights ----------
const highlights = C.highlights.map(h => ({ ...h, photo: h.photo && existsSync(join(root, h.photo)) ? url(join(root, h.photo)) : (h.photo && warn.push('Missing photo: ' + h.photo), null) }));

const music = { ...C.music, screens: (C.music.screens || []).map(([label, f]) => existsSync(join(root, f)) ? { label, src: url(join(root, f)) } : (warn.push('Missing screenshot: ' + f), null)).filter(Boolean) };
const data = { name: C.name, year: C.year, subtitle: C.subtitle || '', built: new Date().toISOString(), travel, music, movies, books: { list: books, top: topBooks }, strava, highlights };
writeFileSync(join(root, 'data', 'wrapped-data.js'), '// Generated by scripts/build.mjs. Do not edit; edit content.json or the data folders and rebuild.\nwindow.WRAPPED = ' +
  JSON.stringify(data).replace(/</g, '\\u003c') + ';\n');
console.log('Wrote data/wrapped-data.js: ' + trips.length + ' trips (' + travel.counts.photos + ' photos), ' + books.length + ' books, ' + races.length + ' races, ' +
  (movies.top.length + movies.honorable.length + movies.tv.length + 1) + ' list titles');
if (warn.length) console.log('Warnings:\n  ' + warn.join('\n  '));
