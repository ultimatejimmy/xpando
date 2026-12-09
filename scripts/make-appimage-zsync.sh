#!/usr/bin/env bash
# Writes the .zsync file next to a release AppImage, so AppImage update tools (AppImageUpdate,
# AppImageLauncher, AM, ...) can download only what changed. Run it on the AppImage under the name
# it is released with (the release workflow renames it after the build), because the .zsync names
# that file. Needs `zsyncmake` (Debian and Ubuntu: the `zsync` package) and `readelf`.
#
#   make-appimage-zsync.sh <AppImage> <expected update information>
#
# Before it writes anything it checks that the AppImage carries exactly the expected update
# information (set at build time with LDAI_UPDATE_INFORMATION; see release.yml). Afterwards it
# checks the .zsync it made: it must name this file, point at it by its bare file name (the tools
# resolve that against the .zsync's own address, which is the release it sits in) and describe
# its exact size and SHA-1. On any failure it removes the .zsync and exits 1.
set -euo pipefail

fail() {
  echo "make-appimage-zsync: $*" >&2
  rm -f -- "${zsync:-}"
  exit 1
}

appimage="${1:?usage: make-appimage-zsync.sh <AppImage> <expected update information>}"
expected="${2:?usage: make-appimage-zsync.sh <AppImage> <expected update information>}"
[ -f "$appimage" ] || fail "$appimage is not a file"
for tool in zsyncmake readelf sha1sum; do
  command -v "$tool" >/dev/null 2>&1 || fail "$tool is not installed"
done

dir="$(dirname -- "$appimage")"
name="$(basename -- "$appimage")"
case "$name" in
  *.AppImage) ;;
  *) fail "$name does not end in .AppImage" ;;
esac
zsync="$dir/$name.zsync"
rm -f -- "$zsync"

# The update information sits in the .upd_info section of the AppImage runtime, padded with zeros.
found="$(readelf --string-dump=.upd_info -- "$appimage" 2>/dev/null | sed -n 's/^ *\[ *[0-9a-fA-F]*\] *//p')" || true
if [ -z "$found" ]; then
  fail "$name carries no update information (was LDAI_UPDATE_INFORMATION set for the build?)"
fi
if [ "$found" != "$expected" ]; then
  fail "$name carries the wrong update information: expected '$expected' but found '$found'"
fi
echo "$name carries: $found"
# The last field of the update information is the .zsync's file name, with `*` for the version.
# If the release's file names ever drift from it, the tools would not find the .zsync.
pattern="${found##*|}"
# shellcheck disable=SC2053 # the pattern is meant as a glob
[[ "$name.zsync" == $pattern ]] || fail "the update information looks for '$pattern', which does not match $name.zsync"

# `-u` with a bare name is what appimagetool writes too: the URL is relative to the .zsync.
(cd -- "$dir" && zsyncmake -u "$name" -o "$name.zsync" "$name") || fail "zsyncmake failed"
[ -s "$zsync" ] || fail "zsyncmake wrote no .zsync"

# The header is the text before the first empty line; a binary checksum table follows it.
header="$(LC_ALL=C sed -n '/^\r\{0,1\}$/q;p' "$zsync" | tr -d '\r')"
want_size="$(wc -c < "$appimage" | tr -d '[:space:]')"
want_sha1="$(sha1sum -- "$appimage" | cut -d' ' -f1)"
check() {
  local key="$1" want="$2" got
  got="$(printf '%s\n' "$header" | sed -n "s/^$key: //p")"
  [ "$got" = "$want" ] || fail "the .zsync says $key: '$got' but it must be '$want'"
}
check Filename "$name"
check URL "$name"
check Length "$want_size"
check SHA-1 "$want_sha1"

echo "wrote $name.zsync ($(wc -c < "$zsync" | tr -d '[:space:]') bytes) for $want_size bytes"
