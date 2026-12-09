use reqwest::{Client, Response, StatusCode};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::io::Write;
use std::time::Duration;
use tauri::{Emitter, Manager};

const RELEASE_API: &str =
    "https://api.github.com/repos/AOG-Studios/AOG-All-Our-Games/releases/latest";
const RELEASE_DOWNLOAD_PREFIX: &str =
    "https://github.com/AOG-Studios/AOG-All-Our-Games/releases/download/";
const MAX_INSTALLER_BYTES: u64 = 1_500_000_000;

#[derive(Debug, Deserialize)]
struct GitHubRelease {
    tag_name: String,
    name: Option<String>,
    body: Option<String>,
    published_at: Option<String>,
    html_url: String,
    assets: Vec<GitHubReleaseAsset>,
}

#[derive(Debug, Deserialize)]
struct GitHubReleaseAsset {
    name: String,
    browser_download_url: String,
    size: u64,
    digest: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub current_version: String,
    pub latest_version: String,
    pub release_name: String,
    pub notes: String,
    pub published_at: Option<String>,
    pub release_url: String,
    pub update_available: bool,
    pub installable: bool,
    pub install_unavailable_reason: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DownloadProgress {
    downloaded: u64,
    total: u64,
}

fn github_client() -> Result<Client, String> {
    Client::builder()
        .user_agent(concat!("AOG/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(15 * 60))
        .build()
        .map_err(|error| format!("Could not prepare the GitHub update connection: {error}"))
}

async fn latest_release(client: &Client) -> Result<GitHubRelease, String> {
    let response = client
        .get(RELEASE_API)
        .header(reqwest::header::ACCEPT, "application/vnd.github+json")
        .send()
        .await
        .map_err(|error| format!("Could not reach the AOG GitHub releases: {error}"))?;

    if response.status() == StatusCode::NOT_FOUND {
        return Err(
            "The configured AOG GitHub repository or its releases could not be found. Check that AOG-Studios/AOG-All-Our-Games is public and has a published release."
                .to_string(),
        );
    }

    response
        .error_for_status()
        .map_err(|error| format!("GitHub could not provide the latest AOG release: {error}"))?
        .json::<GitHubRelease>()
        .await
        .map_err(|error| format!("The latest AOG release data was invalid: {error}"))
}

fn release_version(tag: &str) -> Result<semver::Version, String> {
    let version = tag.trim_start_matches(|character| character == 'v' || character == 'V');
    semver::Version::parse(version)
        .map_err(|error| format!("GitHub release tag '{tag}' is not a valid version: {error}"))
}

fn installer_asset(release: &GitHubRelease) -> Option<&GitHubReleaseAsset> {
    release.assets.iter().find(|asset| {
        let name = asset.name.to_ascii_lowercase();
        name.ends_with(".exe")
            && (name.ends_with("-setup.exe") || name.ends_with("_setup.exe"))
            && (name.contains("x64") || name.contains("x86_64") || !name.contains("arm"))
    })
}

fn valid_sha256(value: &str) -> Option<String> {
    (value.len() == 64 && value.bytes().all(|byte| byte.is_ascii_hexdigit()))
        .then(|| value.to_ascii_lowercase())
}

fn checksum_from_manifest(manifest: &str, installer_name: &str) -> Option<String> {
    manifest.lines().find_map(|line| {
        let mut fields = line.split_whitespace();
        let digest = fields.next()?;
        let name = fields.next()?.trim_start_matches('*');
        if name.eq_ignore_ascii_case(installer_name) {
            valid_sha256(digest)
        } else {
            None
        }
    })
}

async fn installer_digest(
    client: &Client,
    release: &GitHubRelease,
    installer: &GitHubReleaseAsset,
) -> Result<Option<String>, String> {
    if let Some(digest) = installer
        .digest
        .as_deref()
        .and_then(|value| value.strip_prefix("sha256:"))
        .and_then(valid_sha256)
    {
        return Ok(Some(digest));
    }

    let Some(manifest) = release
        .assets
        .iter()
        .find(|asset| asset.name.eq_ignore_ascii_case("SHA256SUMS.txt"))
    else {
        return Ok(None);
    };
    validate_release_asset_url(&manifest.browser_download_url)?;
    let response = client
        .get(&manifest.browser_download_url)
        .send()
        .await
        .map_err(|error| format!("Could not download the update checksum manifest: {error}"))?;
    let response = checked_response(response, "update checksum manifest").await?;
    let bytes = response
        .bytes()
        .await
        .map_err(|error| format!("Could not read the update checksum manifest: {error}"))?;
    if bytes.len() > 64_000 {
        return Err("The update checksum manifest is larger than 64 KB.".to_string());
    }
    let manifest = String::from_utf8(bytes.to_vec())
        .map_err(|error| format!("The update checksum manifest is not valid UTF-8: {error}"))?;
    Ok(checksum_from_manifest(&manifest, &installer.name))
}

async fn release_notes(client: &Client, release: &GitHubRelease) -> Result<String, String> {
    if let Some(changelog) = release
        .assets
        .iter()
        .find(|asset| asset.name.eq_ignore_ascii_case("CHANGELOG.txt"))
        .or_else(|| {
            release
                .assets
                .iter()
                .find(|asset| asset.name.eq_ignore_ascii_case("CHANGELOG.md"))
        })
    {
        validate_release_asset_url(&changelog.browser_download_url)?;
        let response = client
            .get(&changelog.browser_download_url)
            .send()
            .await
            .map_err(|error| format!("Could not download the release changelog: {error}"))?;
        let response = checked_response(response, "release changelog").await?;
        let bytes = response
            .bytes()
            .await
            .map_err(|error| format!("Could not read the release changelog: {error}"))?;
        if bytes.len() > 1_000_000 {
            return Err("The release changelog is larger than 1 MB.".to_string());
        }
        let changelog = String::from_utf8(bytes.to_vec())
            .map_err(|error| format!("The release changelog is not valid UTF-8: {error}"))?;
        return Ok(changelog_section(&changelog, &release.tag_name));
    }

    Ok(release.body.clone().unwrap_or_default())
}

fn changelog_section(changelog: &str, tag: &str) -> String {
    let target = tag.trim_start_matches(|character| character == 'v' || character == 'V');
    let mut matching_section = false;
    let mut lines = Vec::new();

    for line in changelog.lines() {
        if let Some(heading) = line.strip_prefix("## ") {
            if matching_section {
                break;
            }
            let version = heading
                .split_whitespace()
                .next()
                .unwrap_or_default()
                .trim_start_matches('[')
                .trim_end_matches(']')
                .trim_start_matches(|character| character == 'v' || character == 'V');
            matching_section = version == target;
        }
        if matching_section {
            lines.push(line);
        }
    }

    if lines.is_empty() {
        changelog.to_string()
    } else {
        lines.join("\n").trim_end().to_string()
    }
}

async fn checked_response(response: Response, description: &str) -> Result<Response, String> {
    response
        .error_for_status()
        .map_err(|error| format!("Could not retrieve the {description}: {error}"))
}

fn validate_release_asset_url(url: &str) -> Result<(), String> {
    if !url.starts_with(RELEASE_DOWNLOAD_PREFIX) {
        return Err("The GitHub release contains an unexpected asset URL.".to_string());
    }
    Ok(())
}

pub async fn check_for_updates() -> Result<UpdateInfo, String> {
    let client = github_client()?;
    let release = latest_release(&client).await?;
    let latest = release_version(&release.tag_name)?;
    let current = release_version(env!("CARGO_PKG_VERSION"))?;
    let release_name = release
        .name
        .as_deref()
        .filter(|name| !name.trim().is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| release.tag_name.clone());
    let notes = release_notes(&client, &release).await?;
    let installable = if let Some(installer) = installer_asset(&release)
        .filter(|asset| asset.size > 0 && asset.size <= MAX_INSTALLER_BYTES)
    {
        installer_digest(&client, &release, installer)
            .await?
            .is_some()
    } else {
        false
    };
    let install_unavailable_reason = if installable {
        None
    } else {
        Some(
            "This release is missing a valid Windows setup executable or SHA-256 integrity data."
                .to_string(),
        )
    };

    Ok(UpdateInfo {
        current_version: current.to_string(),
        latest_version: latest.to_string(),
        release_name,
        notes,
        published_at: release.published_at,
        release_url: release.html_url,
        update_available: latest > current,
        installable,
        install_unavailable_reason,
    })
}

pub async fn download_and_install(
    app: tauri::AppHandle,
    requested_version: &str,
) -> Result<(), String> {
    #[cfg(not(windows))]
    {
        let _ = (app, requested_version);
        return Err("Automatic setup updates are currently supported on Windows only.".to_string());
    }

    #[cfg(windows)]
    {
        let client = github_client()?;
        let release = latest_release(&client).await?;
        let latest = release_version(&release.tag_name)?;
        let current = release_version(env!("CARGO_PKG_VERSION"))?;
        if latest.to_string() != requested_version {
            return Err(
                "A newer release is now available. Check for updates again before installing."
                    .to_string(),
            );
        }
        if latest <= current {
            return Err(
                "The latest release is not newer than the installed AOG version.".to_string(),
            );
        }

        let asset = installer_asset(&release).ok_or_else(|| {
            "The latest release does not contain a Windows setup executable.".to_string()
        })?;
        let digest = installer_digest(&client, &release, asset)
            .await?
            .ok_or_else(|| {
                "The release has no valid SHA-256 digest for the installer.".to_string()
            })?;
        validate_release_asset_url(&asset.browser_download_url)?;
        if asset.size == 0 || asset.size > MAX_INSTALLER_BYTES {
            return Err(
                "The Windows setup executable has an invalid or excessive file size.".to_string(),
            );
        }

        let response = client
            .get(&asset.browser_download_url)
            .send()
            .await
            .map_err(|error| format!("Could not download the AOG update: {error}"))?;
        let mut response = checked_response(response, "AOG update").await?;
        let total = response.content_length().unwrap_or(asset.size);
        if total == 0 || total > MAX_INSTALLER_BYTES {
            return Err(
                "The Windows setup executable has an invalid or excessive file size.".to_string(),
            );
        }

        let temp_dir = app.path().temp_dir().map_err(|error| {
            format!("Could not locate a temporary folder for the update: {error}")
        })?;
        let installer_path = temp_dir.join(format!(
            "AOG-update-{latest}-{}-setup.exe",
            std::process::id()
        ));
        let mut installer_created = false;
        let download_result = async {
            let mut file = std::fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&installer_path)
                .map_err(|error| format!("Could not create the update file: {error}"))?;
            installer_created = true;
            let mut hasher = Sha256::new();
            let mut downloaded = 0_u64;
            while let Some(chunk) = response
                .chunk()
                .await
                .map_err(|error| format!("The AOG update download was interrupted: {error}"))?
            {
                downloaded = downloaded.saturating_add(chunk.len() as u64);
                if downloaded > MAX_INSTALLER_BYTES || downloaded > asset.size {
                    return Err("The update download exceeded its expected file size.".to_string());
                }
                file.write_all(&chunk)
                    .map_err(|error| format!("Could not save the update file: {error}"))?;
                hasher.update(&chunk);
                app.emit(
                    "update-download-progress",
                    DownloadProgress { downloaded, total },
                )
                .map_err(|error| format!("Could not report update download progress: {error}"))?;
            }
            file.sync_all()
                .map_err(|error| format!("Could not finish saving the update file: {error}"))?;
            if downloaded != asset.size {
                return Err(
                    "The downloaded update size does not match the GitHub release.".to_string(),
                );
            }
            let actual_digest = hasher
                .finalize()
                .iter()
                .map(|byte| format!("{byte:02x}"))
                .collect::<String>();
            if actual_digest != digest {
                return Err("The downloaded update failed its SHA-256 integrity check.".to_string());
            }
            Ok::<(), String>(())
        }
        .await;

        if let Err(error) = download_result {
            if installer_created {
                let _ = std::fs::remove_file(&installer_path);
            }
            return Err(error);
        }

        if let Err(error) = start_installer_and_exit(&app, &installer_path) {
            let _ = std::fs::remove_file(&installer_path);
            return Err(error);
        }
        Ok(())
    }
}

#[cfg(windows)]
fn start_installer_and_exit(
    app: &tauri::AppHandle,
    installer_path: &std::path::Path,
) -> Result<(), String> {
    use std::process::Command;

    fn powershell_literal(value: &std::path::Path) -> Result<String, String> {
        let value = value.to_str().ok_or_else(|| {
            "The update path contains characters Windows cannot process.".to_string()
        })?;
        Ok(format!("'{}'", value.replace('\'', "''")))
    }

    let installer = powershell_literal(installer_path)?;
    let executable = std::env::current_exe()
        .map_err(|error| format!("Could not locate the running AOG executable: {error}"))?;
    let executable = powershell_literal(&executable)?;
    let installer_cleanup = installer.clone();
    let pid = std::process::id();
    let script = format!(
        "$targetPid={pid}; while (Get-Process -Id $targetPid -ErrorAction SilentlyContinue) {{ Start-Sleep -Milliseconds 250 }}; try {{ $setup = Start-Process -FilePath {installer} -ArgumentList '/S' -Wait -PassThru -ErrorAction Stop; if ($setup.ExitCode -ne 0) {{ Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.MessageBox]::Show('The AOG update installer returned an error. AOG will reopen with the existing version.','AOG update') | Out-Null }} }} catch {{ Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.MessageBox]::Show('The AOG update could not be installed. AOG will reopen with the existing version.','AOG update') | Out-Null }}; Remove-Item -LiteralPath {installer_cleanup} -Force -ErrorAction SilentlyContinue; Start-Process -FilePath {executable}"
    );
    Command::new("powershell.exe")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-WindowStyle",
            "Hidden",
            "-Command",
            &script,
        ])
        .spawn()
        .map_err(|error| format!("Could not start the AOG update installer: {error}"))?;
    app.exit(0);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_prefixed_release_tags() {
        assert_eq!(
            release_version("v1.2.3").unwrap(),
            semver::Version::new(1, 2, 3)
        );
    }

