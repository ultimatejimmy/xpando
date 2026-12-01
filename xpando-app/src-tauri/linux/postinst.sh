#!/bin/sh
# Runs when the .deb is installed or upgraded.
#
# The Wayland engine reads the keyboard from /dev/input and types through uinput; Linux allows
# that only with this permission on the file (espanso does the same). It is set here because
# file permissions of this kind are lost whenever the file is replaced. If it cannot be set, the
# app shows a button that does it later.
set -e
engine=/usr/bin/xpando-engine-wayland
if [ -x "$engine" ] && command -v setcap >/dev/null 2>&1; then
  setcap cap_dac_override+p "$engine" || echo "xpando: could not give the Wayland engine its permission; the app will offer to do it." >&2
fi
exit 0
