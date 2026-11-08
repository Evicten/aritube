"""Harvest candidate lecture videos from YouTube search via yt-dlp (no API key).
Usage: python3 tools/harvest.py queries.txt out.jsonl
queries.txt: lines of 'TOPIC :: query'
"""
import json, subprocess, sys
from concurrent.futures import ThreadPoolExecutor

qfile, out = sys.argv[1], sys.argv[2]
lines = [l.strip() for l in open(qfile) if l.strip() and not l.startswith('#')]

def run(line):
    topic, q = [s.strip() for s in line.split('::', 1)]
    r = subprocess.run([sys.executable, '-m', 'yt_dlp', '--flat-playlist', '-j', f'ytsearch20:{q}'],
                       capture_output=True, text=True)
    res = []
    for l in r.stdout.splitlines():
        try: d = json.loads(l)
        except Exception: continue
        res.append({'id': d.get('id'), 'title': d.get('title'), 'channel': d.get('channel'),
                    'duration': d.get('duration'), 'views': d.get('view_count'),
                    'topic': topic, 'query': q})
    return res

seen = {}
with ThreadPoolExecutor(6) as ex:
    for res in ex.map(run, lines):
        for v in res:
            if v['id'] and v['id'] not in seen:
                seen[v['id']] = v
with open(out, 'w') as f:
    for v in seen.values():
        f.write(json.dumps(v, ensure_ascii=False) + '\n')
print(len(seen), 'unique videos')
