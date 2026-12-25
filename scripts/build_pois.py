"""Build Tripkeep's OpenStreetMap place layer, kept separate from the stop data.

python -B scripts/build_pois.py victoria-latest.osm.pbf [--details-only]
The optional flag checks the existing place catalogue and writes only its details.
Requires osmium 4.4.0 and shapely 2.2.0. See THIRD_PARTY.md for ODbL notices.
"""
from collections import Counter
from pathlib import Path
from urllib.parse import unquote, urlsplit
import argparse
import re
import gzip
import json
import os
os.environ.setdefault("OSMIUM_POOL_THREADS", "1")
import osmium as osm
from shapely import Point, LineString, MultiLineString, STRtree, build_area, box

region = box(144, -38.7, 146.2, -37.2)
keys = ("amenity", "shop", "tourism", "natural", "leisure", "aeroway", "healthcare", "office", "craft", "historic")
shops = {
    "bakery": "bakery", "supermarket": "supermarket", "mall": "mall", "chemist": "pharmacy",
    "convenience": "convenience", "department_store": "department", "greengrocer": "grocery",
    "books": "books", "clothes": "fashion", "alcohol": "bottle", "hairdresser": "hair",
    "barber": "hair", "bicycle": "bike", "shoes": "fashion", "electronics": "electronics",
    "butcher": "grocery", "deli": "grocery", "seafood": "grocery", "grocery": "grocery",
}
amenities = {
    "fuel": "fuel", "charging_station": "charging", "cafe": "cafe", "restaurant": "restaurant",
    "fast_food": "fastfood", "bar": "bar", "pub": "bar", "ice_cream": "dessert", "food_court": "food",
    "pharmacy": "pharmacy", "bank": "bank", "post_office": "post", "library": "library",
    "hospital": "hospital", "clinic": "clinic", "dentist": "dentist", "doctors": "clinic",
    "veterinary": "vet", "school": "school", "university": "university", "college": "school",
    "marketplace": "market", "cinema": "cinema", "theatre": "theatre", "arts_centre": "gallery",
    "parking": "parking", "place_of_worship": "worship", "community_centre": "community",
}
tourism = {
    "museum": "museum", "attraction": "sight", "aquarium": "sight", "zoo": "zoo",
    "gallery": "gallery", "hotel": "hotel", "motel": "hotel", "hostel": "hotel", "theme_park": "sight",
    "viewpoint": "lookout", "camp_site": "camp", "caravan_site": "camp",
}
leisure = {
    "park": "park", "garden": "garden", "stadium": "stadium", "sports_centre": "sport",
    "fitness_centre": "gym", "swimming_pool": "pool", "beach_resort": "beach", "playground": "play",
    "recreation_ground": "sport", "golf_course": "golf",
}


def category(t):
    if t.get("access") in {"private", "no"} or t.get("disused") == "yes":
        return
    if t.get("natural") == "beach":
        return "beach"
    if t.get("aeroway") == "aerodrome" and t.get("iata"):
        return "airport"
    kind = (amenities.get(t.get("amenity")) or tourism.get(t.get("tourism"))
            or leisure.get(t.get("leisure")))
    if kind:
        return kind
    shop = t.get("shop")
    if shop and shop not in {"no", "vacant", "disused", "closed", "abandoned", "empty"}:
        return shops.get(shop, "shop")
    if t.get("healthcare") in {"clinic", "doctor", "physiotherapist", "centre"}:
        return "clinic"
    if t.get("office") and t["office"] not in {"no", "vacant"}:
        return "office"
    if t.get("craft") and t["craft"] not in {"no", "vacant"}:
        return "shop"
    if t.get("historic") in {"castle", "monument", "fort", "ruins"}:
        return "sight"


