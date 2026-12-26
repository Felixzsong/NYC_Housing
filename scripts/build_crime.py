"""Place NYPD complaints in ZIP areas.

Input:  data/raw/crime_2025.csv (NYPD Complaint Data Historic, grouped by law category, borough and
        coordinates, with a count), data/raw/modzcta.geojson
Output: data/crime_by_zip.csv (borough, zip, felony, misdemeanor, violation). A blank zip means the
        complaint counts toward its borough but falls outside every ZIP area, as in large parks.
"""
import json
from pathlib import Path

import numpy as np
import pandas as pd
import shapely
from shapely.geometry import shape

ROOT = Path(__file__).resolve().parent.parent

d = pd.read_csv(ROOT / "data/raw/crime_2025.csv", thousands=",")
d.columns = ["level", "borough", "lat", "lon", "n"]
areas = pd.read_csv(ROOT / "data/zip_areas.csv", dtype={"zip": str}).set_index("zip")
feats = json.loads((ROOT / "data/raw/modzcta.geojson").read_text())["features"]
codes = np.array([f["properties"]["MODZCTA"] for f in feats])
row, area = shapely.STRtree([shape(f["geometry"]) for f in feats]).query(shapely.points(d.lon, d.lat), predicate="within")
found = pd.Series(codes[area], index=row)
d["zip"] = found[~found.index.duplicated()]
d.loc[~d.zip.isin(areas.index), "zip"] = None
# A ZIP area belongs to one borough; elsewhere use the borough NYPD recorded.
d["borough"] = d.zip.map(areas.borough).fillna(d.borough.str.title())
lost = d[~d.borough.isin(areas.borough.unique())]
print("complaints", d.n.sum(), "| outside ZIP areas", d[d.zip.isna()].n.sum(), "| no borough either", lost.n.sum())
out = d.drop(lost.index).assign(zip=lambda x: x.zip.fillna(""), level=lambda x: x.level.str.lower())
out = out.pivot_table(index=["borough", "zip"], columns="level", values="n", aggfunc="sum", fill_value=0).astype(int)
out.to_csv(ROOT / "data/crime_by_zip.csv")
