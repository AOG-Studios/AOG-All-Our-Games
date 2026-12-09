use crate::games::Game;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Url};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum EpicAuthMethod {
    ExchangeCode,
    SessionId,
}

struct EpicAuthCallback {
    method: EpicAuthMethod,
    credential: String,
}

impl Drop for EpicAuthCallback {
    fn drop(&mut self) {
        use zeroize::Zeroize;
        self.credential.zeroize();
    }
}

const EPIC_AUTH_CALLBACK_HOST: &str = "aog-epic-auth.invalid";

fn parse_epic_auth_callback(url: &Url) -> Result<Option<EpicAuthCallback>, String> {
    if url.host_str() != Some(EPIC_AUTH_CALLBACK_HOST) || url.path() != "/complete" {
        return Ok(None);
    }

    let mut method = None;
    let mut credential = None;
    for (key, value) in url.query_pairs() {
        match key.as_ref() {
            "kind" => method = Some(value.into_owned()),
            "value" => credential = Some(value.into_owned()),
            _ => {}
        }
    }
    let credential = credential
        .filter(|value| !value.is_empty())
        .ok_or_else(|| "Epic returned an empty sign-in response.".to_string())?;
    let method = match method.as_deref() {
        Some("exchange") => EpicAuthMethod::ExchangeCode,
        Some("sid") => EpicAuthMethod::SessionId,
        Some("error") => {
            return Err(match credential.as_str() {
                "session-id-unavailable" => {
                    "Epic did not return a session identifier. Please try signing in again."
                        .to_string()
                }
                "response-unavailable" => {
                    "Epic's sign-in response could not be read. Please try again.".to_string()
                }
                _ => "Epic reported an unexpected sign-in error.".to_string(),
            })
        }
        _ => return Err("Epic returned an unsupported sign-in response.".to_string()),
    };
    if credential.len() > 4096 || credential.chars().any(char::is_whitespace) {
        return Err("Epic returned an invalid sign-in response.".to_string());
    }

    Ok(Some(EpicAuthCallback { method, credential }))
}

#[cfg(windows)]
const CREDENTIAL_SERVICE: &str = "com.aog.launcher";
#[cfg(windows)]
const SESSION_CREDENTIAL: &str = "epic-account-session";
#[cfg(windows)]
const LEGENDARY_RESOURCE: &str = "legendary.exe";
#[cfg(windows)]
const EPIC_LOGIN_URL: &str = "https://www.epicgames.com/id/logout?productName=epic-games&redirectUrl=https%3A%2F%2Fwww.epicgames.com%2Fid%2Flogin";
#[cfg(windows)]
const EPIC_LOGIN_INITIALIZATION_SCRIPT: &str = r#"
(() => {
  if (!["www.epicgames.com", "epicgames.com"].includes(window.location.hostname)) return;
  const complete = (kind, value) => {
    if (typeof value !== "string" || value.length === 0) return;
    const callback = new URL("https://aog-epic-auth.invalid/complete");
    callback.searchParams.set("kind", kind);
    callback.searchParams.set("value", value);
    window.top.location.href = callback.href;
  };
  window.ue = {
    signinprompt: {
      requestexchangecodesignin: (exchangeCode) => complete("exchange", exchangeCode),
      registersignincompletecallback: () => {
        const request = new XMLHttpRequest();
        request.addEventListener("load", () => {
          try {
            const response = JSON.parse(request.responseText);
            if (typeof response.sid === "string" && response.sid.length > 0) complete("sid", response.sid);
            else complete("error", "session-id-unavailable");
          } catch {
            complete("error", "response-unavailable");
          }
        });
        request.open("GET", "/id/api/redirect?");
        request.send();
      },
    },
    common: {
      launchexternalurl: (url) => {
        if (typeof url === "string" && url.startsWith("https://")) window.open(url, "_blank");
      },
    },
  };
})();
"#;

#[derive(Clone, Debug)]
pub struct EpicAccount {
    pub account_id: String,
}

#[derive(Deserialize, Serialize)]
struct StoredSession {
    account_id: String,
    account_name: String,
    refresh_token: String,
}

impl Drop for StoredSession {
    fn drop(&mut self) {
        use zeroize::Zeroize;
        self.refresh_token.zeroize();
    }
}

