# AriTube

A YouTube-style viewer for physics and maths lectures, made for Arianna. It's a static site on GitHub Pages. Firebase (free Spark plan) adds Google sign-in, synced progress and shared course edits, and a nightly GitHub Action adds new talks.

## Run locally

```bash
python3 -m http.server 8765
```

Then open http://localhost:8765. The YouTube player needs an http origin, so opening `index.html` directly from disk won't play videos.

## Files

- `index.html`, `styles.css`, `app.js`: the site
- `sync-core.js`: compares and merges personal state (no Firebase code, so it can be tested alone)
- `cloud.js`: keeps personal state in sync and loads the shared catalog edits
- `firebase-backend.js`, `firebase-config.js`: connect `cloud.js` to Firebase
- `firestore.rules`: who may read and write what in Firestore
- `tools/nightly.py`, `.github/workflows/nightly.yml`: the nightly search for new talks
- `tools/apply_review.py`: moves the editors' accept/reject decisions into the repository
- `data/inbox.json`: videos found by the nightly search that wait for review; `data/overrides.json`: topics chosen while reviewing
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

## Accounts and sync (Firebase)

While `firebase-config.js` sets `null`, the site keeps everything in the browser, as before. To turn on accounts:

1. Go to https://console.firebase.google.com, choose **Create a project** (for example "aritube"). Google Analytics isn't needed. New projects are on the free Spark plan.
2. **Build → Authentication → Get started → Sign-in method → Google → Enable**, then Save. Under **Settings → Authorized domains**, add `evicten.github.io`. (`localhost` is already there.)
3. **Build → Firestore Database → Create database.** Pick a location near you and start in **production mode**. In the **Rules** tab, paste the contents of `firestore.rules` and choose **Publish**.
4. In Firestore's **Data** tab, choose **Start collection**: collection ID `config`, document ID `editors`, one field `emails` of type **array**, holding the Google email of each editor. Editors can add videos and change courses for everyone.
5. **Project settings → Your apps → Web (`</>`)**: register an app and copy the `firebaseConfig` values into `firebase-config.js`. They aren't secret; the rules protect the data.

What is stored:
- `users/{uid}`: one document per person with progress, Watch later, followed researchers, personal additions and viewing time per day. Only that person can read it.
- `shared/catalog`: videos and course changes made by editors. Everyone can read it; only editors can write it.

The site writes at most once every 30 seconds while someone watches, which keeps it far below the free limits (20,000 writes and 50,000 reads a day).

## New talks every night

`.github/workflows/nightly.yml` runs `tools/nightly.py` every night. The script searches YouTube for the newest videos that mention each researcher in `data/researchers.json`, keeps long ones whose title names them, drops known junk (podcasts, interviews, clips), and adds the new finds to `data/inbox.json`. Then it rebuilds the catalog and commits it. It doesn't use AI: topics come from the keyword rules in `tools/build_catalog.py`.

New finds stay hidden from visitors. Editors see them on the **New this week** page (left menu) with a **To check** label, and on the **To review** page. They can accept or reject each one from the card's ⋮ menu, from a bar above the video, or on the To review page, where they can also pick the topic. Accepted videos appear for everyone at once, on the **New this week** page. Rejected ones disappear.

Once in a while, move the decisions into the repository:

```bash
python3 tools/apply_review.py
```

It takes accepted videos out of the inbox and saves their topics in `data/overrides.json`, and it adds rejected ones to `data/blocklist.json`, so they never come back. Then commit and push. (`--dry-run` only shows what it would do.)

GitHub Actions is free for public repositories. GitHub turns off scheduled workflows after 60 days without activity in the repository, and sends an email first; one click on the Actions tab turns it back on.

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

Personal state is stored in the visitor's browser (localStorage), and in Firestore when they sign in: watch progress, Watch later, followed and added researchers, added videos, and viewing stats. You can also back it up or restore it from Library → Back up / restore.
