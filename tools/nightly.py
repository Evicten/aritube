"""Nightly update, run by .github/workflows/nightly.yml (or by hand).
1. Searches YouTube for the newest talks by each researcher in data/researchers.json.
2. Adds the new finds to data/raw/search_researchers.jsonl (it never removes older finds).
3. Puts the new videos in data/inbox.json, so they wait on the site's "To review" page until an
   editor accepts or rejects them, then rebuilds data/catalog.js.
Usage: python3 tools/nightly.py
"""
import json, os, subprocess, sys, tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
P = lambda *a: os.path.join(ROOT, *a)
py = sys.executable

tmp = os.path.join(tempfile.mkdtemp(), 'recent.jsonl')
subprocess.run([py, P('tools/harvest_researchers.py'), P('data/researchers.json'), tmp, '--recent'], check=True)

store = P('data/raw/search_researchers.jsonl')
have = {}
for line in open(store):
    r = json.loads(line); have[r['id']] = r
added = 0
for line in open(tmp):
    r = json.loads(line)
    if r['id'] in have:
        for rid in r['researchers']:
            if rid not in have[r['id']]['researchers']: have[r['id']]['researchers'].append(rid)
    else:
        have[r['id']] = r; added += 1
with open(store, 'w') as f:
    for r in have.values(): f.write(json.dumps(r, ensure_ascii=False) + '\n')
print(f'{added} new candidate videos from the search')

before = set(json.load(open(P('data/raw/first_seen.json'))))
subprocess.run([py, P('tools/build_catalog.py'), '--fetch-meta', '--keep-unknown'], check=True)
cat = json.load(open(P('data/catalog.json')))
new = [v for v in cat['videos'] if v['id'] not in before and not v['pick']]
if new:
    inbox_path = P('data/inbox.json')
    inbox = json.load(open(inbox_path)) if os.path.exists(inbox_path) else []
    inbox += [v['id'] for v in new if v['id'] not in inbox]
    json.dump(inbox, open(inbox_path, 'w'), indent=0)
    subprocess.run([py, P('tools/build_catalog.py')], check=True)  # rebuild so they're marked "to review"
print(f'{len(new)} new videos waiting for review:')
for v in new: print(f"  {v['id']}  {v['title']}  ({v.get('channel')})")
