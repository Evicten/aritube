# AriTube

A YouTube-style viewer for physics and maths lectures, made for Arianna. It's a static site with no backend.

## Run locally

```bash
python3 -m http.server 8765
```

Then open http://localhost:8765. The YouTube player needs an http origin, so opening `index.html` directly from disk won't play videos.

## Files

- `index.html`, `styles.css`, `app.js`: the site
- `data/picks.json`: hand-curated courses, schools and single talks (edit this to curate)
- `data/researchers.json`: researchers whose talks are harvested, with their name-matching rules
- `data/catalog.js` / `catalog.json`: the generated catalog that the site loads
- `tools/harvest_researchers.py`: searches YouTube (via yt-dlp, no API key) for each researcher's talks
- `tools/harvest.py`: topic searches used to find candidate lectures
- `tools/build_catalog.py`: merges picks and researcher results into `data/catalog.js`

## Refresh the catalog

```bash
python3 -m pip install --user yt-dlp
python3 tools/harvest_researchers.py data/researchers.json data/raw/search_researchers.jsonl
python3 tools/build_catalog.py
```

## YouTube API key (for "Find more on YouTube")

1. Go to https://console.cloud.google.com and create a project (e.g. "AriTube").
2. Under **APIs & Services → Library**, enable **YouTube Data API v3**.
3. Under **APIs & Services → Credentials**, choose **Create credentials → API key**.
4. Edit the key:
   - **Application restrictions:** Websites. Add `http://localhost:8765/*` and your site's domain (e.g. `https://aritube.pages.dev/*`).
   - **API restrictions:** YouTube Data API v3 only.
5. Either paste the key into `DEFAULT_API_KEY` at the top of `app.js` (it then works for every visitor), or enter it in Library → Settings (saved in that browser only).

It's free: 10,000 units/day, and each researcher search costs about 100, so roughly 100 searches a day. Because of the website restriction, a copied key won't work on other sites.

## Deploy

Any static host works: GitHub Pages, Netlify or Vercel. Upload the folder; `tools/` and `data/raw/` are optional.

Personal state is stored in the visitor's browser (localStorage): watch progress, Watch later, followed and added researchers, and added videos. You can back it up or restore it from Library → Back up / restore.
