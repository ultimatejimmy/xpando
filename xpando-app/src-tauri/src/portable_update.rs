//! Updating the portable copy in place (Windows). The installer cannot be used: it would put a
//! second, normal copy of xpando in Program Files. Instead the signed portable zip (already
//! downloaded and checked by `update.rs`) is unpacked next to the app and its program files
//! replace the running ones.
//!
//! A running `.exe` cannot be overwritten on Windows but it CAN be renamed, so each file is
//! moved aside to `<name>.old`, the new one takes its name, and the new copy is started. The
//! `.old` files are deleted at the next start. If any step fails, every file is put back, so a
//! failed update leaves the copy as it was. Only the program files are touched; `xpando.portable`
//! and the `xpando-data` folder (the user's phrases and settings) are never read or written here.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

/// Program files taken from the zip. The first two must be in it.
const REQUIRED: [&str; 2] = ["xpando.exe", "xpando-engine.exe"];
const OPTIONAL: [&str; 1] = ["README.txt"];
/// Where the zip is unpacked, inside the app folder so a rename never crosses a drive.
const STAGING: &str = "xpando-update-new";
const OLD_SUFFIX: &str = ".old";

fn files() -> impl Iterator<Item = &'static str> {
    REQUIRED.iter().chain(OPTIONAL.iter()).copied()
}

/// The folder the running copy lives in.
pub fn app_dir() -> Result<PathBuf, String> {
    let exe =
        std::env::current_exe().map_err(|e| format!("Could not find xpando's folder: {e}"))?;
    exe.parent()
        .map(Path::to_path_buf)
        .ok_or_else(|| "Could not find xpando's folder.".to_string())
}

#[cfg(windows)]
fn quiet(cmd: &mut Command) -> &mut Command {
    use std::os::windows::process::CommandExt;
    cmd.creation_flags(0x0800_0000) // CREATE_NO_WINDOW
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
}

#[cfg(not(windows))]
fn quiet(cmd: &mut Command) -> &mut Command {
    cmd.stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
}

