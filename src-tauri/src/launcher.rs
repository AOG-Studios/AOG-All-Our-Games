use crate::games::Game;
use std::collections::HashSet;
use std::path::Path;
use std::process::{Child, Command};

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[cfg(windows)]
fn tasklist_command() -> Command {
    use std::os::windows::process::CommandExt;

    let mut command = Command::new("tasklist");
    command.creation_flags(CREATE_NO_WINDOW);
    command
}

pub fn launch(game: &Game) -> Result<Option<Child>, String> {
    if game.platform == "Steam" {
        if let Some(app_id) = game.app_id.as_deref() {
            let action = if game.install_path.is_some() {
                format!("steam://launch/{app_id}")
            } else {
                format!("steam://install/{app_id}")
            };
            return open_uri(&action);
        }
    }
    if game.platform == "Epic Games" {
        if let Some(app_id) = game.app_id.as_deref() {
            if let Some(install_path) = game.install_path.as_deref() {
                if let Some(uri) = crate::detectors::epic_launch_uri(install_path)? {
                    return open_uri(&uri);
                }
            }
            let action = if game.install_path.is_some() {
                "launch"
            } else {
                "install"
            };
            return open_uri(&format!(
                "com.epicgames.launcher://apps/{app_id}?action={action}&silent=true"
            ));
        }
    }
    if let Some(executable) = game.executable.as_deref() {
        return launch_executable(Path::new(executable));
    }
    if let Some(directory) = game.install_path.as_deref() {
        return Err(format!(
            "{} is installed at {}, but no safe launch target was found. Launch it through {}.",
            game.title, directory, game.platform
        ));
    }
    Err(format!(
        "No launch information is available for {}. Refresh the library after checking its installation.",
        game.title
    ))
}

pub fn uninstall(game: &Game) -> Result<(), String> {
    let install_path = game
        .install_path
        .as_deref()
        .ok_or_else(|| format!("{} is not installed.", game.title))?;

    match game.platform.as_str() {
        "Steam" => {
            let app_id = game
                .app_id
                .as_deref()
                .and_then(|value| value.parse::<u32>().ok())
                .filter(|id| *id > 0)
                .ok_or_else(|| format!("{} does not have a valid Steam app ID.", game.title))?;
            open_uri(&format!("steam://uninstall/{app_id}")).map(|_| ())
        }
        "Epic Games" => {
            let uri = crate::detectors::epic_uninstall_uri(install_path)?.ok_or_else(|| {
                format!(
                    "Could not find {} in the Epic Games installation registry.",
                    game.title
                )
            })?;
            open_uri(&uri).map(|_| ())
        }
        platform => Err(format!(
            "Uninstalling games from {platform} is not supported."
        )),
    }
}

fn launch_executable(path: &Path) -> Result<Option<Child>, String> {
    if !path.is_file() {
        return Err(format!(
            "The game executable could not be found at {}. Refresh the library to update its installation path.",
            path.display()
        ));
    }
    let mut command = Command::new(path);
    if let Some(parent) = path.parent() {
        command.current_dir(parent);
    }
    command
        .spawn()
        .map(Some)
        .map_err(|error| format!("Could not start {}: {error}", path.display()))
}

pub fn is_running(game: &Game) -> Result<bool, String> {
    #[cfg(windows)]
    {
        let running_names = running_process_names()?;
        let candidates = candidate_process_names(game)?;
        return Ok(candidates.iter().any(|name| running_names.contains(name)));
    }
    #[cfg(not(windows))]
    {
        let _ = game;
        Ok(false)
    }
}

pub fn is_any_game_running(games: &[Game], platform: &str) -> Result<bool, String> {
    #[cfg(windows)]
    {
        let running_names = running_process_names()?;
        for game in games.iter().filter(|game| game.platform == platform) {
            let candidates = candidate_process_names(game)?;
            if candidates.iter().any(|name| running_names.contains(name)) {
                return Ok(true);
            }
        }
        Ok(false)
    }
    #[cfg(not(windows))]
    {
        let _ = (games, platform);
        Ok(false)
    }
}

