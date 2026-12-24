"""Build the public suggestion list from two CC BY 4.0 downloads.
See THIRD_PARTY.md for the source URLs, licences and scope.
Run python -B scripts/build_places.py AU.zip public_transport_stops.geojson
"""
import json
import re
import sys
import zipfile
from collections import Counter
from pathlib import Path

target = Path(__file__).resolve().parents[1] / "src/data/melbourne-places.json"
rows = {}
# Use the same bounds as the online search. A stop location is a suggested
# endpoint only. Never treat it as a stop ID or a particular boarding bay.
def add(kind, name, lat, lon, postcode=""):
    if not (-38.7 <= lat <= -37.2 and 144 <= lon <= 146.2):
        return
    name = " ".join(name.split())
    if not name:
        return
    row = [name, round(lat, 5), round(lon, 5), kind]
    if postcode:
        row.append(postcode)
    rows.setdefault(tuple(row), row)


with zipfile.ZipFile(sys.argv[1]) as z:
    for data in z.read("AU.txt").decode("utf8").splitlines():
        parts = data.split("\t")
        if (len(parts) != 12 or parts[4] != "VIC" or not parts[1].startswith("3")
                or int(parts[11] or 0) < 4):
            continue
        add("area", parts[2], float(parts[9]), float(parts[10]), parts[1])

modes = {
    "METRO TRAIN": "train", "REGIONAL TRAIN": "train",
    "METRO TRAM": "tram", "METRO BUS": "bus", "REGIONAL BUS": "bus",
    "REGIONAL COACH": "bus", "SKYBUS": "bus",
}
stops = json.loads(Path(sys.argv[2]).read_bytes())["features"]
stations = set()
for feature in stops:
    data = feature["properties"]
    mode = modes.get(data["MODE"])
    if not mode or not str(data["STOP_ID"]).isnumeric():
        continue  # Omit station infrastructure such as lifts and escalators.
    lon, lat = feature["geometry"]["coordinates"][:2]
    name = data["STOP_NAME"].strip()
    if mode == "train":
        if name in stations or not name.endswith(" Station"):
            continue
        stations.add(name)
    if mode == "tram":
        # Some entries end with an incomplete parenthetical suburb. Keep
        # the intersection and printed stop number without guessing the rest.
        name = re.sub(r'\s+\([^()]*\.\.\.(?=\s+#[\w-]+$)', '', name)
        name = re.sub(r'^([A-Za-z]?\d+[A-Za-z]?)\s*-\s*(.+)$', r'\2 #\1', name)
    add(mode, name, lat, lon)

counts = Counter(row[3] for row in rows.values())
assert counts["area"] > 400 and counts["train"] > 180 and counts["tram"] > 1200
assert sum(row[0] == "Docklands" and row[3] == "area" for row in rows.values()) == 1
output = json.dumps(list(rows.values()), ensure_ascii=False, separators=(",", ":")) + "\n"
assert len(output.encode()) < 2_900_000
target.write_bytes(output.encode())
print(dict(counts), "entries", len(rows), "bytes", target.stat().st_size)
