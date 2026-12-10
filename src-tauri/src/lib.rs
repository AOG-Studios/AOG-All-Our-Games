mod artwork;
mod database;
mod detectors;
mod epic_legendary;
mod games;
mod launcher;
mod steam_account;
mod updater;

use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::collections::{HashMap, HashSet};
use std::process::Child;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager};

pub struct AppState {
    database: Mutex<rusqlite::Connection>,
    running: Mutex<HashMap<String, Child>>,
    closing_monitors: Mutex<HashSet<String>>,
    activity_monitors: Mutex<HashSet<String>>,
    scan: Mutex<()>,
    watcher: Mutex<Option<RecommendedWatcher>>,
}

#[tauri::command]
fn list_games(state: tauri::State<'_, AppState>) -> Result<Vec<games::Game>, String> {
    let connection = state
        .database
        .lock()
        .map_err(|error| format!("Could not access the library database: {error}"))?;
    database::list_games(&connection).map_err(|error| error.to_string())
}

#[tauri::command]
async fn game_artwork(platform: String, app_id: String) -> Result<Option<String>, String> {
    artwork::game_cover(&platform, &app_id).await
}

#[tauri::command]
async fn epic_game_details(
    id: String,
    state: tauri::State<'_, AppState>,
) -> Result<Option<artwork::EpicGameDetails>, String> {
    let app_id = {
        let connection = state
            .database
            .lock()
            .map_err(|error| format!("Could not access the library database: {error}"))?;
        let game = database::get_game(&connection, &id).map_err(|error| error.to_string())?;
        if game.platform != "Epic Games" {
            return Err("Epic store details are only available for Epic Games titles.".to_string());
        }
        game.app_id
            .ok_or_else(|| "Epic did not provide an application ID for this game.".to_string())?
    };
    artwork::epic_game_details(&app_id).await
}

#[tauri::command]
async fn scan_library(app: tauri::AppHandle) -> Result<detectors::ScanSummary, String> {
    let summary = scan_and_update(app.clone()).await?;
    app.emit("library-updated", ())
        .map_err(|error| format!("The library updated, but its notification failed: {error}"))?;
    Ok(summary)
}

async fn scan_and_update(app: tauri::AppHandle) -> Result<detectors::ScanSummary, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let _scan = state
            .scan
            .lock()
            .map_err(|error| format!("Could not coordinate library scans: {error}"))?;
        let scanned = detectors::scan_all().map_err(|error| error.to_string())?;
        let connection = state
            .database
            .lock()
            .map_err(|error| format!("Could not access the library database: {error}"))?;
        database::synchronize_games(
            &connection,
            &scanned.games,
            &scanned.launchers,
            &scanned.failed_platforms,
        )
        .map_err(|error| format!("Could not update the library: {error}"))?;
        Ok(detectors::ScanSummary {
            games_found: scanned.games.len(),
            launchers: scanned.launchers,
            warnings: scanned.warnings,
        })
    })
    .await
    .map_err(|error| format!("The library scan could not finish: {error}"))?
}

fn start_library_watcher(app: tauri::AppHandle) -> Option<RecommendedWatcher> {
    let paths = detectors::watch_paths();
    if paths.is_empty() {
        return None;
    }

    let (sender, receiver) = std::sync::mpsc::channel();
    let mut watcher =
        match notify::recommended_watcher(move |result: notify::Result<Event>| match result {
            Ok(event)
                if !matches!(event.kind, EventKind::Access(_))
                    && event.paths.iter().any(|path| is_manifest_path(path)) =>
            {
                let _ = sender.send(());
            }
            Ok(_) => {}
            Err(error) => eprintln!("Library file watcher: {error}"),
        }) {
            Ok(watcher) => watcher,
            Err(error) => {
                eprintln!("Could not start the library file watcher: {error}");
                return None;
            }
        };

    let mut watched = 0;
    for path in paths {
        match watcher.watch(&path, RecursiveMode::NonRecursive) {
            Ok(()) => watched += 1,
            Err(error) => eprintln!("Could not watch {}: {error}", path.display()),
        }
    }
    if watched == 0 {
        return None;
    }

    std::thread::spawn(move || {
        while receiver.recv().is_ok() {
            while receiver.recv_timeout(Duration::from_millis(750)).is_ok() {}
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                if let Err(error) = scan_and_update(app.clone()).await {
                    eprintln!("Automatic library refresh failed: {error}");
                } else if let Err(error) = app.emit("library-updated", ()) {
                    eprintln!("Could not notify the interface about a library update: {error}");
                }
            });
        }
    });

    Some(watcher)
}

fn is_manifest_path(path: &std::path::Path) -> bool {
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();
    name == "libraryfolders.vdf"
        || name == "installations.jsonl"
        || (name.starts_with("appmanifest_")
            && path
                .extension()
                .is_some_and(|extension| extension.eq_ignore_ascii_case("acf")))
        || path
            .extension()
            .is_some_and(|extension| extension.eq_ignore_ascii_case("item"))
}

