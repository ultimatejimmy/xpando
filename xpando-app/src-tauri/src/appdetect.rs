//! App detection on GNOME with Wayland.
//!
//! GNOME gives other programs no way to ask which window has the focus, and phrases limited to
//! some apps need that. xpando ships a small GNOME Shell extension (`gnome-extension/`) that writes
//! the focused window to a file the engine reads. This module tells the window whether the
//! extension is installed, known to the running shell, and turned on, and turns it on.
//! See `docs/xpando/WAYLAND.md`.

use std::path::PathBuf;
use std::process::{Command, Stdio};

use xpando_core::serde::Serialize;

use crate::engine_run::{system_tool, wayland_session};

/// The extension for GNOME Shell 42 to 44 (the old extension format).
const LEGACY: &str = "xpando-focus-legacy@xpando.app";
/// The extension for GNOME Shell 45 and later (the module format).
const ESM: &str = "xpando-focus@xpando.app";

#[derive(Debug, Clone, Default, Serialize)]
#[serde(crate = "xpando_core::serde")]
pub struct AppDetection {
    /// A GNOME Wayland session, where the engine needs the extension for per-app phrases.
    pub applicable: bool,
    /// The extension is turned on.
    pub on: bool,
    /// The shell knows the extension (it is installed and the session started after that).
    pub known: bool,
    /// The extension's files are installed.
    pub installed: bool,
    /// Why it cannot work, in plain words, when that is known.
    pub problem: Option<String>,
}

/// Whether `XDG_CURRENT_DESKTOP` (for example `ubuntu:GNOME`) names GNOME.
fn is_gnome(desktop: &str) -> bool {
    desktop
        .split(':')
        .any(|part| part.eq_ignore_ascii_case("gnome"))
}

/// The major version in `gnome-shell --version` (`GNOME Shell 42.9`).
fn shell_major(version_output: &str) -> Option<u32> {
    version_output
        .split_whitespace()
        .last()?
        .split('.')
        .next()?
        .parse()
        .ok()
}

/// Which of the two extensions fits this GNOME Shell, if any.
fn extension_for(major: u32) -> Option<&'static str> {
    match major {
        42..=44 => Some(LEGACY),
        45..=48 => Some(ESM),
        _ => None,
    }
}

/// Whether `gnome-extensions info` says the extension is running.
fn info_says_on(info: &str) -> bool {
    info.lines().any(|line| {
        let line = line.trim();
        line.strip_prefix("State:")
            .is_some_and(|s| matches!(s.trim(), "ENABLED" | "ACTIVE"))
    })
}

fn run(tool: &str, args: &[&str]) -> Option<(bool, String)> {
    let path = system_tool(tool)?;
    let out = Command::new(path)
        .args(args)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    Some((
        out.status.success(),
        String::from_utf8_lossy(&out.stdout).into_owned(),
    ))
}

fn extension_dirs(uuid: &str) -> Vec<PathBuf> {
    let mut dirs = vec![PathBuf::from("/usr/share/gnome-shell/extensions").join(uuid)];
    if let Some(home) = std::env::var_os("HOME") {
        dirs.push(
            PathBuf::from(home)
                .join(".local/share/gnome-shell/extensions")
                .join(uuid),
        );
    }
    dirs
}

fn current() -> AppDetection {
    let desktop = std::env::var("XDG_CURRENT_DESKTOP").unwrap_or_default();
    if !wayland_session() || !is_gnome(&desktop) {
        return AppDetection::default();
    }
    let mut state = AppDetection {
        applicable: true,
        ..AppDetection::default()
    };
    let Some(major) = run("gnome-shell", &["--version"]).and_then(|(_, v)| shell_major(&v)) else {
        state.problem = Some("Could not find out which GNOME version this is.".into());
        return state;
    };
    let Some(uuid) = extension_for(major) else {
        state.problem = Some(format!(
            "xpando's app detection does not support GNOME {major} yet."
        ));
        return state;
    };
    state.installed = extension_dirs(uuid).iter().any(|d| d.is_dir());
    if let Some((true, info)) = run("gnome-extensions", &["info", uuid]) {
        state.known = true;
        state.on = info_says_on(&info);
    }
    state
}

