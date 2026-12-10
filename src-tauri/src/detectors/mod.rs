mod epic;
mod steam;

use crate::games::Game;
use serde::Serialize;
use std::path::PathBuf;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanSummary {
    pub games_found: usize,
    pub launchers: Vec<String>,
    pub warnings: Vec<String>,
}

pub struct ScannedLibrary {
    pub games: Vec<Game>,
    pub launchers: Vec<String>,
    pub warnings: Vec<String>,
    pub failed_platforms: Vec<String>,
}

pub fn epic_launch_uri(install_path: &str) -> Result<Option<String>, String> {
    epic::launch_uri(install_path)
}

pub fn epic_uninstall_uri(install_path: &str) -> Result<Option<String>, String> {
    epic::uninstall_uri(install_path)
}

pub fn watch_paths() -> Vec<PathBuf> {
    let mut paths = steam::watch_paths();
    paths.extend(epic::watch_paths());
    paths.sort();
    paths.dedup();
    paths
}

pub fn scan_all() -> Result<ScannedLibrary, String> {
    let mut games = Vec::new();
    let mut warnings = Vec::new();
    let mut detected = Vec::new();
    let mut failed_platforms = Vec::new();

    match steam::scan() {
        Ok(found) => {
            if steam::installed() || !found.is_empty() {
                detected.push("Steam".to_string());
            }
            games.extend(found);
        }
        Err(error) => {
            warnings.push(format!("Steam scan: {error}"));
            failed_platforms.push("Steam".to_string());
        }
    }

    match epic::scan() {
        Ok(found) => {
            if epic::installed() || !found.is_empty() {
                detected.push("Epic Games".to_string());
            }
            games.extend(found);
        }
        Err(error) => {
            warnings.push(format!("Epic Games scan: {error}"));
            failed_platforms.push("Epic Games".to_string());
        }
    }

    let mut unique = Vec::<Game>::new();
    for game in games {
        let path = game
            .install_path
            .as_deref()
            .map(|value| value.replace('/', "\\").to_lowercase());
        let duplicate = unique.iter().any(|existing| {
            if existing.id == game.id {
                return true;
            }
            let existing_path = existing
                .install_path
                .as_deref()
                .map(|value| value.replace('/', "\\").to_lowercase());
            match (&path, &existing_path) {
                (Some(path), Some(existing_path)) => path == existing_path,
                _ => game.title.eq_ignore_ascii_case(&existing.title),
            }
        });
        if !duplicate {
            unique.push(game);
        }
    }
    detected.sort();
    detected.dedup();
    failed_platforms.sort();
    failed_platforms.dedup();
    Ok(ScannedLibrary {
        games: unique,
        launchers: detected,
        warnings,
        failed_platforms,
    })
}