#[tauri::command]
fn set_favorite(
    id: String,
    favorite: bool,
    state: tauri::State<'_, AppState>,
) -> Result<(), String> {
    let connection = state
        .database
        .lock()
        .map_err(|error| format!("Could not access the library database: {error}"))?;
    database::set_favorite(&connection, &id, favorite).map_err(|error| error.to_string())
}

#[tauri::command]
fn update_game_metadata(
    metadata: games::GameMetadata,
    state: tauri::State<'_, AppState>,
) -> Result<(), String> {
    if metadata
        .rating
        .is_some_and(|rating| !(0..=5).contains(&rating))
    {
        return Err("The game rating must be between 0 and 5 stars.".to_string());
    }
    for (label, image) in [
        ("cover", metadata.cover_image.as_deref()),
        ("background", metadata.background_image.as_deref()),
        ("icon", metadata.icon_image.as_deref()),
    ] {
        if let Some(image) = image {
            if image.len() > 12_000_000 {
                return Err(format!("The selected {label} image is too large."));
            }
            if !image.starts_with("data:image/") || !image.contains(";base64,") {
                return Err(format!("The selected {label} must be a local image file."));
            }
        }
    }
    let connection = state
        .database
        .lock()
        .map_err(|error| format!("Could not access the library database: {error}"))?;
    database::update_game_metadata(&connection, &metadata).map_err(|error| error.to_string())
}

#[tauri::command]
fn import_steam_metadata(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
) -> Result<games::SteamMetadataImportSummary, String> {
    let steam_id = {
        let connection = state
            .database
            .lock()
            .map_err(|error| format!("Could not access the library database: {error}"))?;
        database::steam_account_id(&connection)
            .map_err(|error| error.to_string())?
            .ok_or_else(|| "Connect Steam before importing its local metadata.".to_string())?
    };
    let imported = steam_account::import_metadata(&app, &steam_id)?;
    let summary = {
        let connection = state
            .database
            .lock()
            .map_err(|error| format!("Could not access the library database: {error}"))?;
        database::import_steam_metadata(&connection, &imported)
            .map_err(|error| format!("Could not import Steam metadata: {error}"))?
    };
    app.emit("library-updated", ()).map_err(|error| {
        format!("Metadata imported, but the library notification failed: {error}")
    })?;
    Ok(summary)
}

#[tauri::command]
fn launch_game(
    id: String,
    close_client_on_exit: bool,
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
) -> Result<(), String> {
    let game = {
        let connection = state
            .database
            .lock()
            .map_err(|error| format!("Could not access the library database: {error}"))?;
        database::get_game(&connection, &id).map_err(|error| error.to_string())?
    };
    let installed = game.install_path.is_some();
    {
        let mut running = state
            .running
            .lock()
            .map_err(|error| format!("Could not access running game processes: {error}"))?;
        if let Some(process) = running.get_mut(&id) {
            match process.try_wait() {
                Ok(None) => return Ok(()),
                Ok(Some(_)) => {
                    running.remove(&id);
                }
                Err(error) => return Err(format!("Could not check the game process: {error}")),
            }
        }
        if let Some(process) = launcher::launch(&game).map_err(|error| error.to_string())? {
            running.insert(id.clone(), process);
        }
    }
    if installed {
        let connection = state
            .database
            .lock()
            .map_err(|error| format!("Could not access the library database: {error}"))?;
        database::record_launch(&connection, &id).map_err(|error| error.to_string())?;
        drop(connection);
        if game.platform == "Epic Games" {
            start_epic_playtime_monitor(app.clone(), game.clone());
        }
        emit_library_updated(&app);
    }
    #[cfg(windows)]
    if installed && game.platform == "Steam" {
        minimize_steam_when_game_starts(app.clone(), game.clone());
    }
    if installed && close_client_on_exit && matches!(game.platform.as_str(), "Steam" | "Epic Games")
    {
        let mut monitors = state
            .closing_monitors
            .lock()
            .map_err(|error| format!("Could not monitor game client state: {error}"))?;
        if monitors.insert(id) {
            monitor_game_for_client_close(app, game);
        }
    }
    Ok(())
}

