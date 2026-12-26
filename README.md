# Where to live in New York City

An interactive map comparing New York City on housing violations and 311 calls (by ZIP area), park inspections (by site), and subway use (by borough), 2025 and 2026.

The site is plain HTML, CSS and JavaScript in `docs/`, with no build step.

## Run it locally

```bash
python3 -m http.server 8000 --directory docs
```

Then open http://localhost:8000.

## Publish it

In the repository's Settings, open Pages, choose "Deploy from a branch", then your branch and the `/docs` folder.

## Update the data

`docs/data/` holds small summaries. To rebuild them, put these files in `data/raw/` (not committed, about 50 MB) and run `python3 scripts/build_site_data.py`, which needs `pandas` and `shapely`.

| File | Contents |
|---|---|
| `311.csv` | `nyc_311_quality_of_life_2025_2026.csv` |
| `mta_subway_boro.csv` | `mta_subway_boro_clean.csv` |
| `parks_inspections.csv` | Parks Inspection Program, Inspections |
| `parks_sites.csv` | Parks Inspection Program, All Sites (MAPPED) |
| `modzcta.geojson` | [NYC Health ZIP outlines](https://github.com/nychealth/coronavirus-data/tree/master/Geography-resources) |

Three inputs are small enough to live in `data/`: `housing_summary.csv` (violation counts by ZIP, neighborhood, class and rent-impairing status, summarised from the full HPD files), `311_by_zip.csv` (calls by ZIP, year and complaint type, January 1 to November 15; 2026 only so far, and adding 2025 rows turns on the neighborhood change view) and `zip_areas.csv` (ZIP area names and population estimates from NYC Health).

Rents come from `data/rent_by_zip.csv`: the November 2025 and November 2026 columns of the Zillow Observed Rent Index (ZORI) by ZIP.

Crime comes from `data/crime_by_zip.csv`: 2025 NYPD complaints by level, placed in ZIP areas by `scripts/build_crime.py`.

Commute times come from `data/commute.json`. To refresh them, run `python3 scripts/build_commute.py`, which downloads the current MTA timetable, and then run `build_site_data.py`.

## Credit

The analysis began as a [P8105 group project](https://github.com/lm3717/p8105_final_project_lm3717). d3 is included under its ISC licence.
