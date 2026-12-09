//! xpando: shows a form in the xpando app's own window instead of the plain native one.
//!
//! The app is started in a form mode (`--form`): it reads the form as JSON on stdin, shows it,
//! and prints the answers as JSON on stdout (`{}` when cancelled). If the app can't be found or
//! doesn't answer, the caller falls back to the native window, so a form always opens.

use anyhow::Result;
use log::{info, warn};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::io::Write;
use std::path::PathBuf;
use std::process::{Command, Stdio};

use crate::gui::FormPreview;

/// Appends a line to `form-trace.log` in the runtime folder (the engine log is easy to miss).
fn trace(message: &str) {
    if let Some(dir) = std::env::var_os("ESPANSO_RUNTIME_DIR") {
        if let Ok(mut file) = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(PathBuf::from(dir).join("form-trace.log"))
        {
            let _ = writeln!(file, "{message}");
        }
    }
}

/// What came of trying the app's window.
pub enum Outcome {
    /// The user answered; an empty map means they cancelled.
    Answered(HashMap<String, String>),
    /// The window could not be used; show the native one.
    Unavailable,
}

/// The app's executable: the one that started this engine (`XPANDO_APP_EXE`), else a sibling.
fn find_app() -> Option<PathBuf> {
    if let Some(path) = std::env::var_os("XPANDO_APP_EXE") {
        let path = PathBuf::from(path);
        if path.is_file() {
            return Some(path);
        }
    }
    let exe = std::env::current_exe().ok()?;
    let dir = exe.parent()?;
    let names: &[&str] = if cfg!(windows) {
        &["xpando.exe", "xpando-app.exe"]
    } else {
        &["xpando", "xpando-app"]
    };
    let mut dirs = vec![dir];
    dirs.extend(dir.parent());
    for d in dirs {
        for name in names {
            let candidate = d.join(name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

pub fn show(
    layout: &str,
    fields: Map<String, Value>,
    preview: Option<&FormPreview>,
) -> Result<Outcome> {
    if std::env::var_os("XPANDO_NATIVE_FORM").is_some() {
        return Ok(Outcome::Unavailable);
    }
    let Some(app) = find_app() else {
        return Ok(Outcome::Unavailable);
    };

    let config = json!({
        "title": "xpando",
        "layout": layout,
        "fields": fields,
        "preview": preview.map(|p| json!({ "body": p.body, "name": p.name })),
    });

    let mut command = Command::new(app);
    command
        .arg("--form")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    crate::util::set_command_flags(&mut command);

    let mut child = match command.spawn() {
        Ok(child) => child,
        Err(error) => {
            warn!("could not start the xpando form window: {error}");
            return Ok(Outcome::Unavailable);
        }
    };
    if let Some(mut stdin) = child.stdin.take() {
        if let Err(error) = stdin.write_all(config.to_string().as_bytes()) {
            warn!("could not send the form to the xpando window: {error}");
            let _ = child.kill();
            return Ok(Outcome::Unavailable);
        }
    }
    let output = match child.wait_with_output() {
        Ok(output) => output,
        Err(error) => {
            trace(&format!("waiting for the window failed: {error}"));
            return Err(error.into());
        }
    };
    let stderr = String::from_utf8_lossy(&output.stderr);
    if !stderr.trim().is_empty() {
        warn!("the xpando form window reported: {stderr}");
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    trace(&format!(
        "window exit={:?} stdout={:?} stderr={:?}",
        output.status.code(),
        stdout,
        stderr
    ));
    if !output.status.success() || stdout.trim().is_empty() {
        info!("the xpando form window gave no answer, using the native window");
        return Ok(Outcome::Unavailable);
    }
    match serde_json::from_str::<HashMap<String, String>>(stdout.trim()) {
        Ok(answers) => Ok(Outcome::Answered(answers)),
        Err(error) => {
            warn!("the xpando form window answered with something unexpected: {error}");
            trace(&format!("unexpected answer: {error}"));
            Ok(Outcome::Unavailable)
        }
    }
}