fn start_epic_playtime_monitor(app: tauri::AppHandle, game: games::Game) {
    let game_id = game.id.clone();
    {
        let state = app.state::<AppState>();
        let mut monitors = match state.activity_monitors.lock() {
            Ok(monitors) => monitors,
            Err(error) => {
                emit_launcher_error(
                    &app,
                    format!(
                        "Could not monitor Epic play time for {}: {error}",
                        game.title
                    ),
                );
                return;
            }
        };
        if !monitors.insert(game_id.clone()) {
            return;
        }
    }

    let worker_app = app.clone();
    let worker_game = game.clone();
    let spawn_result = std::thread::Builder::new()
        .name(format!("aog-epic-playtime-{}", game_id))
        .spawn(move || {
            match track_game_session(&worker_game) {
                Ok(Some(elapsed)) => {
                    let minutes = elapsed.as_secs().saturating_add(30) / 60;
                    if minutes > 0 {
                        let state = worker_app.state::<AppState>();
                        let result = match state.database.lock() {
                            Ok(connection) => database::add_playtime_minutes(
                                &connection,
                                &worker_game.id,
                                minutes,
                            )
                            .map_err(|error| error.to_string()),
                            Err(error) => {
                                Err(format!("Could not access the library database: {error}"))
                            }
                        };
                        match result {
                            Ok(()) => emit_library_updated(&worker_app),
                            Err(error) => emit_launcher_error(
                                &worker_app,
                                format!(
                                    "Could not save Epic play time for {}: {error}",
                                    worker_game.title
                                ),
                            ),
                        }
                    }
                }
                Ok(None) => emit_launcher_error(
                    &worker_app,
                    format!(
                        "AOG could not detect {} starting, so its Epic play time was not tracked.",
                        worker_game.title
                    ),
                ),
                Err(error) => emit_launcher_error(
                    &worker_app,
                    format!(
                        "Could not monitor Epic play time for {}: {error}",
                        worker_game.title
                    ),
                ),
            }

            let state = worker_app.state::<AppState>();
            match state.activity_monitors.lock() {
                Ok(mut monitors) => {
                    monitors.remove(&worker_game.id);
                }
                Err(error) => eprintln!(
                    "Could not finish the {} Epic play-time monitor: {error}",
                    worker_game.title
                ),
            };
        });

    if let Err(error) = spawn_result {
        let state = app.state::<AppState>();
        if let Ok(mut monitors) = state.activity_monitors.lock() {
            monitors.remove(&game_id);
        }
        emit_launcher_error(
            &app,
            format!(
                "Could not start Epic play-time tracking for {}: {error}",
                game.title
            ),
        );
    }
}

fn track_game_session(game: &games::Game) -> Result<Option<Duration>, String> {
    let start_deadline = Instant::now() + Duration::from_secs(180);
    let started_at = loop {
        match launcher::is_running(game)? {
            true => break Some(Instant::now()),
            false if Instant::now() < start_deadline => {
                std::thread::sleep(Duration::from_secs(2));
            }
            false => break None,
        }
    };

    let Some(started_at) = started_at else {
        return Ok(None);
    };

    loop {
        std::thread::sleep(Duration::from_secs(2));
        if !launcher::is_running(game)? {
            return Ok(Some(started_at.elapsed()));
        }
    }
}

fn emit_library_updated(app: &tauri::AppHandle) {
    if let Err(error) = app.emit("library-updated", ()) {
        eprintln!("Library data changed, but AOG could not refresh its view: {error}");
    }
}

#[cfg(windows)]
fn minimize_steam_when_game_starts(app: tauri::AppHandle, game: games::Game) {
    std::thread::spawn(move || {
        let start_deadline = Instant::now() + Duration::from_secs(180);
        loop {
            match launcher::is_running(&game) {
                Ok(true) => {
                    if let Err(error) = launcher::minimize_client("Steam") {
                        emit_launcher_error(
                            &app,
                            format!(
                                "Could not minimize Steam after starting {}: {error}",
                                game.title
                            ),
                        );
                    }
                    emit_game_launch_finished(&app, &game.id);
                    break;
                }
                Ok(false) if Instant::now() < start_deadline => {
                    std::thread::sleep(Duration::from_secs(1));
                }
                Ok(false) => {
                    emit_launcher_error(
                        &app,
                        format!(
                            "AOG did not detect {} starting, so Steam was left visible.",
                            game.title
                        ),
                    );
                    emit_game_launch_finished(&app, &game.id);
                    break;
                }
                Err(error) => {
                    emit_launcher_error(
                        &app,
                        format!("AOG could not detect {} starting: {error}", game.title),
                    );
                    emit_game_launch_finished(&app, &game.id);
                    break;
                }
            }
        }
    });
}

