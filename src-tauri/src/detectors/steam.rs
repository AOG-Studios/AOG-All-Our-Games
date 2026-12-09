use crate::games::Game;
use std::collections::HashSet;
use std::fs;
use std::path::PathBuf;

pub fn scan() -> Result<Vec<Game>, String> {
    let libraries = library_paths();
    let mut games = Vec::new();
    for library in libraries {
        let steamapps = library.join("steamapps");
        let entries = match fs::read_dir(&steamapps) {
            Ok(entries) => entries,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
            Err(error) => return Err(format!("{}: {error}", steamapps.display())),
        };
        for entry in entries {
            let entry = entry.map_err(|error| error.to_string())?;
            let filename = entry.file_name().to_string_lossy().to_string();
            if !filename.starts_with("appmanifest_") || !filename.ends_with(".acf") {
                continue;
            }
            let contents = match fs::read_to_string(entry.path()) {
                Ok(contents) => contents,
                Err(_) => continue,
            };
            let app_id = value_for_key(&contents, "appid");
            let title = value_for_key(&contents, "name");
            let install_dir = value_for_key(&contents, "installdir");
            let (Some(app_id), Some(title), Some(install_dir)) = (app_id, title, install_dir)
            else {
                continue;
            };
            let install_path = steamapps.join("common").join(install_dir);
            if !install_path.is_dir() {
                continue;
            }
            let mut game = Game::new(
                title,
                "Steam".to_string(),
                Some(app_id),
                Some(install_path.to_string_lossy().to_string()),
                None,
            );
            game.operating_systems.push("Windows".to_string());
            games.push(game);
        }
    }
    Ok(games)
}

pub fn watch_paths() -> Vec<PathBuf> {
    library_paths()
        .into_iter()
        .map(|library| library.join("steamapps"))
        .filter(|path| path.is_dir())
        .collect()
}

pub fn installed() -> bool {
    launcher_paths().iter().any(|path| path.is_dir())
}

fn library_paths() -> HashSet<PathBuf> {
    let mut libraries = HashSet::new();
    for root in launcher_paths() {
        if root.join("steamapps").is_dir() {
            libraries.insert(root.clone());
        }
        let config = root.join("steamapps").join("libraryfolders.vdf");
        if let Ok(contents) = fs::read_to_string(config) {
            for line in contents.lines() {
                let Some((_, value)) = line.split_once("\"path\"") else {
                    continue;
                };
                let Some(path) = quoted_value(value) else {
                    continue;
                };
                libraries.insert(PathBuf::from(path.replace("\\\\", "\\")));
            }
        }
    }
    libraries
}

fn launcher_paths() -> Vec<PathBuf> {
    let mut roots = Vec::new();
    if let Some(program_files) = std::env::var_os("PROGRAMFILES(X86)") {
        roots.push(PathBuf::from(program_files).join("Steam"));
    }
    if let Some(program_files) = std::env::var_os("PROGRAMFILES") {
        roots.push(PathBuf::from(program_files).join("Steam"));
    }
    if let Some(local) = dirs::data_local_dir() {
        roots.push(local.join("Steam"));
    }
    #[cfg(windows)]
    if let Some(registry_path) = registry_install_path() {
        roots.push(registry_path);
    }
    roots
}

fn value_for_key(contents: &str, key: &str) -> Option<String> {
    contents.lines().find_map(|line| {
        let line = line.trim().strip_prefix('"')?;
        let (found_key, value) = line.split_once('"')?;
        if found_key != key {
            return None;
        }
        let value = value.trim_start().strip_prefix('"')?;
        Some(value.split('"').next()?.to_string())
    })
}

fn quoted_value(value: &str) -> Option<String> {
    let value = value.trim_start().strip_prefix('"')?;
    Some(value.split('"').next()?.to_string())
}

#[cfg(windows)]
fn registry_install_path() -> Option<PathBuf> {
    use winreg::enums::{HKEY_CURRENT_USER, KEY_READ};
    use winreg::RegKey;
    let key = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey_with_flags("Software\\Valve\\Steam", KEY_READ)
        .ok()?;
    key.get_value::<String, _>("SteamPath")
        .ok()
        .map(PathBuf::from)
}

#[cfg(test)]
mod tests {
    use super::value_for_key;

    #[test]
    fn reads_quoted_steam_manifest_values() {
        let manifest = "\"AppState\"\n{\n\t\"appid\"\t\t\"570\"\n\t\"name\"\t\t\"Dota 2\"\n}";
        assert_eq!(value_for_key(manifest, "appid").as_deref(), Some("570"));
        assert_eq!(value_for_key(manifest, "name").as_deref(), Some("Dota 2"));
        assert_eq!(value_for_key(manifest, "missing"), None);
    }
}