#[derive(Deserialize)]
#[cfg(windows)]
struct LegendarySession {
    #[serde(alias = "accountId")]
    account_id: String,
    #[serde(rename = "displayName", alias = "display_name")]
    account_name: String,
    refresh_token: String,
}

#[cfg(windows)]
impl Drop for LegendarySession {
    fn drop(&mut self) {
        use zeroize::Zeroize;
        self.refresh_token.zeroize();
    }
}

#[derive(Serialize)]
#[cfg(windows)]
struct SessionSeed {
    account_id: String,
    #[serde(rename = "displayName")]
    account_name: String,
    refresh_token: String,
    expires_at: Option<String>,
}

#[cfg(windows)]
impl Drop for SessionSeed {
    fn drop(&mut self) {
        use zeroize::Zeroize;
        self.refresh_token.zeroize();
    }
}

#[derive(Deserialize)]
#[serde(default)]
struct LegendaryGame {
    app_name: String,
    app_title: String,
    metadata: Value,
}

impl Default for LegendaryGame {
    fn default() -> Self {
        Self {
            app_name: String::new(),
            app_title: String::new(),
            metadata: Value::Null,
        }
    }
}

pub fn is_available(app: &AppHandle) -> bool {
    #[cfg(windows)]
    {
        legendary_executable(app).is_ok()
    }

    #[cfg(not(windows))]
    {
        let _ = app;
        false
    }
}

pub fn saved_account_name() -> Result<Option<String>, String> {
    #[cfg(windows)]
    {
        read_session().map(|session| session.map(|session| session.account_name.clone()))
    }

    #[cfg(not(windows))]
    {
        Err("Epic account integration is currently supported on Windows only.".to_string())
    }
}

pub async fn connect(app: &AppHandle) -> Result<EpicAccount, String> {
    #[cfg(windows)]
    {
        let callback = wait_for_epic_login(app).await?;
        let app = app.clone();
        tauri::async_runtime::spawn_blocking(move || connect_blocking(&app, callback))
            .await
            .map_err(|error| format!("Epic sign-in could not finish: {error}"))?
    }

    #[cfg(not(windows))]
    {
        let _ = app;
        Err("Epic account integration is currently supported on Windows only.".to_string())
    }
}

pub async fn sync_owned_games(app: &AppHandle, account_id: &str) -> Result<Vec<Game>, String> {
    #[cfg(windows)]
    {
        let app = app.clone();
        let account_id = account_id.to_string();
        tauri::async_runtime::spawn_blocking(move || sync_owned_games_blocking(&app, &account_id))
            .await
            .map_err(|error| format!("Epic library synchronization could not finish: {error}"))?
    }

    #[cfg(not(windows))]
    {
        let _ = (app, account_id);
        Err("Epic account integration is currently supported on Windows only.".to_string())
    }
}

pub fn disconnect(app: &AppHandle) -> Result<(), String> {
    #[cfg(windows)]
    {
        let _guard = legendary_lock()
            .lock()
            .map_err(|error| format!("Could not coordinate Epic account operations: {error}"))?;
        let directory = legendary_data_directory(app)?;
        remove_user_data_file(&directory.join("user.json"))?;
        remove_credential()
    }

    #[cfg(not(windows))]
    {
        let _ = app;
        Err("Epic account integration is currently supported on Windows only.".to_string())
    }
}

fn parse_legendary_games(output: &[u8]) -> Result<Vec<Game>, String> {
    let records: Vec<LegendaryGame> = serde_json::from_slice(output)
        .map_err(|error| format!("Legendary returned an invalid Epic library: {error}"))?;
    let mut games = Vec::new();
    let mut seen_ids = std::collections::HashSet::new();

    for record in records {
        if record
            .metadata
            .get("mainGameItem")
            .is_some_and(|item| !item.is_null())
        {
            continue;
        }

        let app_name = record.app_name.trim();
        let title = record.app_title.trim();
        if app_name.is_empty() || title.is_empty() {
            return Err("Legendary returned an Epic game without an application ID or title; the library was not changed.".to_string());
        }

        let game = Game::new(
            title.to_string(),
            "Epic Games".to_string(),
            Some(app_name.to_string()),
            None,
            None,
        );
        if seen_ids.insert(game.id.clone()) {
            games.push(game);
        }
    }
    Ok(games)
}