fn monitor_game_for_client_close(app: tauri::AppHandle, game: games::Game) {
    std::thread::spawn(move || {
        let monitor_id = game.id.clone();
        let start_deadline = Instant::now() + Duration::from_secs(180);
        let observed_start = loop {
            match launcher::is_running(&game) {
                Ok(true) => break true,
                Ok(false) if Instant::now() < start_deadline => {
                    std::thread::sleep(Duration::from_secs(2));
                }
                Ok(false) => break false,
                Err(error) => {
                    emit_launcher_error(
                        &app,
                        format!("AOG could not monitor {}: {error}", game.title),
                    );
                    break false;
                }
            }
        };

        if !observed_start {
            emit_launcher_error(
                &app,
                format!(
                    "AOG did not detect {} starting, so its game client was left open.",
                    game.title
                ),
            );
        } else {
            loop {
                std::thread::sleep(Duration::from_secs(2));
                match launcher::is_running(&game) {
                    Ok(true) => {}
                    Ok(false) => {
                        let platform_games = {
                            let state = app.state::<AppState>();
                            let connection = match state.database.lock() {
                                Ok(connection) => connection,
                                Err(error) => {
                                    emit_launcher_error(
                                        &app,
                                        format!("Could not check other running games: {error}"),
                                    );
                                    break;
                                }
                            };
                            match database::list_games(&connection) {
                                Ok(games) => games,
                                Err(error) => {
                                    emit_launcher_error(
                                        &app,
                                        format!("Could not check other running games: {error}"),
                                    );
                                    break;
                                }
                            }
                        };
                        match launcher::is_any_game_running(&platform_games, &game.platform) {
                            Ok(true) => continue,
                            Ok(false) => {
                                if let Err(error) = launcher::close_client(&game.platform) {
                                    emit_launcher_error(
                                        &app,
                                        format!(
                                            "Could not close the {} client: {error}",
                                            game.platform
                                        ),
                                    );
                                }
                                break;
                            }
                            Err(error) => {
                                emit_launcher_error(
                                    &app,
                                    format!("Could not check for other running games: {error}"),
                                );
                                break;
                            }
                        }
                    }
                    Err(error) => {
                        emit_launcher_error(
                            &app,
                            format!("AOG could not monitor {}: {error}", game.title),
                        );
                        break;
                    }
                }
            }
        }

        let state = app.state::<AppState>();
        match state.closing_monitors.lock() {
            Ok(mut monitors) => {
                monitors.remove(&monitor_id);
            }
            Err(error) => eprintln!(
                "Could not finish the {} launcher monitor: {error}",
                game.title
            ),
        };
    });
}

fn emit_launcher_error(app: &tauri::AppHandle, message: String) {
    if let Err(error) = app.emit("aog-launcher-error", message.clone()) {
        eprintln!("{message}; could not notify AOG: {error}");
    }
}

#[cfg(windows)]
fn emit_game_launch_finished(app: &tauri::AppHandle, game_id: &str) {
    if let Err(error) = app.emit("aog-game-launch-finished", game_id.to_string()) {
        eprintln!("Could not notify AOG that the game launch finished: {error}");
    }
}

#[tauri::command]
async fn is_game_running(id: String, app: tauri::AppHandle) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        {
            let mut running = state
                .running
                .lock()
                .map_err(|error| format!("Could not access running game processes: {error}"))?;
            if let Some(process) = running.get_mut(&id) {
                match process.try_wait() {
                    Ok(None) => return Ok(true),
                    Ok(Some(_)) => {
                        running.remove(&id);
                    }
                    Err(error) => return Err(format!("Could not check the game process: {error}")),
                }
            }
        }

        let connection = state
            .database
            .lock()
            .map_err(|error| format!("Could not access the library database: {error}"))?;
        let game = database::get_game(&connection, &id).map_err(|error| error.to_string())?;
        launcher::is_running(&game)
    })
    .await
    .map_err(|error| format!("Could not check the game status: {error}"))?
}

#[tauri::command]
async fn uninstall_game(id: String, app: tauri::AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let game = {
            let connection = state
                .database
                .lock()
                .map_err(|error| format!("Could not access the library database: {error}"))?;
            database::get_game(&connection, &id).map_err(|error| error.to_string())?
        };
        if launcher::is_running(&game)? {
            return Err(format!("Close {} before uninstalling it.", game.title));
        }
        launcher::uninstall(&game)
    })
    .await
    .map_err(|error| format!("Could not start the uninstall flow: {error}"))?
}

#[tauri::command]
fn open_game_folder(id: String, state: tauri::State<'_, AppState>) -> Result<(), String> {
    let connection = state
        .database
        .lock()
        .map_err(|error| format!("Could not access the library database: {error}"))?;
    let game = database::get_game(&connection, &id).map_err(|error| error.to_string())?;
    launcher::open_install_folder(&game)
}

#[tauri::command]
fn open_library_folder(app: tauri::AppHandle) -> Result<(), String> {
    let path = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("Could not locate the library data folder: {error}"))?;
    launcher::open_directory(&path)
}

