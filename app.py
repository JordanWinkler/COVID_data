import math
import time
from collections import defaultdict

import requests
from flask import Flask, jsonify, render_template, request

app = Flask(__name__)

CENSUS_GEOCODER_URL = "https://geocoding.geo.census.gov/geocoder/locations/onelineaddress"
TIGER_URL = "https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/tigerWMS_ACS2022/MapServer/8/query"
ACS_URL = "https://api.census.gov/data/2022/acs/acs5"
OVERPASS_URL = "https://overpass-api.de/api/interpreter"

SENTINEL = -666666666

HIGHWAY_RANK = {
    "motorway": 5,
    "trunk": 4,
    "primary": 3,
    "secondary": 2,
    "tertiary": 1,
}

HIGHWAY_AADT = {
    "motorway": "50,000 – 200,000+",
    "trunk": "20,000 – 100,000",
    "primary": "8,000 – 40,000",
    "secondary": "2,000 – 15,000",
    "tertiary": "500 – 5,000",
}

HIGHWAY_LABEL = {
    "motorway": "Motorway / Freeway",
    "trunk": "Trunk Road",
    "primary": "Primary Road",
    "secondary": "Secondary Road",
    "tertiary": "Tertiary Road",
}


def haversine_miles(lat1, lon1, lat2, lon2):
    R = 3958.8  # Earth radius in miles
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    return R * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def geocode_address(address):
    try:
        r = requests.get(
            CENSUS_GEOCODER_URL,
            params={"address": address, "benchmark": "Public_AR_Current", "format": "json"},
            timeout=10,
        )
        r.raise_for_status()
        data = r.json()
        matches = data.get("result", {}).get("addressMatches", [])
        if not matches:
            return None
        match = matches[0]
        coords = match["coordinates"]
        return {
            "lat": coords["y"],
            "lon": coords["x"],
            "matched_address": match["matchedAddress"],
        }
    except Exception:
        return None


def get_tracts_in_radius(lat, lon, miles):
    distance_meters = miles * 1609.344
    try:
        r = requests.get(
            TIGER_URL,
            params={
                "geometry": f"{lon},{lat}",
                "geometryType": "esriGeometryPoint",
                "inSR": "4326",
                "spatialRel": "esriSpatialRelIntersects",
                "distance": distance_meters,
                "units": "esriSRUnit_Meter",
                "outFields": "GEOID,STATE,COUNTY,TRACT",
                "returnGeometry": "false",
                "f": "json",
            },
            timeout=15,
        )
        r.raise_for_status()
        features = r.json().get("features", [])
        return [f["attributes"] for f in features]
    except Exception:
        return []


def fetch_acs_data(all_tracts):
    if not all_tracts:
        return {}

    # Group by (STATE, COUNTY)
    groups = defaultdict(list)
    for t in all_tracts:
        groups[(t["STATE"], t["COUNTY"])].append(t["TRACT"])

    acs_by_geoid = {}
    for i, ((state, county), tracts) in enumerate(groups.items()):
        if i > 0:
            time.sleep(0.2)
        try:
            r = requests.get(
                ACS_URL,
                params={
                    "get": "B01003_001E,B19025_001E,B11001_001E",
                    "for": "tract:" + ",".join(tracts),
                    "in": f"state:{state} county:{county}",
                },
                timeout=15,
            )
            r.raise_for_status()
            rows = r.json()
            headers = rows[0]
            pop_idx = headers.index("B01003_001E")
            inc_idx = headers.index("B19025_001E")
            hh_idx = headers.index("B11001_001E")
            state_idx = headers.index("state")
            county_idx = headers.index("county")
            tract_idx = headers.index("tract")
            for row in rows[1:]:
                geoid = row[state_idx] + row[county_idx] + row[tract_idx]
                acs_by_geoid[geoid] = {
                    "B01003_001E": int(row[pop_idx]),
                    "B19025_001E": int(row[inc_idx]),
                    "B11001_001E": int(row[hh_idx]),
                }
        except Exception:
            continue

    return acs_by_geoid