#[cfg(windows)]
use std::{
    io::{Read, Write},
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::{Command, ExitStatus, Stdio},
    sync::{mpsc, Mutex},
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};
#[cfg(windows)]
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};
#[cfg(windows)]
use zeroize::{Zeroize, Zeroizing};

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;
#[cfg(windows)]
const AUTH_TIMEOUT: Duration = Duration::from_secs(600);
#[cfg(windows)]
const SYNC_TIMEOUT: Duration = Duration::from_secs(600);
#[cfg(windows)]
static LEGENDARY_LOCK: Mutex<()> = Mutex::new(());

#[cfg(windows)]
fn legendary_lock() -> &'static Mutex<()> {
    &LEGENDARY_LOCK
}

#[cfg(windows)]
async fn wait_for_epic_login(app: &AppHandle) -> Result<EpicAuthCallback, String> {
    if let Some(window) = app.get_webview_window("epic-auth") {
        window.close().map_err(|error| {
            format!("Could not close the existing Epic sign-in window: {error}")
        })?;
    }

    let login_url = Url::parse(EPIC_LOGIN_URL)
        .map_err(|error| format!("Could not prepare Epic sign-in: {error}"))?;
    let (sender, receiver) = mpsc::channel::<Result<EpicAuthCallback, String>>();
    let navigation_sender = sender.clone();
    let login_window = WebviewWindowBuilder::new(app, "epic-auth", WebviewUrl::External(login_url))
        .title("Sign in to Epic Games")
        .inner_size(760.0, 820.0)
        .min_inner_size(560.0, 640.0)
        .center()
        .user_agent("EpicGamesLauncher/11.0.1-14907503+++Portal+Release-Live")
        .initialization_script(EPIC_LOGIN_INITIALIZATION_SCRIPT)
        .on_navigation(move |url| {
            if url.host_str() != Some(EPIC_AUTH_CALLBACK_HOST) {
                return true;
            }

            match parse_epic_auth_callback(url) {
                Ok(Some(callback)) => {
                    let _ = navigation_sender.send(Ok(callback));
                }
                Ok(None) => {}
                Err(error) => {
                    let _ = navigation_sender.send(Err(error));
                }
            }
            false
        })
        .build()
        .map_err(|error| format!("Could not open the Epic sign-in window: {error}"))?;

    login_window.on_window_event(move |event| {
        if matches!(event, WindowEvent::CloseRequested { .. }) {
            let _ = sender.send(Err("Epic sign-in was cancelled.".to_string()));
        }
    });

    let result = tauri::async_runtime::spawn_blocking(move || receiver.recv_timeout(AUTH_TIMEOUT))
        .await
        .map_err(|error| format!("Epic sign-in could not finish: {error}"))?
        .map_err(|error| match error {
            mpsc::RecvTimeoutError::Timeout => {
                "Epic sign-in timed out. Check the Epic sign-in window and try again.".to_string()
            }
            mpsc::RecvTimeoutError::Disconnected => {
                "The Epic sign-in window closed before sign-in completed.".to_string()
            }
        });

    if let Err(error) = login_window.close() {
        if result.is_ok() {
            return Err(format!("Could not close the Epic sign-in window: {error}"));
        }
    }
    result?
}

#[cfg(windows)]
fn legendary_executable(app: &AppHandle) -> Result<PathBuf, String> {
    let mut candidates = Vec::new();
    if let Ok(resource_directory) = app.path().resource_dir() {
        candidates.push(resource_directory.join(LEGENDARY_RESOURCE));
    }
    if cfg!(debug_assertions) {
        candidates.push(
            Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("resources")
                .join(LEGENDARY_RESOURCE),
        );
    }
    candidates
        .into_iter()
        .find(|candidate| candidate.is_file())
        .ok_or_else(|| {
            "Legendary is not available. Rebuild or reinstall AOG so its Epic integration can be loaded."
                .to_string()
        })
}

#[cfg(windows)]
fn legendary_data_directory(app: &AppHandle) -> Result<PathBuf, String> {
    let directory = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("Could not locate AOG's Epic integration data: {error}"))?
        .join("legendary");
    std::fs::create_dir_all(&directory)
        .map_err(|error| format!("Could not prepare Legendary's data directory: {error}"))?;
    Ok(directory)
}