#[tauri::command]
fn get_auto_start() -> Result<bool, String> {
    #[cfg(windows)]
    {
        use winreg::enums::{HKEY_CURRENT_USER, KEY_READ};
        use winreg::RegKey;

        const RUN_KEY: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
        let current_user = RegKey::predef(HKEY_CURRENT_USER);
        let key = match current_user.open_subkey_with_flags(RUN_KEY, KEY_READ) {
            Ok(key) => key,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(false),
            Err(error) => return Err(format!("Could not read Windows startup settings: {error}")),
        };
        let registered_path = match key.get_value::<String, _>("AOG") {
            Ok(path) => path,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(false),
            Err(error) => return Err(format!("Could not read the AOG startup setting: {error}")),
        };
        let executable = std::env::current_exe()
            .map_err(|error| format!("Could not locate the AOG executable: {error}"))?;
        return Ok(registered_path
            .trim()
            .trim_matches('"')
            .eq_ignore_ascii_case(&executable.to_string_lossy()));
    }

    #[cfg(not(windows))]
    {
        Err("Automatic startup is currently supported on Windows only.".to_string())
    }
}

#[tauri::command]
fn set_auto_start(enabled: bool) -> Result<(), String> {
    #[cfg(windows)]
    {
        use winreg::enums::{HKEY_CURRENT_USER, KEY_SET_VALUE};
        use winreg::RegKey;

        const RUN_KEY: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
        let current_user = RegKey::predef(HKEY_CURRENT_USER);
        if enabled {
            let (key, _) = current_user
                .create_subkey(RUN_KEY)
                .map_err(|error| format!("Could not open Windows startup settings: {error}"))?;
            let executable = std::env::current_exe()
                .map_err(|error| format!("Could not locate the AOG executable: {error}"))?;
            let command = format!("\"{}\"", executable.display());
            key.set_value("AOG", &command)
                .map_err(|error| format!("Could not enable AOG at Windows startup: {error}"))?;
            return Ok(());
        }

        let key = match current_user.open_subkey_with_flags(RUN_KEY, KEY_SET_VALUE) {
            Ok(key) => key,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(error) => return Err(format!("Could not open Windows startup settings: {error}")),
        };
        match key.delete_value("AOG") {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(format!("Could not disable AOG at Windows startup: {error}")),
        }
    }

    #[cfg(not(windows))]
    {
        let _ = enabled;
        Err("Automatic startup is currently supported on Windows only.".to_string())
    }
}

#[tauri::command]
fn open_aog_website() -> Result<(), String> {
    open_external_url("https://nexi499.de", "the AOG website")
}

#[tauri::command]
fn open_aog_feedback() -> Result<(), String> {
    open_external_url(
        "https://github.com/AOG-Studios/AOG-All-Our-Games/issues/new",
        "the AOG feedback page",
    )
}

#[tauri::command]
async fn check_for_updates() -> Result<updater::UpdateInfo, String> {
    updater::check_for_updates().await
}

#[tauri::command]
async fn install_update(app: tauri::AppHandle, version: String) -> Result<(), String> {
    updater::download_and_install(app, &version).await
}

#[tauri::command]
fn open_store_in_browser(store: String) -> Result<(), String> {
    let (url, description) = match store.as_str() {
        "epic" => ("https://store.epicgames.com/de/", "Epic Games Store"),
        "gog" => ("https://www.gog.com/", "GOG.com"),
        "amazon" => ("https://gaming.amazon.com/", "Amazon Games"),
        _ => return Err(format!("Unsupported store: {store}")),
    };
    open_external_url(url, description)
}

#[tauri::command]
fn open_steam_store_page(app_id: String) -> Result<(), String> {
    let url = steam_store_page_url(&app_id)?;
    open_external_url(&url, "the Steam store page")
}

fn steam_store_page_url(app_id: &str) -> Result<String, String> {
    let app_id = app_id
        .parse::<u32>()
        .ok()
        .filter(|id| *id > 0)
        .ok_or_else(|| "The Steam app ID is invalid.".to_string())?;
    Ok(format!("https://store.steampowered.com/app/{app_id}/"))
}

#[cfg(test)]
mod steam_store_page_tests {
    use super::steam_store_page_url;

    #[test]
    fn steam_store_page_url_accepts_numeric_app_ids_only() {
        assert_eq!(
            steam_store_page_url("440").expect("valid Steam app ID"),
            "https://store.steampowered.com/app/440/"
        );
        assert!(steam_store_page_url("440/other").is_err());
        assert!(steam_store_page_url("0").is_err());
    }
}

#[tauri::command]
fn open_privacy_policy() -> Result<(), String> {
    open_external_url("https://nexi499.de/aog/privacy", "the AOG privacy notice")
}

fn open_external_url(url: &str, description: &str) -> Result<(), String> {
    let mut command = if cfg!(windows) {
        let mut command = std::process::Command::new("rundll32.exe");
        command.args(["url.dll,FileProtocolHandler", url]);
        command
    } else if cfg!(target_os = "macos") {
        let mut command = std::process::Command::new("open");
        command.arg(url);
        command
    } else {
        let mut command = std::process::Command::new("xdg-open");
        command.arg(url);
        command
    };
    command
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("Could not open {description}: {error}"))
}

