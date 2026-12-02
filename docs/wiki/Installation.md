# Installation

xpando is free. Download it from the [latest release](https://github.com/ultimatejimmy/xpando/releases/latest) on GitHub.

> **Status: early development.** Windows is the main target and the best tested. macOS and Linux builds are made on every release, but they get much less hands-on testing. If something does not work there, please [open an issue](https://github.com/ultimatejimmy/xpando/issues).

## Which file do I download?

Every release has these files. `<version>` is the release date, for example `2026.11.24` (see [Updates](Updates) for how versions are named).

| System | File | What it is |
|---|---|---|
| Windows | `xpando_<version>_x64-setup.exe` | The installer |
| Windows | `xpando_<version>_x64-portable.zip` | No installer: unpack it and run it ([details](#windows-portable-no-install)) |
| macOS | `xpando_<version>_universal.dmg` | One disk image for Apple Silicon and Intel Macs |
| Linux | `xpando_<version>_amd64.deb` | Package for Debian and Ubuntu |
| Linux | `xpando_<version>_amd64.AppImage` | A single file that runs on most distributions |
| All | `SHA256SUMS.txt` | Checksums, so you can check your download |

Other files on the release page (`.sig` files, `latest.json`, `.app.tar.gz`) are used by xpando's own updater. You can ignore them.

Sometimes the macOS file is missing from a release for a while. The release notes say so when that happens.

## Windows

1. Download `xpando_<version>_x64-setup.exe`.
2. Optional but recommended: [check the download](#check-your-download).
3. Run the installer and follow the steps.
4. Start xpando from the Start menu.

### "Windows protected your PC"

The Windows installer is **not code-signed yet**. Because of that, Windows SmartScreen can show a blue "Windows protected your PC" window the first time you run it. That is expected for now.

To go on, choose **More info**, then **Run anyway**. If you want extra certainty, check the download against `SHA256SUMS.txt` first (below).

## Windows portable (no install)

If you cannot or do not want to install programs, use the zip instead.

1. Download `xpando_<version>_x64-portable.zip` and unpack it to any folder (a USB stick or a folder you own works).
2. Run `xpando.exe` in that folder.

What to know:

* **Everything stays in the folder.** Your phrases, settings and the engine's files go in `xpando-data` next to `xpando.exe`. Nothing is written to your Windows user profile. To move to another computer or make a backup, copy the whole folder. Keep the file `xpando.portable` next to `xpando.exe`: it is what switches this mode on.
* **Closing the window does not stop expansion.** The engine keeps running so your phrases still work. Before you move or delete the folder (or remove the USB stick), open Settings and choose **Turn off and quit**.
* **Do not run two copies at once.** If the installed xpando (or espanso) is also running, turn one off, or both will expand your triggers.
* **Updates work like the installed app.** The portable copy tells you when a new version is out. **Update now** downloads the signed zip, replaces the program files in your folder and restarts xpando; `xpando-data` is never touched, and a failed update changes nothing. (A copy from before this existed opens the release page once: download the zip and unpack it over your folder.)
* **Start at sign-in** is off by default. If you turn it on, Windows remembers the folder xpando is in; turn it off before you delete the folder, and on again if you move it.
* The same "Windows protected your PC" notice as the installer can appear (see above).

## macOS

macOS builds are **not signed or notarized** (this is a deliberate choice, not a mistake).

1. Download `xpando_<version>_universal.dmg` and open it.
2. Drag xpando to your **Applications** folder.
3. The first time, **right-click** (or Control-click) xpando in Applications and choose **Open**. Then confirm. Double-clicking an unsigned app is blocked by macOS.

xpando watches what you type to notice a trigger, so macOS may ask you to allow it in **System Settings, Privacy and Security** (for example Accessibility and Input Monitoring). If triggers do nothing, check those lists first.

macOS support is the least tested. Please report problems.

## Linux

**Debian and Ubuntu (`.deb`):**

```bash
sudo apt install ./xpando_<version>_amd64.deb
```

**Any distribution (`.AppImage`):**

```bash
chmod +x xpando_<version>_amd64.AppImage
./xpando_<version>_amd64.AppImage
```

Good to know:

* The engine needs the wxWidgets 3 GTK library from your distribution. How the `.deb` and AppImage provide it is still an open item in the project notes, so if xpando will not start, install that library and try again (the package name differs between distributions).
* The `.deb` works on both X11 and Wayland sessions. The AppImage works on X11 only for now: on Wayland it shows a warning and phrases cannot expand, so use the `.deb` or choose an X11 session at the login screen (on Ubuntu: the gear icon, then **Ubuntu on Xorg**).
* An AppImage can update itself. A copy installed from the `.deb` cannot. For it, xpando opens the release page in your browser. See [Updates](Updates).

### Wayland and GNOME (`.deb`)

Ubuntu uses Wayland by default. A normal X11 engine cannot see typing there, so the `.deb` also includes an engine made for Wayland, and xpando uses it automatically when it detects a Wayland session.

* **Permission to read the keyboard.** On Wayland the engine reads the keyboard directly, which Linux only allows with a permission. The `.deb` sets it when it is installed. If it is missing (for example after the file was copied by hand), xpando shows a banner with an **Allow** button. Click it and enter your password once.
* **Clipboard.** The `.deb` installs `wl-clipboard` for you; the engine uses it to paste.
* **Phrases limited to some apps (Works in).** Wayland normally does not tell programs which app is in front. On **GNOME**, xpando installs a small extension for GNOME 42 to 48 that fixes this. After installing the `.deb`, **log out and back in once**, then open **Settings** and use **Turn on** next to **App detection**. The extension only writes the name, title and process of the app in front to a private file on your computer. Nothing is sent anywhere. Until App detection is on, phrases that work only in certain apps do not expand on GNOME.
* **Other Wayland desktops.** KDE, Sway, Hyprland, labwc and Niri can tell xpando which app is in front if their helper program is installed (`kdotool`, `wlrctl` or `niri`). These desktops are not tested yet.
* The GNOME 45 and later extension, and the **Turn on** button, have had little testing so far. Please report problems.

## Check your download

Each release has `SHA256SUMS.txt`. It lists a checksum for every file, one per line: a long hexadecimal number, two spaces, then the file name.

**Windows (PowerShell):**

```powershell
Get-FileHash .\xpando_<version>_x64-setup.exe -Algorithm SHA256
```

Open `SHA256SUMS.txt` and find the line for your file. The `Hash` value PowerShell prints must be the same as the number on that line. Capital and small letters do not matter. If it differs, delete the file and download it again.

**macOS:**

```bash
shasum -a 256 xpando_<version>_universal.dmg
```

**Linux:**

```bash
sha256sum -c SHA256SUMS.txt --ignore-missing
```

## After installing

* When you open xpando it starts its **engine**, the background program that watches your typing. The engine keeps running after you close the xpando window, so your phrases keep working.
* To start xpando's engine automatically when you sign in, see [Settings and Data Folder](Settings-and-Data-Folder).
* Coming from espanso? xpando offers to copy your phrases the first time it starts. See [Migrating from espanso](Migrating-from-espanso).

Next: [Getting Started](Getting-Started).

---

Related pages: [Getting Started](Getting-Started) | [Updates](Updates) | [Migrating from espanso](Migrating-from-espanso) | [Troubleshooting](Troubleshooting)
