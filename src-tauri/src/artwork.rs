use reqwest::{Client, StatusCode, Url};
use serde::Deserialize;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

static CLIENT: OnceLock<Client> = OnceLock::new();
static COVER_CACHE: OnceLock<Mutex<HashMap<String, Option<String>>>> = OnceLock::new();
static RELEASE_CACHE: OnceLock<Mutex<HashMap<String, Option<ExternalRelease>>>> = OnceLock::new();

#[derive(Clone, Deserialize)]
struct ExternalRelease {
    platform_id: String,
    external_id: String,
    game: GamesDbGame,
    #[serde(default)]
    summary: Option<HashMap<String, String>>,
    #[serde(default)]
    first_release_date: Option<String>,
}

#[derive(Clone, Deserialize)]
struct GamesDbGame {
    #[serde(default)]
    vertical_cover: Option<ArtworkTemplate>,
    #[serde(default)]
    cover: Option<ArtworkTemplate>,
    #[serde(default)]
    background: Option<ArtworkTemplate>,
    #[serde(default)]
    horizontal_artwork: Option<ArtworkTemplate>,
    #[serde(default)]
    screenshots: Vec<ArtworkTemplate>,
    #[serde(default)]
    videos: Vec<GamesDbVideo>,
    #[serde(default)]
    genres: Vec<GamesDbGenre>,
    #[serde(default)]
    themes: Vec<GamesDbGenre>,
    #[serde(default)]
    developers: Vec<GamesDbContributor>,
    #[serde(default)]
    publishers: Vec<GamesDbContributor>,
    #[serde(default)]
    first_release_date: Option<String>,
    #[serde(default)]
    summary: Option<HashMap<String, String>>,
}

#[derive(Clone, Deserialize)]
struct ArtworkTemplate {
    #[serde(default)]
    url_format: String,
}

#[derive(Clone, Deserialize)]
struct GamesDbVideo {
    #[serde(default)]
    provider: String,
    #[serde(default)]
    video_id: String,
    #[serde(default)]
    name: String,
}

#[derive(Clone, Deserialize)]
struct GamesDbGenre {
    #[serde(default)]
    name: HashMap<String, String>,
}

