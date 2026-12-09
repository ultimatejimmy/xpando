//! The form window: how the engine asks a phrase's questions (`xpando.exe --form`).
//!
//! The engine starts the app with `--form` and the form as JSON on stdin; the app shows it in
//! a small window and prints the answers as JSON on stdout (`{}` when the user cancels), then
//! exits. If anything fails the exit code is not 0 and the engine uses its plain native window
//! instead, so a phrase with a form always gets its questions asked.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use tauri::{
    AppHandle, LogicalSize, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
    WindowEvent,
};

pub const FORM_FLAG: &str = "--form";

/// The form the window shows, read from stdin at start.
pub struct FormConfig(Mutex<serde_json::Value>);

/// Whether an answer (or a cancel) has been printed already.
static ANSWERED: AtomicBool = AtomicBool::new(false);

pub fn is_form_mode() -> bool {
    std::env::args().any(|a| a == FORM_FLAG)
}

/// Reads the form from stdin and opens its window. Called from the app's setup.
pub fn open(app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input)?;
    let config: serde_json::Value = serde_json::from_str(&input)?;
    let title = config
        .get("title")
        .and_then(|t| t.as_str())
        .unwrap_or("xpando")
        .to_string();
    app.manage(FormConfig(Mutex::new(config)));

    let mut window =
        WebviewWindowBuilder::new(app, "form", WebviewUrl::App("index.html?form".into()))
            .title(title)
            .inner_size(460.0, 360.0)
            .min_inner_size(360.0, 200.0)
            .center()
            .focused(true)
            .always_on_top(true)
            .visible(false); // shown by the page once it has fitted itself to the form
    if let Some(dir) = crate::portable::webview_dir() {
        window = window.data_directory(dir);
    }
    window.build()?;
    Ok(())
}

/// A closed window is a cancelled form.
pub fn on_window_event(app: &AppHandle, label: &str, event: &WindowEvent) {
    if label == "form" && matches!(event, WindowEvent::Destroyed) {
        finish(app, None);
    }
}

fn finish(app: &AppHandle, answers: Option<HashMap<String, String>>) {
    if ANSWERED.swap(true, Ordering::SeqCst) {
        return;
    }
    let json = serde_json::to_string(&answers.unwrap_or_default()).unwrap_or_else(|_| "{}".into());
    let mut out = std::io::stdout();
    let _ = out.write_all(json.as_bytes());
    let _ = out.flush();
    app.exit(0);
}

#[tauri::command]
pub fn form_get(state: State<'_, FormConfig>) -> serde_json::Value {
    state.0.lock().map(|c| c.clone()).unwrap_or_default()
}

/// Sizes the window to the form and shows it.
#[tauri::command]
pub fn form_fit(window: WebviewWindow, width: f64, height: f64) -> Result<(), String> {
    window
        .set_size(LogicalSize::new(
            width.clamp(360.0, 900.0),
            height.clamp(160.0, 900.0),
        ))
        .map_err(|e| e.to_string())?;
    window.center().map_err(|e| e.to_string())?;
    window.show().map_err(|e| e.to_string())?;
    window.set_focus().map_err(|e| e.to_string())
}

/// `None` is a cancel.
#[tauri::command]
pub fn form_done(app: AppHandle, answers: Option<HashMap<String, String>>) {
    finish(&app, answers);
}
