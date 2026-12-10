"""Move review decisions from the site into the repository.
On the site, editors accept or reject the videos that the nightly search found. Those decisions live
in Firestore (shared/catalog → review). This script reads them and:
  - accepted: removes the video from data/inbox.json (so it's a normal video), and saves the chosen
    topic in data/overrides.json
  - rejected: removes it from data/inbox.json and adds it to data/blocklist.json, so it never returns
Then it rebuilds the catalog. The next time an editor opens the site, the site deletes the decisions
that are now in the catalog. Commit and push afterwards.
Also lists the editors' shared videos and course changes, so they can be folded into data/picks.json.
Usage: python3 tools/apply_review.py [--dry-run]
"""
import json, os, re, subprocess, sys, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
P = lambda *a: os.path.join(ROOT, *a)
DRY = '--dry-run' in sys.argv

cfg = open(P('firebase-config.js')).read()
pid = re.search(r'projectId\s*:\s*["\']([^"\']+)', cfg)
key = re.search(r'apiKey\s*:\s*["\']([^"\']+)', cfg)
if not pid: sys.exit('firebase-config.js has no projectId yet')

# shared/catalog is readable by anyone (see firestore.rules), so no sign-in is needed
url = f'https://firestore.googleapis.com/v1/projects/{pid.group(1)}/databases/(default)/documents/shared/catalog'
if key: url += '?key=' + key.group(1)
try:
    doc = json.load(urllib.request.urlopen(url))
except urllib.error.HTTPError as e:
    if e.code == 404: doc = {'fields': {}}
    else: raise

def val(v):  # Firestore REST values → plain Python
    if 'mapValue' in v: return {k: val(x) for k, x in v['mapValue'].get('fields', {}).items()}
    if 'arrayValue' in v: return [val(x) for x in v['arrayValue'].get('values', [])]
    if 'integerValue' in v: return int(v['integerValue'])
    if 'doubleValue' in v: return v['doubleValue']
    if 'nullValue' in v: return None
    return next(iter(v.values()))
shared = {k: val(v) for k, v in doc.get('fields', {}).items()}
review = shared.get('review', {})

inbox = json.load(open(P('data/inbox.json')))
overrides = json.load(open(P('data/overrides.json')))
blocklist = json.load(open(P('data/blocklist.json')))
titles = {v['id']: v['title'] for v in json.load(open(P('data/catalog.json')))['videos']}

acc, rej = [], []
for vid, r in review.items():
    if vid not in inbox: continue
    inbox.remove(vid)
    if r.get('d') == 'accept':
        acc.append(vid)
        if r.get('topic'): overrides[vid] = {**overrides.get(vid, {}), 'topics': [r['topic']]}
    elif r.get('d') == 'reject':
        rej.append(vid)
        if vid not in blocklist['ids']: blocklist['ids'].append(vid)

print(f'Accepted {len(acc)}:'); [print('  ✓', titles.get(v, v)) for v in acc]
print(f'Rejected {len(rej)}:'); [print('  ✕', titles.get(v, v)) for v in rej]
print(f'Still waiting for review: {len(inbox)}')
vids, courses = shared.get('videos', {}), shared.get('courses', {})
if vids or courses:
    print(f'\nEditors\' shared additions: {len(vids)} videos, {len(courses)} course changes')
    for c, d in courses.items(): print(f"  {c}: {d.get('title', '(existing course)')} +{len(d.get('videos', []))} videos")

if DRY or not (acc or rej): sys.exit(0)
json.dump(inbox, open(P('data/inbox.json'), 'w'), indent=0)
json.dump(overrides, open(P('data/overrides.json'), 'w'), indent=1, ensure_ascii=False)
json.dump(blocklist, open(P('data/blocklist.json'), 'w'), indent=1)
subprocess.run([sys.executable, P('tools/build_catalog.py')], check=True)
print('\nDone. Commit and push to publish.')
