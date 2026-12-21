# Place the 64 BTP black spots from their text only: OSM named features first, Nominatim second (<=1 req/s).
# Never reads our sites. Run: python3 -I geocode_osm.py <named.json> <queries.tsv> <roads.json> <dw.csv> <out.csv> [--nominatim]
# Rules (fixed 2026-12-21 before the backtest):
#  placed = a named OSM point feature (or the midpoint of two found ends <=3 km apart) within 300 m of the named road,
#           snapped onto that road; or, with no road named, a point feature (junction, stop, station, shop) whose matches lie within 2 km.
#  approx = only a place/area match, a landmark 300-1500 m off the named road, or a Nominatim answer not confirmed on the road.
#  not-found = anything else. Every row logs its method and the OSM id / Nominatim id used.
import csv, json, math, re, sys, time, urllib.parse, urllib.request
named, qf, rf, dwf, out = sys.argv[1:6]
NOM = "--nominatim" in sys.argv
BB = (12.78, 77.40, 13.20, 77.85)
E = json.load(open(named))["elements"]
ROADS = json.load(open(rf))
RNAME = {"orr": "Outer Ring Road", "omr": "Old Madras Road", "irr": "Inner Ring Road", "oar": "Old Airport Road", "wmr": "Whitefield Main Road",
         "itpl": "ITPL Main Road", "tb": "Tumkur Road", "mys": "Mysore Road", "nice": "NICE Road", "bal": "Bellary Road", "tum": "Tumkur Road", "hos": "Hosur Road"}
def hav(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * 6371000 * math.asin(math.sqrt(h))
def snap(p, seg):  # nearest point on segment (flat approx, fine at <2 km)
    (a, b) = seg; k = math.cos(math.radians(p[0]))
    ax, ay, bx, by, px, py = a[1] * k, a[0], b[1] * k, b[0], p[1] * k, p[0]
    dx, dy = bx - ax, by - ay; L = dx * dx + dy * dy
    t = 0 if L == 0 else max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / L))
    q = (ay + t * dy, (ax + t * dx) / k); return hav(p, q), q
def names(t): return " | ".join(v for k, v in t.items() if k in ("name", "name:en", "alt_name", "old_name", "official_name", "ref", "short_name"))
feats = []
for e in E:
    t = e.get("tags", {}); nm = names(t)
    if not nm: continue
    if e["type"] == "node": pt, size = (e["lat"], e["lon"]), 0
    else:
        g = e["geometry"]; pt = (sum(x["lat"] for x in g) / len(g), sum(x["lon"] for x in g) / len(g))
        size = max(hav((g[0]["lat"], g[0]["lon"]), (x["lat"], x["lon"])) for x in g)
    if not (BB[0] <= pt[0] <= BB[2] and BB[1] <= pt[1] <= BB[3]): continue
    feats.append({"id": f'{e["type"][0]}{e["id"]}', "nm": nm.lower(), "pt": pt, "size": size, "tags": t, "geom": e.get("geometry")})
hw = [f for f in feats if "highway" in f["tags"] and f["geom"]]
def road_segs(key):
    rx = re.compile(ROADS[key], re.I); segs = []
    for f in hw:
        if rx.search(f["nm"]):
            g = f["geom"]; segs += [((g[i]["lat"], g[i]["lon"]), (g[i + 1]["lat"], g[i + 1]["lon"])) for i in range(len(g) - 1)]
    return segs
def to_road(p, segs): return min((snap(p, s) for s in segs), key=lambda x: x[0]) if segs else (math.inf, p)
def pointy(f):  # a point-like landmark, not a locality or a long road
    t = f["tags"]
    return "place" not in t and "landuse" not in t and "boundary" not in t and f["size"] < 400
def cands(term):
    rx = re.compile(term, re.I); return [f for f in feats if rx.search(f["nm"]) and not ("highway" in f["tags"] and f["geom"] and f["size"] > 400)]