pub fn close_client(platform: &str) -> Result<(), String> {
    #[cfg(windows)]
    {
        match platform {
            "Steam" => {
                if process_ids_for("steam.exe")?.is_empty() {
                    return Ok(());
                }
                open_uri("steam://exit")?;
                wait_for_client_exit("steam.exe")
            }
            "Epic Games" => {
                let process_ids = process_ids_for("EpicGamesLauncher.exe")?;
                if process_ids.is_empty() {
                    return Ok(());
                }
                let sent = post_close_to_process_windows(&process_ids);
                if sent == 0 {
                    return Err("The Epic Games Launcher did not expose a window that AOG could close gracefully.".to_string());
                }
                wait_for_client_exit("EpicGamesLauncher.exe")
            }
            _ => Err(format!("AOG cannot close the {} client.", platform)),
        }
    }
    #[cfg(not(windows))]
    {
        let _ = platform;
        Err("Closing game clients is currently supported on Windows only.".to_string())
    }
}

pub fn minimize_client(platform: &str) -> Result<(), String> {
    #[cfg(windows)]
    {
        match platform {
            "Steam" => {
                let process_ids = process_ids_for("steam.exe")?;
                minimize_process_windows(&process_ids);
                Ok(())
            }
            _ => Err(format!("AOG cannot minimize the {} client.", platform)),
        }
    }
    #[cfg(not(windows))]
    {
        let _ = platform;
        Err("Minimizing game clients is currently supported on Windows only.".to_string())
    }
}

#[cfg(windows)]
fn running_process_names() -> Result<HashSet<String>, String> {
    let output = tasklist_command()
        .args(["/FO", "CSV", "/NH"])
        .output()
        .map_err(|error| format!("Could not inspect running game processes: {error}"))?;
    if !output.status.success() {
        return Err("Windows could not return the running process list.".to_string());
    }
    Ok(String::from_utf8_lossy(&output.stdout)
        .lines()
        .filter_map(|line| {
            line.split_once(',')
                .map(|(name, _)| name.trim_matches('"').to_lowercase())
        })
        .collect())
}

#[cfg(windows)]
fn process_ids_for(process_name: &str) -> Result<HashSet<u32>, String> {
    let output = tasklist_command()
        .args([
            "/FO",
            "CSV",
            "/NH",
            "/FI",
            &format!("IMAGENAME eq {process_name}"),
        ])
        .output()
        .map_err(|error| format!("Could not inspect {} processes: {error}", process_name))?;
    if !output.status.success() {
        return Err(format!(
            "Windows could not return the {} process list.",
            process_name
        ));
    }
    Ok(String::from_utf8_lossy(&output.stdout)
        .lines()
        .filter_map(|line| {
            let mut fields = line.split(',');
            let name = fields.next()?.trim_matches('"');
            if !name.eq_ignore_ascii_case(process_name) {
                return None;
            }
            fields.next()?.trim_matches('"').parse().ok()
        })
        .collect())
}

#[cfg(windows)]
fn wait_for_client_exit(process_name: &str) -> Result<(), String> {
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(15);
    while std::time::Instant::now() < deadline {
        if process_ids_for(process_name)?.is_empty() {
            return Ok(());
        }
        std::thread::sleep(std::time::Duration::from_millis(300));
    }
    Err(format!(
        "The {} client did not close gracefully before the timeout.",
        process_name
    ))
}