#[tauri::command]
fn detected_launchers(state: tauri::State<'_, AppState>) -> Result<Vec<String>, String> {
    let connection = state
        .database
        .lock()
        .map_err(|error| format!("Could not access the library database: {error}"))?;
    database::list_launchers(&connection).map_err(|error| error.to_string())
}

#[tauri::command]
fn steam_account_status(state: tauri::State<'_, AppState>) -> Result<Option<String>, String> {
    let connection = state
        .database
        .lock()
        .map_err(|error| format!("Could not access the library database: {error}"))?;
    let account_id = database::steam_account_id(&connection)
        .map_err(|error| format!("Could not read the Steam account status: {error}"))?;
    if account_id.is_some() && !steam_account::has_saved_session()? {
        return Ok(None);
    }
    Ok(account_id)
}

#[tauri::command]
fn steam_account_name() -> Result<Option<String>, String> {
    steam_account::saved_account_name()
}

#[tauri::command]
fn epic_account_configured(app: tauri::AppHandle) -> bool {
    epic_legendary::is_available(&app)
}

#[tauri::command]
fn epic_account_status(state: tauri::State<'_, AppState>) -> Result<Option<String>, String> {
    let connection = state
        .database
        .lock()
        .map_err(|error| format!("Could not access the library database: {error}"))?;
    let account_id = database::epic_account_id(&connection)
        .map_err(|error| format!("Could not read the Epic account status: {error}"))?;
    if account_id.is_some() && epic_legendary::saved_account_name()?.is_none() {
        return Ok(None);
    }
    Ok(account_id)
}

#[tauri::command]
fn epic_account_name() -> Result<Option<String>, String> {
    epic_legendary::saved_account_name()
}

#[tauri::command]
async fn connect_epic(app: tauri::AppHandle) -> Result<usize, String> {
    app.emit("epic-auth-status", "Opening Epic sign-in…")
        .map_err(|error| format!("Could not update Epic sign-in status: {error}"))?;
    let account = epic_legendary::connect(&app).await?;
    {
        let state = app.state::<AppState>();
        let connection = state
            .database
            .lock()
            .map_err(|error| format!("Could not access the library database: {error}"))?;
        database::set_epic_account_id(&connection, &account.account_id).map_err(|error| {
            format!("Epic connected, but AOG could not save the account: {error}")
        })?;
    }
    let count = sync_epic_library(app.clone()).await?;
    scan_and_update(app.clone()).await?;
    app.emit("library-updated", ()).map_err(|error| {
        format!("Epic library was imported, but its final update notification failed: {error}")
    })?;
    Ok(count)
}

#[tauri::command]
async fn sync_epic(app: tauri::AppHandle) -> Result<usize, String> {
    let count = sync_epic_library(app.clone()).await?;
    app.emit("library-updated", ())
        .map_err(|error| format!("Epic library updated, but its notification failed: {error}"))?;
    Ok(count)
}

async fn sync_epic_library(app: tauri::AppHandle) -> Result<usize, String> {
    app.emit("epic-auth-status", "Importing your Epic games…")
        .map_err(|error| format!("Could not update Epic import status: {error}"))?;
    let worker_app = app.clone();
    let account_id = tauri::async_runtime::spawn_blocking(move || {
        let state = worker_app.state::<AppState>();
        let connection = state
            .database
            .lock()
            .map_err(|error| format!("Could not access the library database: {error}"))?;
        database::epic_account_id(&connection)
            .map_err(|error| format!("Could not read the Epic account status: {error}"))?
            .ok_or_else(|| {
                "Connect your Epic account before synchronizing its library.".to_string()
            })
    })
    .await
    .map_err(|error| format!("Epic account status could not be read: {error}"))??;
    let games = epic_legendary::sync_owned_games(&app, &account_id).await?;
    let count = games.len();
    let worker_app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let state = worker_app.state::<AppState>();
        let connection = state
            .database
            .lock()
            .map_err(|error| format!("Could not access the library database: {error}"))?;
        database::synchronize_epic_games(&connection, &games)
            .map_err(|error| format!("Could not synchronize the Epic library: {error}"))
    })
    .await
    .map_err(|error| format!("Epic library synchronization could not finish: {error}"))??;
    Ok(count)
}

#[tauri::command]
fn disconnect_epic(app: tauri::AppHandle, state: tauri::State<'_, AppState>) -> Result<(), String> {
    epic_legendary::disconnect(&app)?;
    let connection = state
        .database
        .lock()
        .map_err(|error| format!("Could not access the library database: {error}"))?;
    database::disconnect_epic(&connection)
        .map_err(|error| format!("Could not remove Epic account library data: {error}"))
}

