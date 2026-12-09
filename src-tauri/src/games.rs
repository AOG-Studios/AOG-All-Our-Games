use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Game {
    pub id: String,
    pub title: String,
    pub platform: String,
    pub app_id: Option<String>,
    pub install_path: Option<String>,
    pub executable: Option<String>,
    pub last_played: Option<String>,
    pub added_at: Option<String>,
    pub is_favorite: bool,
    #[serde(default)]
    pub is_subscription: bool,
    pub playtime_minutes: Option<u64>,
    pub genres: Vec<String>,
    pub tags: Vec<String>,
    pub operating_systems: Vec<String>,
    #[serde(default)]
    pub sorting_title: Option<String>,
    #[serde(default)]
    pub developers: Vec<String>,
    #[serde(default)]
    pub publishers: Vec<String>,
    #[serde(default)]
    pub release_date: Option<String>,
    #[serde(default)]
    pub rating: Option<i64>,
    #[serde(default)]
    pub cover_image: Option<String>,
    #[serde(default)]
    pub background_image: Option<String>,
    #[serde(default)]
    pub icon_image: Option<String>,
    #[serde(default)]
    pub metadata_edited: bool,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SteamMetadataImport {
    pub favorite_app_ids: Vec<String>,
    pub hidden_app_ids: Vec<String>,
    pub tags_by_app_id: std::collections::HashMap<String, Vec<String>>,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SteamMetadataImportSummary {
    pub games_updated: usize,
    pub tags_imported: usize,
    pub favorites_imported: usize,
    pub hidden_game_ids: Vec<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameMetadata {
    pub id: String,
    pub title: String,
    pub sorting_title: Option<String>,
    pub genres: Vec<String>,
    pub developers: Vec<String>,
    pub publishers: Vec<String>,
    pub release_date: Option<String>,
    pub rating: Option<i64>,
    pub tags: Vec<String>,
    pub cover_image: Option<String>,
    pub background_image: Option<String>,
    pub icon_image: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Collection {
    pub id: String,
    pub name: String,
    pub game_ids: Vec<String>,
}

impl Game {
    pub fn new(
        title: String,
        platform: String,
        app_id: Option<String>,
        install_path: Option<String>,
        executable: Option<String>,
    ) -> Self {
        let identity = app_id
            .as_deref()
            .filter(|value| !value.is_empty())
            .map(str::to_lowercase)
            .unwrap_or_else(|| title.trim().to_lowercase());
        let id = format!("{}:{}", platform.to_lowercase().replace(' ', "-"), identity);
        Self {
            id,
            title,
            platform,
            app_id,
            install_path,
            executable,
            last_played: None,
            added_at: None,
            is_favorite: false,
            is_subscription: false,
            playtime_minutes: None,
            genres: Vec::new(),
            tags: Vec::new(),
            operating_systems: Vec::new(),
            sorting_title: None,
            developers: Vec::new(),
            publishers: Vec::new(),
            release_date: None,
            rating: None,
            cover_image: None,
            background_image: None,
            icon_image: None,
            metadata_edited: false,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::Game;

    #[test]
    fn game_identity_does_not_change_when_installation_path_changes() {
        let old_path = Game::new(
            "Example".to_string(),
            "PC".to_string(),
            None,
            Some("C:\\Games\\Example".to_string()),
            None,
        );
        let new_path = Game::new(
            "Example".to_string(),
            "PC".to_string(),
            None,
            Some("D:\\Library\\Example".to_string()),
            None,
        );
        assert_eq!(old_path.id, new_path.id);
    }
}
