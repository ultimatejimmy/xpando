//! Starting, stopping and checking xpando's engine, and starting it at sign-in.
//!
//! The engine (`xpando-engine`) is a separate program that watches the keyboard and types the
//! expansions. It is given xpando's own data folder and its own runtime folder, so it never
//! reads espanso's files or collides with a stock espanso that is also installed.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, ExitStatus, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc;
use std::time::{Duration, Instant};

use tauri::AppHandle;
use xpando_core::engine::EngineKind;
use xpando_core::serde::Serialize;
use xpando_core::shortcut;

use crate::data::data_dir;
use crate::engine::engine_status;

/// Argument that makes the app start the engine and quit, without opening a window. Used by
/// "start at sign-in".
pub const BACKGROUND_FLAG: &str = "--background";

#[derive(Debug, Clone, Serialize)]
#[serde(crate = "xpando_core::serde")]
pub struct EngineRun {
    pub running: bool,
    /// The user stopped the engine on purpose, so the app does not start it by itself.
    pub stopped_by_user: bool,
    /// Whether the engine starts when the user signs in.
    pub at_login: bool,
    /// This is the portable copy (unpacked from a zip), which keeps everything in its own folder.
    pub portable: bool,
    /// Why it is not running, in plain words, when that is known.
    pub problem: Option<String>,
    /// The desktop session is Wayland.
    pub wayland: bool,
    /// This install has the Wayland engine (the Linux package does; the AppImage does not), and
    /// it is the one in use. Without it, an X11 build cannot see typing on Wayland.
    pub wayland_engine: bool,
    /// The Wayland engine lacks the permission it needs to read the keyboard.
    pub needs_permission: bool,
}

/// Whether the session is Wayland. `XDG_SESSION_TYPE` decides; when it is not set, a
/// `WAYLAND_DISPLAY` does. Only Linux has this problem.
fn is_wayland(session_type: Option<&str>, wayland_display: Option<&str>) -> bool {
    match session_type.map(str::trim).filter(|s| !s.is_empty()) {
        Some(s) => s.eq_ignore_ascii_case("wayland"),
        None => wayland_display.is_some_and(|d| !d.trim().is_empty()),
    }
}

/// The Wayland engine installed next to the app (the Linux package only).
fn wayland_engine_path() -> Option<PathBuf> {
    if !cfg!(target_os = "linux") {
        return None;
    }
    let path = std::env::current_exe()
        .ok()?
        .parent()?
        .join("xpando-engine-wayland");
    path.is_file().then_some(path)
}

/// A system tool by full path in the usual places, so a program of the same name in the
/// current folder is never run.
pub(crate) fn system_tool(name: &str) -> Option<PathBuf> {
    ["/usr/sbin", "/sbin", "/usr/bin", "/bin"]
        .iter()
        .map(|dir| Path::new(dir).join(name))
        .find(|p| p.is_file())
}

/// Whether the Wayland engine has `cap_dac_override`, which it needs to read `/dev/input` and
/// type through `uinput`.
fn has_wayland_permission(engine: &Path) -> bool {
    let Some(getcap) = system_tool("getcap") else {
        return false;
    };
    Command::new(getcap)
        .arg(engine)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .map(|o| String::from_utf8_lossy(&o.stdout).contains("cap_dac_override"))
        .unwrap_or(false)
}

pub(crate) fn wayland_session() -> bool {
    cfg!(target_os = "linux")
        && is_wayland(
            std::env::var("XDG_SESSION_TYPE").ok().as_deref(),
            std::env::var("WAYLAND_DISPLAY").ok().as_deref(),
        )
}

pub fn runtime_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = crate::portable::local_dir(app)?.join("engine");
    fs::create_dir_all(&dir).map_err(|e| format!("Could not create {}: {e}", dir.display()))?;
    Ok(dir)
}

/// Where the engine writes the usage statistics (on this computer only, never in the data
/// folder, so a synced folder is not touched by every expansion).
pub fn stats_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(runtime_dir(app)?.join("stats"))
}

