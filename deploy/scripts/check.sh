#!/usr/bin/env bash
# DATUM Maps · end-to-end check of the public endpoints, as the app calls them.
#   ./scripts/check.sh                 # uses DOMAIN from .env
#   ./scripts/check.sh maps.example.com
# Exits non-zero if any check fails, so it can drive an alert (cron + mail, or an uptime
# monitor running the same requests). Sample points are in Ottawa; change LAT/LON for a
# region that does not cover Canada.
set -uo pipefail
cd "$(dirname "$0")/.."
[ -f .env ] && { set -a; . ./.env; set +a; }
HOST="${1:-${DOMAIN:?DOMAIN not set}}"; B="${BASE:-https://$HOST}"
O="Origin: https://datum-maps.vercel.app"
LAT="${LAT:-45.4236}"; LON="${LON:--75.7009}"
fail=0
check() { # name url [grep-pattern]
  local name="$1" url="$2" pat="${3:-}" out code t
  out=$(curl -sS -m 30 -H "$O" -w '\n%{http_code} %{time_total}' "$url" 2>&1) || true
  code=$(tail -n1 <<<"$out" | cut -d' ' -f1); t=$(tail -n1 <<<"$out" | cut -d' ' -f2)
  if [ "$code" = 200 ] && { [ -z "$pat" ] || grep -q -- "$pat" <<<"$out"; }; then printf 'ok   %-10s %ss\n' "$name" "$t"
  else printf 'FAIL %-10s HTTP %s %s\n' "$name" "$code" "$url"; fail=1; fi
}
q() { python3 -c 'import sys,urllib.parse;print(urllib.parse.quote(sys.argv[1]))' "$1"; }
check tilejson "$B/tiles/planet.json" '"tiles"'
check tile     "$B/tiles/planet/14/4747/5864.mvt"
check font     "$B/fonts/Noto%20Sans%20Regular/0-255.pbf"
check search   "$B/search/api/?q=parliament&limit=3&lat=$LAT&lon=$LON" '"features"'
check reverse  "$B/search/reverse?lat=$LAT&lon=$LON&limit=1" '"features"'
check route    "$B/valhalla/route?json=$(q "{\"locations\":[{\"lat\":$LAT,\"lon\":$LON},{\"lat\":45.4215,\"lon\":-75.6972}],\"costing\":\"auto\"}")" '"trip"'
check isochrone "$B/valhalla/isochrone?json=$(q "{\"locations\":[{\"lat\":$LAT,\"lon\":$LON}],\"costing\":\"pedestrian\",\"contours\":[{\"time\":10}],\"polygons\":true}")" '"features"'
check matrix   "$B/valhalla/sources_to_targets?json=$(q "{\"sources\":[{\"lat\":$LAT,\"lon\":$LON}],\"targets\":[{\"lat\":45.4215,\"lon\":-75.6972}],\"costing\":\"auto\"}")" '"sources_to_targets"'
cors=$(curl -sS -m 10 -D - -o /dev/null -H "$O" "$B/tiles/planet.json" | grep -ci '^access-control-allow-origin: https://datum-maps.vercel.app')
[ "$cors" = 1 ] && echo "ok   cors" || { echo "FAIL cors       no Access-Control-Allow-Origin for the website"; fail=1; }
exit $fail
