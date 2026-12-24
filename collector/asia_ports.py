"""Bulk carriers seen at the ports of Taiwan and Hong Kong.

Taiwan: monthly port calls of the Maritime and Port Bureau with IMO number, MMSI, name
and ship type (https://data.gov.tw/dataset/99641, Open Government Data License 1.0).
Hong Kong: the Marine Department's list of ships in port with IMO number, name and type;
one list a week from the archive of data.gov.hk (free reuse with the source named).
Run by hand, needs openpyxl:
    python -m collector.asia_ports                                  downloads all (about 200 MB)
    python -m collector.asia_ports TAIWAN HONGKONG EMSA             reads downloaded folders

Writes docs/data/asia.json, rows [imo, name, last year seen, mmsi or null]: ships that are
bulk carriers in the EU reports, or bulk carriers here and unknown there.
"""
import csv
import datetime
import io
import json
import re
import sys
import tempfile
import urllib.parse
import zipfile
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from html import unescape
from pathlib import Path
from xml.etree import ElementTree

import openpyxl

from collector import emsa
from collector.us_ports import valid

TAIWAN = "https://data.gov.tw/api/v2/rest/dataset/99641"
HONGKONG = "https://www.mardep.gov.hk/e_files/en/opendata/RP06005i.XML"
ARCHIVE = "https://api.data.gov.hk/v1/historical-archive/get-file?"
WEEKS = 104
MMSI_SINCE = 2025   # older numbers too often belong to another ship by now
ODS = "{urn:oasis:names:tc:opendocument:xmlns:table:1.0}"
TW_BULK = {"散裝船", "水泥專用船", "煤礦專用船", "木屑船", "礦砂船"}   # bulk, cement, coal, woodchip, ore


def download_taiwan(folder: Path) -> None:
    def one(item: dict) -> None:
        year, month = map(int, re.match(r"(\d+)年(\d+)月", item["resourceDescription"]).groups())
        (folder / f"{year + 1911}-{month:02d}.csv").write_bytes(emsa.get(item["resourceDownloadUrl"]))
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(one, json.loads(emsa.get(TAIWAN))["result"]["distribution"]))


def download_hongkong(folder: Path) -> None:
    def one(week: int) -> None:
        day = datetime.date.today() - datetime.timedelta(days=2 + 7 * week)
        query = urllib.parse.urlencode({"url": HONGKONG, "time": f"{day:%Y%m%d}-1200"})
        (folder / f"port-{day}.xml").write_bytes(emsa.get(ARCHIVE + query))
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(one, range(WEEKS)))


def table(path: Path):
    """Rows of one monthly file. All are named .csv, but many are really ODS or XLSX, and one CSV is UTF-8."""
    data = path.read_bytes()
    if data[:2] != b"PK":
        try:
            text = data.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = data.decode("cp950", "replace")
        yield from csv.reader(io.StringIO(text, newline=""))
        return
    with zipfile.ZipFile(path) as book:
        if "content.xml" not in book.namelist():
            for sheet in openpyxl.load_workbook(io.BytesIO(data), read_only=True).worksheets:
                yield from ([str(c if c is not None else "") for c in row] for row in sheet.iter_rows(values_only=True))
            return
        with book.open("content.xml") as xml:
            for _, row in ElementTree.iterparse(xml):
                if row.tag != ODS + "table-row":
                    continue
                cells = []
                for cell in row:
                    if cell.tag in (ODS + "table-cell", ODS + "covered-table-cell"):
                        repeat = min(int(cell.get(ODS + "number-columns-repeated", 1)), 50)
                        cells += ["".join(cell.itertext())] * repeat
                yield cells
                row.clear()


def read_month(path: Path) -> tuple[list, int]:
    """[(year, imo, name, bulk, mmsi)] and the number of data rows of one file."""
    found, head, count = [], None, 0
    for row in table(path):
        row = [c.strip() for c in row]
        if "IMO號" in row:
            head = [row.index(c) for c in ("IMO號", "MMSI號", "英文名稱", "船種")]
        elif head and any(row):
            count += 1
            imo, mmsi, name, kind = (row[i] if i < len(row) else "" for i in head)
            found.append((int(path.name[:4]), imo, name, kind in TW_BULK, mmsi))
    return found, count


def read_taiwan(folder: Path):
    paths = sorted(folder.glob("20*.csv"))
    with ProcessPoolExecutor(4) as pool:
        for path, (found, count) in zip(paths, pool.map(read_month, paths)):
            if not count:
                print(f"Okunamadı: {path.name}")
            yield from found


def read_hongkong(folder: Path):
    for path in sorted(folder.glob("port-*.xml")):
        for block in re.findall(r"<G_SQL1>(.*?)</G_SQL1>", path.read_text("utf-8", "replace"), re.S):
            row = {k: unescape(v).strip() for k, v in re.findall(r"<(\w+)>([^<]*)<", block)}
            yield int(path.name[5:9]), row.get("IMO_NO", ""), row.get("VESSEL_NAME", ""), row.get("SHIP_TYPE", "").startswith("BULK"), ""


def main() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        if len(sys.argv) > 3:
            taiwan, hongkong = Path(sys.argv[1]), Path(sys.argv[2])
        else:
            taiwan, hongkong = Path(tmp, "tw"), Path(tmp, "hk")
            taiwan.mkdir(), hongkong.mkdir()
            download_taiwan(taiwan), download_hongkong(hongkong)
        ships = {}
        for rows in (read_hongkong(hongkong), read_taiwan(taiwan)):
            for year, imo, name, bulk, mmsi in rows:
                if not valid(imo) or not name:
                    continue
                old = ships.get(int(imo), (0, "", False, None))
                mmsi = mmsi if re.fullmatch(r"[2-7]\d{8}", mmsi) else old[3]
                ships[int(imo)] = (year, name.upper(), bulk, mmsi) if year >= old[0] else (*old[:3], mmsi)
    eu = emsa.collect(sys.argv[3] if len(sys.argv) > 3 else None, emsa.download, emsa.read)
    # An MMSI changes with the flag and can pass to another ship: the other lists and the latest call decide
    owner = {str(r[0]): r[3] for f in ("wikidata.json", "directory.json")
             for r in json.loads(emsa.OUT.with_name(f).read_text(encoding="utf-8")) if r[3]}
    last = {}
    for imo, (year, _, _, mmsi) in sorted(ships.items(), key=lambda s: s[1][0]):
        last[mmsi] = imo
    for imo, (year, name, bulk, mmsi) in ships.items():
        if mmsi and (year < MMSI_SINCE or owner.get(mmsi, imo) != imo or last[mmsi] != imo):
            ships[imo] = (year, name, bulk, None)
    emsa.save(emsa.OUT.with_name("asia.json"), [
        [imo, name, year, mmsi] for imo, (year, name, bulk, mmsi) in sorted(ships.items())
        if (eu[imo][1] in emsa.TYPES if imo in eu else bulk)], 1500)


if __name__ == "__main__":
    main()