fn stopped_flag(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(crate::portable::settings_dir(app)?.join("engine-stopped"))
}

fn stopped_by_user(app: &AppHandle) -> bool {
    stopped_flag(app).map(|p| p.exists()).unwrap_or(false)
}

fn set_stopped_by_user(app: &AppHandle, stopped: bool) {
    let Ok(flag) = stopped_flag(app) else { return };
    if stopped {
        if let Some(parent) = flag.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let _ = fs::write(flag, b"");
    } else {
        let _ = fs::remove_file(flag);
    }
}

/// xpando's own engine, never a stock espanso.
fn engine_path(app: &AppHandle) -> Result<PathBuf, String> {
    // On a Wayland session the X11 engine cannot see typing, so use the Wayland one when there is one.
    if wayland_session() {
        if let Some(path) = wayland_engine_path() {
            return Ok(path);
        }
    }
    let status = engine_status(app.clone());
    match (status.kind, status.path) {
        (EngineKind::Xpando, Some(path)) => Ok(PathBuf::from(path)),
        _ => Err(
            "xpando's engine was not found next to the app. Reinstall xpando to fix this."
                .to_string(),
        ),
    }
}

fn base_command(app: &AppHandle, engine: &Path) -> Result<Command, String> {
    let data = data_dir(app)?;
    let runtime = runtime_dir(app)?;
    let mut cmd = Command::new(engine);
    cmd.env("ESPANSO_CONFIG_DIR", data)
        .env("ESPANSO_RUNTIME_DIR", runtime)
        .env("XPANDO_STATS_DIR", stats_dir(app)?)
        // The engine opens its question forms in this app (see `xpando_form` in the engine).
        .env("XPANDO_APP_EXE", app_exe()?)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    Ok(cmd)
}

/// Runs an engine command and waits a few seconds for it.
fn run_quick(mut cmd: Command, wait: Duration) -> Option<ExitStatus> {
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(cmd.status());
    });
    rx.recv_timeout(wait).ok()?.ok()
}

fn is_running(app: &AppHandle) -> bool {
    let Ok(engine) = engine_path(app) else {
        return false;
    };
    let Ok(mut cmd) = base_command(app, &engine) else {
        return false;
    };
    cmd.args(["service", "status"]);
    run_quick(cmd, Duration::from_secs(5)).is_some_and(|s| s.success())
}

/// Starts the engine and waits until it answers. It keeps running after xpando quits.
pub fn start(app: &AppHandle) -> Result<(), String> {
    if is_running(app) {
        return Ok(());
    }
    let engine = engine_path(app)?;
    let mut cmd = base_command(app, &engine)?;
    cmd.arg("daemon");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP: no console, and not tied to ours.
        cmd.creation_flags(0x0800_0000 | 0x0000_0200);
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    cmd.spawn()
        .map_err(|e| format!("Could not start the engine: {e}"))?;
    let began = Instant::now();
    while began.elapsed() < Duration::from_secs(10) {
        std::thread::sleep(Duration::from_millis(300));
        if is_running(app) {
            return Ok(());
        }
    }
    Err(format!(
        "The engine did not start. Its log is in {}.",
        runtime_dir(app)?.join("espanso.log").display()
    ))
}

fn stop(app: &AppHandle) -> Result<(), String> {
    if !is_running(app) {
        return Ok(());
    }
    let engine = engine_path(app)?;
    let mut cmd = base_command(app, &engine)?;
    cmd.args(["service", "stop"]);
    let _ = run_quick(cmd, Duration::from_secs(8));
    let began = Instant::now();
    while began.elapsed() < Duration::from_secs(6) {
        if !is_running(app) {
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(300));
    }
    Err("The engine did not stop.".to_string())
}

/// How many of the app's own stop/start/restart operations are running. While any is, the engine
/// being down is expected and the watcher below leaves it alone.
static OWN_CHANGES: AtomicUsize = AtomicUsize::new(0);

struct OwnChange;