def find(term, segs):
    """-> (status, point, method, osm_id) or None"""
    if not term: return None
    cs = cands(term)
    if not cs: return None
    if segs:
        best = min(((to_road(f["pt"], segs), f) for f in cs), key=lambda x: x[0][0])
        (d, q), f = best
        if d <= 300 and pointy(f): return ("placed", q, f"osm-landmark-on-road d={d:.0f}m", f["id"])
        if d <= 1500: return ("approx", q if d <= 300 else f["pt"], f"osm-landmark-near-road d={d:.0f}m{'' if pointy(f) else ' area/place'}", f["id"])
        return None
    pts = [f for f in cs if pointy(f)]
    use = pts or cs
    spread = max(hav(a["pt"], b["pt"]) for a in use for b in use)
    if spread > 2000: return ("ambiguous", None, f"{len(use)} matches spread {spread/1000:.1f} km", ",".join(f["id"] for f in use[:4]))
    f = use[0]
    return ("placed" if pts else "approx", f["pt"], f"osm-{'point' if pts else 'place/area'} n={len(use)}", f["id"])
def nominatim(q):
    u = "https://nominatim.openstreetmap.org/search?" + urllib.parse.urlencode({"q": q, "format": "jsonv2", "limit": 1, "countrycodes": "in", "viewbox": f"{BB[1]},{BB[2]},{BB[3]},{BB[0]}", "bounded": 1})
    r = urllib.request.Request(u, headers={"User-Agent": "RoadTempo/0.1 backtest (github.com/Tharun2075/roadtempo)"})
    time.sleep(1.1); return json.load(urllib.request.urlopen(r, timeout=30))
dw = list(csv.reader(open(dwf, encoding="utf-8-sig"), delimiter="\t"))[1:]
Q = {r["id"]: r for r in csv.DictReader(open(qf), delimiter="\t")}
rows = []
for i, d in enumerate(dw, 1):
    q = Q[str(i)]; text = d[2].strip(); segs = road_segs(q["road"]) if q["road"] else []
    a, b = find(q["a"], segs), find(q.get("b") or "", segs)
    st, pt, how, oid = "not-found", None, "no OSM match", ""
    good = [x for x in (a, b) if x and x[0] in ("placed", "approx")]
    if len(good) == 2 and hav(good[0][1], good[1][1]) <= 3000:
        m = ((good[0][1][0] + good[1][1][0]) / 2, (good[0][1][1] + good[1][1][1]) / 2)
        if segs: m = to_road(m, segs)[1]
        st = "placed" if all(x[0] == "placed" for x in good) else "approx"
        pt, how, oid = m, f"stretch-midpoint ({good[0][2]}; {good[1][2]})", f"{good[0][3]};{good[1][3]}"
    elif good:
        st, pt, how, oid = good[0]
    elif a and a[0] == "ambiguous": how, oid = "ambiguous: " + a[2], a[3]
    if st == "not-found" and NOM:
        try:
            lm = re.sub(r"[\\^$.*+?()\[\]{}]", " ", (q["a"] or "").split("|")[0]).strip()
            res = []
            for qq in ([f"{lm}, {RNAME[q['road']]}, Bengaluru"] if q["road"] else []) + [f"{lm}, Bengaluru"]:
                res = nominatim(qq)
                if res: how += f"; nominatim q='{qq}'"; break
        except Exception as ex: res = []; how += f"; nominatim error {type(ex).__name__}"
        if res:
            p = (float(res[0]["lat"]), float(res[0]["lon"])); dd = to_road(p, segs)[0] if segs else math.inf
            st = "placed" if dd <= 300 and res[0].get("category") not in ("place", "boundary", "landuse") else "approx"
            pt, how, oid = (to_road(p, segs)[1] if st == "placed" else p), f"nominatim {res[0].get('category')}/{res[0].get('type')} road_d={'%.0f' % dd if dd < math.inf else 'n/a'}", f"nominatim:{res[0].get('osm_type','')[:1]}{res[0].get('osm_id')}"
        else: how += "; nominatim no answer"
    rows.append({"id": i, "station": d[0].strip(), "road_type": d[1].strip(), "location": text, "status": st,
                 "lat": f"{pt[0]:.6f}" if pt else "", "lon": f"{pt[1]:.6f}" if pt else "", "method": how, "source_id": oid})
with open(out, "w", newline="") as fh:
    w = csv.DictWriter(fh, fieldnames=list(rows[0])); w.writeheader(); w.writerows(rows)
from collections import Counter
print(dict(Counter(r["status"] for r in rows)))
