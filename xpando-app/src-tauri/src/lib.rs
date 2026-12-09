mod advanced;
mod appdetect;
mod apps;
mod data;
mod edit;
mod engine;
mod engine_run;
mod folders;
mod form_window;
mod portable;
#[cfg(windows)]
mod portable_update;
mod richtext;
mod stats;
mod update;
mod vars;
mod yamledit;

use tauri::{AppHandle, Manager};

/// Reads every match file in xpando's data folder into folders of phrases (read-only).
#[tauri::command]
fn list_phrases(app: AppHandle) -> Result<Vec<xpando_core::Folder>, String> {
    let dir = data::data_dir(&app)?;
    xpando_core::load_folders(&dir).map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .on_window_event(|window, event| {
            form_window::on_window_event(window.app_handle(), window.label(), event)
        })
        .setup(|app| {
            if form_window::is_form_mode() {
                // Only the question window: no main window, no engine.
                return form_window::open(app);
            }
            let handle = app.handle().clone();
            data::repair_old_samples(&handle);
            // A portable copy that just updated itself: delete the files it moved aside.
            #[cfg(windows)]
            if portable::is_portable() {
                if let Ok(dir) = portable_update::app_dir() {
                    std::thread::spawn(move || {
                        // The old copy needs a moment to exit before its files can go.
                        std::thread::sleep(std::time::Duration::from_secs(5));
                        portable_update::clean_up(&dir);
                    });
                }
            }
            if std::env::args().any(|a| a == engine_run::BACKGROUND_FLAG) {
                // Start at sign-in: only the engine, no window.
                std::thread::spawn(move || {
                    engine_run::start_if_wanted(&handle);
                    // Only a couple of tries: this process quits as soon as the engine is up.
                    appdetect::enable_if_needed(2);
                    handle.exit(0);
                });
            } else {
                // The window is not created from the config alone, so the sign-in start above
                // never loads a web view.
                if let Some(cfg) = app.config().app.windows.first() {
                    let mut window = tauri::WebviewWindowBuilder::from_config(app.handle(), cfg)?;
                    // Portable: keep the web view's cache next to the app, not in the profile.
                    if let Some(dir) = portable::webview_dir() {
                        window = window.data_directory(dir);
                    }
                    window.build()?;
                }
                std::thread::spawn(|| appdetect::enable_if_needed(10));
                std::thread::spawn(move || {
                    engine_run::start_if_wanted(&handle);
                    engine_run::watch_engine(&handle);
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_phrases,
            form_window::form_get,
            form_window::form_fit,
            form_window::form_done,
            data::data_info,
            data::import_offer,
            data::import_espanso,
            data::skip_import,
            data::seed_samples,
            data::check_data_dir,
            data::change_data_dir,
            data::pick_folder,
            update::update_state,
            update::set_update_prefs,
            update::skip_update,
            update::check_for_update,
            update::install_update,
            advanced::get_entry_source,
            advanced::list_conflicts,
            advanced::config_path,
            engine::engine_status,
            engine_run::engine_run_state,
            engine_run::engine_start,
            engine_run::engine_stop,
            engine_run::engine_grant_permission,
            appdetect::app_detection_state,
            appdetect::app_detection_enable,
            engine_run::engine_restart,
            engine_run::engine_quit,
            engine_run::engine_set_at_login,
            engine_run::search_shortcut_get,
            engine_run::search_shortcut_set,
            engine::preview_clipboard_hack,
            engine::convert_clipboard_hack,
            edit::save_phrase,
            edit::create_phrase,
            edit::set_phrases_folder,
            edit::folder_names_get,
            edit::folder_names_set,
            edit::delete_phrase,
            yamledit::validate_entry_yaml,
            yamledit::validate_file_yaml,
            yamledit::save_entry_yaml,
            yamledit::save_file_yaml,
            yamledit::get_file_source,
            vars::get_phrase_vars,
            vars::save_phrase_vars,
            vars::create_phrase_with_vars,
            folders::list_folder_info,
            folders::create_folder,
            folders::preview_rename_folder,
            folders::rename_folder,
            folders::preview_delete_folder,
            folders::delete_folder,
            folders::preview_folder_scope,
            folders::set_folder_scope,
            folders::preview_phrase_where,
            folders::set_phrase_where,
            apps::list_running_programs,
            apps::list_installed_programs,
            apps::app_icons,
            apps::pick_program,
            stats::stats_summary,
            stats::stats_save_settings,
            stats::stats_set_enabled,
            stats::stats_reset,
            richtext::save_rich_phrase,
            richtext::create_rich_phrase,
            richtext::sanitize_html,
            richtext::plain_to_html,
            richtext::html_to_plain
        ])
        .run(tauri::generate_context!())
        .expect("error while running xpando");
}
