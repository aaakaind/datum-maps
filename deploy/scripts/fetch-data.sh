#!/usr/bin/env bash
# DATUM Maps · fetch the data the servers need, for the region set in deploy/.env.
#
#   ./scripts/fetch-data.sh            # everything: tiles, fonts, search database
#   ./scripts/fetch-data.sh tiles      # just one part: tiles | fonts | photon
#
# Valhalla is not fetched here: its container downloads VALHALLA_PBF_URL and builds the graph
# itself (docker compose up). New files are written next to the live ones and swapped in at
# the end, so this is also what scripts/update.sh runs every week.
#
# Needs: curl, tar, bzip2 (pbzip2 is faster if installed), docker. Run from anywhere.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .env ] || { echo "No deploy/.env: copy .env.example to .env and edit it first." >&2; exit 1; }
set -a; . ./.env; set +a

part="${1:-all}"
mkdir -p data/tiles data/fonts data/photon data/valhalla data/incoming
log() { printf '\n== %s\n' "$*"; }

fetch_tiles() {
  # OpenFreeMap's weekly planet build, OpenMapTiles schema (the schema DATUM's map style reads).
  # files.txt lists areas/planet/<version>/done for every finished run; take the newest.
  local version="${OFM_VERSION:-latest}"
  if [ "$version" = latest ]; then
    version=$(curl -fsSL https://btrfs.openfreemap.com/files.txt \
      | grep -E '^areas/planet/[0-9]{8}_[0-9]{6}_pt/done$' | sort | tail -1 | cut -d/ -f3)
    [ -n "$version" ] || { echo "Could not find a finished planet build in files.txt" >&2; exit 1; }
  fi
  local src="https://btrfs.openfreemap.com/areas/planet/${version}/tiles.pmtiles"
  local out=data/incoming/planet.pmtiles
  rm -f "$out"
  if [ -z "${TILES_BBOX:-}" ]; then
    log "Tiles: whole planet ${version} (about 80-90 GB; resumable)"
    curl -fL --retry 5 -C - -o "$out.part" "$src"
    mv "$out.part" "$out"
  else
    log "Tiles: ${REGION:-region} ${TILES_BBOX} cut from planet ${version}"
    # go-pmtiles reads only the byte ranges it needs from the remote file.
    docker run --rm -v "$PWD/data/incoming:/out" "ghcr.io/protomaps/go-pmtiles:${PMTILES_TAG:-v1.31.2}" \
      extract "$src" /out/planet.pmtiles --bbox="${TILES_BBOX}" --download-threads=8
  fi
  # The file is always named planet.pmtiles so the TileJSON URL (/tiles/planet.json) never changes.
  mv -f "$out" data/tiles/planet.pmtiles
  echo "$version" > data/tiles/VERSION
  if [ -n "$(docker compose ps -q --status running tiles 2>/dev/null)" ]; then docker compose restart tiles; fi
}

fetch_fonts() {
  # Label fonts as OpenFreeMap serves them (Noto Sans Regular/Bold/Italic and more), glyph PBFs.
  log "Fonts: OpenFreeMap font package"
  local tmp; tmp=$(mktemp -d data/incoming/fonts.XXXX)
  curl -fsSL --retry 5 https://assets.openfreemap.com/fonts/ofm.tar.gz | tar -xz -C "$tmp"
  local dir="$tmp"; [ -d "$tmp/ofm" ] && dir="$tmp/ofm"
  [ -f "$dir/Noto Sans Regular/0-255.pbf" ] || { echo "Font package layout changed: $dir/Noto Sans Regular/0-255.pbf missing" >&2; exit 1; }
  rm -rf data/fonts.old; mv data/fonts data/fonts.old; mv "$dir" data/fonts; rm -rf data/fonts.old "$tmp"
}

fetch_photon() {
  # Prebuilt Photon database (GraphHopper's weekly export). It must match Photon's major
  # version (1.x reads the "1.0" database format).
  local url="${PHOTON_DB_URL:-}"
  if [ -z "$url" ]; then
    url=https://download1.graphhopper.com/public/photon-db-planet-1.0-latest.tar.bz2
    [ -n "${PHOTON_COUNTRY_CODES:-}" ] && echo "Note: PHOTON_DB_URL is empty, so the PLANET search database is used (about 95 GB on disk, 64 GB RAM recommended). Set PHOTON_DB_URL to a country file for a smaller server." >&2
  fi
  log "Search: Photon database from $url"
  local unz=bzip2; command -v pbzip2 >/dev/null && unz=pbzip2
  local tmp; tmp=$(mktemp -d data/incoming/photon.XXXX)
  curl -fL --retry 5 "$url" | "$unz" -cd | tar -x -C "$tmp"
  local db; db=$(find "$tmp" -maxdepth 2 -type d -name photon_data | head -1)
  [ -n "$db" ] || { echo "No photon_data folder in the archive" >&2; exit 1; }
  # Never unpack over the live database (Photon's README): swap whole folders, then restart.
  rm -rf data/photon/photon_data.old
  [ -d data/photon/photon_data ] && mv data/photon/photon_data data/photon/photon_data.old
  mv "$db" data/photon/photon_data
  rm -rf "$tmp"
  chown -R 2322:2322 data/photon 2>/dev/null || sudo chown -R 2322:2322 data/photon
  if [ -n "$(docker compose ps -q --status running photon 2>/dev/null)" ]; then docker compose restart photon; fi
  echo "Previous database kept in data/photon/photon_data.old until the next run; delete it once search works."
}

case "$part" in
  all) fetch_tiles; fetch_fonts; fetch_photon ;;
  tiles) fetch_tiles ;;
  fonts) fetch_fonts ;;
  photon) fetch_photon ;;
  *) echo "usage: $0 [all|tiles|fonts|photon]" >&2; exit 2 ;;
esac
log "Done."
