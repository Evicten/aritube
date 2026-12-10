"""Build data/catalog.json from picks + researcher search results.
- metadata (title/channel/duration/date) is fetched with yt-dlp and cached in data/raw/meta_cache.json
- the date each video first appeared on AriTube is kept in data/raw/first_seen.json (for "New this week")
Usage: python3 tools/build_catalog.py [--fetch-meta] [--keep-unknown]
  --keep-unknown: when YouTube refuses a metadata lookup, don't mark the video unavailable (used by
                  the nightly job, because YouTube sometimes blocks lookups from GitHub's servers)
"""
import json, re, subprocess, sys, os
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
P = lambda *a: os.path.join(ROOT, *a)
picks = json.load(open(P('data/picks.json')))
researchers = json.load(open(P('data/researchers.json')))
def jl(path): return [json.loads(l) for l in open(path)] if os.path.exists(path) else []
pool = {}
for f in ['playlists.jsonl', 'search_topics.jsonl', 'search_topics2.jsonl', 'search_researchers.jsonl']:
    for r in jl(P('data/raw', f)): pool.setdefault(r['id'], r)

# ---------- junk filters for researcher feeds ----------
BAD_CH = re.compile(r'podcast|ASMR|Turing|History of Scientists|Cosmora|Know Time|Shawn Ryan|Escaped Sapiens|Robinson|Sean Carroll|'
                    r'World Science Festival|Guardian|Cambridge Union|Hot Girl|In The Money|Unstoppable Mind|InfoX|Brian Keating|QuantumFracture|'
                    r'Cosmic clarity|Lex |Clips|New Wine|bilkable|GP1|Cotler Institute|ideacity|TAUVOD|ELNET|Pearson TV|Sam Harris|apex|'
                    r'snowman|coobie|Nandimn|JstorPlays|Heitor|dkselect|vpro|Creative Commons Media|Intellectual Rigour|Trev M|Rimantas|'
                    r'Etoile Riante|Perspektywy|Campos y Cuerdas|La Escala de Fermi|Science Museum|harvardstemcell|Dr Brian|PSW Science|Viktór|'
                    r'New Scientist|Zenvora|Big Think|StarTalk|Closer To Truth|Theories of Everything', re.I)
BAD_T = re.compile(r'apex|legends|Irwin|Michal Cotler|Stefano Adamo|MXGP|ASMR|Rev\. |Lord is my|Meet Edward Witten|smartest|explains The String|'
                   r'HLF Laureate|Newton Medal|Portraits|subtitles|^#\d+|\bEp(isode)?\.? ?\d+\b|\bpodcast\b|\binterview\b|\bvlog\b|Says Physics| in Denmark$', re.I)

def match_researchers(title, channel):
    out = []
    t = title or ''
    for r in researchers:
        if channel and channel in r.get('channels', []): out.append(r['id']); continue
        rid = r['id']
        if rid == 'witten':
            ok = re.search(r'(Edward|Ed|E\.)\s+Witten|Witten\s*[-–:|(]|[-–:|]\s*Witten\b|by Witten', t) and not re.search(r'Seiberg-Witten (theory|invariant|equation)s?(?! Theory, Part)', t)
            if re.search(r'Seiberg-Witten Theory, Part', t): ok = True
        elif rid == 'adamo':
            ok = re.search(r'(Tim|Timothy|T\.)\s*Adamo|Adamo\s*[:(-]|[-:|]\s*Adamo\b', t, re.I)
        else:
            ok = any(m.lower() in t.lower() for m in r['match'])
        if ok: out.append(rid)
    return out

TOPIC_RULES = [
    ('twistor', r'twistor|self-dual|self dual|ambitwistor|Penrose|Ward construction|Koszul|twisted holography|chiral algebra'),
    ('celestial', r'celestial|BMS|soft (theorem|graviton|photon)|asymptotic symmetr|Carroll|flat[- ]space holograph|flat holograph|null infinity|memory|infrared|supertranslation|w.?1\+|w_\{?1'),
    ('amplitudes', r'amplitude|amplituhedron|double copy|scattering|S-matrix|positive geometr|surfaceology|Feynman integral|BCFW'),
    ('qg', r'black hole|AdS|holograph|entangle|de Sitter|wormhole|JT gravity|quantum gravity|Hawking|information paradox|cosmolog|spacetime|space-time|gravity'),
    ('math', r'knot|Langlands|vertex|topolog|geometr|index theorem|homology|Chern|manifold|algebra|Floer|moduli|category'),
    ('qft', r'field theory|QFT|supersymm|string|conformal|CFT|bootstrap|symmetr|gauge|confinement|anomal|duality'),
]
def guess_topic(title):
    for tid, rx in TOPIC_RULES:
        if re.search(rx, title or '', re.I): return tid
    return 'talks'

# ---------- assemble ----------
videos = {}
def add(vid, **kw):
    v = videos.setdefault(vid, {'id': vid, 'topics': [], 'researchers': [], 'pick': False})
    for k, val in kw.items():
        if k == 'topics':
            for t in val:
                if t not in v['topics']: v['topics'].append(t)
        elif val is not None: v[k] = val
    return v