impl OwnChange {
    fn begin() -> Self {
        OWN_CHANGES.fetch_add(1, Ordering::SeqCst);
        OwnChange
    }
}

impl Drop for OwnChange {
    fn drop(&mut self) {
        OWN_CHANGES.fetch_sub(1, Ordering::SeqCst);
    }
}

/// Quits the app when the engine goes away without the app asking for it, for example when the
/// user chooses Exit in the engine's tray menu. The window is only a view of the engine, so it
/// should not stay open once the engine is gone. Turning the engine off from the app (which is
/// remembered) keeps the window open, as does the app's own restart.
pub fn watch_engine(app: &AppHandle) {
    let mut seen_running = false;
    let mut down_polls = 0;
    loop {
        std::thread::sleep(Duration::from_secs(2));
        if OWN_CHANGES.load(Ordering::SeqCst) > 0 {
            down_polls = 0;
            continue;
        }
        if is_running(app) {
            seen_running = true;
            down_polls = 0;
        } else if seen_running && !stopped_by_user(app) {
            // Two misses in a row, so one slow status check never closes the window.
            down_polls += 1;
            if down_polls >= 2 && OWN_CHANGES.load(Ordering::SeqCst) == 0 {
                app.exit(0);
                return;
            }
        } else {
            down_polls = 0;
        }
    }
}

/// Called when the app opens: starts the engine unless the user stopped it on purpose.
pub fn start_if_wanted(app: &AppHandle) {
    if stopped_by_user(app) {
        return;
    }
    if let Err(e) = start(app) {
        // Kept for support: the Settings page shows the same text when asked to start again.
        if let Ok(dir) = crate::portable::settings_dir(app) {
            let _ = fs::create_dir_all(&dir);
            let _ = fs::write(dir.join("engine-start-error.txt"), e);
        }
    }
}

// ---- start at sign-in -------------------------------------------------------------------

#[cfg(windows)]
const RUN_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";

fn app_exe() -> Result<PathBuf, String> {
    std::env::current_exe().map_err(|e| format!("Could not find the app: {e}"))
}

#[cfg(windows)]
fn at_login() -> bool {
    use std::os::windows::process::CommandExt;
    let Ok(out) = Command::new("reg")
        .args(["query", RUN_KEY, "/v", "xpando"])
        .creation_flags(0x0800_0000)
        .output()
    else {
        return false;
    };
    if !out.status.success() {
        return false;
    }
    // A portable copy can be moved: an entry that points somewhere else is not this copy's.
    if crate::portable::is_portable() {
        let shown = String::from_utf8_lossy(&out.stdout).to_lowercase();
        return app_exe().is_ok_and(|exe| shown.contains(&exe.to_string_lossy().to_lowercase()));
    }
    true
}

#[cfg(windows)]
fn set_at_login(on: bool) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    let mut cmd = Command::new("reg");
    if on {
        let value = format!("\"{}\" {BACKGROUND_FLAG}", app_exe()?.display());
        cmd.args([
            "add", RUN_KEY, "/v", "xpando", "/t", "REG_SZ", "/d", &value, "/f",
        ]);
    } else {
        cmd.args(["delete", RUN_KEY, "/v", "xpando", "/f"]);
    }
    let out = cmd
        .creation_flags(0x0800_0000)
        .output()
        .map_err(|e| format!("Could not change the sign-in setting: {e}"))?;
    if out.status.success() || !on {
        Ok(())
    } else {
        Err("Windows did not allow xpando to start at sign-in.".to_string())
    }
}

#[cfg(target_os = "linux")]
fn autostart_file() -> Option<PathBuf> {
    let base = std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config")))?;
    Some(base.join("autostart").join("xpando.desktop"))
}

#[cfg(target_os = "linux")]
fn at_login() -> bool {
    autostart_file().is_some_and(|p| p.is_file())
}

