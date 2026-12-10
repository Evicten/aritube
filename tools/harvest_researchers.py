"""Find talks by the researchers in data/researchers.json via YouTube search (yt-dlp, no API key).
A video is attributed to a researcher if one of their 'match' strings appears in the title
(or the channel is one of their 'channels'). Writes a JSONL of candidates.
Usage: python3 tools/harvest_researchers.py data/researchers.json out.jsonl [--recent]
  --recent: only the newest ~25 uploads for each researcher's name (used by the nightly job)
"""
import json, re, subprocess, sys
from urllib.parse import quote_plus
from concurrent.futures import ThreadPoolExecutor

R = json.load(open(sys.argv[1])); out = sys.argv[2]
RECENT = '--recent' in sys.argv
SKIP_CH = re.compile(r'^(Witten ?|Lex Clips|Lex Fridman|Theories of Everything.*|Curt Jaimungal|Joe Rogan.*|Closer To Truth)$', re.I)
SKIP_T = re.compile(r'#shorts|podcast|interview|reaction|explained by|\bclip\b', re.I)

def search(q, n=50):
    if RECENT:  # YouTube's own search page, sorted by upload date (sp=CAI=)
        src = ['--playlist-end', str(n), f'https://www.youtube.com/results?search_query={quote_plus(q)}&sp=CAI%3D']
    else:
        src = [f'ytsearch{n}:{q}']
    r = subprocess.run([sys.executable, '-m', 'yt_dlp', '--flat-playlist', '-j', *src], capture_output=True, text=True)
    return [json.loads(l) for l in r.stdout.splitlines() if l.startswith('{')]

def matches(res, title, channel):
    t = title or ''
    if channel in res.get('channels', []): return True
    if res['id'] == 'witten':  # avoid "Witten index", etc. by requiring a talk-like title
        return bool(re.search(r'(Edward|Ed|E\.)\s+Witten|Witten\s*[-–:|(]|[-–:|]\s*Witten\b|by Witten|Witten \(', t))
    if res['id'] == 'adamo':
        return bool(re.search(r'(Tim|Timothy|T\.)\s*Adamo|Adamo\s*[:(-]|[-:|]\s*Adamo\b|Adamo,', t, re.I))
    return any(m.lower() in t.lower() for m in res['match'])

jobs = [(res, q) for res in R for q in (res['queries'][:2] if RECENT else res['queries'])]
def run(job):
    res, q = job
    return res, search(q, 25 if RECENT else 50)

found = {}
with ThreadPoolExecutor(8) as ex:
    for res, items in ex.map(run, jobs):
        for d in items:
            vid, title, ch, dur = d.get('id'), d.get('title'), d.get('channel'), d.get('duration') or 0
            if not vid or dur < 1080 or SKIP_CH.match(ch or '') or SKIP_T.search(title or ''): continue
            if not matches(res, title, ch): continue
            v = found.setdefault(vid, {'id': vid, 'title': title, 'channel': ch, 'duration': dur, 'views': d.get('view_count'), 'researchers': []})
            if res['id'] not in v['researchers']: v['researchers'].append(res['id'])
with open(out, 'w') as f:
    for v in found.values(): f.write(json.dumps(v, ensure_ascii=False) + '\n')
from collections import Counter
c = Counter(r for v in found.values() for r in v['researchers'])
print(len(found), 'videos'); print(dict(c))
