"""Build docs/data/ports.json: the ports of the world, from Wikidata (CC0) and Natural Earth (public domain).

Run:  ~/Havuz/00_araclar/python/.venv/bin/python -m collector.ports
Rows: [Wikidata id (ne-… from Natural Earth, x-… by hand), name, other name or null, country code, lat, lon, 1 if listed in UN/LOCODE, the World Port Index or Natural Earth]
"""
import json
import math
import re
import unicodedata
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from shapely.geometry import Point, shape

OUT = Path(__file__).resolve().parent.parent / "docs" / "data" / "ports.json"
# port, seaport, inland port, regional, deep water, commercial, oil, trust and the Japanese port classes, LNG terminals
KINDS = """Q44782 Q15310171 Q863915 Q1879141 Q11424389 Q1449240 Q3398594 Q10609171 Q17036647 Q11570893 Q11644859
           Q11422440 Q3398676 Q111522266 Q30970384 Q15709854""".split()
# former, ancient and historical port, artificial wartime harbour, museum, whaling station; naval bases; marinas
NOT = "Q13065566 Q3398414 Q48814672 Q426875 Q1602776 Q3497366 Q1324633 Q331367 Q141816817 Q11637431 Q721207".split()
# Ports Wikidata lacks, added by hand; the places were checked against ships lying there in the live source
EXTRA = [
    ["x-dampier", "Dampier", None, "AU", -20.63, 116.74, 1], ["x-walcott", "Port Walcott (Cape Lambert)", None, "AU", -20.6, 117.18, 1],
    ["x-madeira", "Ponta da Madeira (São Luís)", None, "BR", -2.565, -44.37, 1],
    ["x-dilovasi", "Dilovası (Diliskelesi)", None, "TR", 40.77, 29.53, 1],
]
# Names for ports without a Turkish or English one, in this order; other alphabets are left out
LANGS = "mul en-gb fr es pt it de nl sv nb da fi id pl cs sk hu lt ca ast ceb".split()
NATURAL_EARTH = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/"
INLAND = {"Q863915", "Q1879141"}
FIELDS = """?i wdt:P625 ?c. OPTIONAL{?i wdt:P17/wdt:P297 ?cc} OPTIONAL{?i wdt:P1937 ?loc}
  OPTIONAL{?i rdfs:label ?en FILTER(lang(?en)="en")} OPTIONAL{?i rdfs:label ?tr FILTER(lang(?tr)="tr")}"""
QUERIES = {
    "kinds": f"SELECT * WHERE {{ VALUES ?t {{{' '.join('wd:' + k for k in KINDS)}}} ?i wdt:P31 ?t. {FIELDS} }}",
    "index": f"SELECT * WHERE {{ ?i wdt:P7625 ?wpi. {FIELDS} }}",
    "foreign": f"SELECT ?i ?t ?c ?cc ?loc ?l (lang(?l) AS ?g) WHERE {{ VALUES ?t {{{' '.join('wd:' + k for k in KINDS)}}} ?i wdt:P31 ?t; wdt:P625 ?c; rdfs:label ?l. "
               f"OPTIONAL{{?i wdt:P17/wdt:P297 ?cc}} OPTIONAL{{?i wdt:P1937 ?loc}} FILTER NOT EXISTS{{?i rdfs:label ?e FILTER(lang(?e) IN('en','tr'))}} }}",
    "not": f"SELECT DISTINCT ?i WHERE {{ {{ VALUES ?t {{{' '.join('wd:' + k for k in NOT)}}} ?i wdt:P31 ?t }} "
           f"UNION {{ VALUES ?t {{{' '.join('wd:' + k for k in KINDS)}}} ?i wdt:P31 ?t. {{?i wdt:P576 []}} UNION {{?i wdt:P3999 []}} }} }}",
}


def ask(query):
    url = "https://query.wikidata.org/sparql?" + urllib.parse.urlencode({"query": query})
    req = urllib.request.Request(url, headers={"Accept": "application/sparql-results+json", "User-Agent": "port-list-builder/1.0"})
    with urllib.request.urlopen(req, timeout=60) as r:
        rows = json.load(r)["results"]["bindings"]
    return [{k: v["value"].rsplit("/", 1)[-1] if k in ("i", "t") else v["value"] for k, v in row.items()} for row in rows]


def natural_earth(file):
    with urllib.request.urlopen(NATURAL_EARTH + file, timeout=60) as r:
        return json.load(r)["features"]


def km(lat1, lon1, lat2, lon2):
    return 111.2 * math.hypot(lat1 - lat2, ((lon1 - lon2 + 180) % 360 - 180) * math.cos(math.radians(lat1)))


def closest(rows, lat, lon, limit):
    """The nearest row within `limit` km, or None"""
    near = min(rows, key=lambda r: km(lat, lon, r[4], r[5]), default=None)
    return near if near and km(lat, lon, near[4], near[5]) < limit else None