# Only project the known community-contributed tags. Never pass raw tags or
# unbounded descriptions to the UI, including names of private contacts.
WEB = {
    "website": ("website", "contact:website", "url"),
    "menu": ("website:menu", "menu:website", "menu:url", "contact:menu", "menu"),
    "booking": ("website:booking", "booking:website", "website:reservation",
                "reservation:website", "website:tickets", "tickets:website",
                "reservation:url", "booking:url", "booking", "reservation"),
}
FLAGS = {
    "wheelchair": ("wheelchair", {"yes", "no", "limited", "designated"}),
    "fee": ("fee", {"yes", "no", "donation"}),
    "takeaway": ("takeaway", {"yes", "no", "only"}),
    "delivery": ("delivery", {"yes", "no", "only"}),
    "outdoor": ("outdoor_seating", {"yes", "no", "only"}),
    "vegan": ("diet:vegan", {"yes", "no", "only", "limited"}),
    "vegetarian": ("diet:vegetarian", {"yes", "no", "only", "limited"}),
    "internet": ("internet_access", {"yes", "no", "wlan", "wired", "terminal"}),
}
HOST = re.compile(
    r"(?:(?!-)[a-z0-9-]{1,63}(?<!-)\.)+[a-z]{2,24}", re.ASCII | re.I
)
UNSAFE = re.compile(r'[\x00-\x1f\x7f<>\u200b-\u200f\u202a-\u202e\u2066-\u2069]')


def public_url(raw):
    """Keep an explicitly mapped web link. Never infer a site from the name."""
    # Select the first explicitly tagged site in semicolon-delimited URL lists.
    raw = re.split(r";\s*(?=https?://)", raw.strip(), maxsplit=1, flags=re.I)[0]
    if (not raw or len(raw) > 512 or UNSAFE.search(raw) or "\\" in raw
            or re.search(r'\s|["\x60]|%(?:0[aAdD]|00)', raw)):
        return
    try:
        parsed = urlsplit(raw)
    except ValueError:
        return
    if parsed.scheme not in {"https", "http"} or not HOST.fullmatch(parsed.netloc):
        return
    if re.search(r"https?://", parsed.path, re.I) and parsed.hostname != "web.archive.org":
        return
    if parsed.netloc.lower().endswith((".internal", ".local", ".localhost", ".test", ".example",
                                      ".invalid", ".lan", ".home", ".onion")):
        return
    # Drop marketing tags and reject URLs with session or credential parameters.
    query = []
    for param in parsed.query.split("&"):
        key = unquote(param.partition("=")[0]).lower()
        if any(word in key for word in ("token", "secret", "password", "session", "api_key", "apikey")):
            return
        if not key.startswith("utm_") and key not in {"gclid", "fbclid", "msclkid"}:
            query.append(param)
    return parsed._replace(query="&".join(query)).geturl()


def details(tags, osm_id):
    record = {"osm": osm_id}
    for field, choices in WEB.items():
        for key in choices:
            if key in tags and (url := public_url(tags[key])):
                record[field] = url
                break
    for field, (key, allowed) in FLAGS.items():
        if tags.get(key) in allowed:
            record[field] = tags[key]
    for key in ("phone", "contact:phone"):
        phone = tags.get(key, "").split(";")[0].strip()
        if (re.fullmatch(r"\+?[0-9(][\d ().-]{4,28}", phone, re.ASCII)
                and 6 <= len(re.sub("[^0-9]", "", phone)) <= 15):
            record["phone"] = phone
            break
    for field, key, limit in (("brand", "brand", 90), ("hours", "opening_hours", 340),
                              ("cuisine", "cuisine", 120)):
        value = " ".join(tags.get(key, "").split())
        if (value and len(value) <= limit and not UNSAFE.search(value)
                and value.casefold() not in {"yes", "no", "unknown", "other", "none"}):
            record[field] = value
    for field, key, pattern in (("postcode", "addr:postcode", r"[0-9]{4}"),
                                ("wikidata", "wikidata", r"Q[1-9][0-9]{0,13}"),
                                ("wikipedia", "wikipedia", r"[a-z]{2,3}:[^#?]{1,180}")):
        value = tags.get(key, "").strip()
        if re.fullmatch(pattern, value) and not UNSAFE.search(value):
            record[field] = value
    return record