#[derive(Clone, Deserialize)]
struct GamesDbContributor {
    #[serde(default)]
    name: String,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EpicGameDetails {
    pub store_info: EpicStoreInfo,
    pub cover_image: Option<String>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EpicStoreInfo {
    pub description: Option<String>,
    pub header_image: Option<String>,
    pub screenshots: Vec<EpicStoreScreenshot>,
    pub videos: Vec<StoreVideo>,
    pub genres: Vec<String>,
    pub categories: Vec<String>,
    pub release_date: Option<String>,
    pub critic_score: Option<u32>,
    pub developers: Vec<String>,
    pub publishers: Vec<String>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EpicStoreScreenshot {
    pub full: String,
    pub thumbnail: String,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StoreVideo {
    pub title: String,
    pub url: String,
    pub thumbnail: String,
}

pub async fn game_cover(platform: &str, app_id: &str) -> Result<Option<String>, String> {
    let platform_id = match platform {
        "Steam" => "steam",
        "Epic Games" => "epic",
        _ => return Ok(None),
    };
    let app_id = app_id.trim();
    if app_id.is_empty() || app_id.len() > 256 {
        return Ok(None);
    }

    let cache_key = format!("{platform_id}\0{app_id}");
    if let Some(cached) = cover_cache()
        .lock()
        .map_err(|error| format!("Could not access the artwork cache: {error}"))?
        .get(&cache_key)
        .cloned()
    {
        return Ok(cached);
    }

    let Some(release) = fetch_release(platform_id, app_id).await? else {
        cache_cover(cache_key, None)?;
        return Ok(None);
    };

    let cover = release.game.vertical_cover.or(release.game.cover);
    let cover_url = cover
        .map(|template| resolve_artwork_url(&template.url_format))
        .transpose()?;
    cache_cover(cache_key, cover_url.clone())?;
    Ok(cover_url)
}

pub async fn epic_game_details(app_id: &str) -> Result<Option<EpicGameDetails>, String> {
    let app_id = app_id.trim();
    if app_id.is_empty() || app_id.len() > 256 {
        return Ok(None);
    }

    fetch_release("epic", app_id)
        .await?
        .as_ref()
        .map(epic_details_from_release)
        .transpose()
}

pub async fn steam_game_videos(app_id: &str) -> Result<Option<Vec<StoreVideo>>, String> {
    let app_id = app_id.trim();
    if app_id.is_empty() || app_id.len() > 256 {
        return Ok(None);
    }

    Ok(fetch_release("steam", app_id)
        .await?
        .map(|release| release_videos(&release.game.videos)))
}

async fn fetch_release(platform_id: &str, app_id: &str) -> Result<Option<ExternalRelease>, String> {
    let cache_key = format!("{platform_id}\0{app_id}");
    if let Some(cached) = release_cache()
        .lock()
        .map_err(|error| format!("Could not access the game metadata cache: {error}"))?
        .get(&cache_key)
        .cloned()
    {
        return Ok(cached);
    }

    let url = games_db_url(platform_id, app_id)?;
    let response = client()
        .get(url)
        .send()
        .await
        .map_err(|error| format!("Could not contact GOG GamesDB: {error}"))?;

    if response.status() == StatusCode::NOT_FOUND {
        cache_release(cache_key, None)?;
        return Ok(None);
    }

    let release = response
        .error_for_status()
        .map_err(|error| format!("GOG GamesDB returned an error: {error}"))?
        .json::<ExternalRelease>()
        .await
        .map_err(|error| format!("Could not read the GOG GamesDB response: {error}"))?;

    if release.platform_id != platform_id || release.external_id != app_id {
        return Err("GOG GamesDB returned a different game than requested.".to_string());
    }

    cache_release(cache_key, Some(release.clone()))?;
    Ok(Some(release))
}

fn epic_details_from_release(release: &ExternalRelease) -> Result<EpicGameDetails, String> {
    let header_image = release
        .game
        .background
        .as_ref()
        .or(release.game.horizontal_artwork.as_ref())
        .or(release.game.cover.as_ref())
        .map(|template| resolve_artwork_url(&template.url_format))
        .transpose()?;
    let cover_image = release
        .game
        .vertical_cover
        .as_ref()
        .or(release.game.cover.as_ref())
        .map(|template| resolve_artwork_url(&template.url_format))
        .transpose()?;
    let screenshots = release
        .game
        .screenshots
        .iter()
        .take(8)
        .map(|template| {
            let url = resolve_artwork_url(&template.url_format)?;
            Ok(EpicStoreScreenshot {
                full: url.clone(),
                thumbnail: url,
            })
        })
        .collect::<Result<Vec<_>, String>>()?;
    let videos = release_videos(&release.game.videos);

    let description = release
        .game
        .summary
        .as_ref()
        .and_then(localized_text)
        .or_else(|| release.summary.as_ref().and_then(localized_text));
    let release_date = release
        .game
        .first_release_date
        .as_ref()
        .or(release.first_release_date.as_ref())
        .and_then(|date| date.get(..10))
        .map(str::to_string);

    Ok(EpicGameDetails {
        store_info: EpicStoreInfo {
            description,
            header_image,
            screenshots,
            videos,
            genres: release
                .game
                .genres
                .iter()
                .filter_map(|genre| localized_text(&genre.name))
                .collect(),
            categories: release
                .game
                .themes
                .iter()
                .filter_map(|theme| localized_text(&theme.name))
                .collect(),
            release_date,
            critic_score: None,
            developers: release
                .game
                .developers
                .iter()
                .map(|contributor| contributor.name.clone())
                .collect(),
            publishers: release
                .game
                .publishers
                .iter()
                .map(|contributor| contributor.name.clone())
                .collect(),
        },
        cover_image,
    })
}

fn release_videos(videos: &[GamesDbVideo]) -> Vec<StoreVideo> {
    videos
        .iter()
        .filter(|video| {
            video.provider.eq_ignore_ascii_case("youtube")
                && !video.video_id.is_empty()
                && video.video_id.len() <= 32
                && video.video_id.chars().all(|character| {
                    character.is_ascii_alphanumeric() || matches!(character, '-' | '_')
                })
        })
        .take(6)
        .map(|video| StoreVideo {
            title: if video.name.trim().is_empty() {
                "Trailer".to_string()
            } else {
                video.name.clone()
            },
            url: format!("https://www.youtube-nocookie.com/embed/{}", video.video_id),
            thumbnail: format!("https://i.ytimg.com/vi/{}/hqdefault.jpg", video.video_id),
        })
        .collect()
}

fn localized_text(values: &HashMap<String, String>) -> Option<String> {
    values
        .get("en-US")
        .filter(|value| !value.trim().is_empty())
        .or_else(|| values.get("*"))
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
        .map(str::to_string)
}

fn client() -> &'static Client {
    CLIENT.get_or_init(|| {
        Client::builder()
            .user_agent("AOG game artwork lookup")
            .timeout(Duration::from_secs(10))
            .build()
            .expect("static artwork HTTP client configuration is valid")
    })
}

fn cover_cache() -> &'static Mutex<HashMap<String, Option<String>>> {
    COVER_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn release_cache() -> &'static Mutex<HashMap<String, Option<ExternalRelease>>> {
    RELEASE_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn cache_cover(key: String, cover: Option<String>) -> Result<(), String> {
    cover_cache()
        .lock()
        .map_err(|error| format!("Could not update the artwork cache: {error}"))?
        .insert(key, cover);
    Ok(())
}

fn cache_release(key: String, release: Option<ExternalRelease>) -> Result<(), String> {
    release_cache()
        .lock()
        .map_err(|error| format!("Could not update the game metadata cache: {error}"))?
        .insert(key, release);
    Ok(())
}

fn games_db_url(platform_id: &str, app_id: &str) -> Result<Url, String> {
    let mut url = Url::parse("https://gamesdb.gog.com/")
        .map_err(|error| format!("Could not create the GOG GamesDB URL: {error}"))?;
    url.path_segments_mut()
        .map_err(|_| "Could not create the GOG GamesDB URL.".to_string())?
        .push("platforms")
        .push(platform_id)
        .push("external_releases")
        .push(app_id);
    Ok(url)
}

fn resolve_artwork_url(template: &str) -> Result<String, String> {
    let url = template.replace("{formatter}", "").replace("{ext}", "webp");
    let parsed = Url::parse(&url)
        .map_err(|error| format!("GOG GamesDB returned an invalid artwork URL: {error}"))?;
    if parsed.scheme() != "https" || parsed.host_str() != Some("images.gog.com") {
        return Err("GOG GamesDB returned an untrusted artwork URL.".to_string());
    }
    Ok(url)
}

#[cfg(test)]
mod tests {
    use super::{
        epic_details_from_release, games_db_url, release_videos, resolve_artwork_url,
        ExternalRelease, GamesDbVideo,
    };

    #[test]
    fn games_db_url_encodes_external_ids_as_a_single_path_segment() {
        let url = games_db_url("epic", "Ginger Deluxe").unwrap();
        assert_eq!(
            url.as_str(),
            "https://gamesdb.gog.com/platforms/epic/external_releases/Ginger%20Deluxe"
        );
    }

    #[test]
    fn artwork_template_uses_supported_webp_url() {
        let url =
            resolve_artwork_url("https://images.gog.com/hash{formatter}.{ext}?namespace=gamesdb")
                .unwrap();
        assert_eq!(url, "https://images.gog.com/hash.webp?namespace=gamesdb");
    }

    #[test]
    fn artwork_template_rejects_non_gog_hosts() {
        let result = resolve_artwork_url("https://example.com/image{formatter}.{ext}");
        assert!(result.is_err());
    }

    #[test]
    fn epic_details_include_catalog_media_and_use_safe_youtube_embeds() {
        let release: ExternalRelease = serde_json::from_value(serde_json::json!({
            "platform_id": "epic",
            "external_id": "Fortnite",
            "summary": {"en-US": "Release summary"},
            "game": {
                "background": {"url_format": "https://images.gog.com/hero{formatter}.{ext}?namespace=gamesdb"},
                "vertical_cover": {"url_format": "https://images.gog.com/cover{formatter}.{ext}?namespace=gamesdb"},
                "first_release_date": "2020-06-29T00:00:00+0000",
                "summary": {"en-US": "Game summary"},
                "screenshots": [
                    {"url_format": "https://images.gog.com/screen{formatter}.{ext}?namespace=gamesdb"}
                ],
                "videos": [
                    {"provider": "youtube", "video_id": "abc_123", "name": "Trailer"},
                    {"provider": "youtube", "video_id": "bad/id", "name": "Invalid"},
                    {"provider": "other", "video_id": "video123", "name": "Unsupported"}
                ],
                "genres": [{"name": {"en-US": "Shooter"}}],
                "themes": [{"name": {"*": "Action"}}],
                "developers": [{"name": "Epic Games"}],
                "publishers": [{"name": "Epic Games"}]
            }
        }))
        .unwrap();

        let details = epic_details_from_release(&release).unwrap();
        assert_eq!(
            details.store_info.description.as_deref(),
            Some("Game summary")
        );
        assert_eq!(
            details.store_info.header_image.as_deref(),
            Some("https://images.gog.com/hero.webp?namespace=gamesdb")
        );
        assert_eq!(
            details.cover_image.as_deref(),
            Some("https://images.gog.com/cover.webp?namespace=gamesdb")
        );
        assert_eq!(details.store_info.screenshots.len(), 1);
        assert_eq!(details.store_info.videos.len(), 1);
        assert_eq!(
            details.store_info.videos[0].url,
            "https://www.youtube-nocookie.com/embed/abc_123"
        );
        assert_eq!(details.store_info.genres, ["Shooter"]);
        assert_eq!(details.store_info.categories, ["Action"]);
        assert_eq!(details.store_info.developers, ["Epic Games"]);
        assert_eq!(
            details.store_info.release_date.as_deref(),
            Some("2020-06-29")
        );
    }

    #[test]
    fn steam_game_videos_use_gamesdb_when_steam_has_no_trailers() {
        let videos = release_videos(&[
            GamesDbVideo {
                provider: "youtube".to_string(),
                video_id: "abc_123".to_string(),
                name: "Gameplay Trailer".to_string(),
            },
            GamesDbVideo {
                provider: "youtube".to_string(),
                video_id: "bad/id".to_string(),
                name: "Invalid".to_string(),
            },
        ]);

        assert_eq!(videos.len(), 1);
        assert_eq!(videos[0].title, "Gameplay Trailer");
        assert_eq!(
            videos[0].url,
            "https://www.youtube-nocookie.com/embed/abc_123"
        );
        assert_eq!(
            videos[0].thumbnail,
            "https://i.ytimg.com/vi/abc_123/hqdefault.jpg"
        );
    }
}