    #[test]
    fn accepts_only_github_release_asset_urls() {
        assert!(validate_release_asset_url(
            "https://github.com/AOG-Studios/AOG-All-Our-Games/releases/download/v1.2.3/AOG_x64-setup.exe"
        )
        .is_ok());
        assert!(validate_release_asset_url("https://example.com/AOG-setup.exe").is_err());
    }

    #[test]
    fn selects_only_the_matching_changelog_version() {
        let changelog = "# AOG\n\n## 1.2.3\n- Latest change\n\n## 1.2.2\n- Previous change\n";
        assert_eq!(
            changelog_section(changelog, "v1.2.3"),
            "## 1.2.3\n- Latest change"
        );

        let dated =
            "# AOG\n\n## [v1.2.3] - 2025-04-12\n- Latest change\n\n## 1.2.2\n- Previous change\n";
        assert_eq!(
            changelog_section(dated, "v1.2.3"),
            "## [v1.2.3] - 2025-04-12\n- Latest change"
        );
    }

    #[test]
    fn reads_only_matching_installer_checksum() {
        let digest = "a".repeat(64);
        let manifest = format!("{digest}  AOG_1.2.3_x64-setup.exe\n");
        assert_eq!(
            checksum_from_manifest(&manifest, "AOG_1.2.3_x64-setup.exe"),
            Some(digest)
        );
        assert_eq!(checksum_from_manifest(&manifest, "another-setup.exe"), None);
    }
}
