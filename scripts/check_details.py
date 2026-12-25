"""Offline integrity checks for Tripkeep's two OpenStreetMap exports. Standard library only."""
from collections import Counter
from pathlib import Path
from urllib.parse import urlsplit
import gzip
import json
import re

ROOT = Path(__file__).resolve().parents[1] / "src/data"
WEB = {"website", "menu", "booking"}
FIELDS = WEB | {
    "osm", "hours", "phone", "brand", "wheelchair", "wikipedia", "wikidata", "postcode",
    "fee", "cuisine", "vegan", "vegetarian", "delivery", "outdoor", "takeaway", "internet",
}


def require(valid, error):
    if not valid:
        raise ValueError(error)


def check():
    with gzip.open(ROOT / "melbourne-pois.bin", "rt", encoding="utf8") as source:
        catalogue = json.load(source)
    with gzip.open(ROOT / "melbourne-details.bin", "rt", encoding="utf8") as source:
        exported = json.load(source)
    require(exported["version"] == 1, "Unknown details format")
    records = exported["rows"]
    require(len(records) == len(catalogue) > 15000, "Catalogue length mismatch")
    counts = Counter()
    origins = set()
    for row in catalogue:
        name, lat, lon, kind = row[:4]
        key = f"{kind}|{lat:.5f}|{lon:.5f}|{name}"
        record = records.pop(key)
        require(set(record) <= FIELDS, f"Unexpected field for {key}")
        osm_id = record["osm"]
        require(re.fullmatch(r"(?:node|way|relation)/[1-9][0-9]*", osm_id), f"Invalid ID for {key}")
        require(osm_id not in origins, f"Duplicate source {osm_id}")
        origins.add(osm_id)
        for field, value in record.items():
            require(isinstance(value, str) and 0 < len(value) <= 512 and value.isprintable(),
                    f"Invalid {field} in {osm_id}")
            if field in WEB:
                parsed = urlsplit(value)
                require(parsed.scheme in {"https", "http"} and parsed.hostname
                        and parsed.hostname == parsed.netloc.lower() and "." in parsed.hostname
                        and not re.search(r'[\s\\<>"\x60]', value), f"Invalid {field} URL in {osm_id}")
            if field == "phone":
                require(re.fullmatch(r"\+?[0-9(][0-9 ().-]{4,28}", value), f"Invalid phone in {osm_id}")
            if field == "postcode":
                require(re.fullmatch(r"[0-9]{4}", value), f"Invalid postcode in {osm_id}")
        counts.update(record.keys())
        counts["enriched"] += len(record) > 1
        counts["web_or_phone"] += "website" in record or "phone" in record
    require(not records, "Unmatched detail records")
    require(min(counts["website"], counts["hours"], counts["phone"]) > 1000, "Missing contacts or hours")
    print(f"Matched {len(catalogue):,} venues against distinct OSM features.")
    print(dict(sorted(counts.items())))


if __name__ == "__main__":
    check()
