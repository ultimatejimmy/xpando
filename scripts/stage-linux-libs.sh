#!/usr/bin/env bash
# Collects the shared libraries the Linux .deb has to carry itself, into
# xpando-app/src-tauri/linux-libs (tauri.release.conf.json installs that folder as /usr/lib/xpando,
# where the engine's rpath points; see scripts/build-engine.sh).
#
#  * wxWidgets 3.0 (libwx_*): the engine links it dynamically, but Ubuntu 24.04, Debian 12 and
#    newer only package wxWidgets 3.2, whose libraries have other names, so a dependency on a
#    package cannot be satisfied there.
#  * libtiff and libjpeg: wxWidgets 3.0 needs libtiff.so.5 and libjpeg.so.8; Ubuntu 24.04 has
#    libtiff.so.6, and Debian has libjpeg.so.62 instead of libjpeg.so.8.
#
# Everything else the engine and wxWidgets need is declared as a package dependency in
# tauri.release.conf.json. scripts/check-deb.sh proves on clean systems that nothing is missing.
# Run on Linux after build-engine.sh, on the same machine (the libraries must be the ones the
# engine was built against). Usage: stage-linux-libs.sh [engine binary]
set -euo pipefail
cd "$(dirname "$0")/.."

engine="${1:-target/release/espanso}"
out=xpando-app/src-tauri/linux-libs
rm -rf "$out"
mkdir -p "$out"

# Copies a library under its own (soname) file name, following symlinks.
copy() { # path
  cp "$(readlink -f "$1")" "$out/$(basename "$1")"
}

mapfile -t wx < <(ldd "$engine" | awk '/libwx_/ && $3 ~ /^\// { print $3 }')
if [ "${#wx[@]}" -lt 4 ]; then
  echo "expected 4 wxWidgets libraries linked by $engine, found ${#wx[@]}" >&2
  ldd "$engine" >&2
  exit 1
fi
for lib in "${wx[@]}"; do
  copy "$lib"
done

extra=0
while IFS= read -r lib; do
  copy "$lib"
  extra=$((extra + 1))
done < <(for lib in "${wx[@]}"; do ldd "$lib" | awk '/lib(tiff|jpeg)\.so/ && $3 ~ /^\// { print $3 }'; done | sort -u)
if [ "$extra" -eq 0 ]; then
  echo "note: the wxWidgets libraries do not link libtiff or libjpeg here; nothing to add for them"
fi

echo "staged in $out:"
ls -l "$out"