#[cfg(windows)]
fn connect_blocking(app: &AppHandle, callback: EpicAuthCallback) -> Result<EpicAccount, String> {
    let _guard = legendary_lock()
        .lock()
        .map_err(|error| format!("Could not coordinate Epic account operations: {error}"))?;
    let executable = legendary_executable(app)?;
    let directory = legendary_data_directory(app)?;
    let user_file = directory.join("user.json");
    remove_user_data_file(&user_file)?;
    let auth_argument = match callback.method {
        EpicAuthMethod::ExchangeCode => "--token",
        EpicAuthMethod::SessionId => "--sid",
    };
    let credential = Zeroizing::new(callback.credential.clone());

    let result = (|| {
        let output = run_legendary(
            &executable,
            &directory,
            &["auth", auth_argument, credential.as_str()],
            AUTH_TIMEOUT,
            "Epic sign-in",
        )?;
        if !output.status.success() {
            return Err(format!(
                "Legendary could not complete Epic sign-in (exit code {}).",
                output.status.code().unwrap_or(-1)
            ));
        }

        let session = read_legendary_session(&user_file)?;
        store_session(&session)?;
        Ok(EpicAccount {
            account_id: session.account_id.clone(),
        })
    })();

    finish_with_user_file_cleanup(&user_file, result)
}

#[cfg(windows)]
fn sync_owned_games_blocking(app: &AppHandle, account_id: &str) -> Result<Vec<Game>, String> {
    let _guard = legendary_lock()
        .lock()
        .map_err(|error| format!("Could not coordinate Epic account operations: {error}"))?;
    let executable = legendary_executable(app)?;
    let directory = legendary_data_directory(app)?;
    let user_file = directory.join("user.json");
    remove_user_data_file(&user_file)?;

    let result = (|| {
        let session = read_session()?.ok_or_else(|| {
            "Epic is not connected. Connect your Epic account before synchronizing.".to_string()
        })?;
        if session.account_id != account_id {
            return Err(
                "The saved Epic account does not match the linked account. Reconnect Epic."
                    .to_string(),
            );
        }
        write_legendary_session(&user_file, &session)?;

        let output = run_legendary(
            &executable,
            &directory,
            &["list", "--json", "--include-non-installable"],
            SYNC_TIMEOUT,
            "Epic library synchronization",
        )?;

        let refreshed_session = read_legendary_session(&user_file)?;
        if refreshed_session.account_id != account_id {
            return Err(
                "Legendary returned a different Epic account. Reconnect before synchronizing."
                    .to_string(),
            );
        }
        store_session(&refreshed_session)?;
        if !output.status.success() {
            return Err(format!(
                "Legendary could not load the Epic library (exit code {}).",
                output.status.code().unwrap_or(-1)
            ));
        }
        parse_legendary_games(&output.stdout)
    })();

    finish_with_user_file_cleanup(&user_file, result)
}

#[cfg(windows)]
struct LegendaryOutput {
    status: ExitStatus,
    stdout: Vec<u8>,
}

#[cfg(windows)]
fn run_legendary(
    executable: &Path,
    directory: &Path,
    arguments: &[&str],
    timeout: Duration,
    action: &str,
) -> Result<LegendaryOutput, String> {
    let mut command = Command::new(executable);
    command
        .args(arguments)
        .current_dir(directory)
        .env("LEGENDARY_CONFIG_PATH", directory)
        .env("PYTHONUTF8", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .creation_flags(CREATE_NO_WINDOW);
    let mut child = command
        .spawn()
        .map_err(|error| format!("Could not start Legendary for {action}: {error}"))?;
    let stdout_reader = spawn_pipe_reader(child.stdout.take(), action)?;
    let stderr_reader = spawn_pipe_reader(child.stderr.take(), action)?;
    let started = Instant::now();

    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => {}
            Err(error) => {
                let _ = child.kill();
                let _ = child.wait();
                let _ = join_pipe_reader(stdout_reader);
                let _ = join_pipe_reader(stderr_reader);
                return Err(format!(
                    "Could not monitor Legendary during {action}: {error}"
                ));
            }
        }
        if started.elapsed() >= timeout {
            child
                .kill()
                .map_err(|error| format!("Could not stop timed-out Legendary {action}: {error}"))?;
            let _ = child.wait();
            let _ = join_pipe_reader(stdout_reader);
            let _ = join_pipe_reader(stderr_reader);
            return Err(format!(
                "Legendary {action} timed out. Try again after checking the Epic sign-in window and your connection."
            ));
        }
        thread::sleep(Duration::from_millis(200));
    };

    let stdout = join_pipe_reader(stdout_reader)?;
    let _ = join_pipe_reader(stderr_reader)?;
    Ok(LegendaryOutput { status, stdout })
}

