"""Extra ship names for the search box, from Wikidata (CC0).

Adds ships our AIS source has not heard yet, so they can at least be found by
name and put on the watch list. Run by hand now and then:
    python -m collector.wikidata

Writes docs/data/wikidata.json, rows [mmsi, name, null, imo, null]. The page
drops a row once the same MMSI or IMO shows up in directory.json.

Also writes docs/data/bulk.json, rows [mmsi, imo]: ships Wikidata lists as bulk
carriers. AIS has no such type, it only says "cargo".
"""
import csv
import io
import json
import re
import urllib.parse
import urllib.request
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "docs" / "data" / "wikidata.json"
QUERY = """SELECT ?mmsi ?imo ?label WHERE {
  ?s wdt:P587 ?mmsi . OPTIONAL { ?s wdt:P458 ?imo }
  ?s rdfs:label ?label . FILTER(LANG(?label) = "en") }"""
# Bulk, cement, ore-bulk-oil and very large ore carriers, lake freighters, self-dischargers.
# Named one by one: Wikidata counts tankers as a subclass of bulk carrier.
BULK_QUERY = """SELECT DISTINCT ?mmsi ?imo WHERE {
  VALUES ?c { wd:Q15276 wd:Q189323 wd:Q15272 wd:Q1369464 wd:Q1165999 wd:Q7448069 }
  ?s wdt:P31 ?c ; wdt:P587 ?mmsi . OPTIONAL { ?s wdt:P458 ?imo } }"""


def ask(query: str) -> list[dict]:
    req = urllib.request.Request(
        "https://query.wikidata.org/sparql?" + urllib.parse.urlencode({"query": query}),
        headers={"Accept": "text/csv", "User-Agent": "gemi-takip/1.0 (ship name directory)"})
    with urllib.request.urlopen(req, timeout=120) as res:
        rows = list(csv.DictReader(io.StringIO(res.read().decode("utf-8"))))
    for row in rows:
        row["mmsi"] = row["mmsi"].strip()
        row["imo"] = int(row["imo"]) if re.fullmatch(r"\d{7}", row["imo"].strip()) else None
    return [row for row in rows if re.fullmatch(r"[2-7]\d{8}", row["mmsi"])]


def save(path: Path, ships: dict, least: int) -> None:
    if len(ships) < least:
        raise SystemExit(f"Beklenenden az kayıt geldi ({len(ships)}), {path.name} değiştirilmedi.")
    lines = [json.dumps(ships[m], ensure_ascii=False, separators=(",", ":")) for m in sorted(ships)]
    path.write_text("[\n" + ",\n".join(lines) + "\n]\n", encoding="utf-8")
    print(f"{len(ships)} gemi yazıldı: {path}")


def main() -> None:
    save(OUT, {r["mmsi"]: [r["mmsi"], r["label"].strip().upper(), None, r["imo"], None]
               for r in ask(QUERY) if r["label"].strip()}, 10000)
    save(OUT.with_name("bulk.json"), {r["mmsi"]: [r["mmsi"], r["imo"]] for r in ask(BULK_QUERY)}, 3000)


if __name__ == "__main__":
    main()
