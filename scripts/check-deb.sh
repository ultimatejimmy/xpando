#!/usr/bin/env bash
# Installs the .deb on clean Debian and Ubuntu systems (Docker) and checks that the engine and the
# app find every library and that the engine starts. Prints which systems failed; exits 1 if any.
# Needs Docker and network access. Usage: check-deb.sh <path to .deb> [image ...]
set -uo pipefail

deb="$(readlink -f "${1:?usage: check-deb.sh <deb> [image ...]}")"
shift
images=("$@")
if [ "${#images[@]}" -eq 0 ]; then
  images=(ubuntu:22.04 ubuntu:24.04 debian:12)
fi

# Runs inside the container. No recommended packages, so only the declared dependencies count.
inner='
set -u
export DEBIAN_FRONTEND=noninteractive
apt-get -o Acquire::Retries=5 update -qq >/dev/null 2>&1
# The Ubuntu project mirrors are sometimes unreachable from CI; the Azure mirror next to the runners is not.
if ! apt-cache policy libcap2-bin | grep -q "Candidate: [0-9]"; then
  echo "package lists are empty; trying the Azure mirror"
  sed -E -i "s#http://(archive|security)[.]ubuntu[.]com#http://azure.archive.ubuntu.com#g" /etc/apt/sources.list /etc/apt/sources.list.d/*.sources 2>/dev/null
  apt-get -o Acquire::Retries=5 update -qq >/dev/null 2>&1
fi
apt-cache policy libcap2-bin | grep -q "Candidate: [0-9]" || { echo "no package lists"; exit 10; }
install_deb() { apt-get -o Acquire::Retries=5 install -y --no-install-recommends --fix-missing /pkg.deb > /tmp/apt.log 2>&1; }
if ! install_deb; then
  # A mirror can list a package it no longer serves (404). Retry once from the Azure mirror.
  echo "install failed; retrying from the Azure mirror"
  tail -5 /tmp/apt.log
  sed -E -i "s#http://(archive|security)[.]ubuntu[.]com#http://azure.archive.ubuntu.com#g" /etc/apt/sources.list /etc/apt/sources.list.d/*.sources 2>/dev/null
  apt-get -o Acquire::Retries=5 update -qq >/dev/null 2>&1
  install_deb || { tail -40 /tmp/apt.log; exit 11; }
fi
status=0
for bin in /usr/bin/xpando-engine /usr/bin/xpando-engine-wayland /usr/bin/xpando-app; do
  if ldd "$bin" | grep "not found"; then
    echo "$bin has missing libraries (above)"
    status=12
  fi
done
ldd /usr/bin/xpando-engine | grep -q "lib/xpando/libwx_" || { echo "engine does not use the bundled wxWidgets"; status=13; }
/usr/bin/xpando-engine --version || status=14
ldd /usr/bin/xpando-engine-wayland | grep -q "lib/xpando/libwx_" || { echo "Wayland engine does not use the bundled wxWidgets"; status=15; }
/usr/bin/xpando-engine-wayland --version || status=16
getcap /usr/bin/xpando-engine-wayland | grep -q cap_dac_override || { echo "Wayland engine has no cap_dac_override permission"; status=17; }
for ext in xpando-focus-legacy xpando-focus; do
  dir=/usr/share/gnome-shell/extensions/$ext@xpando.app
  { [ -f "$dir/extension.js" ] && grep -q "\"uuid\": \"$ext@xpando.app\"" "$dir/metadata.json"; } || { echo "GNOME extension $ext is missing or its metadata is wrong"; status=18; }
done
exit $status
'

failed=()
for image in "${images[@]}"; do
  echo "=== $image"
  docker run --rm -v "$deb":/pkg.deb:ro "$image" bash -c "$inner"
  rc=$?
  if [ "$rc" -eq 0 ]; then
    echo "OK $image"
  else
    echo "FAILED $image (exit $rc)"
    failed+=("$image")
  fi
done

if [ "${#failed[@]}" -gt 0 ]; then
  echo "The .deb does not work on: ${failed[*]}" >&2
  exit 1
fi
echo "The .deb installs and starts on: ${images[*]}"
