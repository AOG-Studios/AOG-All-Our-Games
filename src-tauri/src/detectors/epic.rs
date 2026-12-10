use crate::games::Game;
use serde::Deserialize;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct EpicManifest {
    display_name: Option<String>,
    app_name: Option<String>,
    install_location: Option<String>,
    launch_executable: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct EpicInstallation {
    installation_id: String,
    complete: bool,
    dir: String,
    namespace: String,
    item_id: String,
    artifact_id: String,
    parent_installation_id: String,
}

impl Default for EpicInstallation {
    fn default() -> Self {
        Self {
            installation_id: String::new(),
            complete: false,
            dir: String::new(),
            namespace: String::new(),
            item_id: String::new(),
            artifact_id: String::new(),
            parent_installation_id: String::new(),
        }
    }
}

pub fn scan() -> Result<Vec<Game>, String> {
    let mut games = scan_manifests()?;
    games.extend(scan_installations()?);
    Ok(games)
}

fn scan_manifests() -> Result<Vec<Game>, String> {
    let Some(manifests) = manifest_path() else {
        return Ok(Vec::new());
    };
    let entries = match fs::read_dir(&manifests) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(format!("{}: {error}", manifests.display())),
    };
    let mut games = Vec::new();
    for entry in entries {
        let entry = entry.map_err(|error| error.to_string())?;
        if entry.path().extension().and_then(|value| value.to_str()) != Some("item") {
            continue;
        }

        let contents = match fs::read_to_string(entry.path()) {
            Ok(contents) => contents,
            Err(_) => continue,
        };
        let Ok(manifest) = serde_json::from_str::<EpicManifest>(&contents) else {
            continue;
        };
        let (Some(title), Some(location), Some(app_id)) = (
            manifest.display_name,
            manifest.install_location,
            manifest.app_name,
        ) else {
            continue;
        };
        let install_path = PathBuf::from(&location);
        if !install_path.is_dir() {
            continue;
        }
        let executable = manifest
            .launch_executable
            .filter(|path| !path.is_empty())
            .map(|path| install_path.join(path).to_string_lossy().to_string());
        let mut game = Game::new(
            title,
            "Epic Games".to_string(),
            Some(app_id),
            Some(location),
            executable,
        );
        game.operating_systems.push("Windows".to_string());
        games.push(game);
    }
    Ok(games)
}

fn scan_installations() -> Result<Vec<Game>, String> {
    let Some(path) = installations_path() else {
        return Ok(Vec::new());
    };
    let contents = match fs::read_to_string(&path) {
        Ok(contents) => contents,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(format!("{}: {error}", path.display())),
    };
    Ok(parse_installations(&contents))
}

fn parse_installations(contents: &str) -> Vec<Game> {
    latest_installations(contents)
        .into_iter()
        .filter_map(|installation| {
            if !installation.complete
                || !installation.parent_installation_id.is_empty()
                || installation.artifact_id.is_empty()
            {
                return None;
            }
            let install_path = PathBuf::from(&installation.dir);
            if !install_path.is_dir() {
                return None;
            }
            let title = install_path
                .file_name()
                .and_then(|name| name.to_str())
                .filter(|name| !name.is_empty())
                .unwrap_or(&installation.artifact_id)
                .to_string();
            let mut game = Game::new(
                title,
                "Epic Games".to_string(),
                Some(installation.artifact_id),
                Some(installation.dir),
                None,
            );
            game.operating_systems.push("Windows".to_string());
            Some(game)
        })
        .collect()
}

fn latest_installations(contents: &str) -> Vec<EpicInstallation> {
    let mut order = Vec::new();
    let mut latest = HashMap::new();
    for line in contents.lines() {
        let Ok(installation) = serde_json::from_str::<EpicInstallation>(line) else {
            continue;
        };
        if installation.installation_id.is_empty() {
            continue;
        }
        if !latest.contains_key(&installation.installation_id) {
            order.push(installation.installation_id.clone());
        }
        latest.insert(installation.installation_id.clone(), installation);
    }

    order
        .into_iter()
        .filter_map(|id| latest.remove(&id))
        .collect()
}

pub fn launch_uri(install_path: &str) -> Result<Option<String>, String> {
    launcher_uri(install_path, "launch", true)
}

pub fn uninstall_uri(install_path: &str) -> Result<Option<String>, String> {
    launcher_uri(install_path, "uninstall", false)
}

fn launcher_uri(install_path: &str, action: &str, silent: bool) -> Result<Option<String>, String> {
    let Some(path) = installations_path() else {
        return Ok(None);
    };
    let contents = match fs::read_to_string(&path) {
        Ok(contents) => contents,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(format!("{}: {error}", path.display())),
    };
    Ok(launcher_uri_from_installations(
        &contents,
        install_path,
        action,
        silent,
    ))
}

fn launcher_uri_from_installations(
    contents: &str,
    install_path: &str,
    action: &str,
    silent: bool,
) -> Option<String> {
    let install_path = normalize_path(install_path);
    let installation = latest_installations(contents).into_iter().find(|entry| {
        entry.complete
            && normalize_path(&entry.dir) == install_path
            && !entry.namespace.is_empty()
            && !entry.item_id.is_empty()
            && !entry.artifact_id.is_empty()
    })?;
    Some(format!(
        "com.epicgames.launcher://apps/{}%3A{}%3A{}?action={action}{}",
        encode_uri_component(&installation.namespace),
        encode_uri_component(&installation.item_id),
        encode_uri_component(&installation.artifact_id),
        if silent { "&silent=true" } else { "" }
    ))
}

