#!/bin/sh
# Copies the shared web app into DATUM.app/web at build time, so the iPhone app always
# ships the same site as the repository (the Android build does the same in
# android/app/build.gradle.kts, task syncWebAssets).
#
#   DATUM.app/web/site/    index.html, js/, data/, icons/, manifest, the Ottawa region pack
#   DATUM.app/web/vendor/  MapLibre, d3 and the fonts, local copies made by tools/vendor_web.py
#                          (the same files the Android app ships, from android/app/src/main/assets/vendor)
#
# The app serves these at datum-app://app/site/... and datum-app://app/vendor/... (SiteSchemeHandler.swift).
# Run by Xcode with SRCROOT (ios/), TARGET_BUILD_DIR and UNLOCALIZED_RESOURCES_FOLDER_PATH set.
set -eu

REPO="$(cd "${SRCROOT}/.." && pwd)"
DEST="${TARGET_BUILD_DIR}/${UNLOCALIZED_RESOURCES_FOLDER_PATH}/web"
VENDOR="${REPO}/android/app/src/main/assets/vendor"

rm -rf "${DEST}"
mkdir -p "${DEST}/site/packs"

cp "${REPO}/index.html" "${REPO}/manifest.webmanifest" "${DEST}/site/"
for dir in js data icons; do
  cp -R "${REPO}/${dir}" "${DEST}/site/${dir}"
done
# Only the Ottawa pack ships inside the app; the page downloads other region packs from the website.
cp -R "${REPO}/packs/ottawa-gatineau" "${DEST}/site/packs/ottawa-gatineau"

if [ -f "${VENDOR}/vendor.json" ]; then
  cp -R "${VENDOR}" "${DEST}/vendor"
else
  # Not fatal: the page then loads MapLibre, d3 and the fonts from their CDNs, so it needs a network the first time.
  echo "warning: ${VENDOR}/vendor.json not found; run python3 tools/vendor_web.py android/app/src/main/assets/vendor"
fi

echo "DATUM web app copied to ${DEST}"
