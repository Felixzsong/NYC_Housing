"""Summarise the project's datasets into the small files the web page loads.

Reads  data/raw/311.csv, mta_subway_boro.csv, parks_inspections.csv, parks_sites.csv,
       modzcta.geojson (NYC Health ZIP outlines, dissolved into borough shapes)
       data/housing_summary.csv (violation counts), data/311_by_zip.csv (calls by ZIP, year and type), data/zip_areas.csv (NYC Health names, population),
       data/commute.json (from build_commute.py), data/rent_by_zip.csv (Zillow ZORI, November),
       data/crime_by_zip.csv (from build_crime.py)
Writes docs/data/site.json, boroughs.geojson, zips.geojson
"""
import json
from pathlib import Path

import pandas as pd
import shapely
from shapely.geometry import mapping, shape
from shapely.geometry.polygon import orient
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parent.parent
RAW, OUT = ROOT / "data/raw", ROOT / "docs/data"
BOROUGHS = ["Bronx", "Brooklyn", "Manhattan", "Queens", "Staten Island"]
# 2020 Census. Used only to turn borough totals into per-resident rates.
POPULATION = {"Bronx": 1472654, "Brooklyn": 2736074, "Manhattan": 1694251,
              "Queens": 2405464, "Staten Island": 495747}
YEARS = [2025, 2026]


def boroughs_geojson(areas):
    groups = {b: [] for b in BOROUGHS}
    for f in json.loads((RAW / "modzcta.geojson").read_text())["features"]:
        z = f["properties"]["MODZCTA"]
        if z != "99999":
            groups[areas.borough[z]].append(shape(f["geometry"]).buffer(0.00015))
    feats = []
    for b, gs in groups.items():
        g = unary_union(gs).buffer(-0.00015).simplify(0.0002)
        parts = [p for p in getattr(g, "geoms", [g]) if p.area > 1e-6]
        # Large parks have no ZIP, so they show up as holes: fill them. d3 wants clockwise exteriors.
        parts = [shapely.Polygon(p.exterior) for p in parts]
        g = shapely.set_precision(shapely.MultiPolygon([orient(p, -1) for p in parts]), 0.00001)
        g = shapely.MultiPolygon([orient(p, -1) for p in getattr(g, "geoms", [g])])
        feats.append({"type": "Feature", "properties": {"name": b}, "geometry": mapping(g)})
    return {"type": "FeatureCollection", "features": feats}


def calls():
    d = pd.read_csv(RAW / "311.csv")
    d["borough"] = d.borough.str.title()
    d["year"], d["m"] = d.month.str[:4].astype(int), d.month.str[5:7].astype(int)
    types = d.groupby(["borough", "complaint_type", "year"]).n.sum().unstack(fill_value=0)
    # The team's report found a likely relabelling of water complaints in mid-2026.
    k = d[d.complaint_type != "Water Maintenance"]
    out = {}
    for b in BOROUGHS:
        x = k[k.borough == b]
        out[b] = {
            "total": [int(x[x.year == y].n.sum()) for y in YEARS],
            "monthly": [[int(v) for v in x[x.year == y].groupby("m").n.sum().reindex(range(1, 12), fill_value=0)] for y in YEARS],
            "types": {t: [int(r[y]) for y in YEARS] for t, r in types.loc[b].iterrows()},
        }
    return out


def calls_by_zip():
    """Calls per ZIP area. A year that is not in the file stays None, never zero."""
    d = pd.read_csv(ROOT / "data/311_by_zip.csv", dtype={"zip": str})
    d["area"] = d.zip.map(zip_area_lookup())
    print("311 by ZIP covers", sorted(d.year.unique().tolist()), "| calls with no usable ZIP:", int(d[d.area.isna()].n.sum()), "of", int(d.n.sum()))
    d = d[d.type != "Water Maintenance"]
    have = set(d.year)
    out = {}
    for z, g in d.groupby("area"):
        t = g.groupby(["type", "year"]).n.sum()
        out[z] = {"total": [int(g[g.year == y].n.sum()) if y in have else None for y in YEARS],
                  "types": {k: [int(t.get((k, y), 0)) if y in have else None for y in YEARS] for k in sorted(set(g.type))}}
    return out


