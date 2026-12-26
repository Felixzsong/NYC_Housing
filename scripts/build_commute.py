"""Estimate weekday-morning commute times from every NYC ZIP area to major job centers.

Inputs (downloaded if missing):
  data/raw/modzcta.geojson   ZIP-area boundaries, NYC Health
  data/raw/gtfs_subway.zip   MTA subway + Staten Island Railway schedule
Output:
  data/commute.json          minutes from each ZIP area to each job center

Model: sample points across each ZIP area, walk (or take a feeder bus) to nearby
stations, wait half a headway, ride at scheduled speed, transfer, walk to the job
center. The figure reported is the median over the sample points.
"""
import collections, csv, heapq, io, json, math, statistics, urllib.request, zipfile
from pathlib import Path

from shapely.geometry import Point, shape

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data/raw"
SOURCES = {
    "modzcta.geojson": "https://raw.githubusercontent.com/nychealth/coronavirus-data/master/Geography-resources/MODZCTA_2010_WGS1984.geo.json",
    "gtfs_subway.zip": "https://rrgtfsfeeds.s3.amazonaws.com/gtfs_subway.zip",
}

WALK = 80 / 1.25          # metres of straight-line distance per minute (4.8 km/h, 1.25 detour)
MAX_WALK_M = 1600         # beyond this, assume a feeder bus
BUS_WAIT, BUS_SPEED = 8, 170   # minutes; straight-line metres per minute (~10 km/h)
MAX_BUS_M = 8000
AM = (7 * 60, 10 * 60)    # trips departing a stop in this window define the service
FERRY_MIN = 25 + 7.5 + 4  # St George - Whitehall: sailing + mean wait at 15 min headway + boarding walk

DESTINATIONS = {
    "midtown": ("Midtown (Grand Central / Times Sq)", 40.7541, -73.9817),
    "fidi": ("Financial District", 40.7075, -74.0095),
    "hudson_yards": ("Hudson Yards / Penn Station", 40.7527, -73.9975),
    "union_sq": ("Union Square / Flatiron", 40.7382, -73.9900),
    "downtown_bk": ("Downtown Brooklyn", 40.6923, -73.9860),
    "lic": ("Long Island City", 40.7472, -73.9430),
    "washington_hts": ("Washington Heights medical campus", 40.8407, -73.9420),
    "morningside": ("Morningside Heights / Columbia", 40.8075, -73.9626),
    "south_bronx": ("The Hub, South Bronx", 40.8161, -73.9170),
    "flushing": ("Downtown Flushing", 40.7596, -73.8301),
}


def metres(lat1, lon1, lat2, lon2):
    x = math.radians(lon2 - lon1) * math.cos(math.radians((lat1 + lat2) / 2))
    return 6371000 * math.hypot(x, math.radians(lat2 - lat1))


def access_minutes(d):
    """Minutes to cover d metres on foot, or by feeder bus when far. None if too far."""
    if d <= MAX_WALK_M:
        return d / WALK
    return BUS_WAIT + d / BUS_SPEED if d <= MAX_BUS_M else None


def mins(t):
    h, m, s = t.split(":")
    return int(h) * 60 + int(m) + int(s) / 60


def table(z, name):
    return csv.DictReader(io.TextIOWrapper(z.open(name), "utf-8-sig"))