#[cfg(windows)]
fn spawn_pipe_reader(
    pipe: Option<impl Read + Send + 'static>,
    action: &str,
) -> Result<JoinHandle<std::io::Result<Vec<u8>>>, String> {
    let mut pipe = pipe.ok_or_else(|| format!("Legendary did not provide output for {action}."))?;
    Ok(thread::spawn(move || {
        let mut output = Vec::new();
        pipe.read_to_end(&mut output)?;
        Ok(output)
    }))
}

#[cfg(windows)]
fn join_pipe_reader(reader: JoinHandle<std::io::Result<Vec<u8>>>) -> Result<Vec<u8>, String> {
    reader
        .join()
        .map_err(|_| "Legendary's output reader stopped unexpectedly.".to_string())?
        .map_err(|error| format!("Could not read Legendary output: {error}"))
}

#[cfg(windows)]
fn write_legendary_session(path: &Path, session: &StoredSession) -> Result<(), String> {
    let mut seed = SessionSeed {
        account_id: session.account_id.clone(),
        account_name: session.account_name.clone(),
        refresh_token: session.refresh_token.clone(),
        expires_at: None,
    };
    let mut serialized =
        Zeroizing::new(serde_json::to_vec(&seed).map_err(|error| {
            format!("Could not prepare the Epic session for Legendary: {error}")
        })?);
    seed.refresh_token.zeroize();
    let result = std::fs::File::create(path)
        .and_then(|mut file| file.write_all(&serialized))
        .map_err(|error| format!("Could not prepare Legendary's Epic session: {error}"));
    serialized.zeroize();
    result
}

#[cfg(windows)]
fn read_legendary_session(path: &Path) -> Result<StoredSession, String> {
    let mut serialized = Zeroizing::new(
        std::fs::read_to_string(path)
            .map_err(|error| format!("Legendary did not save an Epic session: {error}"))?,
    );
    let mut session: LegendarySession = serde_json::from_str(&serialized)
        .map_err(|error| format!("Legendary saved an invalid Epic session: {error}"))?;
    serialized.zeroize();
    if session.account_id.trim().is_empty()
        || session.account_name.trim().is_empty()
        || session.refresh_token.trim().is_empty()
    {
        return Err("Legendary saved incomplete Epic account information.".to_string());
    }
    Ok(StoredSession {
        account_id: session.account_id.clone(),
        account_name: session.account_name.clone(),
        refresh_token: std::mem::take(&mut session.refresh_token),
    })
}

#[cfg(windows)]
fn finish_with_user_file_cleanup<T>(
    path: &Path,
    operation: Result<T, String>,
) -> Result<T, String> {
    let cleanup = remove_user_data_file(path);
    match (operation, cleanup) {
        (Ok(value), Ok(())) => Ok(value),
        (Err(error), Ok(())) => Err(error),
        (Ok(_), Err(error)) => Err(error),
        (Err(error), Err(cleanup_error)) => Err(format!(
            "{error} The temporary Epic session could not be removed: {cleanup_error}"
        )),
    }
}

#[cfg(windows)]
fn remove_user_data_file(path: &Path) -> Result<(), String> {
    match std::fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(format!(
            "Could not remove the temporary Epic session at {}: {error}",
            path.display()
        )),
    }
}

#[cfg(windows)]
fn store_session(session: &StoredSession) -> Result<(), String> {
    let entry = keyring::Entry::new(CREDENTIAL_SERVICE, SESSION_CREDENTIAL)
        .map_err(|error| format!("Could not access Windows Credential Manager: {error}"))?;
    let mut serialized = Zeroizing::new(serde_json::to_string(session).map_err(|error| {
        format!("Could not prepare the Epic session for secure storage: {error}")
    })?);
    let result = entry
        .set_password(&serialized)
        .map_err(|error| format!("Could not securely store the Epic session: {error}"));
    serialized.zeroize();
    result
}

