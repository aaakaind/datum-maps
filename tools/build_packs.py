"""Build DATUM region packs for every region in tools/packs.json.

For each region: download the Overture extracts it needs, run build_pack.py,
and write packs/<id>/manifest.json. Regions marked "keep" are left as they are
(Ottawa-Gatineau is pinned to an older release). Then rewrites CONFIG.packs in
index.html (between the packs:start and packs:end markers) from the manifests.

    pip install overturemaps shapely
    python3 tools/build_packs.py            # all regions not marked keep
    python3 tools/build_packs.py paris      # just one (by id)
    python3 tools/build_packs.py --config   # only rewrite CONFIG.packs in index.html
"""
import json, subprocess, sys, datetime
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
CFG = json.loads((HERE / "packs.json").read_text())
TYPES = ["segment", "place", "water", "land_use", "land", "division"]
LICENCES = {"roads, areas": "ODbL-1.0 (© OpenStreetMap contributors)",
            "places": "CDLA-Permissive-2.0 / Apache-2.0 (Foursquare OS Places) / CC0-1.0 (AllThePlaces)"}


def build(region, release):
    rid, bbox = region["id"], region["bbox"]
    raw = ROOT / "build" / "raw" / rid
    out = ROOT / "packs" / rid
    raw.mkdir(parents=True, exist_ok=True)
    b = ",".join(str(v) for v in bbox)
    for t in TYPES:
        dest = raw / f"{t}.geojson"
        if not dest.exists():
            print(f"[{rid}] download {t}", flush=True)
            cmd = ["overturemaps", "download", f"--bbox={b}", "-f", "geojson", f"--type={t}", "-r", release, "-o", str(dest)]
            # the STAC catalog rate-limits busy runs; without it the download reads S3 directly (slower)
            if subprocess.run(cmd).returncode != 0:
                dest.unlink(missing_ok=True)
                subprocess.run(cmd + ["--no-stac"], check=True)
    subprocess.run([sys.executable, str(HERE / "build_pack.py"), f"--bbox={b}", "--raw", str(raw),
                    "--out", str(out), "--release", release, f"--min-conf={region.get('minConf', 0.5)}"], check=True)
    files = ["roads.json", "areas.json", "places.json"]
    size = sum((out / f).stat().st_size for f in files)
    places = len(json.loads((out / "places.json").read_text())["places"])
    (out / "manifest.json").write_text(json.dumps({
        "id": rid, "name": region["name"], "bbox": bbox, "files": files, "bytes": size, "places": places,
        "source": f"Overture Maps Foundation release {release}", "licences": LICENCES,
        "built": datetime.date.today().isoformat()}, indent=1, ensure_ascii=False) + "\n")
    print(f"[{rid}] {size / 1e6:.1f} MB, {places} places", flush=True)


def config_line(region):
    m = json.loads((ROOT / "packs" / region["id"] / "manifest.json").read_text())
    rel = m["source"].replace("Overture Maps Foundation release ", "")
    return (f"    {{ id:'{m['id']}', name:'{m['name']}', bbox:{json.dumps(m['bbox']).replace(' ', '')}, base:'packs/{m['id']}/', "
            f"files:['roads','areas','places'], {'inApp:true, ' if region.get('keep') else ''}mb:{m['bytes'] / 1e6:.1f}, places:{m.get('places', 0)}, release:'Overture {rel}' }},")


if __name__ == "__main__":
    want = set(sys.argv[1:]) - {"--config"}
    if "--config" in sys.argv:  # only print the CONFIG.packs lines
        want = {"-"}
    for r in CFG["regions"]:
        if want != {"-"} and ((want and r["id"] in want) or (not want and not r.get("keep"))):
            build(r, CFG["release"])
    lines = [config_line(r) for r in CFG["regions"] if (ROOT / "packs" / r["id"] / "manifest.json").exists()]
    page = (ROOT / "index.html").read_text()
    a, b = page.index("// packs:start"), page.index("    // packs:end")
    a = page.index("\n", a) + 1
    (ROOT / "index.html").write_text(page[:a] + "".join(l + "\n" for l in lines) + page[b:])
    print(f"CONFIG.packs in index.html: {len(lines)} packs")