#[tauri::command]
async fn steam_game_details(
    id: String,
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
) -> Result<steam_account::SteamGameDetails, String> {
    let (game, steam_id) = {
        let connection = state
            .database
            .lock()
            .map_err(|error| format!("Could not access the library database: {error}"))?;
        let game = database::get_game(&connection, &id).map_err(|error| error.to_string())?;
        let steam_id = database::steam_account_id(&connection)
            .map_err(|error| format!("Could not read the Steam account status: {error}"))?
            .ok_or_else(|| "Connect your Steam account to load achievements.".to_string())?;
        (game, steam_id)
    };
    if game.platform != "Steam" {
        return Err("Achievements are only available for Steam games.".to_string());
    }
    let app_id = game
        .app_id
        .as_deref()
        .ok_or_else(|| "Steam did not provide an app ID for this game.".to_string())?
        .to_string();
    let playtime_minutes = game.playtime_minutes;
    let last_played = game.last_played;
    let worker_app = app.clone();
    let worker_app_id = app_id.clone();
    let mut details = tauri::async_runtime::spawn_blocking(move || {
        steam_account::get_game_details(&worker_app, &steam_id, &worker_app_id)
    })
    .await
    .map_err(|error| format!("Steam game details could not finish: {error}"))??;
    details.playtime_minutes = playtime_minutes;
    details.last_played = last_played;
    if details
        .store_info
        .as_ref()
        .map_or(true, |store_info| store_info.videos.is_empty())
    {
        match artwork::steam_game_videos(&app_id).await {
            Ok(Some(videos)) if !videos.is_empty() => {
                let store_info = details
                    .store_info
                    .get_or_insert_with(steam_account::SteamStoreInfo::default);
                store_info.videos = videos
                    .into_iter()
                    .map(|video| steam_account::SteamStoreVideo {
                        title: video.title,
                        url: video.url,
                        thumbnail: video.thumbnail,
                        fallback_urls: Vec::new(),
                    })
                    .collect();
            }
            Ok(_) => {}
            Err(error) => {
                eprintln!("Could not load supplementary Steam trailers for {app_id}: {error}");
            }
        }
    }
    Ok(details)
}

#[tauri::command]
async fn steam_friends(
    app: tauri::AppHandle,
) -> Result<Vec<steam_account::SteamFriendPresence>, String> {
    tauri::async_runtime::spawn_blocking(move || steam_account::get_friends(&app))
        .await
        .map_err(|error| format!("Steam friends could not finish loading: {error}"))?
}

#[tauri::command]
async fn connect_steam(app: tauri::AppHandle) -> Result<usize, String> {
    let worker_app = app.clone();
    let steam_id =
        tauri::async_runtime::spawn_blocking(move || steam_account::connect(&worker_app))
            .await
            .map_err(|error| format!("Steam sign-in could not finish: {error}"))??;
    {
        let state = app.state::<AppState>();
        let connection = state
            .database
            .lock()
            .map_err(|error| format!("Could not access the library database: {error}"))?;
        database::set_steam_account_id(&connection, &steam_id).map_err(|error| {
            format!("Steam connected, but AOG could not save the account: {error}")
        })?;
    }
    app.emit("steam-account-connected", ()).map_err(|error| {
        format!("Steam connected, but AOG could not publish the account status: {error}")
    })?;
    sync_steam_library(app).await
}

#[tauri::command]
async fn sync_steam(app: tauri::AppHandle) -> Result<usize, String> {
    sync_steam_library(app).await
}

async fn sync_steam_library(app: tauri::AppHandle) -> Result<usize, String> {
    app.emit("steam-auth-status", "Importing games…")
        .map_err(|error| format!("Could not update Steam import status: {error}"))?;
    let worker_app = app.clone();
    let count = tauri::async_runtime::spawn_blocking(move || {
        let state = worker_app.state::<AppState>();
        let steam_id = {
            let connection = state
                .database
                .lock()
                .map_err(|error| format!("Could not access the library database: {error}"))?;
            database::steam_account_id(&connection)
                .map_err(|error| format!("Could not read the Steam account status: {error}"))?
                .ok_or_else(|| {
                    "Connect your Steam account before synchronizing its library.".to_string()
                })?
        };
        let games = steam_account::sync_owned_games(&worker_app, &steam_id)?;
        let connection = state
            .database
            .lock()
            .map_err(|error| format!("Could not access the library database: {error}"))?;
        database::synchronize_steam_games(&connection, &games)
            .map_err(|error| format!("Could not synchronize the Steam library: {error}"))?;
        Ok::<usize, String>(games.len())
    })
    .await
    .map_err(|error| format!("Steam library synchronization could not finish: {error}"))??;
    app.emit("library-updated", ())
        .map_err(|error| format!("Steam library updated, but its notification failed: {error}"))?;
    Ok(count)
}