#[cfg(windows)]
fn read_session() -> Result<Option<StoredSession>, String> {
    let entry = keyring::Entry::new(CREDENTIAL_SERVICE, SESSION_CREDENTIAL)
        .map_err(|error| format!("Could not access Windows Credential Manager: {error}"))?;
    let mut secret = Zeroizing::new(match entry.get_password() {
        Ok(secret) => secret,
        Err(keyring::Error::NoEntry) => return Ok(None),
        Err(error) => {
            return Err(format!(
                "Could not retrieve the Epic session from Windows Credential Manager: {error}"
            ))
        }
    });
    let session = serde_json::from_str(&secret)
        .map_err(|error| format!("The saved Epic session is invalid: {error}"))?;
    secret.zeroize();
    Ok(Some(session))
}

#[cfg(windows)]
fn remove_credential() -> Result<(), String> {
    let entry = keyring::Entry::new(CREDENTIAL_SERVICE, SESSION_CREDENTIAL)
        .map_err(|error| format!("Could not access Windows Credential Manager: {error}"))?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(error) => Err(format!(
            "Could not remove the Epic session from Windows Credential Manager: {error}"
        )),
    }
}

#[cfg(not(windows))]
fn read_session() -> Result<Option<StoredSession>, String> {
    Err("Epic account integration is currently supported on Windows only.".to_string())
}

#[cfg(test)]
mod tests {
    use super::{parse_epic_auth_callback, parse_legendary_games, EpicAuthMethod};
    use serde_json::json;

    #[test]
    fn accepts_exchange_code_callback() {
        let url = super::Url::parse(
            "https://aog-epic-auth.invalid/complete?kind=exchange&value=example-code",
        )
        .expect("callback URL");
        let callback = parse_epic_auth_callback(&url)
            .expect("valid callback")
            .expect("Epic callback");

        assert_eq!(callback.method, EpicAuthMethod::ExchangeCode);
        assert_eq!(callback.credential, "example-code");
    }

    #[test]
    fn accepts_session_id_callback() {
        let url = super::Url::parse(
            "https://aog-epic-auth.invalid/complete?kind=sid&value=example-session",
        )
        .expect("callback URL");
        let callback = parse_epic_auth_callback(&url)
            .expect("valid callback")
            .expect("Epic callback");

        assert_eq!(callback.method, EpicAuthMethod::SessionId);
        assert_eq!(callback.credential, "example-session");
    }

    #[test]
    fn ignores_other_urls_and_rejects_invalid_callbacks() {
        let unrelated = super::Url::parse("https://www.epicgames.com/id/login").expect("Epic URL");
        assert!(parse_epic_auth_callback(&unrelated)
            .expect("unrelated URL")
            .is_none());

        let missing_value = super::Url::parse("https://aog-epic-auth.invalid/complete?kind=sid")
            .expect("callback URL");
        assert!(parse_epic_auth_callback(&missing_value).is_err());

        let spaced_value = super::Url::parse(
            "https://aog-epic-auth.invalid/complete?kind=exchange&value=bad%20code",
        )
        .expect("callback URL");
        assert!(parse_epic_auth_callback(&spaced_value).is_err());
    }

    #[test]
    fn imports_base_games_and_excludes_dlcs() {
        let output = json!([
            {
                "app_name": "ExampleGame",
                "app_title": "Example Game",
                "metadata": {}
            },
            {
                "app_name": "ExampleDlc",
                "app_title": "Example Game DLC",
                "metadata": { "mainGameItem": {} }
            },
            {
                "app_name": "NoAssetGame",
                "app_title": "No-Asset Game",
                "metadata": {}
            }
        ]);
        let games = parse_legendary_games(output.to_string().as_bytes()).expect("library");

        assert_eq!(games.len(), 2);
        assert_eq!(games[0].id, "epic-games:examplegame");
        assert_eq!(games[1].title, "No-Asset Game");
    }

    #[test]
    fn refuses_incomplete_records_before_database_sync() {
        let output = json!([{ "app_name": "", "app_title": "Missing ID", "metadata": {} }]);
        assert!(parse_legendary_games(output.to_string().as_bytes()).is_err());
    }
}