def aggregate_tracts(geoids, acs_data):
    total_pop = 0
    total_hh = 0
    total_income = 0

    for geoid in geoids:
        row = acs_data.get(geoid)
        if not row:
            continue
        if row["B01003_001E"] != SENTINEL:
            total_pop += row["B01003_001E"]
        if row["B11001_001E"] != SENTINEL:
            total_hh += row["B11001_001E"]
        if row["B19025_001E"] != SENTINEL:
            total_income += row["B19025_001E"]

    avg_income = (total_income / total_hh) if total_hh > 0 else None
    return {
        "population": total_pop,
        "households": total_hh,
        "avg_household_income": round(avg_income) if avg_income is not None else None,
    }


def get_nearby_roads(lat, lon):
    query = f"""
[out:json][timeout:25];
(
  way["highway"~"motorway|trunk|primary|secondary|tertiary"]["name"](around:8046,{lat},{lon});
);
out body;
>;
out skel qt;
"""
    try:
        r = requests.post(OVERPASS_URL, data={"data": query}, timeout=30)
        r.raise_for_status()
        data = r.json()
    except Exception:
        return []

    elements = data.get("elements", [])

    # Build node coordinate lookup
    nodes = {}
    for el in elements:
        if el["type"] == "node":
            nodes[el["id"]] = (el["lat"], el["lon"])

    # Process ways
    road_map = {}  # name -> best (distance, highway_type)
    for el in elements:
        if el["type"] != "way":
            continue
        tags = el.get("tags", {})
        name = tags.get("name")
        highway = tags.get("highway")
        if not name or highway not in HIGHWAY_RANK:
            continue

        # Find minimum distance to any node on this way
        min_dist = float("inf")
        for nid in el.get("nodes", []):
            coord = nodes.get(nid)
            if coord:
                d = haversine_miles(lat, lon, coord[0], coord[1])
                if d < min_dist:
                    min_dist = d

        if min_dist == float("inf"):
            continue

        # Keep the highest-ranked (busiest) highway type per name, then closest
        existing = road_map.get(name)
        if existing is None:
            road_map[name] = {"distance_miles": min_dist, "highway": highway}
        else:
            ex_rank = HIGHWAY_RANK[existing["highway"]]
            new_rank = HIGHWAY_RANK[highway]
            if new_rank > ex_rank or (new_rank == ex_rank and min_dist < existing["distance_miles"]):
                road_map[name] = {"distance_miles": min_dist, "highway": highway}

    # Sort: busiest first, then closest
    roads = []
    for name, info in road_map.items():
        roads.append({
            "name": name,
            "highway_type": HIGHWAY_LABEL[info["highway"]],
            "estimated_daily_traffic": HIGHWAY_AADT[info["highway"]],
            "distance_miles": round(info["distance_miles"], 2),
            "_rank": HIGHWAY_RANK[info["highway"]],
        })

    roads.sort(key=lambda x: (-x["_rank"], x["distance_miles"]))
    for r in roads:
        del r["_rank"]

    return roads[:10]


@app.route("/")
def index():
    return render_template("index.html")


@app.route("/api/demographics", methods=["POST"])
def demographics():
    body = request.get_json(silent=True) or {}
    address = (body.get("address") or "").strip()
    if not address:
        return jsonify({"error": "Please enter an address."}), 400

    geo = geocode_address(address)
    if not geo:
        return jsonify({"error": "Address not found. Please check and try again."}), 400

    lat, lon = geo["lat"], geo["lon"]

    # Collect tracts for all radii, deduplicated for ACS batch fetch
    tracts_by_radius = {}
    all_tracts_map = {}  # geoid -> tract dict
    for miles in [1, 3, 5]:
        tracts = get_tracts_in_radius(lat, lon, miles)
        tracts_by_radius[miles] = [t["GEOID"] for t in tracts]
        for t in tracts:
            all_tracts_map[t["GEOID"]] = t

    acs_data = fetch_acs_data(list(all_tracts_map.values()))

    radii_results = {}
    for miles in [1, 3, 5]:
        radii_results[str(miles)] = aggregate_tracts(tracts_by_radius[miles], acs_data)

    roads = get_nearby_roads(lat, lon)

    return jsonify({
        "matched_address": geo["matched_address"],
        "lat": lat,
        "lon": lon,
        "radii": radii_results,
        "roads": roads,
    })


if __name__ == "__main__":
    app.run(debug=True)