/// Unpacks `zip` into `dest` with the system's own tools: `tar.exe` (Windows 10 and later), or
/// PowerShell's `Expand-Archive` where it is missing.
fn extract(zip: &Path, dest: &Path) -> Result<(), String> {
    let tar = std::env::var_os("SystemRoot")
        .map(|r| PathBuf::from(r).join("System32").join("tar.exe"))
        .filter(|p| p.is_file());
    let mut cmd = if let Some(tar) = tar {
        let mut c = Command::new(tar);
        c.arg("-xf").arg(zip).arg("-C").arg(dest);
        c
    } else {
        let mut c = Command::new("powershell.exe");
        c.args(["-NoProfile", "-NonInteractive", "-Command"])
            .arg("Expand-Archive -LiteralPath $env:XPANDO_ZIP -DestinationPath $env:XPANDO_DEST -Force")
            .env("XPANDO_ZIP", zip)
            .env("XPANDO_DEST", dest);
        c
    };
    let out = quiet(&mut cmd)
        .output()
        .map_err(|e| format!("The update could not be unpacked: {e}"))?;
    if out.status.success() {
        Ok(())
    } else {
        Err(format!(
            "The update could not be unpacked: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        ))
    }
}

/// One file that has been replaced, so it can be put back.
struct Swapped {
    target: PathBuf,
    backup: PathBuf,
    /// The file existed before (the optional README may not have).
    had_old: bool,
}

fn put_back(done: &[Swapped]) {
    for s in done.iter().rev() {
        let _ = fs::remove_file(&s.target);
        if s.had_old {
            let _ = fs::rename(&s.backup, &s.target);
        }
    }
}

/// Replaces the program files of `app_dir` with the ones in `staged`. All or nothing.
pub fn swap_in(app_dir: &Path, staged: &Path) -> Result<(), String> {
    for name in REQUIRED {
        if !staged.join(name).is_file() {
            return Err(format!(
                "The update is missing {name}, so nothing was changed."
            ));
        }
    }
    let mut done: Vec<Swapped> = Vec::new();
    for name in files() {
        let new = staged.join(name);
        if !new.is_file() {
            continue;
        }
        let target = app_dir.join(name);
        let backup = app_dir.join(format!("{name}{OLD_SUFFIX}"));
        let had_old = target.is_file();
        let step = (|| -> std::io::Result<()> {
            if backup.exists() {
                fs::remove_file(&backup)?;
            }
            if had_old {
                fs::rename(&target, &backup)?;
            }
            Ok(())
        })();
        if let Err(e) = step {
            put_back(&done);
            return Err(format!(
                "xpando could not replace {name} ({e}). Is the folder read-only or is xpando also open elsewhere? Nothing was changed."
            ));
        }
        // From here `name` counts as touched, so a failure puts it back as well.
        done.push(Swapped {
            target: target.clone(),
            backup,
            had_old,
        });
        if let Err(e) = fs::rename(&new, &target) {
            put_back(&done);
            return Err(format!(
                "xpando could not put the new {name} in place ({e}). Nothing was changed."
            ));
        }
    }
    Ok(())
}

/// The folder that holds the program files inside the unpacked zip: the unpack folder itself, or
/// the one folder the release zip wraps everything in (`xpando_<version>_x64-portable`).
fn payload_root(unpacked: &Path) -> Result<PathBuf, String> {
    if unpacked.join(REQUIRED[0]).is_file() {
        return Ok(unpacked.to_path_buf());
    }
    let mut dirs = fs::read_dir(unpacked)
        .map_err(|e| format!("The unpacked update could not be read: {e}"))?
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_dir());
    match (dirs.next(), dirs.next()) {
        (Some(only), None) if only.join(REQUIRED[0]).is_file() => Ok(only),
        _ => Err(format!(
            "The update does not contain {}, so nothing was changed.",
            REQUIRED[0]
        )),
    }
}

/// Unpacks `zip` and swaps its program files in. The caller stops the engine in between
/// (see `before_swap`) because the engine's exe is replaced too.
pub fn apply(zip: &Path, app_dir: &Path, before_swap: impl FnOnce()) -> Result<(), String> {
    let staged = app_dir.join(STAGING);
    let _ = fs::remove_dir_all(&staged);
    fs::create_dir(&staged).map_err(|e| {
        format!("xpando could not make a folder for the update next to itself ({e}). Is the folder read-only?")
    })?;
    let result = extract(zip, &staged).and_then(|()| {
        let root = payload_root(&staged)?;
        // Fail early, before anything is stopped.
        for name in REQUIRED {
            if !root.join(name).is_file() {
                return Err(format!(
                    "The update is missing {name}, so nothing was changed."
                ));
            }
        }
        before_swap();
        swap_in(app_dir, &root)
    });
    let _ = fs::remove_dir_all(&staged);
    result
}

/// Starts the freshly installed copy. The old one exits right after this.
pub fn relaunch(app_dir: &Path) -> Result<(), String> {
    let mut cmd = Command::new(app_dir.join("xpando.exe"));
    cmd.current_dir(app_dir)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // DETACHED_PROCESS: the new copy does not depend on this one's console.
        cmd.creation_flags(0x0000_0008);
    }
    cmd.spawn().map(|_| ()).map_err(|e| {
        format!(
            "The update was installed, but xpando could not start again ({e}). Start it by hand."
        )
    })
}