fn normalize_path(path: &str) -> String {
    path.replace('/', "\\")
        .trim_end_matches('\\')
        .to_ascii_lowercase()
}

fn encode_uri_component(value: &str) -> String {
    let mut encoded = String::new();
    for byte in value.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            encoded.push(byte as char);
        } else {
            encoded.push_str(&format!("%{byte:02X}"));
        }
    }
    encoded
}

pub fn watch_paths() -> Vec<PathBuf> {
    manifest_path()
        .filter(|path| path.is_dir())
        .into_iter()
        .chain(
            installations_path()
                .and_then(|path| path.parent().map(Path::to_path_buf))
                .filter(|path| path.is_dir()),
        )
        .collect()
}

fn manifest_path() -> Option<PathBuf> {
    std::env::var_os("PROGRAMDATA").map(|program_data| {
        PathBuf::from(program_data)
            .join("Epic")
            .join("EpicGamesLauncher")
            .join("Data")
            .join("Manifests")
    })
}

fn installations_path() -> Option<PathBuf> {
    std::env::var_os("LOCALAPPDATA").map(|local_app_data| {
        PathBuf::from(local_app_data)
            .join("com.epicgames.eglv2")
            .join("installations.jsonl")
    })
}

pub fn installed() -> bool {
    let legacy_launcher_installed = std::env::var_os("PROGRAMFILES(X86)")
        .map(PathBuf::from)
        .is_some_and(|path| {
            path.join("Epic Games")
                .join("Launcher")
                .join("Portal")
                .join("Binaries")
                .join("Win64")
                .join("EpicGamesLauncher.exe")
                .is_file()
        });
    legacy_launcher_installed || installations_path().is_some_and(|path| path.is_file())
}

#[cfg(test)]
mod tests {
    use super::{launcher_uri_from_installations, parse_installations};
    use serde_json::json;
    use std::fs;

    #[test]
    fn ignores_previous_record_when_last_installation_is_incomplete() {
        let install_path =
            std::env::temp_dir().join(format!("aog-epic-install-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&install_path).expect("create test installation");

        let contents = [
            json!({"version": 1, "entries": 3}).to_string(),
            json!({
                "installationId": "fortnite",
                "complete": true,
                "dir": install_path,
                "namespace": "fn",
                "itemId": "fortnite-item",
                "artifactId": "Fortnite"
            })
            .to_string(),
            json!({
                "installationId": "fortnite",
                "complete": false,
                "dir": "missing",
                "namespace": "fn",
                "itemId": "fortnite-item",
                "artifactId": "Fortnite"
            })
            .to_string(),
            json!({
                "installationId": "another-game",
                "complete": true,
                "dir": "missing",
                "artifactId": "AnotherGame"
            })
            .to_string(),
        ]
        .join("\n");

        let games = parse_installations(&contents);
        fs::remove_dir_all(&install_path).expect("remove test installation");

        assert!(games.is_empty());
    }

    #[test]
    fn excludes_incomplete_and_component_installations() {
        let install_path =
            std::env::temp_dir().join(format!("aog-epic-install-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&install_path).expect("create test installation");

        let contents = [
            json!({
                "installationId": "fortnite",
                "complete": true,
                "dir": install_path,
                "namespace": "fn",
                "itemId": "fortnite-item",
                "artifactId": "Fortnite"
            })
            .to_string(),
            json!({
                "installationId": "dlc",
                "complete": true,
                "dir": install_path,
                "namespace": "fn",
                "itemId": "dlc-item",
                "artifactId": "FortniteDLC",
                "parentInstallationId": "fortnite"
            })
            .to_string(),
        ]
        .join("\n");

        let games = parse_installations(&contents);
        fs::remove_dir_all(&install_path).expect("remove test installation");

        assert_eq!(games.len(), 1);
        assert_eq!(games[0].id, "epic-games:fortnite");
        assert_eq!(
            games[0].title,
            install_path
                .file_name()
                .unwrap()
                .to_string_lossy()
                .to_string()
        );
    }

    #[test]
    fn builds_new_launcher_launch_uri_from_installation_ids() {
        let contents = json!({
            "installationId": "fortnite",
            "complete": true,
            "dir": "D:\\Games\\Fortnite",
            "namespace": "fn",
            "itemId": "fortnite-item",
            "artifactId": "Fortnite"
        })
        .to_string();

        assert_eq!(
            launcher_uri_from_installations(&contents, "d:/games/fortnite/", "launch", true),
            Some(
                "com.epicgames.launcher://apps/fn%3Afortnite-item%3AFortnite?action=launch&silent=true"
                    .to_string()
            )
        );
    }

    #[test]
    fn builds_confirmation_based_uninstall_uri_from_installation_ids() {
        let contents = json!({
            "installationId": "fortnite",
            "complete": true,
            "dir": "D:\\Games\\Fortnite",
            "namespace": "fn",
            "itemId": "fortnite-item",
            "artifactId": "Fortnite"
        })
        .to_string();

        assert_eq!(
            launcher_uri_from_installations(&contents, "d:/games/fortnite/", "uninstall", false),
            Some(
                "com.epicgames.launcher://apps/fn%3Afortnite-item%3AFortnite?action=uninstall"
                    .to_string()
            )
        );
    }
}