blocked = set(json.load(open(P('data/blocklist.json')))['ids']) if os.path.exists(P('data/blocklist.json')) else set()
series_out = []
for s in picks['series']:
    for i, vid in enumerate(s['videos']):
        add(vid, topics=[s['topic']], level=s['level'], series=s['id'], part=i + 1, pick=True, lang=s.get('lang', 'en'))
    series_out.append({k: s[k] for k in ('id', 'title', 'topic', 'level', 'kind', 'videos')})
for g in picks['singles']:
    for vid in g['videos']:
        add(vid, topics=[g['topic']], level=g['level'], pick=True, lang=g.get('lang', 'en'))

for r in jl(P('data/raw/search_researchers.jsonl')) + list(pool.values()):
    if BAD_CH.search(r.get('channel') or '') or BAD_T.search(r.get('title') or ''): continue
    if (r.get('duration') or 0) < 1080: continue
    rs = match_researchers(r.get('title'), r.get('channel'))
    if rs: add(r['id'], researchers=rs)

# ---------- metadata ----------
cache_path = P('data/raw/meta_cache.json')
cache = json.load(open(cache_path)) if os.path.exists(cache_path) else {}
missing = [v for v in videos if v not in cache] if '--fetch-meta' in sys.argv else []
print(f'{len(videos)} videos, fetching metadata for {len(missing)}', file=sys.stderr)
FMT = '%(id)s\t%(upload_date)s\t%(channel)s\t%(duration)s\t%(view_count)s\t%(title)s'
def fetch(chunk):
    r = subprocess.run([sys.executable, '-m', 'yt_dlp', '--skip-download', '--no-warnings', '-i', '--print', FMT,
                        *[f'https://www.youtube.com/watch?v={c}' for c in chunk]], capture_output=True, text=True)
    out = {}
    for line in r.stdout.splitlines():
        p = line.split('\t')
        if len(p) == 6:
            out[p[0]] = {'date': p[1] if p[1] != 'NA' else None, 'channel': p[2], 'duration': int(p[3]) if p[3].isdigit() else None,
                         'views': int(p[4]) if p[4].isdigit() else None, 'title': p[5]}
    if '--keep-unknown' not in sys.argv:
        for c in chunk: out.setdefault(c, {'unavailable': True})
    return out
chunks = [missing[i:i + 10] for i in range(0, len(missing), 10)]
with ThreadPoolExecutor(10) as ex:
    for i, res in enumerate(ex.map(fetch, chunks)):
        cache.update(res)
        if i % 10 == 0: json.dump(cache, open(cache_path, 'w'))
json.dump(cache, open(cache_path, 'w'))

# Videos found by the nightly search wait in data/inbox.json until an editor accepts or rejects
# them on the site (tools/apply_review.py then moves them out). data/overrides.json holds fields,
# such as a topic, that an editor chose for a video.
inbox = set(json.load(open(P('data/inbox.json')))) if os.path.exists(P('data/inbox.json')) else set()
overrides = json.load(open(P('data/overrides.json'))) if os.path.exists(P('data/overrides.json')) else {}
out = []
for vid, v in videos.items():
    m = cache.get(vid, {})
    if m.get('unavailable') and vid not in pool: continue
    if vid in blocked: continue
    base = pool.get(vid, {})
    v['title'] = m.get('title') or base.get('title')
    v['channel'] = m.get('channel') or base.get('channel')
    v['duration'] = m.get('duration') or base.get('duration')
    v['views'] = m.get('views') or base.get('views')
    v['date'] = m.get('date')
    if not v['title']: continue
    for rid in match_researchers(v['title'], v['channel']):
        if rid not in v['researchers']: v['researchers'].append(rid)
    if vid in overrides: v.update(overrides[vid])
    if not v['topics']: v['topics'] = [guess_topic(v['title'])]
    if vid in inbox and not v['pick']: v['inbox'] = True
    v.setdefault('lang', 'en'); v.setdefault('level', 'research')
    out.append(v)
seen_path = P('data/raw/first_seen.json')
seen = json.load(open(seen_path)) if os.path.exists(seen_path) else {}
today = __import__('datetime').date.today().isoformat()
for v in out:
    v['added'] = seen.setdefault(v['id'], today)
json.dump(dict(sorted(seen.items())), open(seen_path, 'w'), indent=0)
out.sort(key=lambda v: (not v['pick'], -(int(v['date'] or 0))))
valid = {v['id'] for v in out}
for s in series_out: s['videos'] = [x for x in s['videos'] if x in valid]
topics = picks['topics'] + [{'id': 'talks', 'name': 'Other talks'}]
res_out = [{'id': r['id'], 'name': r['name'], 'tier': r['tier'], 'match': r['match']} for r in researchers]
cat = {'generated': __import__('datetime').date.today().isoformat(), 'topics': topics, 'researchers': res_out, 'series': series_out, 'videos': out}
json.dump(cat, open(P('data/catalog.json'), 'w'), ensure_ascii=False, separators=(',', ':'))
with open(P('data/catalog.js'), 'w') as f:
    f.write('window.CATALOG = '); json.dump(cat, f, ensure_ascii=False, separators=(',', ':')); f.write(';\n')
from collections import Counter
print(len(out), 'videos;', sum(v['pick'] for v in out), 'picks')
print(Counter(r for v in out for r in v['researchers']))
print(Counter(t for v in out for t in v['topics']))