#[tauri::command]
fn disconnect_steam(state: tauri::State<'_, AppState>) -> Result<(), String> {
    steam_account::disconnect()?;
    let connection = state
        .database
        .lock()
        .map_err(|error| format!("Could not access the library database: {error}"))?;
    database::disconnect_steam(&connection)
        .map_err(|error| format!("Could not remove Steam account library data: {error}"))
}

#[tauri::command]
fn list_collections(state: tauri::State<'_, AppState>) -> Result<Vec<games::Collection>, String> {
    let connection = state
        .database
        .lock()
        .map_err(|error| format!("Could not access the library database: {error}"))?;
    database::list_collections(&connection).map_err(|error| error.to_string())
}

#[tauri::command]
fn create_collection(name: String, state: tauri::State<'_, AppState>) -> Result<String, String> {
    let connection = state
        .database
        .lock()
        .map_err(|error| format!("Could not access the library database: {error}"))?;
    database::create_collection(&connection, &name).map_err(|error| error.to_string())
}

#[tauri::command]
fn delete_collection(id: String, state: tauri::State<'_, AppState>) -> Result<(), String> {
    let connection = state
        .database
        .lock()
        .map_err(|error| format!("Could not access the library database: {error}"))?;
    database::delete_collection(&connection, &id).map_err(|error| error.to_string())
}

#[tauri::command]
fn set_collection_game(
    collection_id: String,
    game_id: String,
    included: bool,
    state: tauri::State<'_, AppState>,
) -> Result<(), String> {
    let connection = state
        .database
        .lock()
        .map_err(|error| format!("Could not access the library database: {error}"))?;
    database::set_collection_game(&connection, &collection_id, &game_id, included)
        .map_err(|error| error.to_string())
}

fn show_main_window(app: &tauri::AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        eprintln!("Could not restore AOG from the system tray: the main window was not found.");
        return;
    };

    if let Err(error) = window.show() {
        eprintln!("Could not show the AOG window from the system tray: {error}");
        return;
    }
    if let Err(error) = window.unminimize() {
        eprintln!("Could not restore the AOG window from the system tray: {error}");
        return;
    }
    if let Err(error) = window.set_focus() {
        eprintln!("Could not focus the AOG window from the system tray: {error}");
    }
}

fn initialize_tray(app: &tauri::App) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show-aog", "Show AOG", true, None::<&str>)?;
    let exit = MenuItem::with_id(app, "exit-aog", "Exit AOG", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &exit])?;
    let icon = app.default_window_icon().cloned().ok_or_else(|| {
        std::io::Error::new(
            std::io::ErrorKind::NotFound,
            "The default AOG icon is unavailable",
        )
    })?;

    TrayIconBuilder::new()
        .icon(icon)
        .menu(&menu)
        .tooltip("AOG — All Our Games")
        .on_menu_event(|app, event| match event.id().as_ref() {
            "show-aog" => show_main_window(app),
            "exit-aog" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| match event {
            TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            }
            | TrayIconEvent::DoubleClick {
                button: MouseButton::Left,
                ..
            } => show_main_window(tray.app_handle()),
            _ => {}
        })
        .build(app)?;

    Ok(())
}

pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let app_data = app.path().app_data_dir()?;
            std::fs::create_dir_all(&app_data)?;
            let connection = database::open(&app_data.join("library.sqlite"))?;
            app.manage(AppState {
                database: Mutex::new(connection),
                running: Mutex::new(HashMap::new()),
                closing_monitors: Mutex::new(HashSet::new()),
                activity_monitors: Mutex::new(HashSet::new()),
                scan: Mutex::new(()),
                watcher: Mutex::new(None),
            });
            let watcher = start_library_watcher(app.handle().clone());
            if let Ok(mut state_watcher) = app.state::<AppState>().watcher.lock() {
                *state_watcher = watcher;
            }
            initialize_tray(app)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_games,
            game_artwork,
            epic_game_details,
            scan_library,
            set_favorite,
            update_game_metadata,
            import_steam_metadata,
            launch_game,
            is_game_running,
            uninstall_game,
            open_game_folder,
            open_library_folder,
            get_auto_start,
            set_auto_start,
            open_aog_website,
            open_aog_feedback,
            check_for_updates,
            install_update,
            open_store_in_browser,
            open_steam_store_page,
            open_privacy_policy,
            detected_launchers,
            steam_account_status,
            steam_account_name,
            epic_account_configured,
            epic_account_status,
            epic_account_name,
            steam_game_details,
            steam_friends,
            connect_steam,
            sync_steam,
            disconnect_steam,
            connect_epic,
            sync_epic,
            disconnect_epic,
            list_collections,
            create_collection,
            delete_collection,
            set_collection_game
        ])
        .run(tauri::generate_context!())
        .expect("error while running AOG");
}