def detail_key(row):
    name, lat, lon, kind = row[:4]
    return f"{kind}|{lat:.5f}|{lon:.5f}|{name}"


def write_details(records, path):
    data = json.dumps({"version": 1, "rows": records}, separators=(",", ":"),
                      ensure_ascii=False).encode("utf8")
    path.write_bytes(gzip.compress(data, compresslevel=8, mtime=0))
    print("Details", Counter(k for item in records.values() for k in item))
    print("Plain", len(data), "packed", path.stat().st_size)


def feature(t, osm_id):
    kind = category(t)
    if not kind:
        return
    name = t.get("name:en") or t.get("name") or t.get("brand")
    if not name and kind in {"fuel", "charging"}:
        name = t.get("operator")
    if not name:
        return
    name = " ".join(name.split())[:110]
    if not name or name.casefold() in {"unknown", "unnamed", "vacant"}:
        return
    address = " ".join(t[k] for k in ("addr:housenumber", "addr:street") if t.get(k)) if t.get("addr:street") else ""
    area = t.get("addr:suburb", "")
    # Documented public prominence signals only. No impressions or footfall.
    relevance = 2 if t.get("wikipedia") else 1 if t.get("wikidata") else 0
    alias = t.get("cuisine") or (t.get("shop", "") if kind == "shop" else "") or t.get("iata") or t.get("alt_name", "")
    alias = alias.replace("_", " ").replace(";", " ")[:60]
    if alias in {"yes", "no", "unknown", "other", kind} or alias.lower() in name.lower():
        alias = ""
    return name, kind, area, address[:90], relevance, alias, details(t, osm_id)