/// Deletes what an earlier update left (`*.old` and a half-unpacked folder). Called at start;
/// a file that is still in use is simply tried again next time.
pub fn clean_up(app_dir: &Path) {
    for name in files() {
        let _ = fs::remove_file(app_dir.join(format!("{name}{OLD_SUFFIX}")));
    }
    let _ = fs::remove_dir_all(app_dir.join(STAGING));
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("xpando-pu-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&p);
        fs::create_dir_all(&p).unwrap();
        p
    }

    fn write(dir: &Path, name: &str, text: &str) {
        fs::write(dir.join(name), text).unwrap();
    }

    fn read(dir: &Path, name: &str) -> String {
        fs::read_to_string(dir.join(name)).unwrap()
    }

    /// An app folder with the user's data and a staged update.
    fn setup(tag: &str) -> (PathBuf, PathBuf) {
        let app = temp(&format!("{tag}-app"));
        write(&app, "xpando.exe", "old app");
        write(&app, "xpando-engine.exe", "old engine");
        write(&app, "README.txt", "old readme");
        write(&app, "xpando.portable", "");
        fs::create_dir(app.join("xpando-data")).unwrap();
        write(&app.join("xpando-data"), "mine.yml", "my phrases");
        let staged = app.join(STAGING);
        fs::create_dir(&staged).unwrap();
        write(&staged, "xpando.exe", "new app");
        write(&staged, "xpando-engine.exe", "new engine");
        write(&staged, "README.txt", "new readme");
        write(&staged, "xpando.portable", "from the zip");
        (app, staged)
    }

    #[test]
    fn swap_replaces_the_program_files_and_keeps_the_users_files() {
        let (app, staged) = setup("ok");
        swap_in(&app, &staged).unwrap();
        assert_eq!(read(&app, "xpando.exe"), "new app");
        assert_eq!(read(&app, "xpando-engine.exe"), "new engine");
        assert_eq!(read(&app, "README.txt"), "new readme");
        // The marker is not taken from the zip, and the data is untouched.
        assert_eq!(read(&app, "xpando.portable"), "");
        assert_eq!(read(&app.join("xpando-data"), "mine.yml"), "my phrases");
        // The old files wait next to the new ones until the next start.
        assert_eq!(read(&app, "xpando.exe.old"), "old app");
        clean_up(&app);
        assert!(!app.join("xpando.exe.old").exists());
        assert!(!app.join(STAGING).exists());
        assert_eq!(read(&app, "xpando.exe"), "new app");
        let _ = fs::remove_dir_all(&app);
    }

    #[test]
    fn a_zip_without_the_engine_changes_nothing() {
        let (app, staged) = setup("missing");
        fs::remove_file(staged.join("xpando-engine.exe")).unwrap();
        assert!(swap_in(&app, &staged).is_err());
        assert_eq!(read(&app, "xpando.exe"), "old app");
        assert_eq!(read(&app, "xpando-engine.exe"), "old engine");
        let _ = fs::remove_dir_all(&app);
    }

    #[test]
    fn a_failure_part_way_puts_every_file_back() {
        let (app, staged) = setup("rollback");
        // The first file (xpando.exe) is swapped; then the engine step fails because its backup
        // name is taken by a non-empty folder that cannot be deleted as a file.
        let blocker = app.join("xpando-engine.exe.old");
        fs::create_dir(&blocker).unwrap();
        write(&blocker, "x", "x");
        assert!(swap_in(&app, &staged).is_err());
        assert_eq!(read(&app, "xpando.exe"), "old app");
        assert_eq!(read(&app, "xpando-engine.exe"), "old engine");
        assert_eq!(read(&app, "README.txt"), "old readme");
        assert!(!app.join("xpando.exe.old").exists());
        let _ = fs::remove_dir_all(&app);
    }

    #[cfg(windows)]
    #[test]
    fn a_zip_is_unpacked_and_swapped_in() {
        let (app, staged) = setup("zip");
        // Build a real zip from the staged files with the system's own tar (it writes zips).
        // The release zip wraps the files in one folder, like this.
        let wrapper = app.join("xpando_9_x64-portable");
        fs::rename(&staged, &wrapper).unwrap();
        let zip = temp("zip-file").join("update.zip");
        let status = Command::new("tar")
            .arg("-a")
            .arg("-cf")
            .arg(&zip)
            .arg("-C")
            .arg(&app)
            .arg("xpando_9_x64-portable")
            .status();
        if !status.is_ok_and(|s| s.success()) {
            return; // no tar on this machine
        }
        fs::remove_dir_all(&wrapper).unwrap();
        let mut stopped = false;
        apply(&zip, &app, || stopped = true).unwrap();
        assert!(stopped);
        assert_eq!(read(&app, "xpando.exe"), "new app");
        assert_eq!(read(&app.join("xpando-data"), "mine.yml"), "my phrases");
        assert!(!app.join(STAGING).exists());
        let _ = fs::remove_dir_all(&app);
    }
}