def subway():
    d = pd.read_csv(RAW / "mta_subway_boro.csv")
    d["year"], d["m"] = d.date.str[:4].astype(int), d.date.str[5:7].astype(int)
    return {b: {
        "daily": [round(x[x.year == y].ridership.mean()) for y in YEARS],
        "monthly": [[round(v) for v in x[x.year == y].groupby("m").ridership.mean()] for y in YEARS],
    } for b, x in d.groupby("borough")}


def parks():
    i = pd.read_csv(RAW / "parks_inspections.csv", dtype=str)
    i = i[i.InspectionType == "PIP"].copy()
    i["date"] = pd.to_datetime(i.Date, format="%Y %b %d %I:%M:%S %p", errors="coerce")
    i["year"], i["m"] = i.date.dt.year, i.date.dt.month
    i = i[i.year.isin(YEARS) & i.m.between(1, 9)]
    print("PIP inspections Jan-Sep", i.groupby("year").size().to_dict())
    i["cond"] = i["Overall Condition"].str.strip().str.upper()
    i = i[i.cond.isin(["A", "U"])]
    i["ok"] = i.cond == "A"
    print("citywide acceptable", i.groupby("year").ok.mean().round(4).to_dict())
    s = pd.read_csv(RAW / "parks_sites.csv", dtype=str)
    print("duplicate site ids", s["Prop ID"].duplicated().sum())
    s = s.drop_duplicates("Prop ID")
    s["borough"] = s.Boro.str.strip().str.upper().map({"B": "Brooklyn", "X": "Bronx", "M": "Manhattan", "Q": "Queens", "R": "Staten Island"})
    j = i.merge(s, on="Prop ID", how="left")
    print("inspections without a mapped borough", int(j.borough.isna().sum()), "of", len(j))
    j = j[j.borough.notna()]
    boro = {}
    for b in BOROUGHS:
        x = j[j.borough == b]
        boro[b] = {"share": [round(x[x.year == y].ok.mean(), 4) for y in YEARS],
                   "n": [int((x.year == y).sum()) for y in YEARS],
                   "monthly": [[None if pd.isna(v) else round(v, 4) for v in x[x.year == y].groupby("m").ok.mean().reindex(range(1, 10))] for y in YEARS]}
    sites, area_of = [], zip_area_lookup()
    for pid, x in j.groupby("Prop ID"):
        r = x.iloc[0]
        p = shapely.from_wkt(r.Multipolygon).representative_point()
        name = next((v for v in (r["Site Name"], r["Prop Name"], r["Site Location"], pid) if isinstance(v, str)), pid)
        # [name, borough index, lon, lat, acceptable 2025, rated 2025, acceptable 2026, rated 2026, ZIP area or ""]
        row = [name.strip(), BOROUGHS.index(r.borough), round(p.x, 5), round(p.y, 5)]
        for y in YEARS:
            row += [int(x[x.year == y].ok.sum()), int((x.year == y).sum())]
        row.append(area_of.get(str(r.ZipCode)[:5], ""))   # a few large parks list several ZIPs: use the first
        sites.append(row)
    return boro, sites


def zip_area_lookup():
    """NYC Health groups some small ZIP codes into one area; its label lists the members."""
    return {m.strip(): f["properties"]["MODZCTA"] for f in json.loads((RAW / "modzcta.geojson").read_text())["features"]
            for m in f["properties"]["label"].split(",") if m.strip()}