/// The uuid of the extension for this GNOME, only when it can be turned on from here.
fn enableable() -> Result<&'static str, String> {
    let state = current();
    if !state.applicable {
        return Err("App detection is only needed on GNOME with Wayland.".into());
    }
    if let Some(problem) = state.problem {
        return Err(problem);
    }
    if !state.known {
        return Err(if state.installed {
            "Log out and back in once, then try again: GNOME only finds new extensions when you sign in.".into()
        } else {
            "xpando's app detection is not installed. It comes with the .deb package.".into()
        });
    }
    let major = run("gnome-shell", &["--version"])
        .and_then(|(_, v)| shell_major(&v))
        .ok_or_else(|| "Could not find out which GNOME version this is.".to_string())?;
    extension_for(major).ok_or_else(|| "This GNOME version is not supported yet.".to_string())
}

/// Turns the extension on by itself, so nobody has to find the button. Called from a background
/// thread when the app starts. GNOME may still be loading its extensions right after sign-in, so
/// up to `tries` attempts are made, three seconds apart. Does nothing off GNOME Wayland, when the
/// extension is not installed, when GNOME does not know it yet (that needs a new login) or when it
/// is already on.
pub fn enable_if_needed(tries: u32) {
    for _ in 0..tries {
        let state = current();
        if !state.applicable || state.problem.is_some() || !state.installed || state.on {
            return;
        }
        if state.known {
            if let Ok(uuid) = enableable() {
                let _ = run("gnome-extensions", &["enable", uuid]);
            }
            return;
        }
        std::thread::sleep(std::time::Duration::from_secs(3));
    }
}

#[tauri::command]
pub async fn app_detection_state() -> AppDetection {
    tauri::async_runtime::spawn_blocking(current)
        .await
        .unwrap_or_default()
}

/// Turns the extension on. It takes effect at once; no new login is needed once the shell knows it.
#[tauri::command]
pub async fn app_detection_enable() -> Result<AppDetection, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let uuid = enableable()?;
        match run("gnome-extensions", &["enable", uuid]) {
            Some((true, _)) => Ok(current()),
            _ => Err("GNOME did not turn the extension on.".to_string()),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gnome_is_found_in_the_desktop_name() {
        assert!(is_gnome("GNOME"));
        assert!(is_gnome("ubuntu:GNOME"));
        assert!(is_gnome("GNOME-Flashback:GNOME"));
        assert!(!is_gnome("KDE"));
        assert!(!is_gnome("X-Cinnamon"));
        assert!(!is_gnome(""));
    }

    #[test]
    fn the_shell_version_gives_the_major() {
        assert_eq!(shell_major("GNOME Shell 42.9\n"), Some(42));
        assert_eq!(shell_major("GNOME Shell 46.0"), Some(46));
        assert_eq!(shell_major("GNOME Shell 45"), Some(45));
        assert_eq!(shell_major(""), None);
        assert_eq!(shell_major("not a version"), None);
    }

    #[test]
    fn each_gnome_gets_the_extension_written_for_it() {
        assert_eq!(extension_for(41), None);
        assert_eq!(extension_for(42), Some(LEGACY));
        assert_eq!(extension_for(44), Some(LEGACY));
        assert_eq!(extension_for(45), Some(ESM));
        assert_eq!(extension_for(48), Some(ESM));
        assert_eq!(extension_for(49), None);
    }

    #[test]
    fn extension_info_is_read_for_its_state() {
        let on = "xpando-focus@xpando.app\n  Name: xpando focused window\n  State: ENABLED\n";
        assert!(info_says_on(on));
        assert!(info_says_on("  State: ACTIVE"));
        assert!(!info_says_on("  State: DISABLED\n"));
        assert!(!info_says_on("  State: ERROR\n"));
        assert!(!info_says_on("State: ENABLEDX"));
        assert!(!info_says_on(""));
    }
}