def extract(filename):
    # Filtered passes keep memory proportional to matching places, not all
    # the roads, addresses and buildings in Victoria.
    wanted_ways, boundaries, relations = set(), [], []
    for rel in osm.FileProcessor(filename, osm.osm.RELATION).with_filter(osm.filter.KeyFilter(*keys, "admin_level")):
        t = dict(rel.tags)
        suburb = t.get("admin_level") == "9" and t.get("boundary") == "administrative" and t.get("name")
        meta = feature(t, f"relation/{rel.id}")
        if not suburb and (not meta or t.get("type") not in {"multipolygon", "boundary"}):
            continue
        ids = [m.ref for m in rel.members if m.type == 'w' and m.role in {"", "outer", "inner"}]
        if ids:
            wanted_ways.update(ids)
            (boundaries if suburb else relations).append((ids, suburb or meta))
    paths, sites, wanted_nodes = {}, [], set()
    for way in osm.FileProcessor(filename, osm.osm.WAY).with_filter(osm.filter.KeyFilter(*keys)):
        meta = feature(dict(way.tags), f"way/{way.id}")
        if not meta:
            continue
        ids = [n.ref for n in way.nodes]
        if len(ids) > 2:
            paths[way.id] = ids
            sites.append((way.id, meta))
            wanted_nodes.update(ids)
    for way in osm.FileProcessor(filename, osm.osm.WAY).with_filter(osm.filter.IdFilter(list(wanted_ways))):
        ids = [n.ref for n in way.nodes]
        if len(ids) >= 2:
            paths[way.id] = ids
            wanted_nodes.update(ids)
    del wanted_ways
    print("Areas", len(boundaries), "venues", len(sites), "references", len(wanted_nodes), flush=True)
    locations = {}
    selected = osm.filter.IdFilter(list(wanted_nodes))
    del wanted_nodes
    for node in osm.FileProcessor(filename, osm.osm.NODE).with_filter(selected):
        if node.location.valid():
            locations[node.id] = (node.location.lon, node.location.lat)
    del selected

    def outline(ids):
        try:
            lines = [[locations[idx] for idx in paths[way]] for way in ids]
        except KeyError:
            return
        if not lines or (len(lines) == 1 and not region.intersects(LineString(lines[0]).envelope)):
            return
        area = build_area(MultiLineString(lines))
        if not area.is_empty and area.intersects(region):
            return area

    shapes, labels = [], []
    for ids, name in boundaries:
        shape = outline(ids)
        if shape is not None:
            shapes.append(shape)
            labels.append(name)
    tree = STRtree(shapes)
    rows = {}

    def add(p, meta):
        if not region.covers(p):
            return
        name, kind, area, address, rank, alias, record = meta
        if not area:
            found = tree.query(p, predicate="within")
            if len(found):
                area = labels[min(found)]
        # Some suburb boundaries stop at the high-water mark. Use the
        # adjoining suburb only if its name also matches the beach name.
        if not area and kind == "beach":
            for idx in tree.query(p, predicate="dwithin", distance=0.003):
                if name.casefold().startswith(labels[idx].casefold() + " "):
                    area = labels[idx]
                    break
        lat, lon = round(p.y, 5), round(p.x, 5)
        row = [name, lat, lon, kind, area, address, rank, alias, record]
        # Collapse duplicate node/area tags on the same premises, not branches.
        key = (kind, name.casefold(), area, round(lat, 4), round(lon, 4))
        if key not in rows or (rank, len(address)) > (rows[key][6], len(rows[key][5])):
            rows[key] = row

    for ids, meta in relations:
        shape = outline(ids)
        if shape is not None:
            add(shape.representative_point(), meta)
    for way, meta in sites:
        shape = outline([way])
        if shape is not None:
            add(shape.representative_point(), meta)
    del locations, paths
    for node in osm.FileProcessor(filename, osm.osm.NODE).with_filter(osm.filter.KeyFilter(*keys)):
        if node.location.valid():
            meta = feature(dict(node.tags), f"node/{node.id}")
            if meta:
                add(Point(node.location.lon, node.location.lat), meta)
    # A mapped marketplace can contain separate halls tagged with the
    # market's exact same name. Prefer the best documented site in that suburb.
    public_sites = {}
    rest = []
    for row in rows.values():
        if row[3] in {"market", "mall", "sight", "museum", "stadium", "zoo"} and row[4]:
            site = (row[0].casefold(), row[3], row[4])
            if site not in public_sites or (row[6], len(row[5])) > (public_sites[site][6], len(public_sites[site][5])):
                public_sites[site] = row
        else:
            rest.append(row)
    return sorted([*rest, *public_sites.values()], key=lambda r: (r[1], r[2], r[0]))


def write(rows, target):
    counts = Counter(r[3] for r in rows)
    print(len(rows), "places,", len(set(r[4] for r in rows if r[4])), "suburbs", counts)
    print([r[0] for r in rows if r[3] == "beach" and 144.85 < r[2] < 145.08 and r[1] > -38.0])
    assert len(rows) > 15000 and counts["fuel"] > 200 and counts["beach"] >= 20
    data = json.dumps(rows, separators=(",", ":"), ensure_ascii=False).encode("utf8")
    target.write_bytes(gzip.compress(data, compresslevel=8, mtime=0))
    print("Plain", len(data), "packed", target.stat().st_size)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", help="Path to the Victoria OSM PBF")
    parser.add_argument("--details-only", action="store_true", help="Keep the existing search catalogue")
    args = parser.parse_args()
    directory = Path(__file__).resolve().parents[1] / "src/data"
    catalogue = directory / "melbourne-pois.bin"
    rows = extract(args.source)
    records = {}
    for row in rows:
        key = detail_key(row)
        if key in records:
            raise ValueError(f"Ambiguous place key: {key}")
        records[key] = row.pop()
        while len(row) > 4 and not row[-1]:
            row.pop()
    if args.details_only:
        if json.loads(gzip.decompress(catalogue.read_bytes())) != rows:
            raise ValueError("PBF and existing search catalogue differ. Use the matching extract.")
    else:
        write(rows, catalogue)
    write_details(records, directory / "melbourne-details.bin")
