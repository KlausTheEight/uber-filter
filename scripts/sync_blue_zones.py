#!/usr/bin/env python3
"""
Extrae calles interiores de blue_zones_polygons.geojson desde Overpass (con filtro
ligero de vías + caché local) y genera src/assets/geojson/blue_zones.json.
Uso:
  python3 scripts/sync_blue_zones.py           # descarga y guarda caché
  python3 scripts/sync_blue_zones.py --offline # re-filtra sin tocar internet
"""
import argparse
import json
import re
import time
import unicodedata
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
INPUT_GEOJSON = ROOT / "src/assets/geojson/blue_zones_polygons.geojson"
OUTPUT_JSON = ROOT / "src/assets/geojson/blue_zones.json"
CACHE_PATH = ROOT / "scripts/.cache/blue_zones_osm_cache.json"

OVERPASS_ENDPOINTS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
]

EXCLUDED_HIGHWAYS = {
    "motorway",
    "motorway_link",
    "trunk",
    "trunk_link",
    "primary",
    "primary_link",
    "secondary",
    "secondary_link",
}

ABBREVIATIONS = [
    (re.compile(r"\bavda\.?\b"), "avenida"),
    (re.compile(r"\bav\.?\b"), "avenida"),
    (re.compile(r"\bpje\.?\b"), "pasaje"),
    (re.compile(r"\bsta\.?\b"), "santa"),
    (re.compile(r"\bsto\.?\b"), "santo"),
    (re.compile(r"\bgral\.?\b"), "general"),
    (re.compile(r"\bpdte\.?\b"), "presidente"),
    (re.compile(r"\bcnel\.?\b"), "coronel"),
]


def normalize_address(text: str) -> str:
    nfd = unicodedata.normalize("NFD", text)
    no_accents = "".join(c for c in nfd if unicodedata.category(c) != "Mn")
    res = re.sub(r"\s+", " ", no_accents.lower()).strip()
    for pat, rep in ABBREVIATIONS:
        res = pat.sub(rep, res)
    res = re.sub(r"[.,;:#'\"()]", " ", res)
    return re.sub(r"\s+", " ", res).strip()


def is_point_in_ring(lat: float, lng: float, ring: list) -> bool:
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        intersect = ((yi > lat) != (yj > lat)) and (
            lng < (xj - xi) * (lat - yi) / ((yj - yi) or 1e-12) + xi
        )
        if intersect:
            inside = not inside
        j = i
    return inside


def ring_bbox(ring: list, pad: float = 0.0003) -> tuple[float, float, float, float]:
    lats = [pt[1] for pt in ring]
    lngs = [pt[0] for pt in ring]
    return (min(lats) - pad, min(lngs) - pad, max(lats) + pad, max(lngs) + pad)


def query_overpass_light(rings: list[list]) -> list:
    clauses = []
    for ring in rings:
        s, w, n, e = ring_bbox(ring)
        clauses.append(
            f'  way["highway"~"^(residential|unclassified|tertiary|living_street|road)$"]["name"]({s:.6f},{w:.6f},{n:.6f},{e:.6f});'
        )

    ql = "[out:json][timeout:45];\n(\n" + "\n".join(clauses) + "\n);\nout tags geom;"
    payload = urllib.parse.urlencode({"data": ql}).encode("utf-8")

    last_err = None
    for endpoint in OVERPASS_ENDPOINTS:
        try:
            print(f"Consultando {endpoint} ...")
            req = urllib.request.Request(
                endpoint,
                data=payload,
                headers={"User-Agent": "UberFilter-Quilicura/1.0"},
            )
            with urllib.request.urlopen(req, timeout=55) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                elements = data.get("elements", [])
                print(f"  OK -> {len(elements)} tramos recibidos.")
                CACHE_PATH.parent.mkdir(parents=True, exist_ok=True)
                CACHE_PATH.write_text(
                    json.dumps(elements, ensure_ascii=False), encoding="utf-8"
                )
                return elements
        except Exception as exc:
            print(f"  Falló ({exc}), probando siguiente mirror...")
            last_err = exc
            time.sleep(1.0)
    raise RuntimeError(f"No se pudo consultar Overpass: {last_err}")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--offline", action="store_true", help="Usa caché local")
    args = parser.parse_args()

    raw = json.loads(INPUT_GEOJSON.read_text(encoding="utf-8"))
    features = raw.get("features", [])
    rings = [f["geometry"]["coordinates"][0] for f in features]
    global_excludes = {
        normalize_address(s) for s in raw.get("exclude_streets", []) if s
    }

    if args.offline:
        if not CACHE_PATH.exists():
            raise RuntimeError(f"No existe caché en {CACHE_PATH}; corre primero sin --offline.")
        elements = json.loads(CACHE_PATH.read_text(encoding="utf-8"))
        print(f"Usando caché local ({len(elements)} tramos).")
    else:
        elements = query_overpass_light(rings)

    zones_out = []
    for idx, feature in enumerate(features, start=1):
        props = feature.get("properties") or {}
        ring = feature["geometry"]["coordinates"][0]
        zone_id = props.get("id") or f"blue_zone_{idx}"
        name = props.get("name") or f"Zona Azul {idx}"
        commune = props.get("commune") or "quilicura"
        keywords = [normalize_address(k) for k in props.get("keywords", []) if k]

        street_stats: dict[str, dict] = {}
        for el in elements:
            tags = el.get("tags") or {}
            street_name = (tags.get("name") or "").strip()
            highway = (tags.get("highway") or "").strip()
            geom = el.get("geometry") or []
            if not street_name or not geom:
                continue

            inside_count = sum(
                1 for pt in geom if is_point_in_ring(pt["lat"], pt["lon"], ring)
            )
            if inside_count == 0:
                continue

            norm = normalize_address(street_name)
            if len(norm) < 4:
                continue

            entry = street_stats.setdefault(
                norm,
                {"display": street_name, "highways": set(), "inside": 0, "total": 0},
            )
            entry["highways"].add(highway)
            entry["inside"] += inside_count
            entry["total"] += len(geom)

        included = []
        excluded = []
        for norm, info in sorted(street_stats.items()):
            ratio = info["inside"] / max(info["total"], 1)
            is_major = bool(info["highways"] & EXCLUDED_HIGHWAYS)
            is_perimeter_avenue = (
                ("tertiary" in info["highways"] or norm.startswith("avenida "))
                and ratio < 0.60
            )
            if norm in global_excludes or is_major or is_perimeter_avenue:
                excluded.append(f"{info['display']} ({int(ratio * 100)}% dentro)")
            else:
                included.append(norm)

        print(f"\n[{name}]")
        print(f"  + Calles interiores incluidas ({len(included)}): {included}")
        if excluded:
            print(f"  - Perimetrales/excluidas ({len(excluded)}): {excluded}")

        zones_out.append(
            {
                "id": zone_id,
                "name": name,
                "commune": commune,
                "enabled": True,
                "keywords": sorted(set(keywords)),
                "streets": included,
                "polygon": ring,
            }
        )

    OUTPUT_JSON.write_text(
        json.dumps(zones_out, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    print(f"\nGenerado {OUTPUT_JSON} con {len(zones_out)} zona(s) azul(es).")


if __name__ == "__main__":
    main()
