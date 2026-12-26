#!/usr/bin/env bash
# DATUM Maps · weekly refresh from OpenStreetMap. Run from cron, for example every Monday 03:17:
#   17 3 * * 1  cd /opt/datum/deploy && ./scripts/update.sh >> data/update.log 2>&1
#
# 1. Tiles and search: newest weekly builds (OpenFreeMap planet, GraphHopper's Photon export),
#    swapped in whole, then the service restarts (seconds of downtime).
# 2. Routing: Valhalla's graph is rebuilt from the newest OSM extract in a SEPARATE folder while
#    the live one keeps serving, then swapped in (a restart of under a minute for a region).
#    Needs free disk for a second graph plus build scratch space (see README, hardware).
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . ./.env; set +a
echo "== $(date -u +%FT%TZ) weekly update, region ${REGION:-?}"

./scripts/fetch-data.sh tiles
./scripts/fetch-data.sh photon

echo "== Routing graph: building into data/valhalla-next"
rm -rf data/valhalla-next; mkdir -p data/valhalla-next
# Keep the live config (any service-limit changes you made) for the new build.
[ -f data/valhalla/valhalla.json ] && cp data/valhalla/valhalla.json data/valhalla-next/
docker run --rm -v "$PWD/data/valhalla-next:/custom_files" \
  -e tile_urls="$VALHALLA_PBF_URL" -e server_threads="${VALHALLA_THREADS:-4}" \
  -e serve_tiles=False -e force_rebuild=True -e build_elevation=False \
  -e build_admins=True -e build_time_zones=True -e build_tar=True \
  "ghcr.io/valhalla/valhalla-scripted:${VALHALLA_TAG:-3.9.3}"
[ -f data/valhalla-next/valhalla_tiles.tar ] || { echo "Graph build produced no valhalla_tiles.tar; live graph left in place." >&2; exit 1; }

docker compose stop valhalla
rm -rf data/valhalla.old; mv data/valhalla data/valhalla.old; mv data/valhalla-next data/valhalla
docker compose up -d valhalla
echo "== Waiting for Valhalla"
for i in $(seq 1 60); do
  if docker compose exec -T valhalla curl -fsS http://localhost:8002/status >/dev/null 2>&1; then echo "Valhalla up"; rm -rf data/valhalla.old; break; fi
  sleep 10
done
./scripts/check.sh
