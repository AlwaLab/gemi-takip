"""Extra ship names for the search box, from Wikidata (CC0).

Adds ships our AIS source has not heard yet, so they can at least be found by
name and put on the watch list. Run by hand now and then:
    python -m collector.wikidata

Writes docs/data/wikidata.json, rows [mmsi, name, null, imo, null]. The page
drops a row once the same MMSI or IMO shows up in directory.json.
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


def main() -> None:
    req = urllib.request.Request(
        "https://query.wikidata.org/sparql?" + urllib.parse.urlencode({"query": QUERY}),
        headers={"Accept": "text/csv", "User-Agent": "gemi-takip/1.0 (ship name directory)"})
    with urllib.request.urlopen(req, timeout=120) as res:
        text = res.read().decode("utf-8")
    ships = {}
    for row in csv.DictReader(io.StringIO(text)):
        mmsi, name = row["mmsi"].strip(), row["label"].strip().upper()
        if re.fullmatch(r"[2-7]\d{8}", mmsi) and name:
            imo = int(row["imo"]) if re.fullmatch(r"\d{7}", row["imo"].strip()) else None
            ships[mmsi] = [mmsi, name, None, imo, None]
    if len(ships) < 10000:
        raise SystemExit(f"Beklenenden az kayıt geldi ({len(ships)}), dosya değiştirilmedi.")
    lines = [json.dumps(ships[m], ensure_ascii=False, separators=(",", ":")) for m in sorted(ships)]
    OUT.write_text("[\n" + ",\n".join(lines) + "\n]\n", encoding="utf-8")
    print(f"{len(ships)} gemi yazıldı: {OUT}")


if __name__ == "__main__":
    main()