#[cfg(windows)]
fn post_close_to_process_windows(process_ids: &HashSet<u32>) -> usize {
    use std::ffi::c_void;

    struct Context<'a> {
        process_ids: &'a HashSet<u32>,
        messages_sent: usize,
    }

    unsafe extern "system" fn close_window(window: *mut c_void, parameter: isize) -> i32 {
        let context = unsafe { &mut *(parameter as *mut Context<'_>) };
        let mut process_id = 0;
        unsafe {
            GetWindowThreadProcessId(window, &mut process_id);
            if context.process_ids.contains(&process_id) && PostMessageW(window, 0x0010, 0, 0) != 0
            {
                context.messages_sent += 1;
            }
        }
        1
    }

    #[link(name = "user32")]
    unsafe extern "system" {
        fn EnumWindows(
            callback: unsafe extern "system" fn(*mut c_void, isize) -> i32,
            parameter: isize,
        ) -> i32;
        fn GetWindowThreadProcessId(window: *mut c_void, process_id: *mut u32) -> u32;
        fn PostMessageW(window: *mut c_void, message: u32, wparam: usize, lparam: isize) -> i32;
    }

    let mut context = Context {
        process_ids,
        messages_sent: 0,
    };
    unsafe {
        EnumWindows(close_window, &mut context as *mut Context<'_> as isize);
    }
    context.messages_sent
}

#[cfg(windows)]
fn minimize_process_windows(process_ids: &HashSet<u32>) {
    use std::ffi::c_void;

    struct Context<'a> {
        process_ids: &'a HashSet<u32>,
    }

    unsafe extern "system" fn minimize_window(window: *mut c_void, parameter: isize) -> i32 {
        let context = unsafe { &*(parameter as *const Context<'_>) };
        let mut process_id = 0;
        unsafe {
            GetWindowThreadProcessId(window, &mut process_id);
            if context.process_ids.contains(&process_id) && IsWindowVisible(window) != 0 {
                ShowWindow(window, 6);
            }
        }
        1
    }

    #[link(name = "user32")]
    unsafe extern "system" {
        fn EnumWindows(
            callback: unsafe extern "system" fn(*mut c_void, isize) -> i32,
            parameter: isize,
        ) -> i32;
        fn GetWindowThreadProcessId(window: *mut c_void, process_id: *mut u32) -> u32;
        fn IsWindowVisible(window: *mut c_void) -> i32;
        fn ShowWindow(window: *mut c_void, command: i32) -> i32;
    }

    let context = Context { process_ids };
    unsafe {
        EnumWindows(minimize_window, &context as *const Context<'_> as isize);
    }
}

pub fn open_install_folder(game: &Game) -> Result<(), String> {
    let path = game
        .install_path
        .as_deref()
        .ok_or_else(|| format!("No installation folder is recorded for {}.", game.title))?;
    if !Path::new(path).is_dir() {
        return Err(format!(
            "The installation folder for {} is no longer available at {}.",
            game.title, path
        ));
    }

    #[cfg(windows)]
    let result = Command::new("explorer.exe").arg(path).spawn();
    #[cfg(target_os = "macos")]
    let result = Command::new("open").arg(path).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let result = Command::new("xdg-open").arg(path).spawn();

    result
        .map(|_| ())
        .map_err(|error| format!("Could not open {}: {error}", path))
}

pub fn open_directory(path: &Path) -> Result<(), String> {
    if !path.is_dir() {
        return Err(format!(
            "The library data folder is missing at {}.",
            path.display()
        ));
    }

    #[cfg(windows)]
    let result = Command::new("explorer.exe").arg(path).spawn();
    #[cfg(target_os = "macos")]
    let result = Command::new("open").arg(path).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let result = Command::new("xdg-open").arg(path).spawn();

    result
        .map(|_| ())
        .map_err(|error| format!("Could not open {}: {error}", path.display()))
}

fn known_process_names(game: &Game) -> &'static [&'static str] {
    let is_fortnite = game.title.trim().eq_ignore_ascii_case("Fortnite")
        || game.app_id.as_deref().is_some_and(|app_id| {
            app_id.eq_ignore_ascii_case("Fortnite") || app_id.eq_ignore_ascii_case("FortniteClient")
        });
    if game.platform.eq_ignore_ascii_case("Epic Games") && is_fortnite {
        return &[
            "fortniteclient-win64-shipping.exe",
            "fortniteclient-win64-shipping_eac_eos.exe",
            "fortniteclient-win64-shipping_be.exe",
        ];
    }
    &[]
}

#[cfg(windows)]
fn candidate_process_names(game: &Game) -> Result<std::collections::HashSet<String>, String> {
    use std::path::PathBuf;

    let mut candidates = std::collections::HashSet::new();
    if let Some(executable) = game.executable.as_deref() {
        if let Some(name) = Path::new(executable).file_name() {
            candidates.insert(name.to_string_lossy().to_lowercase());
        }
    }
    candidates.extend(
        known_process_names(game)
            .iter()
            .map(|name| name.to_string()),
    );
    if !candidates.is_empty() {
        return Ok(candidates);
    }
    let Some(install_path) = game.install_path.as_deref() else {
        return Ok(candidates);
    };
    let root = PathBuf::from(install_path);
    if !root.is_dir() {
        return Ok(candidates);
    }

    let mut directories = vec![root.clone()];
    let children = std::fs::read_dir(&root)
        .map_err(|error| format!("Could not inspect {}: {error}", root.display()))?;
    for child in children {
        let child = child.map_err(|error| error.to_string())?;
        if child.path().is_dir() {
            directories.push(child.path());
        }
    }
    let normalized_title: String = game
        .title
        .chars()
        .filter(|character| character.is_ascii_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect();
    let mut discovered = Vec::new();
    for directory in directories {
        let entries = match std::fs::read_dir(&directory) {
            Ok(entries) => entries,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
            Err(error) => {
                return Err(format!(
                    "Could not inspect {}: {error}",
                    directory.display()
                ))
            }
        };
        for entry in entries {
            let entry = entry.map_err(|error| error.to_string())?;
            let path = entry.path();
            if !path.is_file()
                || !path
                    .extension()
                    .is_some_and(|extension| extension.eq_ignore_ascii_case("exe"))
            {
                continue;
            }
            let Some(name) = path
                .file_name()
                .map(|name| name.to_string_lossy().to_lowercase())
            else {
                continue;
            };
            let stem: String = path
                .file_stem()
                .unwrap_or_default()
                .to_string_lossy()
                .chars()
                .filter(|character| character.is_ascii_alphanumeric())
                .flat_map(char::to_lowercase)
                .collect();
            if name.starts_with("unins")
                || ["crash", "setup", "redist", "uninstall", "updater"]
                    .iter()
                    .any(|value| name.contains(value))
            {
                continue;
            }
            discovered.push((name, stem));
        }
    }
    let matches_title = discovered
        .iter()
        .filter(|(_, stem)| {
            normalized_title.len() >= 4
                && (stem.contains(&normalized_title) || normalized_title.contains(stem))
        })
        .map(|(name, _)| name.clone())
        .collect::<Vec<_>>();
    if matches_title.is_empty() && discovered.len() == 1 {
        candidates.insert(discovered[0].0.clone());
    } else {
        candidates.extend(matches_title);
    }
    Ok(candidates)
}

#[cfg(test)]
mod tests {
    use super::known_process_names;
    use crate::games::Game;

    #[test]
    fn fortnite_process_names_cover_launcher_variants() {
        let game = Game::new(
            "Fortnite".to_string(),
            "Epic Games".to_string(),
            Some("Fortnite".to_string()),
            Some("C:\\Games\\Fortnite".to_string()),
            None,
        );

        assert!(known_process_names(&game).contains(&"fortniteclient-win64-shipping.exe"));
        assert!(known_process_names(&game).contains(&"fortniteclient-win64-shipping_eac_eos.exe"));
    }

    #[test]
    fn fortnite_process_names_are_not_used_for_other_games() {
        let game = Game::new(
            "Rocket League".to_string(),
            "Epic Games".to_string(),
            Some("RocketLeague".to_string()),
            Some("C:\\Games\\RocketLeague".to_string()),
            None,
        );

        assert!(known_process_names(&game).is_empty());
    }
}

fn open_uri(uri: &str) -> Result<Option<Child>, String> {
    #[cfg(windows)]
    {
        use std::ffi::{c_void, OsStr};
        use std::os::windows::ffi::OsStrExt;

        #[link(name = "shell32")]
        unsafe extern "system" {
            fn ShellExecuteW(
                window: *mut c_void,
                operation: *const u16,
                file: *const u16,
                parameters: *const u16,
                directory: *const u16,
                show_command: i32,
            ) -> *mut c_void;
        }

        let operation = OsStr::new("open")
            .encode_wide()
            .chain(std::iter::once(0))
            .collect::<Vec<_>>();
        let file = OsStr::new(uri)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect::<Vec<_>>();
        let result = unsafe {
            ShellExecuteW(
                std::ptr::null_mut(),
                operation.as_ptr(),
                file.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                1,
            )
        } as isize;
        if result <= 32 {
            Err(format!(
                "Windows could not open the game launcher URL (ShellExecute result {result}): {uri}"
            ))
        } else {
            Ok(None)
        }
    }

    #[cfg(not(windows))]
    {
        #[cfg(target_os = "macos")]
        let result = Command::new("open").arg(uri).spawn();
        #[cfg(all(unix, not(target_os = "macos")))]
        let result = Command::new("xdg-open").arg(uri).spawn();

        result
            .map(|_| None)
            .map_err(|error| format!("Could not open the game launcher ({uri}): {error}"))
    }
}