def housing(areas):
    """Violation counts by borough and by ZIP area, for 2025 and 2026."""
    d = pd.read_csv(ROOT / "data/housing_summary.csv", dtype={"postcode": str})
    d["borough"] = d.borough.str.title()
    flags = {"total": d.n > 0, "impairing": d.rent_impairing == "Y", "A": d["class"] == "A", "B": d["class"] == "B", "C": d["class"] == "C"}

    def counts(x):
        return {k: [int(x[f.loc[x.index] & (x.inspection_year == y)].n.sum()) for y in YEARS] for k, f in flags.items()}

    d["area"] = d.postcode.map(zip_area_lookup())
    lost = d[d.area.isna()].n.sum()
    print(f"violations with no usable ZIP: {lost} of {d.n.sum()}")
    by_area = {z: g for z, g in d.groupby("area")}
    zips = {}
    for r in areas.itertuples():
        g = by_area.get(r.zip, d.iloc[0:0])
        zips[r.zip] = {"name": r.name, "borough": r.borough, "population": r.population, **counts(g)}
    return {b: counts(d[d.borough == b]) for b in BOROUGHS}, zips


def zips_geojson():
    feats = []
    for f in json.loads((RAW / "modzcta.geojson").read_text())["features"]:
        if f["properties"]["MODZCTA"] == "99999":
            continue
        g = shape(f["geometry"])
        g = shapely.MultiPolygon([orient(p, -1) for p in getattr(g, "geoms", [g])])
        g = shapely.transform(g, lambda c: c.round(5))
        feats.append({"type": "Feature", "properties": {"zip": f["properties"]["MODZCTA"]}, "geometry": mapping(g)})
    return {"type": "FeatureCollection", "features": feats}


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    areas = pd.read_csv(ROOT / "data/zip_areas.csv", dtype={"zip": str}).set_index("zip", drop=False)
    (h, zips), c, s, (p, sites) = housing(areas), calls(), subway(), parks()
    for z, v in calls_by_zip().items():
        zips[z]["calls"] = v
    commute = json.loads((ROOT / "data/commute.json").read_text())
    for z in zips:
        zips[z]["commute"] = commute["zips"][z]
    rent = pd.read_csv(ROOT / "data/rent_by_zip.csv", dtype={"zip": str}).set_index("zip")
    for z in zips:   # where NYC Health merges ZIP codes, the main one stands for the area; no figure stays None
        zips[z]["rent"] = [None if pd.isna(v) else int(v) for v in rent.loc[z]] if z in rent.index else [None, None]
    print("ZIP areas without a rent:", sum(v["rent"][1] is None for v in zips.values()))
    levels = ["felony", "misdemeanor", "violation"]
    crime = pd.read_csv(ROOT / "data/crime_by_zip.csv", dtype={"zip": str})
    for r in crime.dropna(subset=["zip"]).itertuples():
        zips[r.zip]["crime"] = [r.felony, r.misdemeanor, r.violation]
    crime = crime.groupby("borough")[levels].sum()
    data = {"years": YEARS, "boroughs": {b: {
        "population": POPULATION[b], "housing": h[b], "calls": c[b], "subway": s[b], "parks": p[b],
        "crime": [int(v) for v in crime.loc[b]]} for b in BOROUGHS},
        "zips": zips, "sites": sites, "jobs": commute["destinations"]}
    (OUT / "site.json").write_text(json.dumps(data, separators=(",", ":"), ensure_ascii=False))
    (OUT / "boroughs.geojson").write_text(json.dumps(boroughs_geojson(areas), separators=(",", ":")))
    (OUT / "zips.geojson").write_text(json.dumps(zips_geojson(), separators=(",", ":")))
    for b in BOROUGHS:
        t, r, v = c[b]["total"], s[b]["daily"], h[b]["total"]
        print(f"{b:14} housing {v} {v[1]/v[0]-1:+.1%} | 311 ex-water {t[1]/t[0]-1:+.1%} | subway {r[1]/r[0]-1:+.1%} | parks {[round(float(q), 3) for q in p[b]['share']]}")
    print(sum(not x[8] for x in sites), "sites without a ZIP area")
    print(len(sites), "park sites,", len(zips), "ZIP areas")


if __name__ == "__main__":
    main()