def more_ports(rows, foreign, no, features, countries):
    """Ports the first pass misses: those named only in another language, then those only Natural Earth has"""
    shapes = [(shape(f["geometry"]), f["properties"]["ISO_A2_EH"]) for f in countries]
    country = lambda lat, lon: min(shapes, key=lambda s: s[0].distance(Point(lon, lat)))[1]
    found = {}
    for r in foreign:
        m = re.fullmatch(r"Point\((-?[\d.]+) (-?[\d.]+)\)", r["c"])
        latin = not re.search(r"[^\x00-\u024f\u1e00-\u1eff\u2000-\u206f]", r["l"])
        if m and latin and r["g"] in LANGS and r["i"] not in no:
            p = found.setdefault(r["i"], {"lat": float(m[2]), "lon": float(m[1]), "cc": r.get("cc") or r.get("loc", "")[:2], "main": "loc" in r, "names": {}, "kinds": set()})
            p["names"][r["g"]] = r["l"]
            p["kinds"].add(r["t"])
    extra = []
    for i, p in sorted(found.items(), key=lambda x: (not x[1]["main"], int(x[0][1:]))):
        if (p["kinds"] <= INLAND and not p["main"]) or closest(rows, p["lat"], p["lon"], 10) or closest(extra, p["lat"], p["lon"], 3):
            continue
        name = re.sub(r" \((hamn|dunggoanan)\)$", "", next(p["names"][g] for g in LANGS if g in p["names"]))
        extra.append([i, name[0].upper() + name[1:], None, p["cc"] or country(p["lat"], p["lon"]), round(p["lat"], 4), round(p["lon"], 4), int(p["main"])])
    natural = []
    for f in sorted(features, key=lambda f: f["properties"]["scalerank"]):
        (lon, lat), name = f["geometry"]["coordinates"][:2], f["properties"]["name"]
        if closest(rows, lat, lon, 25):
            continue
        same = closest(extra, lat, lon, 25)
        if same:                               # known by its foreign name: a listed port after all
            same[6] = 1
            continue
        cc = country(lat, lon)
        if not any(q[1] == name and q[3] == cc and km(lat, lon, q[4], q[5]) < 25 for q in natural):
            key = re.sub(r"[^a-z0-9]+", "-", f"{name} {cc}".lower()).strip("-")
            natural.append([f"ne-{key}" + ("-2" if any(q[0] == f"ne-{key}" for q in natural) else ""), name, None, cc, round(lat, 4), round(lon, 4), 1])
    return extra + natural


def core(name):
    """The place in a port's name: 'Port of Izmir', 'İzmir Limanı' -> 'IZMIR'"""
    s = unicodedata.normalize("NFKD", name.replace("ı", "i")).encode("ascii", "ignore").decode().upper()
    return " ".join(re.sub(r"\b(PORT|OF|THE|LIMANI|LIMAN|HARBOU?R|SEAPORT)\b|[^A-Z0-9 ]", " ", s).split())


def main():
    with ThreadPoolExecutor(6) as pool:
        earth = [pool.submit(natural_earth, f) for f in ("ne_10m_ports.geojson", "ne_50m_admin_0_countries.geojson")]
        kinds, index, foreign, no = pool.map(ask, QUERIES.values())
        features, countries = (e.result() for e in earth)
    listed = {r["i"] for r in index}
    no = {r["i"] for r in no} - listed
    ports = {}
    for r in kinds + index:
        m = re.fullmatch(r"Point\((-?[\d.]+) (-?[\d.]+)\)", r["c"])
        name = r.get("tr") or r.get("en")
        if not m or not name or r["i"] in no:
            continue
        main_port = r["i"] in listed or "loc" in r
        p = ports.setdefault(r["i"], {"name": name, "en": r.get("en"), "cc": r.get("cc") or r.get("loc", "")[:2], "lon": float(m[1]), "lat": float(m[2]), "main": False, "kinds": set()})
        p["main"] |= main_port
        p["kinds"].add(r.get("t"))
    # an inland port only when it is an officially listed one
    ports = {i: p for i, p in ports.items() if p["main"] or not p["kinds"] <= INLAND}
    rows, seen = [], {}
    for i, p in sorted(ports.items(), key=lambda x: (not x[1]["main"], int(x[0][1:]))):
        key = core(p["en"] or p["name"])
        near = [q for q in seen.get(key, []) if math.hypot(q["lat"] - p["lat"], (q["lon"] - p["lon"]) * math.cos(math.radians(p["lat"]))) < .1]
        if key and near:                       # the same port entered twice
            continue
        seen.setdefault(key, []).append(p)
        other = p["en"] if p["en"] and p["en"] != p["name"] else None
        rows.append([i, p["name"], other, p["cc"], round(p["lat"], 4), round(p["lon"], 4), int(p["main"])])
    rows += EXTRA
    rows += more_ports(rows, foreign, no, features, countries)
    if len(rows) < 3000:
        raise SystemExit(f"only {len(rows)} ports: the old file is kept")
    OUT.write_text("[\n" + ",\n".join(json.dumps(r, ensure_ascii=False, separators=(",", ":")) for r in rows) + "\n]\n", encoding="utf-8")
    print(len(rows), "ports,", sum(r[6] for r in rows), "of them listed;", OUT.stat().st_size, "bytes")


if __name__ == "__main__":
    main()
