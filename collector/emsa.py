"""Bulk carrier names from the EU emission reports (EMSA THETIS-MRV).

The public yearly files list every ship over 5,000 GT that called at an EU port,
with its IMO number, name and type. Reuse is allowed with the source named
(https://www.emsa.europa.eu/disclaimer.html). Run by hand about once a year:
    python -m collector.emsa            downloads the files (about 45 MB)
    python -m collector.emsa FOLDER     reads files already downloaded
Needs openpyxl.

Writes docs/data/emsa.json, rows [imo, name, last year seen]: bulk and combination
carriers only, under the latest name. The files have no MMSI; the page finds it.
"""
import json
import re
import sys
import tempfile
import urllib.request
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from pathlib import Path

import openpyxl

API = "https://mrv.emsa.europa.eu/api/public-emission-report"
OUT = Path(__file__).resolve().parent.parent / "docs" / "data" / "emsa.json"
TYPES = {"Bulk carrier", "Combination carrier"}


def get(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": "gemi-takip/1.0 (ship name directory)"})
    with urllib.request.urlopen(req, timeout=120) as res:
        return res.read()


def download(folder: Path) -> None:
    files = json.loads(get(f"{API}/downloadable-files?page=1&limit=50"))["results"]

    def one(f: dict) -> None:
        year = int(f["reportingPeriod"])
        (folder / f"{year}.xlsx").write_bytes(
            get(f"{API}/reporting-period-document/binary/{year}/{int(f['version'])}"))
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(one, files))


def read(path: Path) -> tuple[int, dict]:
    """{imo: (name, type)} of one yearly file, all sheets."""
    ships = {}
    for ws in openpyxl.load_workbook(path, read_only=True).worksheets:
        ws.reset_dimensions()
        head = None
        for row in ws.iter_rows(max_col=10, values_only=True):
            if head is None:
                if "IMO Number" in row:
                    head = [row.index(c) for c in ("IMO Number", "Name", "Ship type")]
                continue
            imo, name, kind = (str(row[i] or "").strip() for i in head)
            if re.fullmatch(r"\d{7}", imo) and name:
                ships[int(imo)] = (name.upper(), kind)
    return int(path.stem), ships


def collect(folder: str | None, download, read) -> dict:
    """{imo: (name, type, last year)} of all yearly files; downloads them when no folder is given."""
    with tempfile.TemporaryDirectory() as tmp:
        if not folder:
            download(Path(tmp))
        latest = {}
        with ProcessPoolExecutor(4) as pool:
            for year, ships in pool.map(read, sorted(Path(folder or tmp).glob("20*.xlsx"))):   # later years win
                latest.update({imo: (*s, year) for imo, s in ships.items()})
    return latest


def save(path: Path, rows: list, least: int) -> None:
    if len(rows) < least:
        raise SystemExit(f"Beklenenden az kayıt geldi ({len(rows)}), {path.name} değiştirilmedi.")
    path.write_text("[\n" + ",\n".join(json.dumps(r, ensure_ascii=False, separators=(",", ":")) for r in rows) + "\n]\n",
                    encoding="utf-8")
    print(f"{len(rows)} gemi yazıldı: {path}")


def main() -> None:
    ships = collect(sys.argv[1] if len(sys.argv) > 1 else None, download, read)
    save(OUT, [[imo, name, year] for imo, (name, kind, year) in sorted(ships.items()) if kind in TYPES], 6000)


if __name__ == "__main__":
    main()