def build_graph(z):
    """Reverse graph: for each node, the nodes that can reach it and at what cost.

    Nodes are ("S", station) on the platform/mezzanine and ("R", route, dir, station)
    aboard a train. Boarding costs half the scheduled headway.
    """
    stops = list(table(z, "stops.txt"))
    parent = {s["stop_id"]: s["parent_station"] or s["stop_id"] for s in stops}
    stations = {s["stop_id"]: (s["stop_name"], float(s["stop_lat"]), float(s["stop_lon"]))
                for s in stops if s["location_type"] == "1"}
    trips = {t["trip_id"]: (t["route_id"].rstrip("X") if t["route_id"] in ("6X", "7X", "FX") else t["route_id"],
                            t["direction_id"])
             for t in table(z, "trips.txt") if t["service_id"] == "Weekday"}

    by_trip = collections.defaultdict(list)
    for r in table(z, "stop_times.txt"):
        if r["trip_id"] in trips:
            by_trip[r["trip_id"]].append((int(r["stop_sequence"]), parent[r["stop_id"]],
                                          mins(r["arrival_time"]), mins(r["departure_time"])))
    runs, departures = collections.defaultdict(list), collections.Counter()
    for tid, rows in by_trip.items():
        rows.sort()
        route = trips[tid]
        for a, b in zip(rows, rows[1:]):
            if AM[0] <= a[3] < AM[1]:
                runs[(route, a[1], b[1])].append(b[2] - a[3])
                departures[(route, a[1])] += 1

    rev = collections.defaultdict(list)
    window = AM[1] - AM[0]
    for (route, a, b), times in runs.items():
        rev[("R", route, b)].append((("R", route, a), statistics.median(times) + 0.4))  # + dwell
    for (route, s), n in departures.items():
        rev[("R", route, s)].append((("S", s), min(window / n / 2, 15)))
    for route, s in {(r, s) for r, a, b in runs for s in (a, b)}:
        rev[("S", s)].append((("R", route, s), 0.5))
    for t in table(z, "transfers.txt"):
        a, b = parent.get(t["from_stop_id"]), parent.get(t["to_stop_id"])
        if a and b and a != b:
            rev[("S", b)].append((("S", a), int(t["min_transfer_time"] or 180) / 60))
    for a, b in (("S31", "R27"), ("R27", "S31"), ("S31", "142"), ("142", "S31")):
        rev[("S", b)].append((("S", a), FERRY_MIN))
    trains = collections.Counter()
    for (route, s), n in departures.items():
        trains[s] += n
    return stations, rev, trains


def times_to(dest, stations, rev):
    best, heap = {}, []
    for sid, (_, lat, lon) in stations.items():
        d = metres(lat, lon, *dest)
        if d <= MAX_WALK_M:
            heapq.heappush(heap, (d / WALK + 1, ("S", sid)))
    while heap:
        c, node = heapq.heappop(heap)
        if node in best:
            continue
        best[node] = c
        for prev, w in rev[node]:
            if prev not in best:
                heapq.heappush(heap, (c + w, prev))
    return {n[1]: c for n, c in best.items() if n[0] == "S"}


def sample_points(geom, n=60):
    x0, y0, x1, y1 = geom.bounds
    step = math.sqrt(geom.area / n)
    pts, y = [], y0 + step / 2
    while y < y1:
        x = x0 + step / 2
        while x < x1:
            if geom.contains(Point(x, y)):
                pts.append((y, x))
            x += step
        y += step
    p = geom.representative_point()
    return pts or [(p.y, p.x)]


def main():
    RAW.mkdir(parents=True, exist_ok=True)
    for name, url in SOURCES.items():
        if not (RAW / name).exists():
            urllib.request.urlretrieve(url, RAW / name)

    zips = {f["properties"]["MODZCTA"]: shape(f["geometry"])
            for f in json.loads((RAW / "modzcta.geojson").read_text())["features"]
            if f["properties"]["MODZCTA"] != "99999"}
    z = zipfile.ZipFile(RAW / "gtfs_subway.zip")
    stations, rev, trains = build_graph(z)
    dest_times = {k: times_to(v[1:], stations, rev) for k, v in DESTINATIONS.items()}

    result = {}
    for code, geom in zips.items():
        pts = sample_points(geom)
        commute = collections.defaultdict(list)
        for lat, lon in pts:
            near = [(metres(lat, lon, s[1], s[2]), sid) for sid, s in stations.items() if trains[sid]]
            reach = [(access_minutes(d), sid) for d, sid in near if d <= MAX_BUS_M]
            for k, (_, dlat, dlon) in DESTINATIONS.items():
                options = [a + dest_times[k][sid] for a, sid in reach if sid in dest_times[k]]
                direct = access_minutes(metres(lat, lon, dlat, dlon))
                if direct is not None:
                    options.append(direct)
                if options:
                    commute[k].append(min(options))
        result[code] = [round(statistics.median(commute[k])) for k in DESTINATIONS]
    (ROOT / "data/commute.json").write_text(json.dumps(
        {"destinations": [v[0] for v in DESTINATIONS.values()], "zips": result}))

    print(f"{len(result)} ZIP areas, {len(stations)} stations")


if __name__ == "__main__":
    main()