#[cfg(target_os = "linux")]
fn set_at_login(on: bool) -> Result<(), String> {
    let file = autostart_file().ok_or("Could not find your autostart folder.")?;
    if !on {
        let _ = fs::remove_file(file);
        return Ok(());
    }
    if let Some(dir) = file.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let text = format!(
        "[Desktop Entry]\nType=Application\nName=xpando\nExec=\"{}\" {BACKGROUND_FLAG}\nX-GNOME-Autostart-enabled=true\n",
        app_exe()?.display()
    );
    fs::write(file, text).map_err(|e| e.to_string())
}

#[cfg(target_os = "macos")]
fn agent_file() -> Option<PathBuf> {
    let home = std::env::var_os("HOME")?;
    Some(PathBuf::from(home).join("Library/LaunchAgents/app.xpando.desktop.plist"))
}

#[cfg(target_os = "macos")]
fn at_login() -> bool {
    agent_file().is_some_and(|p| p.is_file())
}

#[cfg(target_os = "macos")]
fn set_at_login(on: bool) -> Result<(), String> {
    let file = agent_file().ok_or("Could not find your LaunchAgents folder.")?;
    if !on {
        let _ = fs::remove_file(file);
        return Ok(());
    }
    if let Some(dir) = file.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let text = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n<plist version=\"1.0\"><dict><key>Label</key><string>app.xpando.desktop</string><key>ProgramArguments</key><array><string>{}</string><string>{BACKGROUND_FLAG}</string></array><key>RunAtLoad</key><true/></dict></plist>\n",
        app_exe()?.display()
    );
    fs::write(file, text).map_err(|e| e.to_string())
}

// ---- commands ----------------------------------------------------------------------------

fn snapshot(app: &AppHandle, problem: Option<String>) -> EngineRun {
    let wayland = wayland_session();
    let wayland_engine = if wayland { wayland_engine_path() } else { None };
    let needs_permission = wayland_engine
        .as_deref()
        .is_some_and(|p| !has_wayland_permission(p));
    EngineRun {
        running: is_running(app),
        stopped_by_user: stopped_by_user(app),
        at_login: at_login(),
        portable: crate::portable::is_portable(),
        problem,
        wayland,
        wayland_engine: wayland_engine.is_some(),
        needs_permission,
    }
}

#[tauri::command]
pub async fn engine_run_state(app: AppHandle) -> EngineRun {
    tauri::async_runtime::spawn_blocking(move || {
        let problem = engine_path(&app).err();
        snapshot(&app, problem)
    })
    .await
    .unwrap_or(EngineRun {
        running: false,
        stopped_by_user: false,
        at_login: false,
        portable: crate::portable::is_portable(),
        problem: Some("Could not check the engine.".into()),
        wayland: wayland_session(),
        wayland_engine: false,
        needs_permission: false,
    })
}

