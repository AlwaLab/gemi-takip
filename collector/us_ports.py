"""Bulk carriers seen at US ports, from the US Army Corps of Engineers.

The yearly "Vessel Entrances and Clearances" files (US government public domain data,
https://ndclibrary.sec.usace.army.mil) give the IMO number, name and ship type of every
ship in US foreign trade. They add ships that never called at an EU port. Run by hand,
after adding the new year's document id to FILES:
    python -m collector.us_ports                        downloads both sources (about 150 MB)
    python -m collector.us_ports US_FOLDER EMSA_FOLDER  reads files already downloaded
Needs openpyxl.

Writes docs/data/usa.json, rows [imo, name, last year seen]. A ship the EU reports know
is left out, whatever its type there: that list is newer and more careful about types.
"""
import json
import re
import sys
import urllib.parse
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import openpyxl

from collector import emsa

API = "https://ndclibrary.sec.usace.army.mil/api"
FILES = {
    2018: "308b13dd-9a48-40b7-ae64-989a7f04bd10", 2019: "6da5bbee-65bf-41f8-a14a-f014e2be6e4a",
    2020: "2559f326-fe07-4ee4-f511-9f3440b06d90", 2021: "cbdb7b72-9459-4627-d01f-58ed7c54282b",
    2022: "bc1a09db-0d03-43f5-be18-cba194075d9f", 2023: "5c8077e4-23a6-4cb2-e9a5-86272e6fd2ca",
}


def download(folder: Path) -> None:
    def one(item: tuple) -> None:
        year, doc = item
        name = urllib.parse.quote(json.loads(emsa.get(f"{API}/getdocdatapub/{doc}"))[0]["FILENAME"])
        (folder / f"{year}.xlsx").write_bytes(
            emsa.get(f"{API}/download?id={doc}&filename={name}&token=&preview=true"))
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(one, FILES.items()))


def valid(imo: str) -> bool:
    """Seven digits, the last one a check digit."""
    return bool(re.fullmatch(r"\d{7}", imo)) and sum(int(d) * w for d, w in zip(imo, range(7, 1, -1))) % 10 == int(imo[6])


def read(path: Path) -> tuple[int, dict]:
    """{imo: (name, ICST type code)} of one yearly file, inbound and outbound."""
    ships = {}
    for ws in openpyxl.load_workbook(path, read_only=True).worksheets:
        ws.reset_dimensions()
        head = None
        for row in ws.iter_rows(values_only=True):
            if head is None:
                if "VESSNAME" in row:
                    head = [next(i for i, c in enumerate(row) if c in names)
                            for names in (("IMO", "IMO_UPD"), ("VESSNAME",), ("ICST",))]
                continue
            imo, name, kind = (str(row[i] or "").strip() if i < len(row) else "" for i in head)
            if valid(imo) and name:
                ships[int(imo)] = (name.upper(), kind)
    return int(path.stem), ships


def main() -> None:
    us_folder, eu_folder = sys.argv[1:3] if len(sys.argv) > 2 else (None, None)
    known = emsa.collect(eu_folder, emsa.download, emsa.read)
    ships = emsa.collect(us_folder, download, read)
    # ICST 2xx: bulk, ore and bulk/oil carriers
    emsa.save(emsa.OUT.with_name("usa.json"), [[imo, name, year] for imo, (name, kind, year) in sorted(ships.items())
                                               if kind.startswith("2") and imo not in known], 300)


if __name__ == "__main__":
    main()
