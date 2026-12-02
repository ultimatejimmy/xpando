//! Portable mode: the copy of xpando that is unpacked from a zip instead of installed.
//!
//! It is on when an empty file named `xpando.portable` sits next to the app (the zip contains
//! one). Then everything xpando keeps goes in `xpando-data` next to the app, and nothing is
//! written to the user's profile (`%APPDATA%`, `%LOCALAPPDATA%`), so the folder can be moved or
//! deleted whole. The decision itself lives in `xpando_core::datadir` (with its tests); this
//! file only turns it into the folders the app needs.

use std::path::PathBuf;

use tauri::{AppHandle, Manager};
use xpando_core::datadir::Env;

/// The folder that holds everything in portable mode, or `None` for a normal install.
pub fn root() -> Option<PathBuf> {
    Env::current().portable_root
}

pub fn is_portable() -> bool {
    root().is_some()
}

/// Where the settings file and the small flags live: never the data folder, so they stay put
/// when the data folder is changed.
pub fn settings_dir(app: &AppHandle) -> Result<PathBuf, String> {
    match root() {
        Some(root) => Ok(root.join("settings")),
        None => app.path().app_config_dir().map_err(|e| e.to_string()),
    }
}

/// The parent of the engine's runtime folder (logs, locks, usage statistics).
pub fn local_dir(app: &AppHandle) -> Result<PathBuf, String> {
    match root() {
        Some(root) => Ok(root),
        None => app
            .path()
            .app_local_data_dir()
            .map_err(|e| format!("Could not find a place for the engine's files: {e}")),
    }
}

/// Where the web view keeps its cache and cookies. `None` leaves it to the system (an install).
pub fn webview_dir() -> Option<PathBuf> {
    root().map(|r| r.join("webview"))
}