#[tauri::command]
pub async fn engine_start(app: AppHandle) -> Result<EngineRun, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _busy = OwnChange::begin();
        set_stopped_by_user(&app, false);
        let result = start(&app);
        match result {
            Ok(()) => Ok(snapshot(&app, None)),
            Err(e) => Ok(snapshot(&app, Some(e))),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Gives the Wayland engine the permission it needs, through the system's password prompt
/// (`pkexec`), then restarts it so it takes effect. Only ever acts on the engine next to the app.
#[tauri::command]
pub async fn engine_grant_permission(app: AppHandle) -> Result<EngineRun, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _busy = OwnChange::begin();
        let engine = wayland_engine_path()
            .ok_or_else(|| "This install has no Wayland engine to give permission to.".to_string())?;
        let pkexec = system_tool("pkexec")
            .ok_or_else(|| "The pkexec program was not found, so xpando cannot ask for your password.".to_string())?;
        let setcap = system_tool("setcap").ok_or_else(|| {
            "The setcap program was not found. Install it (on Ubuntu or Debian: sudo apt install libcap2-bin).".to_string()
        })?;
        let status = Command::new(pkexec)
            .arg(setcap)
            .arg("cap_dac_override+p")
            .arg(&engine)
            .stdin(Stdio::null())
            .status()
            .map_err(|e| format!("Could not ask for permission: {e}"))?;
        if !status.success() {
            return Err("The permission was not given (the password window was closed, or the password was wrong).".to_string());
        }
        // The engine reads its permissions when it starts.
        let _ = stop(&app);
        set_stopped_by_user(&app, false);
        match start(&app) {
            Ok(()) => Ok(snapshot(&app, None)),
            Err(e) => Ok(snapshot(&app, Some(e))),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn engine_stop(app: AppHandle) -> Result<EngineRun, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _busy = OwnChange::begin();
        set_stopped_by_user(&app, true);
        let result = stop(&app);
        match result {
            Ok(()) => Ok(snapshot(&app, None)),
            Err(e) => Ok(snapshot(&app, Some(e))),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Stops the engine and quits xpando. The portable copy offers this because the engine keeps
/// its files in use after the window closes, which stops the folder being moved or deleted.
/// Unlike "turn off", it does not remember anything: the engine starts again next time.
#[tauri::command]
pub async fn engine_quit(app: AppHandle) -> Result<(), String> {
    let handle = app.clone();
    let _busy = OwnChange::begin();
    tauri::async_runtime::spawn_blocking(move || stop(&handle))
        .await
        .map_err(|e| e.to_string())??;
    app.exit(0);
    Ok(())
}

#[tauri::command]
pub async fn engine_restart(app: AppHandle) -> Result<EngineRun, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _busy = OwnChange::begin();
        set_stopped_by_user(&app, false);
        let result = stop(&app).and_then(|()| start(&app));
        match result {
            Ok(()) => Ok(snapshot(&app, None)),
            Err(e) => Ok(snapshot(&app, Some(e))),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn engine_set_at_login(app: AppHandle, on: bool) -> Result<EngineRun, String> {
    tauri::async_runtime::spawn_blocking(move || {
        set_at_login(on)?;
        Ok(snapshot(&app, None))
    })
    .await
    .map_err(|e| e.to_string())?
}

// ---- search shortcut ---------------------------------------------------------------------

fn default_yml(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(data_dir(app)?.join("config").join("default.yml"))
}

/// The shortcut that opens the search box (`OFF` when it is turned off).
#[tauri::command]
pub fn search_shortcut_get(app: AppHandle) -> Result<String, String> {
    let path = default_yml(&app)?;
    let text = fs::read_to_string(&path).unwrap_or_default();
    Ok(shortcut::read_search_shortcut(&text))
}

/// Saves a new search shortcut and restarts the engine (if it is on) so it takes effect.
#[tauri::command]
pub async fn search_shortcut_set(app: AppHandle, value: String) -> Result<String, String> {
    let value = shortcut::validate_shortcut(&value)?;
    tauri::async_runtime::spawn_blocking(move || {
        let path = default_yml(&app)?;
        let text = fs::read_to_string(&path).unwrap_or_default();
        let new_text = shortcut::set_search_shortcut(&text, &value);
        if new_text != text {
            fs::write(&path, new_text)
                .map_err(|e| format!("Could not save {}: {e}", path.display()))?;
            let _busy = OwnChange::begin();
            if is_running(&app) {
                stop(&app)?;
                start(&app)?;
            }
        }
        Ok(value)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    #[test]
    fn background_flag_is_a_plain_switch() {
        assert!(super::BACKGROUND_FLAG.starts_with("--"));
    }

    #[test]
    fn wayland_is_told_by_the_session_type_then_the_display() {
        use super::is_wayland;
        assert!(is_wayland(Some("wayland"), None));
        assert!(is_wayland(Some("Wayland"), Some(":0")));
        assert!(!is_wayland(Some("x11"), Some("wayland-0")));
        assert!(!is_wayland(Some("tty"), None));
        // No session type: a Wayland display is the only hint.
        assert!(is_wayland(None, Some("wayland-0")));
        assert!(is_wayland(Some("  "), Some("wayland-0")));
        assert!(!is_wayland(None, None));
        assert!(!is_wayland(None, Some("")));
    }
}
