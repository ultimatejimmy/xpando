# Wayland support: scope

Status: scoped, not started. Decisions below were made on 2026-12-01. Nothing here is built yet.

## Why

xpando's engine is an X11 build. On a Wayland session (Ubuntu's default) it cannot see typing, so
nothing expands. PR "Linux: curl dependency and a Wayland warning" added a banner that says so and
how to pick an X11 session at login. This document plans real Wayland support.

## Decisions

1. **`.deb` only at first.** The AppImage stays X11-only, with a clear note in the app and the
   docs. (An AppImage lives on a read-only filesystem and cannot carry the permission the Wayland
   engine needs, see "Permission".)
2. **Permission:** the `.deb` sets the engine's capability when it is installed (post-install
   script), and the app offers a button that grants it through polkit (`pkexec`) when it is
   missing, for example after the file was copied by hand.
3. **Per-app filters ("Works in") are a core feature**, so Wayland must support them where a
   desktop allows it (see "Per-app detection").
4. **Ship as a beta first** (GitHub pre-release), as for every risky change.

## How espanso's Wayland build works (checked in this repository)

- The `wayland` feature of the `espanso` crate drops X11 entirely, so Wayland needs a **second
  engine binary**; it is not a setting of the current one.
- Keys are read from `/dev/input` (evdev) and typed through a virtual keyboard (`uinput`). That
  needs the Linux capability `CAP_DAC_OVERRIDE` on the engine file (espanso's own deb and rpm set
  it; see `espanso/src/capabilities/linux.rs`). The engine raises it only while it needs it.
- The clipboard uses the `wl-copy` and `wl-paste` programs, so `wl-clipboard` is required
  (`espanso-clipboard/src/wayland`).
- App detection for the focused window (`espanso-info/src/wayland`): KDE through `kdotool`,
  wlroots desktops (Sway, Hyprland, labwc, ...) through `wlrctl`, Niri through `niri msg`. Any other
  desktop, GNOME included, gets an empty provider (no app information).

## Per-app detection: GNOME

Tested on a GNOME 42.9 virtual machine (Ubuntu 22.04):

- `org.gnome.Shell.Introspect.GetWindows` returns `AccessDenied: GetWindows is not allowed`.
- `org.gnome.Shell.Eval` returns `(false, '')`.

So GNOME gives ordinary programs no way to read the focused app; only a Shell extension can.
Third-party extensions exist (Window Calls Extended, Focused Window D-Bus) but none covers every
GNOME version, so xpando **ships its own very small extension**: it reports the focused window's
class, title and executable. Consequences:

- The extension's `metadata.json` lists the GNOME versions it supports, and it needs a check and
  an update for each Ubuntu / GNOME release (a standing maintenance cost).
- GNOME on Wayland loads an extension only after the user logs out and in again.
- The `.deb` installs it system-wide; xpando tells the user to enable it (or enables it for
  them) and to log in again.
- The engine gets a GNOME provider in `espanso-info/src/wayland` that asks the extension (D-Bus).

On a Wayland desktop without detection (other desktops, or GNOME without the extension) the app
must say so: "Your desktop does not tell xpando which app you are in, so phrases limited to apps
cannot work here." "Only these apps" phrases then never expand, which is the safe failure.
xpando itself cannot create "everywhere except these apps" folders, but imported or hand-edited
espanso configs can contain them; those would expand in the excluded apps without detection, so
the existing note for such folders must also warn on these desktops.

## Work

1. **Engine build.** `scripts/build-engine.sh` and the CI build a second engine with
   `--features wayland` (needs `libxkbcommon` and the Wayland client libraries to build), named
   `xpando-engine-wayland-<triple>`. `tauri.release.conf.json` lists both sidecars.
2. **Packaging (`.deb`).** Bundle the wxWidgets libraries for both engines (the mechanism in
   [ENGINE.md](ENGINE.md)), depend on `wl-clipboard`, set `cap_dac_override=p` on the Wayland
   engine in the post-install script, install the GNOME extension. Extend
   `scripts/check-deb.sh` and `deb-check.yml` to check both engines.
3. **App.** Pick the engine from the session type (`engine_run.rs`; the Wayland check already
   exists), start/stop/status for either, detect the missing capability and offer the `pkexec`
   button, change the banner into a "Wayland support" notice, and the "no app detection" messages.
4. **Detection.** Check `kdotool` / `wlrctl` / `niri` at startup and tell the user when a helper
   program is missing (the engine only logs it). GNOME provider and extension as above.
5. **Tests.** Unit tests for engine selection, capability detection and the messages. CI can
   build and package but cannot test typing (no input devices on a runner), so typing is tested by
   hand on an Ubuntu VM in a Wayland session, then on a KDE or wlroots desktop if one is available.
6. **Docs.** Wiki page, release notes, README. Say what works where.

## Risks and unknowns

- **Security.** `CAP_DAC_OVERRIDE` bypasses file permissions. Keep espanso's behavior (raised only
  when needed) and describe it plainly in the docs.
- **Keyboard layouts.** The Wayland engine needs the layout configured for non-US keyboards; to be
  tested.
- **Typing on different compositors** (GNOME, KDE, wlroots) can differ; only real testing shows.
- **Extension upkeep** per GNOME release, and extension review rules if it is ever published on
  extensions.gnome.org.
- **Package size.** A second engine adds roughly the size of the current one to the download.
- **Not verified:** how the engine behaves with no app information beyond reading the code; the
  extension has not been written or tested.

## Order

1. Wayland engine, `.deb` packaging, capability and button (KDE, wlroots and Niri filters work
   with their helper programs).
2. GNOME extension and provider, tested on the GNOME 42 VM and on a newer GNOME.
3. Messages for desktops without detection; beta; then stable.
