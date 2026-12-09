use crate::games::Game;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::{AppHandle, Emitter, Manager};

const CREDENTIAL_SERVICE: &str = "com.aog.launcher";
const SESSION_CREDENTIAL: &str = "steam-network-session";
const LEGACY_API_KEY_CREDENTIAL: &str = "steam-web-api-key";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BridgeMessage {
    #[serde(rename = "type")]
    kind: String,
    payload: serde_json::Value,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BridgeSession {
    steam_id: String,
    account_name: String,
    refresh_token: String,
}

impl Drop for BridgeSession {
    fn drop(&mut self) {
        use zeroize::Zeroize;
        self.refresh_token.zeroize();
    }
}

#[derive(Serialize, Deserialize)]
struct StoredSession {
    account_name: String,
    refresh_token: String,
}

impl Drop for StoredSession {
    fn drop(&mut self) {
        use zeroize::Zeroize;
        self.refresh_token.zeroize();
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct BridgeRequest<'a> {
    action: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    account_name: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    refresh_token: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    steam_id: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    app_id: Option<&'a str>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RemoteGame {
    app_id: String,
    title: String,
    #[serde(default)]
    genres: Vec<String>,
    #[serde(default)]
    tags: Vec<String>,
    #[serde(default)]
    is_subscription: bool,
    #[serde(default)]
    operating_systems: Vec<String>,
    #[serde(default)]
    playtime_minutes: Option<u64>,
    #[serde(default)]
    last_played: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RemoteFriends {
    friends: Vec<SteamFriendPresence>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SteamAchievement {
    pub id: String,
    pub name: String,
    pub description: String,
    pub icon: Option<String>,
    pub icon_gray: Option<String>,
    pub hidden: bool,
    pub player_percent_unlocked: Option<f64>,
    pub unlocked: bool,
    pub unlocked_at: Option<i64>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SteamFriendStats {
    pub steam_id: String,
    pub name: String,
    pub achievement_percent: Option<u32>,
    pub playtime_minutes: Option<u64>,
    pub last_played: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SteamFriendPresence {
    pub steam_id: String,
    pub name: String,
    pub status: String,
    pub current_game: Option<String>,
    pub avatar_url: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SteamStoreScreenshot {
    pub full: String,
    pub thumbnail: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SteamStoreVideo {
    pub title: String,
    pub url: String,
    pub thumbnail: String,
    #[serde(default)]
    pub fallback_urls: Vec<String>,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SteamStoreInfo {
    pub description: Option<String>,
    pub header_image: Option<String>,
    pub screenshots: Vec<SteamStoreScreenshot>,
    #[serde(default)]
    pub videos: Vec<SteamStoreVideo>,
    pub genres: Vec<String>,
    pub categories: Vec<String>,
    pub release_date: Option<String>,
    pub critic_score: Option<u32>,
    pub developers: Vec<String>,
    pub publishers: Vec<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SteamGameDetails {
    pub achievements: Vec<SteamAchievement>,
    pub playtime_minutes: Option<u64>,
    pub last_played: Option<String>,
    #[serde(default)]
    pub store_info: Option<SteamStoreInfo>,
    #[serde(default)]
    pub store_info_error: Option<String>,
    #[serde(default)]
    pub friends: Vec<SteamFriendStats>,
    #[serde(default)]
    pub friends_error: Option<String>,
}

#[derive(Default)]
struct BridgeResult {
    steam_id: Option<String>,
    games: Option<Vec<RemoteGame>>,
    details: Option<SteamGameDetails>,
    friends: Option<Vec<SteamFriendPresence>>,
    metadata: Option<crate::games::SteamMetadataImport>,
}

struct ChildGuard(std::process::Child);

impl Drop for ChildGuard {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

pub fn connect(app: &AppHandle) -> Result<String, String> {
    let result = run_bridge(app, "login", None, None, None)?;
    result
        .steam_id
        .ok_or_else(|| "Steam sign-in ended without a Steam Network session.".to_string())
}

pub fn sync_owned_games(app: &AppHandle, steam_id: &str) -> Result<Vec<Game>, String> {
    let session = read_session()?.ok_or_else(|| {
        "Steam is not connected. Connect your account before synchronizing.".to_string()
    })?;
    let token = zeroize::Zeroizing::new(session.refresh_token.clone());
    let result = run_bridge(
        app,
        "sync",
        Some((&session.account_name, token.as_str())),
        Some(steam_id),
        None,
    )?;
    result
        .games
        .ok_or_else(|| "Steam completed the connection but returned no library data.".to_string())
        .map(|games| {
            games
                .into_iter()
                .map(|remote| {
                    let mut game = Game::new(
                        remote.title,
                        "Steam".to_string(),
                        Some(remote.app_id),
                        None,
                        None,
                    );
                    game.genres = remote.genres;
                    game.tags = remote.tags;
                    game.is_subscription = remote.is_subscription;
                    if !remote.operating_systems.is_empty() {
                        game.operating_systems = remote.operating_systems;
                    }
                    game.playtime_minutes = remote.playtime_minutes;
                    game.last_played = remote.last_played;
                    game
                })
                .collect()
        })
}

pub fn import_metadata(
    app: &AppHandle,
    steam_id: &str,
) -> Result<crate::games::SteamMetadataImport, String> {
    run_bridge(app, "import-metadata", None, Some(steam_id), None)?
        .metadata
        .ok_or_else(|| "Steam returned no local metadata for import.".to_string())
}

pub fn get_game_details(
    app: &AppHandle,
    steam_id: &str,
    app_id: &str,
) -> Result<SteamGameDetails, String> {
    let session = read_session()?.ok_or_else(|| {
        "Steam is not connected. Connect your account to load achievements.".to_string()
    })?;
    let token = zeroize::Zeroizing::new(session.refresh_token.clone());
    run_bridge(
        app,
        "details",
        Some((&session.account_name, token.as_str())),
        Some(steam_id),
        Some(app_id),
    )?
    .details
    .ok_or_else(|| "Steam returned no achievement details for this game.".to_string())
}

pub fn get_friends(app: &AppHandle) -> Result<Vec<SteamFriendPresence>, String> {
    let session = read_session()?.ok_or_else(|| {
        "Steam is not connected. Connect your account to load your friends.".to_string()
    })?;
    let token = zeroize::Zeroizing::new(session.refresh_token.clone());
    run_bridge(
        app,
        "friends",
        Some((&session.account_name, token.as_str())),
        None,
        None,
    )?
    .friends
    .ok_or_else(|| "Steam returned no friends list.".to_string())
}

pub fn disconnect() -> Result<(), String> {
    #[cfg(windows)]
    {
        remove_credential(SESSION_CREDENTIAL)?;
        remove_credential(LEGACY_API_KEY_CREDENTIAL)
    }

    #[cfg(not(windows))]
    {
        Err("Steam account integration is currently supported on Windows only.".to_string())
    }
}

pub fn has_saved_session() -> Result<bool, String> {
    read_session().map(|session| session.is_some())
}

pub fn saved_account_name() -> Result<Option<String>, String> {
    read_session().map(|session| session.map(|session| session.account_name.clone()))
}

#[cfg(windows)]
fn run_bridge(
    app: &AppHandle,
    action: &str,
    session: Option<(&str, &str)>,
    steam_id: Option<&str>,
    app_id: Option<&str>,
) -> Result<BridgeResult, String> {
    use std::io::{BufRead, BufReader, Write};
    use std::process::{Command, Stdio};
    use zeroize::Zeroize;

    let executable = bridge_executable(app)?;
    if action == "login" {
        app.emit("steam-auth-status", "Connecting to Steam…")
            .map_err(|error| format!("Could not update Steam sign-in status: {error}"))?;
    }
    let mut command = Command::new(executable);
    command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let mut child = command
        .spawn()
        .map(ChildGuard)
        .map_err(|error| format!("Could not start the Steam integration worker: {error}"))?;

    let request = BridgeRequest {
        action,
        account_name: session.map(|(account_name, _)| account_name),
        refresh_token: session.map(|(_, refresh_token)| refresh_token),
        steam_id,
        app_id,
    };
    let mut request_line = serde_json::to_string(&request)
        .map_err(|error| format!("Could not prepare the Steam integration request: {error}"))?;
    request_line.push('\n');
    let write_result = match child.0.stdin.take() {
        Some(mut stdin) => stdin.write_all(request_line.as_bytes()),
        None => Err(std::io::Error::other(
            "Steam integration worker did not accept requests.",
        )),
    };
    request_line.zeroize();
    write_result
        .map_err(|error| format!("Could not send the Steam integration request: {error}"))?;

    let stdout = child
        .0
        .stdout
        .take()
        .ok_or_else(|| "Steam integration worker did not provide a response.".to_string())?;
    let stderr = child
        .0
        .stderr
        .take()
        .ok_or_else(|| "Steam integration worker did not provide error details.".to_string())?;
    let stderr_reader = std::thread::spawn(move || {
        let mut output = String::new();
        BufReader::new(stderr)
            .read_line(&mut output)
            .map(|_| output)
    });

    let mut result = BridgeResult::default();
    let mut worker_error = None;
    for line in BufReader::new(stdout).lines() {
        let mut line = line
            .map_err(|error| format!("Could not read the Steam integration response: {error}"))?;
        let parsed_message = serde_json::from_str::<BridgeMessage>(&line);
        line.zeroize();
        let message = parsed_message
            .map_err(|error| format!("Steam integration returned an invalid response: {error}"))?;

        match message.kind.as_str() {
            "status" => {
                if let Some(status) = message
                    .payload
                    .get("message")
                    .and_then(serde_json::Value::as_str)
                {
                    app.emit("steam-auth-status", status).map_err(|error| {
                        format!("Could not update Steam sign-in status: {error}")
                    })?;
                }
            }
            "authenticated" => {
                let mut session: BridgeSession = serde_json::from_value(message.payload)
                    .map_err(|error| format!("Steam returned invalid account data: {error}"))?;
                if !is_steam_id(&session.steam_id)
                    || session.account_name.trim().is_empty()
                    || session.refresh_token.trim().is_empty()
                {
                    use zeroize::Zeroize;
                    session.refresh_token.zeroize();
                    return Err("Steam returned incomplete account information.".to_string());
                }
                store_session(&session.account_name, &session.refresh_token)?;
                result.steam_id = Some(session.steam_id.clone());
                session.refresh_token.zeroize();
            }
            "games" => {
                #[derive(Deserialize)]
                #[serde(rename_all = "camelCase")]
                struct GamesPayload {
                    games: Vec<RemoteGame>,
                }
                result.games = Some(
                    serde_json::from_value::<GamesPayload>(message.payload)
                        .map_err(|error| format!("Steam returned invalid library data: {error}"))?
                        .games,
                );
            }
            "details" => {
                result.details =
                    Some(serde_json::from_value(message.payload).map_err(|error| {
                        format!("Steam returned invalid game details: {error}")
                    })?);
            }
            "friends" => {
                result.friends = Some(
                    serde_json::from_value::<RemoteFriends>(message.payload)
                        .map_err(|error| format!("Steam returned invalid friends list: {error}"))?
                        .friends,
                );
            }
            "details-progress" => {
                let details: SteamGameDetails = serde_json::from_value(message.payload)
                    .map_err(|error| format!("Steam returned invalid progress data: {error}"))?;
                let steam_id = steam_id.ok_or_else(|| {
                    "Steam progress data arrived without an account ID.".to_string()
                })?;
                let app_id = app_id
                    .ok_or_else(|| "Steam progress data arrived without a game ID.".to_string())?;
                app.emit(
                    "steam-game-details-progress",
                    serde_json::json!({
                        "steamId": steam_id,
                        "appId": app_id,
                        "details": details,
                    }),
                )
                .map_err(|error| format!("Could not update Steam game details: {error}"))?;
            }
            "metadata" => {
                result.metadata =
                    Some(serde_json::from_value(message.payload).map_err(|error| {
                        format!("Steam returned invalid library metadata: {error}")
                    })?);
            }
            "error" => {
                worker_error = message
                    .payload
                    .get("message")
                    .and_then(serde_json::Value::as_str)
                    .map(str::to_string)
                    .or_else(|| {
                        Some("Steam could not complete the requested operation.".to_string())
                    });
            }
            kind => {
                return Err(format!(
                    "Steam integration returned an unsupported message: {kind}."
                ));
            }
        }
    }

    let status = child
        .0
        .wait()
        .map_err(|error| format!("Could not finish the Steam integration worker: {error}"))?;
    let stderr = stderr_reader
        .join()
        .map_err(|_| "Could not read Steam integration diagnostics.".to_string())?
        .map_err(|error| format!("Could not read Steam integration diagnostics: {error}"))?;
    if let Some(error) = worker_error {
        return Err(error);
    }
    if !status.success() {
        return Err(if stderr.trim().is_empty() {
            "Steam integration worker exited unexpectedly.".to_string()
        } else {
            format!("Steam integration worker failed: {}", stderr.trim())
        });
    }

    Ok(result)
}

#[cfg(windows)]
fn bridge_executable(app: &AppHandle) -> Result<PathBuf, String> {
    let bundled = app
        .path()
        .resource_dir()
        .map_err(|error| format!("Could not locate AOG's Steam resources: {error}"))?
        .join("steam-bridge")
        .join("AogSteamBridge.exe");
    if bundled.is_file() {
        return Ok(bundled);
    }

    let development = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("steam-bridge")
        .join("publish")
        .join("win-x64")
        .join("AogSteamBridge.exe");
    if development.is_file() {
        return Ok(development);
    }

    Err("The Steam integration worker is missing. Rebuild AOG to restore it.".to_string())
}

#[cfg(windows)]
fn store_session(account_name: &str, refresh_token: &str) -> Result<(), String> {
    use zeroize::{Zeroize, Zeroizing};

    let entry = keyring::Entry::new(CREDENTIAL_SERVICE, SESSION_CREDENTIAL)
        .map_err(|error| format!("Could not access Windows Credential Manager: {error}"))?;
    let mut session = Zeroizing::new(
        serde_json::to_string(&StoredSession {
            account_name: account_name.to_string(),
            refresh_token: refresh_token.to_string(),
        })
        .map_err(|error| {
            format!("Could not prepare the Steam session for secure storage: {error}")
        })?,
    );
    entry
        .set_password(&session)
        .map_err(|error| format!("Could not securely store the Steam session: {error}"))?;
    session.zeroize();
    remove_credential(LEGACY_API_KEY_CREDENTIAL)
}

#[cfg(windows)]
fn read_session() -> Result<Option<StoredSession>, String> {
    use zeroize::{Zeroize, Zeroizing};

    let entry = keyring::Entry::new(CREDENTIAL_SERVICE, SESSION_CREDENTIAL)
        .map_err(|error| format!("Could not access Windows Credential Manager: {error}"))?;
    let mut secret = Zeroizing::new(match entry.get_password() {
        Ok(secret) => secret,
        Err(keyring::Error::NoEntry) => return Ok(None),
        Err(error) => {
            return Err(format!(
                "Could not retrieve the Steam session from Windows Credential Manager: {error}"
            ))
        }
    });
    let session = serde_json::from_str(&secret)
        .map_err(|error| format!("The saved Steam session is invalid: {error}"))?;
    secret.zeroize();
    Ok(Some(session))
}

#[cfg(windows)]
fn remove_credential(user: &str) -> Result<(), String> {
    let entry = keyring::Entry::new(CREDENTIAL_SERVICE, user)
        .map_err(|error| format!("Could not access Windows Credential Manager: {error}"))?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(error) => Err(format!(
            "Could not remove the saved Steam credential from Windows Credential Manager: {error}"
        )),
    }
}

#[cfg(not(windows))]
fn run_bridge(
    _app: &AppHandle,
    _action: &str,
    _session: Option<(&str, &str)>,
    _steam_id: Option<&str>,
    _app_id: Option<&str>,
) -> Result<BridgeResult, String> {
    Err("Steam account integration is currently supported on Windows only.".to_string())
}

#[cfg(not(windows))]
fn read_session() -> Result<Option<StoredSession>, String> {
    Err("Steam account integration is currently supported on Windows only.".to_string())
}

#[cfg(not(windows))]
fn store_session(_account_name: &str, _refresh_token: &str) -> Result<(), String> {
    Err("Steam account integration is currently supported on Windows only.".to_string())
}

fn is_steam_id(value: &str) -> bool {
    value.len() == 17
        && value.bytes().all(|byte| byte.is_ascii_digit())
        && value
            .parse::<u64>()
            .is_ok_and(|steam_id| steam_id >= 76_561_197_960_265_728)
}
