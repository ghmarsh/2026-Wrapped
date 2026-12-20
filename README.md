<!-- Copyright 2026 Grant. -->
# 2026 Wrapped

My year in one page: travel, music, movies and TV, top lists, books, fitness and other highlights.

**Live page: https://ghmarsh.github.io/2026-Wrapped/**

You can also open `index.html` straight from disk; it needs no server. The **Export** button saves a standalone copy
with every photo built in. Use it from the live page: opened from disk, the browser won't let the page read its images.

## Updating

1. Edit `content.json` for the hand-entered parts: states, Spotify stats, top lists, book top 3 and highlights.
2. Put trip photos in `Map Data/<Place, State>/` (one folder per trip, using the full state name,
   like `Vail, Colorado`). A country name or `Washington DC` also works. Highlight photos go in `Other Pictures/`.
3. Replace the Goodreads export in `Book Data/`. Its "Date Added" column is used as the date I finished each book.
4. If Movie Wrapped or Strava Wrapped changed, run `node scripts/make-exports.mjs`. It uses headless Chrome to save
   `exports/movie-wrapped-2026.html`, `exports/strava-wrapped-2026.html` and their headline numbers in `data/`. It
   deletes the movie export if it finds an API key from the Movie Wrapped config in it.
5. Run `node scripts/build.mjs`. It writes `data/wrapped-data.js` and downloads any missing posters (TMDb), book covers
   (Open Library) and map outlines (us-atlas, world-atlas).

The build reads the sibling folders `../Movie Wrapped` and `../Strava Wrapped`.

## Publishing

`.github/workflows/deploy.yml` publishes the page to GitHub Pages on every push to `main`
(one-time setup: Settings → Pages → Build and deployment → Source: **GitHub Actions**). It publishes only the site files: `index.html`, `data/wrapped-data.js`,
`images/`, `exports/`, `Map Data/`, `Other Pictures/` and `Spotify Data/` (the Wrapped screenshots).
