use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::net::TcpStream;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::task::JoinSet;

mod win_share;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

const HEALTH_TIMEOUT_MS: u64 = 2000;
const FILE_CONNECT_TIMEOUT_SECS: u64 = 4;
const FILE_READ_TIMEOUT_SECS: u64 = 90;
const CHAT_TIMEOUT_SECS: u64 = 120;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[cfg(windows)]
fn is_tailscale_ipv4(ip: &str) -> bool {
    let parts: Vec<u8> = ip.split('.').filter_map(|p| p.parse::<u8>().ok()).collect();
    parts.len() == 4 && parts[0] == 100 && (64..=127).contains(&parts[1])
}

#[cfg(windows)]
fn detect_windows_tailscale_ip() -> Option<String> {
    let output = Command::new("ipconfig")
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .ok()?;
    let text = String::from_utf8_lossy(&output.stdout);
    let mut in_tailscale = false;
    let mut fallback: Option<String> = None;
    for line in text.lines() {
        let trimmed = line.trim();
        if !line.starts_with(' ') && !line.starts_with('\t') && trimmed.ends_with(':') {
            in_tailscale = trimmed.to_lowercase().contains("tailscale");
        }
        let lower = line.to_lowercase();
        if lower.contains("ipv4") || lower.contains("ip address") {
            if let Some((_, rhs)) = line.split_once(':') {
                let candidate = rhs.split('(').next().unwrap_or(rhs).trim();
                if is_tailscale_ipv4(candidate) {
                    if in_tailscale {
                        return Some(candidate.to_string());
                    }
                    if fallback.is_none() {
                        fallback = Some(candidate.to_string());
                    }
                }
            }
        }
    }
    fallback
}

#[cfg(not(windows))]
fn detect_windows_tailscale_ip() -> Option<String> {
    None
}

use std::collections::HashMap;
use std::sync::atomic::{AtomicU16, Ordering};
use std::sync::Arc;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::RwLock;

pub struct AppState {
    health_client: reqwest::Client,
    file_client: reqwest::Client,
    chat_client: reqwest::Client,
    auth_map: Arc<RwLock<HashMap<String, (String, String)>>>,
    media_proxy_port: Arc<AtomicU16>,
}

fn default_true() -> bool {
    true
}

fn default_port_8080() -> u16 {
    8080
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MeshNode {
    pub id: String,
    pub name: String,
    pub role: String,
    pub model: String,
    pub url: String,
    #[serde(default)]
    pub files_url: Option<String>,
    #[serde(default)]
    pub control_url: Option<String>,
    #[serde(default)]
    pub tailscale_url: Option<String>,
    #[serde(default)]
    pub use_tailscale: bool,
    #[serde(default)]
    pub auto_start: bool,
    #[serde(default = "default_true")]
    pub locked: bool,
    #[serde(default)]
    pub auto_update_port: bool,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub priority: u8,
}

impl MeshNode {
    pub fn active_url(&self) -> String {
        let raw = if self.use_tailscale {
            self.tailscale_url
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or(&self.url)
        } else {
            &self.url
        };
        normalize_url(raw)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiProfile {
    pub id: String,
    pub node_id: String,
    pub name: String,
    pub model: String,
    #[serde(default = "default_port_8080")]
    pub port: u16,
    #[serde(default)]
    pub start_command: String,
    #[serde(default)]
    pub stop_command: String,
    #[serde(default)]
    pub active: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuickPath {
    pub label: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StorageTarget {
    pub id: String,
    pub label: String,
    pub device: String,
    pub base_url: String,
    #[serde(default)]
    pub username: Option<String>,
    #[serde(default)]
    pub password: Option<String>,
    #[serde(default)]
    pub quick_paths: Vec<QuickPath>,
    #[serde(default = "default_true")]
    pub locked: bool,
    #[serde(default)]
    pub auto_update_port: bool,
    #[serde(default = "default_true")]
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MeshConfig {
    pub nodes: Vec<MeshNode>,
    #[serde(default)]
    pub ai_profiles: Vec<AiProfile>,
    #[serde(default)]
    pub storage_targets: Vec<StorageTarget>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NodeHealth {
    pub id: String,
    pub online: bool,
    pub loading: bool,
    pub latency_ms: Option<u128>,
    pub status_text: String,
    pub checked_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ServerActionResult {
    pub ok: bool,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatMessage {
    pub role: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatCompletionRequest {
    pub node_id: String,
    pub base_url: String,
    pub model: String,
    pub messages: Vec<ChatMessage>,
    pub temperature: Option<f32>,
    pub max_tokens: Option<i32>,
    #[serde(default)]
    pub top_k: Option<i32>,
    #[serde(default)]
    pub top_p: Option<f32>,
    #[serde(default)]
    pub min_p: Option<f32>,
    #[serde(default)]
    pub repeat_penalty: Option<f32>,
    #[serde(default)]
    pub seed: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatCompletionResponse {
    pub node_id: String,
    pub content: String,
    pub latency_ms: u128,
    pub prompt_tokens: Option<u64>,
    pub completion_tokens: Option<u64>,
    #[serde(default)]
    pub tokens_per_sec: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StorageInfo {
    pub total_bytes: u64,
    pub used_bytes: u64,
    pub free_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemoteFileEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub size_bytes: Option<u64>,
    #[serde(default)]
    pub size_label: Option<String>,
    pub modified: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemoteDirectoryListing {
    pub current_path: String,
    pub entries: Vec<RemoteFileEntry>,
    pub storage: Option<StorageInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StorageOverview {
    pub id: String,
    pub online: bool,
    pub auth_required: bool,
    pub latency_ms: Option<u128>,
    pub storage: Option<StorageInfo>,
    pub ram: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GatewayInfo {
    pub tailscale_ip: Option<String>,
    pub gateway_running: bool,
    pub node_available: bool,
    pub pairing_code: String,
    pub gateway_url: Option<String>,
    pub windows_storage: Option<StorageInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DownloadResult {
    pub saved_path: String,
    pub bytes: usize,
    pub speed_bps: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UploadResult {
    pub message: String,
    pub bytes: usize,
    pub speed_bps: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TransferProgress {
    pub kind: String,
    pub file_name: String,
    pub bytes_done: u64,
    pub total_bytes: Option<u64>,
    pub speed_bps: f64,
    pub done: bool,
}

fn normalize_url(url: &str) -> String {
    url.trim().trim_end_matches('/').to_string()
}

fn default_ai_profiles() -> Vec<AiProfile> {
    vec![
        AiProfile {
            id: "qwen25-3b".to_string(),
            node_id: "macbook-air".to_string(),
            name: "Qwen2.5-3B".to_string(),
            model: "Qwen2.5-3B".to_string(),
            port: 8080,
            start_command: String::new(),
            stop_command: String::new(),
            active: true,
        },
        AiProfile {
            id: "qwen25-1.5b".to_string(),
            node_id: "macbook-air".to_string(),
            name: "Qwen2.5-1.5B".to_string(),
            model: "Qwen2.5-1.5B".to_string(),
            port: 8080,
            start_command: String::new(),
            stop_command: String::new(),
            active: false,
        },
    ]
}

fn default_storage_targets() -> Vec<StorageTarget> {
    vec![
        StorageTarget {
            id: "macbook-vault".to_string(),
            label: "MacBook Cloud".to_string(),
            device: "MacBook Air (Zorin)".to_string(),
            base_url: "http://100.126.122.104:8005/vault".to_string(),
            username: Some("aryan".to_string()),
            password: None,
            quick_paths: vec![
                QuickPath {
                    label: "MeshCloud".to_string(),
                    path: "".to_string(),
                },
                QuickPath {
                    label: "Desktop".to_string(),
                    path: "Desktop".to_string(),
                },
                QuickPath {
                    label: "Downloads".to_string(),
                    path: "Downloads".to_string(),
                },
                QuickPath {
                    label: "Documents".to_string(),
                    path: "Documents".to_string(),
                },
            ],
            locked: true,
            auto_update_port: false,
            enabled: true,
        },
        StorageTarget {
            id: "samsung-storage".to_string(),
            label: "Samsung Storage".to_string(),
            device: "Samsung Phone (Termux)".to_string(),
            base_url: "http://100.94.14.87:8005".to_string(),
            username: None,
            password: None,
            quick_paths: vec![
                QuickPath { label: "Root".to_string(), path: "".to_string() },
                QuickPath { label: "DCIM".to_string(), path: "DCIM".to_string() },
                QuickPath { label: "Download".to_string(), path: "Download".to_string() },
                QuickPath { label: "Documents".to_string(), path: "Documents".to_string() },
                QuickPath { label: "Pictures".to_string(), path: "Pictures".to_string() },
                QuickPath { label: "Movies".to_string(), path: "Movies".to_string() },
                QuickPath { label: "Music".to_string(), path: "Music".to_string() },
            ],
            locked: true,
            auto_update_port: false,
            enabled: true,
        },
    ]
}

fn default_mesh_config() -> MeshConfig {
    MeshConfig {
        nodes: vec![
            MeshNode {
                id: "macbook-air".to_string(),
                name: "MacBook Air (Zorin)".to_string(),
                role: "always_on".to_string(),
                model: "Qwen".to_string(),
                url: "http://100.126.122.104:8080".to_string(),
                files_url: Some("http://100.126.122.104:8005/vault".to_string()),
                control_url: Some("http://100.126.122.104:8005".to_string()),
                tailscale_url: None,
                use_tailscale: false,
                auto_start: false,
                locked: true,
                auto_update_port: false,
                enabled: true,
                priority: 1,
            },
            MeshNode {
                id: "msi-workstation".to_string(),
                name: "MSI Workstation".to_string(),
                role: "manual_local".to_string(),
                model: "Qwen3.5-9B".to_string(),
                url: "http://127.0.0.1:8080".to_string(),
                files_url: None,
                control_url: None,
                tailscale_url: Some("http://100.101.38.17:8080".to_string()),
                use_tailscale: false,
                auto_start: false,
                locked: true,
                auto_update_port: false,
                enabled: true,
                priority: 2,
            },
        ],
        ai_profiles: default_ai_profiles(),
        storage_targets: default_storage_targets(),
    }
}

fn resolve_nodes_path(app: &AppHandle) -> Result<PathBuf, String> {
    if let Ok(cwd) = std::env::current_dir() {
        let candidate = cwd.join("nodes.json");
        if candidate.exists() {
            return Ok(candidate);
        }
        if cwd.file_name().and_then(|n| n.to_str()) == Some("src-tauri") {
            if let Some(parent) = cwd.parent() {
                let parent_candidate = parent.join("nodes.json");
                if parent_candidate.exists() {
                    return Ok(parent_candidate);
                }
            }
        }
    }

    if let Ok(exe) = std::env::current_exe() {
        if let Some(exe_dir) = exe.parent() {
            let exe_candidate = exe_dir.join("nodes.json");
            if exe_candidate.exists() {
                return Ok(exe_candidate);
            }
            if fs::OpenOptions::new()
                .write(true)
                .create(true)
                .open(&exe_candidate)
                .is_ok()
            {
                let _ = fs::remove_file(&exe_candidate);
                return Ok(exe_candidate);
            }
        }
    }

    let config_dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("Failed to resolve config dir: {e}"))?;
    fs::create_dir_all(&config_dir)
        .map_err(|e| format!("Failed to create config dir: {e}"))?;
    let config_path = config_dir.join("nodes.json");
    if !config_path.exists() {
        let mut seeded = false;
        if let Ok(res_dir) = app.path().resource_dir() {
            let bundled = res_dir.join("nodes.json");
            if bundled.is_file() && fs::copy(&bundled, &config_path).is_ok() {
                seeded = true;
            }
        }
        if !seeded {
            if let Ok(desktop) = app.path().desktop_dir() {
                let previous = desktop.join("tail app").join("nodes.json");
                if previous.is_file() {
                    let _ = fs::copy(&previous, &config_path);
                }
            }
        }
    }
    Ok(config_path)
}

async fn seed_auth_map(state: &AppState, targets: &[StorageTarget]) {
    let mut map = state.auth_map.write().await;
    for t in targets {
        let user = t.username.as_deref().unwrap_or("").trim();
        let pass = t.password.as_deref().unwrap_or("");
        if !user.is_empty() || !pass.is_empty() {
            let origin = extract_origin(&normalize_url(&t.base_url));
            map.insert(origin, (user.to_string(), pass.to_string()));
        }
    }
}

fn load_nodes_inner(app: &AppHandle) -> Result<MeshConfig, String> {
    let path = resolve_nodes_path(app)?;
    if path.exists() {
        let raw = fs::read_to_string(&path)
            .map_err(|e| format!("Failed to read {}: {e}", path.display()))?;
        let mut config: MeshConfig = serde_json::from_str(&raw)
            .map_err(|e| format!("Invalid JSON in {}: {e}", path.display()))?;
        for node in &mut config.nodes {
            node.url = normalize_url(&node.url);
            if let Some(f) = &mut node.files_url {
                let norm = normalize_url(f);
                if norm.is_empty() {
                    node.files_url = None;
                } else {
                    *f = norm;
                }
            }
            if let Some(c) = &mut node.control_url {
                let norm = normalize_url(c);
                if norm.is_empty() {
                    node.control_url = None;
                } else {
                    *c = norm;
                }
            }
            if let Some(ts) = &mut node.tailscale_url {
                let norm = normalize_url(ts);
                if norm.is_empty() {
                    node.tailscale_url = None;
                } else {
                    *ts = norm;
                }
            }
        }
        if config.ai_profiles.is_empty() {
            config.ai_profiles = default_ai_profiles();
        }
        if config.storage_targets.is_empty() {
            config.storage_targets = default_storage_targets();
        }
        for target in &mut config.storage_targets {
            target.base_url = normalize_url(&target.base_url);
        }
        Ok(config)
    } else {
        let config = default_mesh_config();
        let json = serde_json::to_string_pretty(&config)
            .map_err(|e| format!("Failed to serialize default config: {e}"))?;
        fs::write(&path, json)
            .map_err(|e| format!("Failed to write {}: {e}", path.display()))?;
        Ok(config)
    }
}

fn save_nodes_inner(app: &AppHandle, mut config: MeshConfig) -> Result<MeshConfig, String> {
    for node in &mut config.nodes {
        node.url = normalize_url(&node.url);
        if let Some(f) = &mut node.files_url {
            let trimmed = normalize_url(f);
            if trimmed.is_empty() {
                node.files_url = None;
            } else {
                *f = trimmed;
            }
        }
        if let Some(c) = &mut node.control_url {
            let trimmed = normalize_url(c);
            if trimmed.is_empty() {
                node.control_url = None;
            } else {
                *c = trimmed;
            }
        }
        if let Some(ts) = &mut node.tailscale_url {
            let trimmed = normalize_url(ts);
            if trimmed.is_empty() {
                node.tailscale_url = None;
            } else {
                *ts = trimmed;
            }
        }
    }
    for target in &mut config.storage_targets {
        target.base_url = normalize_url(&target.base_url);
    }
    let path = resolve_nodes_path(app)?;
    let json = serde_json::to_string_pretty(&config)
        .map_err(|e| format!("Failed to serialize nodes.json: {e}"))?;
    fs::write(&path, json).map_err(|e| format!("Failed to save {}: {e}", path.display()))?;
    Ok(config)
}

#[tauri::command]
async fn load_nodes(app: AppHandle, state: State<'_, AppState>) -> Result<MeshConfig, String> {
    let config = load_nodes_inner(&app)?;
    seed_auth_map(&state, &config.storage_targets).await;
    Ok(config)
}

#[tauri::command]
async fn save_nodes(app: AppHandle, state: State<'_, AppState>, config: MeshConfig) -> Result<MeshConfig, String> {
    let saved = save_nodes_inner(&app, config)?;
    seed_auth_map(&state, &saved.storage_targets).await;
    Ok(saved)
}

#[tauri::command]
async fn check_mesh_health(
    state: State<'_, AppState>,
    nodes: Vec<MeshNode>,
) -> Result<Vec<NodeHealth>, String> {
    let client = state.health_client.clone();
    let mut set = JoinSet::new();

    for (idx, node) in nodes.into_iter().filter(|n| n.enabled).enumerate() {
        let client = client.clone();
        set.spawn(async move {
            let base = node.active_url();
            let health_url = format!("{base}/health");
            let started = Instant::now();
            let result = match client.get(&health_url).send().await {
                Ok(resp) => {
                    let elapsed = started.elapsed().as_millis();
                    let status = resp.status();
                    let body = resp.text().await.unwrap_or_default();
                    let parsed_status = serde_json::from_str::<serde_json::Value>(&body)
                        .ok()
                        .and_then(|v| v.get("status").and_then(|s| s.as_str()).map(str::to_string));

                    if status.is_success() {
                        NodeHealth {
                            id: node.id,
                            online: true,
                            loading: false,
                            latency_ms: Some(elapsed),
                            status_text: parsed_status.unwrap_or_else(|| "Online".to_string()),
                            checked_url: base,
                        }
                    } else if status.as_u16() == 503
                        || parsed_status
                            .as_deref()
                            .map(|s| s.contains("loading"))
                            .unwrap_or(false)
                    {
                        NodeHealth {
                            id: node.id,
                            online: false,
                            loading: true,
                            latency_ms: Some(elapsed),
                            status_text: "Loading".to_string(),
                            checked_url: base,
                        }
                    } else {
                        NodeHealth {
                            id: node.id,
                            online: false,
                            loading: false,
                            latency_ms: Some(elapsed),
                            status_text: "Offline".to_string(),
                            checked_url: base,
                        }
                    }
                }
                Err(_) => NodeHealth {
                    id: node.id,
                    online: false,
                    loading: false,
                    latency_ms: None,
                    status_text: "Offline".to_string(),
                    checked_url: base,
                },
            };
            (idx, result)
        });
    }

    let mut collected = Vec::new();
    while let Some(res) = set.join_next().await {
        if let Ok(item) = res {
            collected.push(item);
        }
    }
    collected.sort_by_key(|(idx, _)| *idx);
    Ok(collected.into_iter().map(|(_, h)| h).collect())
}

#[derive(Debug, Deserialize, Serialize)]
struct MsiControlResult {
    ok: bool,
    state: String,
    message: String,
}

async fn msi_control(action: &'static str) -> Result<MsiControlResult, String> {
    tokio::task::spawn_blocking(move || {
        let exe = std::env::current_exe().map_err(|error| error.to_string())?;
        let bundled = exe.parent().ok_or("Could not find the application folder.")?.join("msi-control.ps1");
        let installed = exe.parent().ok_or("Could not find the application folder.")?.join("resources").join("msi-control.ps1");
        let source = Path::new(env!("CARGO_MANIFEST_DIR")).join("../msi-control.ps1");
        let script = if bundled.is_file() { bundled } else if installed.is_file() { installed } else { source };
        if !script.is_file() { return Err("msi-control.ps1 is missing from the application folder.".to_string()); }
        let mut command = Command::new("powershell.exe");
        command.args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File"])
            .arg(&script).args(["-Action", action]);
        #[cfg(windows)]
        command.creation_flags(CREATE_NO_WINDOW);
        let output = command.output().map_err(|error| format!("Could not run the Windows MSI controller: {error}"))?;
        if !output.status.success() {
            return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
        }
        serde_json::from_slice(&output.stdout).map_err(|error| format!("Could not read the Windows MSI controller result: {error}"))
    }).await.map_err(|error| error.to_string())?
}

#[tauri::command]
async fn start_msi_server() -> Result<MsiControlResult, String> { msi_control("start").await }

#[tauri::command]
async fn stop_msi_server() -> Result<MsiControlResult, String> { msi_control("stop").await }

#[tauri::command]
async fn msi_server_state(state: State<'_, AppState>) -> Result<MsiControlResult, String> {
    if let Ok(resp) = state.health_client.get("http://127.0.0.1:8080/health").send().await {
        if resp.status().is_success() {
            return Ok(MsiControlResult {
                ok: true,
                state: "ready".to_string(),
                message: "MSI Qwen3.5-9B is online.".to_string(),
            });
        }
    }
    msi_control("status").await
}

fn join_remote_path(current_path: &str, name: &str) -> String {
    let base = current_path.trim_matches('/');
    let clean = name.trim_matches('/');
    if base.is_empty() {
        clean.to_string()
    } else if clean.is_empty() {
        base.to_string()
    } else {
        format!("{base}/{clean}")
    }
}

fn parse_storage_json(val: &serde_json::Value) -> Option<StorageInfo> {
    let obj = val.get("storage").unwrap_or(val);
    let total = obj.get("total_bytes").or_else(|| obj.get("total"))?.as_u64()?;
    let free = obj.get("free_bytes").or_else(|| obj.get("free")).and_then(|v| v.as_u64());
    let used = obj
        .get("used_bytes")
        .or_else(|| obj.get("used"))
        .and_then(|v| v.as_u64())
        .or_else(|| free.map(|f| total.saturating_sub(f)))?;
    let free_final = free.unwrap_or_else(|| total.saturating_sub(used));
    Some(StorageInfo {
        total_bytes: total,
        used_bytes: used,
        free_bytes: free_final,
    })
}

fn parse_html_directory(html: &str, current_path: &str) -> Vec<RemoteFileEntry> {
    let mut entries = Vec::new();
    let lower = html.to_lowercase();
    let mut cursor = 0;

    while let Some(pos) = lower[cursor..].find("href=") {
        let start = cursor + pos + 5;
        let rest = &html[start..];
        let quote = rest.chars().next();
        let (href, advance) = match quote {
            Some('"') | Some('\'') => {
                let q = quote.unwrap();
                if let Some(end) = rest[1..].find(q) {
                    (&rest[1..1 + end], 1 + end + 1)
                } else {
                    break;
                }
            }
            _ => {
                let end = rest.find(|c: char| c.is_whitespace() || c == '>').unwrap_or(rest.len());
                (&rest[..end], end)
            }
        };
        cursor = start + advance;

        let trimmed = href.trim();
        if trimmed.is_empty()
            || trimmed.starts_with('#')
            || trimmed.starts_with('?')
            || trimmed == "../"
            || trimmed == ".."
            || trimmed == "/"
            || trimmed.starts_with("http://")
            || trimmed.starts_with("https://")
        {
            continue;
        }

        let is_dir = trimmed.ends_with('/');
        let raw_name = trimmed.trim_end_matches('/');
        let file_name = raw_name.rsplit('/').next().unwrap_or(raw_name);
        if file_name.is_empty() || file_name == "." || file_name == ".." {
            continue;
        }

        let decoded_name = percent_decode_basic(file_name);
        let entry_path = join_remote_path(current_path, raw_name);
        entries.push(RemoteFileEntry {
            name: decoded_name,
            path: entry_path,
            is_dir,
            size_bytes: None,
            size_label: None,
            modified: None,
        });
    }

    entries.sort_by(|a, b| b.is_dir.cmp(&a.is_dir).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase())));
    entries
}

fn percent_decode_basic(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(h), Some(l)) = (
                (bytes[i + 1] as char).to_digit(16),
                (bytes[i + 2] as char).to_digit(16),
            ) {
                out.push(((h << 4) | l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

fn apply_basic_auth(
    builder: reqwest::RequestBuilder,
    username: Option<&str>,
    password: Option<&str>,
) -> reqwest::RequestBuilder {
    let user = username.unwrap_or("").trim();
    let pass = password.unwrap_or("");
    if !user.is_empty() || !pass.is_empty() {
        builder.basic_auth(user, Some(pass))
    } else {
        builder
    }
}

fn extract_origin(base_url: &str) -> String {
    if let Ok(u) = reqwest::Url::parse(base_url) {
        if let Some(host) = u.host_str() {
            return match u.port() {
                Some(p) => format!("{}://{}:{}", u.scheme(), host, p),
                None => format!("{}://{}", u.scheme(), host),
            };
        }
    }
    normalize_url(base_url)
}

fn unescape_html_entities(s: &str) -> String {
    s.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#x27;", "'")
        .replace("&#39;", "'")
}

fn strip_html_tags(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut in_tag = false;
    for c in s.chars() {
        match c {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(c),
            _ => {}
        }
    }
    unescape_html_entities(&out).trim().to_string()
}

fn parse_gb_number(s: &str) -> Option<f64> {
    let cleaned = s.split_whitespace().next()?;
    cleaned.parse::<f64>().ok()
}

fn parse_html_storage_and_ram(html: &str) -> (Option<String>, Option<StorageInfo>) {
    let body = html.split("</style>").last().unwrap_or(html);
    let mut text = String::with_capacity(body.len().min(8192));
    let mut in_tag = false;
    for ch in body.chars() {
        match ch {
            '<' => { in_tag = true; text.push(' '); }
            '>' => in_tag = false,
            _ if !in_tag => text.push(ch),
            _ => {}
        }
    }
    let compact = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let ram = compact
        .split_once("RAM ")
        .and_then(|(_, s)| s.split_once(" GB"))
        .map(|(s, _)| format!("{} GB", s.trim()));
    let storage_sec = compact.split_once("STORAGE ").map(|(_, s)| s).unwrap_or("");
    let free_gb = storage_sec.split_once(" FREE").and_then(|(s, _)| parse_gb_number(s));
    let used_gb = storage_sec
        .split_once("USED ")
        .and_then(|(_, s)| s.split_once(" GB"))
        .and_then(|(s, _)| parse_gb_number(s));
    let cap_gb = storage_sec
        .split_once("CAP ")
        .and_then(|(_, s)| s.split_once(" GB"))
        .and_then(|(s, _)| parse_gb_number(s));

    let gib = 1_073_741_824.0_f64;
    let storage = match (cap_gb, free_gb, used_gb) {
        (Some(total), free, used) if total > 0.0 => {
            let total_bytes = (total * gib) as u64;
            let free_bytes = free.map(|v| (v * gib) as u64).unwrap_or_else(|| {
                used.map(|u| total_bytes.saturating_sub((u * gib) as u64)).unwrap_or(0)
            });
            let used_bytes = used.map(|v| (v * gib) as u64).unwrap_or_else(|| {
                total_bytes.saturating_sub(free_bytes)
            });
            Some(StorageInfo { total_bytes, used_bytes, free_bytes })
        }
        (None, Some(free), Some(used)) if (free + used) > 0.0 => {
            let free_bytes = (free * gib) as u64;
            let used_bytes = (used * gib) as u64;
            Some(StorageInfo { total_bytes: free_bytes + used_bytes, used_bytes, free_bytes })
        }
        _ => None,
    };
    (ram, storage)
}

fn parse_vault_html_directory(html: &str, current_path: &str) -> Option<Vec<RemoteFileEntry>> {
    if !html.contains("<div class=\"item\">") {
        return None;
    }

    let mut entries = Vec::new();
    for block in html.split("<div class=\"item\">").skip(1) {
        let segment = block.split("</div></div></div>").next().unwrap_or(block);
        let is_dir = segment.contains(">DIR<");

        let href = segment
            .split("href=\"")
            .nth(1)
            .and_then(|s| s.split('"').next())
            .unwrap_or("");
        if href.is_empty() {
            continue;
        }

        let trimmed = unescape_html_entities(href.trim());
        let stripped = trimmed
            .strip_prefix("/vault/")
            .or_else(|| trimmed.strip_prefix('/'))
            .unwrap_or(&trimmed)
            .trim_matches('/');

        if stripped.is_empty()
            || stripped == "vault"
            || stripped == "trash"
            || stripped == "ai"
        {
            continue;
        }

        let decoded_path = percent_decode_basic(stripped);
        let name = decoded_path
            .rsplit('/')
            .next()
            .unwrap_or(&decoded_path)
            .to_string();
        if name.is_empty() {
            continue;
        }

        let size_label = segment
            .split("<span class=\"sz mono\">")
            .nth(1)
            .and_then(|s| s.split("</span>").next())
            .map(strip_html_tags)
            .filter(|s| !s.is_empty() && s != "FOLDER");

        let entry_path = if decoded_path.is_empty() {
            join_remote_path(current_path, &name)
        } else {
            decoded_path
        };

        entries.push(RemoteFileEntry {
            name,
            path: entry_path,
            is_dir,
            size_bytes: None,
            size_label,
            modified: None,
        });
    }

    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Some(entries)
}

fn encode_query_val(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for b in input.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' | b'/' => {
                out.push(b as char);
            }
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

#[tauri::command]
async fn list_remote_files(
    state: State<'_, AppState>,
    base_url: String,
    path: String,
    username: Option<String>,
    password: Option<String>,
) -> Result<RemoteDirectoryListing, String> {
    let base = normalize_url(&base_url);
    let origin = extract_origin(&base);
    if username.as_deref().map(|s| !s.is_empty()).unwrap_or(false)
        || password.as_deref().map(|s| !s.is_empty()).unwrap_or(false)
    {
        let mut map = state.auth_map.write().await;
        map.insert(
            origin,
            (
                username.clone().unwrap_or_default(),
                password.clone().unwrap_or_default(),
            ),
        );
    }
    let clean_path = path.trim_matches('/').to_string();
    let encoded_path = encode_query_val(&clean_path);
    let target = if clean_path.is_empty() {
        format!("{base}/")
    } else {
        format!("{base}/{encoded_path}")
    };

    let req = apply_basic_auth(
        state.file_client.get(&target),
        username.as_deref(),
        password.as_deref(),
    );
    let resp = req
        .send()
        .await
        .map_err(|e| format!("Could not reach storage server at {target}: {e}"))?;

    let status = resp.status();
    if status.as_u16() == 401 {
        return Err("AUTH_REQUIRED".to_string());
    }
    if !status.is_success() {
        return Err(format!("Storage server returned HTTP {}", status.as_u16()));
    }

    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_lowercase();
    let body = resp
        .text()
        .await
        .map_err(|e| format!("Failed reading directory listing: {e}"))?;

    if content_type.contains("application/json") || body.trim_start().starts_with('{') || body.trim_start().starts_with('[') {
        if let Ok(json) = serde_json::from_str::<serde_json::Value>(&body) {
            let storage = parse_storage_json(&json);
            let arr = if json.is_array() {
                json.as_array().cloned().unwrap_or_default()
            } else {
                json.get("items")
                    .or_else(|| json.get("entries"))
                    .or_else(|| json.get("files"))
                    .and_then(|v| v.as_array())
                    .cloned()
                    .unwrap_or_default()
            };

            let mut entries = Vec::new();
            for item in arr {
                let name = item
                    .get("name")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                if name.is_empty() {
                    continue;
                }
                let is_dir = item
                    .get("is_dir")
                    .and_then(|v| v.as_bool())
                    .or_else(|| item.get("type").and_then(|v| v.as_str()).map(|t| t == "dir" || t == "directory"))
                    .unwrap_or(false);
                let size_bytes = item.get("size_bytes").or_else(|| item.get("size")).and_then(|v| v.as_u64());
                let modified = item.get("modified").and_then(|v| v.as_str()).map(str::to_string);
                let item_path = item
                    .get("path")
                    .and_then(|v| v.as_str())
                    .map(|p| p.trim_matches('/').to_string())
                    .unwrap_or_else(|| join_remote_path(&clean_path, &name));
                entries.push(RemoteFileEntry {
                    name,
                    path: item_path,
                    is_dir,
                    size_bytes,
                    size_label: None,
                    modified,
                });
            }
            entries.sort_by(|a, b| b.is_dir.cmp(&a.is_dir).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase())));
            return Ok(RemoteDirectoryListing {
                current_path: clean_path,
                entries,
                storage,
            });
        }
    }

    let entries = parse_vault_html_directory(&body, &clean_path)
        .unwrap_or_else(|| parse_html_directory(&body, &clean_path));
    let (_, storage) = parse_html_storage_and_ram(&body);
    Ok(RemoteDirectoryListing {
        current_path: clean_path,
        entries,
        storage,
    })
}

#[tauri::command]
async fn fetch_remote_storage(
    state: State<'_, AppState>,
    base_url: String,
    username: Option<String>,
    password: Option<String>,
) -> Result<Option<StorageInfo>, String> {
    let base = normalize_url(&base_url);
    for suffix in ["api/storage", "storage"] {
        let url = format!("{base}/{suffix}");
        let req = apply_basic_auth(
            state.health_client.get(&url),
            username.as_deref(),
            password.as_deref(),
        );
        if let Ok(resp) = req.send().await {
            if resp.status().is_success() {
                if let Ok(json) = resp.json::<serde_json::Value>().await {
                    if let Some(info) = parse_storage_json(&json) {
                        return Ok(Some(info));
                    }
                }
            }
        }
    }
    let root_url = format!("{base}/");
    let req = apply_basic_auth(
        state.health_client.get(&root_url),
        username.as_deref(),
        password.as_deref(),
    );
    if let Ok(resp) = req.send().await {
        if resp.status().is_success() {
            if let Ok(html) = resp.text().await {
                let (_, storage) = parse_html_storage_and_ram(&html);
                if storage.is_some() {
                    return Ok(storage);
                }
            }
        }
    }
    Ok(None)
}

#[tauri::command]
async fn get_storage_overview(
    state: State<'_, AppState>,
    targets: Vec<StorageTarget>,
) -> Result<Vec<StorageOverview>, String> {
    let client = state.health_client.clone();
    let mut set = JoinSet::new();
    for (idx, t) in targets.into_iter().filter(|t| t.enabled).enumerate() {
        let client = client.clone();
        set.spawn(async move {
            let base = normalize_url(&t.base_url);
            let root_url = format!("{base}/");
            let started = Instant::now();
            let req = apply_basic_auth(
                client.get(&root_url),
                t.username.as_deref(),
                t.password.as_deref(),
            );
            let overview = match req.send().await {
                Ok(resp) => {
                    let latency = Some(started.elapsed().as_millis());
                    let code = resp.status().as_u16();
                    if code == 401 {
                        StorageOverview {
                            id: t.id,
                            online: true,
                            auth_required: true,
                            latency_ms: latency,
                            storage: None,
                            ram: None,
                        }
                    } else if resp.status().is_success() {
                        let ctype = resp
                            .headers()
                            .get(reqwest::header::CONTENT_TYPE)
                            .and_then(|v| v.to_str().ok())
                            .unwrap_or("")
                            .to_lowercase();
                        let body = resp.text().await.unwrap_or_default();
                        let (mut ram, mut storage) = (None, None);
                        if ctype.contains("application/json") || body.trim_start().starts_with('{') {
                            if let Ok(json) = serde_json::from_str::<serde_json::Value>(&body) {
                                storage = parse_storage_json(&json);
                            }
                        } else {
                            let parsed = parse_html_storage_and_ram(&body);
                            ram = parsed.0;
                            storage = parsed.1;
                        }
                        if storage.is_none() {
                            for suffix in ["api/storage", "storage"] {
                                let s_url = format!("{base}/{suffix}");
                                let s_req = apply_basic_auth(
                                    client.get(&s_url),
                                    t.username.as_deref(),
                                    t.password.as_deref(),
                                );
                                if let Ok(sr) = s_req.send().await {
                                    if sr.status().is_success() {
                                        if let Ok(sj) = sr.json::<serde_json::Value>().await {
                                            if let Some(info) = parse_storage_json(&sj) {
                                                storage = Some(info);
                                                break;
                                            }
                                        }
                                    }
                                }
                            }
                        }
                        StorageOverview {
                            id: t.id,
                            online: true,
                            auth_required: false,
                            latency_ms: latency,
                            storage,
                            ram,
                        }
                    } else {
                        StorageOverview {
                            id: t.id,
                            online: false,
                            auth_required: false,
                            latency_ms: latency,
                            storage: None,
                            ram: None,
                        }
                    }
                }
                Err(_) => StorageOverview {
                    id: t.id,
                    online: false,
                    auth_required: false,
                    latency_ms: None,
                    storage: None,
                    ram: None,
                },
            };
            (idx, overview)
        });
    }
    let mut out = Vec::new();
    while let Some(res) = set.join_next().await {
        if let Ok(item) = res {
            out.push(item);
        }
    }
    out.sort_by_key(|(idx, _)| *idx);
    Ok(out.into_iter().map(|(_, o)| o).collect())
}

#[cfg(windows)]
fn get_windows_disk_info() -> Option<StorageInfo> {
    #[link(name = "kernel32")]
    extern "system" {
        fn GetDiskFreeSpaceExW(
            directory_name: *const u16,
            free_bytes_available_to_caller: *mut u64,
            total_number_of_bytes: *mut u64,
            total_number_of_free_bytes: *mut u64,
        ) -> i32;
    }
    let path = std::env::var("USERPROFILE").unwrap_or_else(|_| "C:\\".to_string());
    let wide: Vec<u16> = path.encode_utf16().chain(std::iter::once(0)).collect();
    let (mut avail, mut total, mut free) = (0u64, 0u64, 0u64);
    let ok = unsafe { GetDiskFreeSpaceExW(wide.as_ptr(), &mut avail, &mut total, &mut free) };
    if ok != 0 && total > 0 {
        Some(StorageInfo {
            total_bytes: total,
            used_bytes: total.saturating_sub(avail),
            free_bytes: avail,
        })
    } else {
        None
    }
}

#[cfg(not(windows))]
fn get_windows_disk_info() -> Option<StorageInfo> {
    None
}

fn ensure_gateway_pairing_code() -> String {
    let dir = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir)
        .join("PixelMeshGateway");
    let _ = fs::create_dir_all(&dir);
    let code_file = dir.join("pairing-code");
    if let Ok(existing) = fs::read_to_string(&code_file) {
        let trimmed = existing.trim().to_string();
        if trimmed.len() >= 32 && trimmed.chars().all(|c| c.is_ascii_hexdigit()) {
            return trimmed;
        }
    }
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let pid = std::process::id() as u128;
    let mut mixed = nanos ^ (pid << 64) ^ 0x9e37_79b9_7f4a_7c15_u128;
    let mut code = String::with_capacity(32);
    for _ in 0..32 {
        mixed = mixed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        let nibble = ((mixed >> 60) & 0x0f) as u8;
        code.push(char::from_digit(nibble as u32, 16).unwrap_or('0'));
    }
    let _ = fs::write(&code_file, &code);
    code
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QrPairingInfo {
    pub win_ip: Option<String>,
    pub port: u16,
    pub pair_code: String,
    pub mac_ip: String,
    pub mac_user: String,
    pub mac_pass: String,
    pub samsung_ip: String,
    pub qr_payload: String,
    pub windows_storage: Option<StorageInfo>,
}

fn extract_host_from_url(url: &str, fallback: &str) -> String {
    reqwest::Url::parse(url)
        .ok()
        .and_then(|u| u.host_str().map(str::to_string))
        .unwrap_or_else(|| fallback.to_string())
}

#[tauri::command]
async fn get_qr_pairing_info(app: AppHandle) -> Result<QrPairingInfo, String> {
    let cfg = load_nodes_inner(&app).unwrap_or_else(|_| default_mesh_config());
    let mac_target = cfg.storage_targets.iter().find(|t| t.id == "macbook-vault");
    let sam_target = cfg.storage_targets.iter().find(|t| t.id == "samsung-storage");
    let mac_ip = mac_target
        .map(|t| extract_host_from_url(&t.base_url, "100.126.122.104"))
        .unwrap_or_else(|| "100.126.122.104".to_string());
    let mac_user = mac_target.and_then(|t| t.username.clone()).unwrap_or_default();
    let mac_pass = mac_target.and_then(|t| t.password.clone()).unwrap_or_default();
    let samsung_ip = sam_target
        .map(|t| extract_host_from_url(&t.base_url, "100.94.14.87"))
        .unwrap_or_else(|| "100.94.14.87".to_string());

    tokio::task::spawn_blocking(move || {
        let win_ip = detect_windows_tailscale_ip();
        let pair_code = ensure_gateway_pairing_code();
        let windows_storage = get_windows_disk_info();
        let qr_payload = serde_json::json!({
            "w": win_ip.clone().unwrap_or_default(),
            "p": 8791,
            "c": pair_code,
            "m": mac_ip,
            "s": samsung_ip,
            "u": mac_user,
            "k": mac_pass,
        })
        .to_string();
        QrPairingInfo {
            win_ip,
            port: 8791,
            pair_code,
            mac_ip,
            mac_user,
            mac_pass,
            samsung_ip,
            qr_payload,
            windows_storage,
        }
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
async fn get_gateway_info() -> Result<GatewayInfo, String> {
    tokio::task::spawn_blocking(|| {
        let tailscale_ip = detect_windows_tailscale_ip();
        let gateway_running = TcpStream::connect_timeout(
            &"127.0.0.1:8791".parse().expect("loopback gateway"),
            Duration::from_millis(200),
        )
        .is_ok();
        let gateway_url = tailscale_ip.as_deref().map(|ip| format!("http://{ip}:8791/"));
        let pairing_code = ensure_gateway_pairing_code();
        let windows_storage = get_windows_disk_info();
        GatewayInfo {
            tailscale_ip,
            gateway_running,
            node_available: true,
            pairing_code,
            gateway_url,
            windows_storage,
        }
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
async fn control_ai_profile(
    state: State<'_, AppState>,
    control_url: String,
    action: String,
    profile: AiProfile,
) -> Result<ServerActionResult, String> {
    let base = normalize_url(&control_url);
    let act = action.trim().to_lowercase();
    let payload = serde_json::json!({
        "id": profile.id,
        "node_id": profile.node_id,
        "name": profile.name,
        "model": profile.model,
        "port": profile.port,
        "start_command": profile.start_command,
        "stop_command": profile.stop_command,
    });

    for endpoint in [
        format!("{base}/api/ai/{act}"),
        format!("{base}/ai/{act}"),
    ] {
        if let Ok(resp) = state.file_client.post(&endpoint).json(&payload).send().await {
            let status = resp.status();
            let text = resp.text().await.unwrap_or_default();
            if status.is_success() {
                let msg = serde_json::from_str::<serde_json::Value>(&text)
                    .ok()
                    .and_then(|v| v.get("message").and_then(|m| m.as_str()).map(str::to_string))
                    .unwrap_or_else(|| format!("MacBook AI '{act}' executed for {}", profile.name));
                return Ok(ServerActionResult {
                    ok: true,
                    message: msg,
                });
            }
            if status.as_u16() != 404 && status.as_u16() != 405 {
                return Ok(ServerActionResult {
                    ok: false,
                    message: format!("Remote AI control error ({}): {text}", status.as_u16()),
                });
            }
        }
    }

    Ok(ServerActionResult {
        ok: false,
        message: format!(
            "No AI control endpoint found at {base}/api/ai/{act}. Profile selection saved locally."
        ),
    })
}

#[tauri::command]
async fn detect_and_update_port(
    app: AppHandle,
    state: State<'_, AppState>,
    target_kind: String,
    target_id: String,
    candidate_ports: Vec<u16>,
    force_unlocked: bool,
) -> Result<MeshConfig, String> {
    let mut config = load_nodes_inner(&app)?;

    let current_url = match target_kind.as_str() {
        "node" => config
            .nodes
            .iter()
            .find(|n| n.id == target_id)
            .map(|n| (n.url.clone(), n.locked, n.auto_update_port)),
        "storage" => config
            .storage_targets
            .iter()
            .find(|s| s.id == target_id)
            .map(|s| (s.base_url.clone(), s.locked, s.auto_update_port)),
        _ => None,
    };

    let Some((url_str, locked, auto_update)) = current_url else {
        return Err(format!("Target {target_kind}:{target_id} not found"));
    };

    if locked && !force_unlocked && !auto_update {
        return Err("Endpoint port is locked. Unlock or explicitly request port update.".to_string());
    }

    let parsed = reqwest::Url::parse(&url_str)
        .map_err(|e| format!("Invalid URL {url_str}: {e}"))?;
    let scheme = parsed.scheme().to_string();
    let host = parsed
        .host_str()
        .ok_or_else(|| "Missing host in URL".to_string())?
        .to_string();

    for port in candidate_ports {
        let probe_base = format!("{scheme}://{host}:{port}");
        let probe_url = if target_kind == "node" {
            format!("{probe_base}/health")
        } else {
            format!("{probe_base}/")
        };
        if let Ok(resp) = state.health_client.get(&probe_url).send().await {
            if resp.status().is_success() {
                if target_kind == "node" {
                    if let Some(n) = config.nodes.iter_mut().find(|n| n.id == target_id) {
                        n.url = probe_base;
                    }
                } else if let Some(s) = config.storage_targets.iter_mut().find(|s| s.id == target_id) {
                    s.base_url = probe_base;
                }
                return save_nodes_inner(&app, config);
            }
        }
    }

    Err("No live port detected from candidate list.".to_string())
}

async fn upload_bytes_to_remote(
    app: &AppHandle,
    client: &reqwest::Client,
    base_url: &str,
    remote_dir: &str,
    file_name: &str,
    bytes: Vec<u8>,
    username: Option<&str>,
    password: Option<&str>,
) -> Result<UploadResult, String> {
    let base = normalize_url(base_url);
    let origin = extract_origin(&base);
    let clean_dir = remote_dir.trim_matches('/');
    let encoded_dir = encode_query_val(clean_dir);
    let remote_path = join_remote_path(clean_dir, file_name);
    let total = bytes.len();

    let _ = app.emit(
        "transfer-progress",
        TransferProgress {
            kind: "upload".to_string(),
            file_name: file_name.to_string(),
            bytes_done: 0,
            total_bytes: Some(total as u64),
            speed_bps: 0.0,
            done: false,
        },
    );

    let boundary = format!(
        "----AIMeshVaultBoundary{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0)
    );

    let mut body = Vec::with_capacity(total + 512);
    body.extend_from_slice(
        format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"target_dir\"\r\n\r\n{clean_dir}\r\n"
        )
        .as_bytes(),
    );
    let safe_name = file_name.replace('"', "_");
    body.extend_from_slice(
        format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"f\"; filename=\"{safe_name}\"\r\nContent-Type: application/octet-stream\r\n\r\n"
        )
        .as_bytes(),
    );
    body.extend_from_slice(&bytes);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());

    let content_type = format!("multipart/form-data; boundary={boundary}");
    let up_url = format!("{origin}/up?d={encoded_dir}");
    let started = Instant::now();

    let emit_done = |speed_bps: f64| {
        let _ = app.emit(
            "transfer-progress",
            TransferProgress {
                kind: "upload".to_string(),
                file_name: file_name.to_string(),
                bytes_done: total as u64,
                total_bytes: Some(total as u64),
                speed_bps,
                done: true,
            },
        );
    };

    if let Ok(resp) = apply_basic_auth(
        client
            .post(&up_url)
            .header(reqwest::header::CONTENT_TYPE, &content_type)
            .body(body.clone()),
        username,
        password,
    )
    .send()
    .await
    {
        if resp.status().as_u16() == 401 {
            return Err("AUTH_REQUIRED".to_string());
        }
        if resp.status().is_success() || resp.status().is_redirection() {
            let secs = started.elapsed().as_secs_f64().max(0.001);
            let speed_bps = total as f64 / secs;
            emit_done(speed_bps);
            return Ok(UploadResult {
                message: format!("Uploaded {file_name}"),
                bytes: total,
                speed_bps,
            });
        }
    }

    for endpoint in [format!("{base}/upload"), format!("{base}/api/upload")] {
        if let Ok(resp) = apply_basic_auth(
            client
                .post(&endpoint)
                .header(reqwest::header::CONTENT_TYPE, &content_type)
                .body(body.clone()),
            username,
            password,
        )
        .send()
        .await
        {
            if resp.status().is_success() {
                let secs = started.elapsed().as_secs_f64().max(0.001);
                let speed_bps = total as f64 / secs;
                emit_done(speed_bps);
                return Ok(UploadResult {
                    message: format!("Uploaded {file_name}"),
                    bytes: total,
                    speed_bps,
                });
            }
        }
    }

    let put_url = format!("{base}/{}", encode_query_val(&remote_path));
    let resp = apply_basic_auth(
        client.put(&put_url).body(bytes),
        username,
        password,
    )
    .send()
    .await
    .map_err(|e| format!("Upload failed for {put_url}: {e}"))?;

    if resp.status().is_success() {
        let secs = started.elapsed().as_secs_f64().max(0.001);
        let speed_bps = total as f64 / secs;
        emit_done(speed_bps);
        Ok(UploadResult {
            message: format!("Uploaded {file_name}"),
            bytes: total,
            speed_bps,
        })
    } else {
        Err(format!("Upload returned HTTP {}", resp.status().as_u16()))
    }
}

#[tauri::command]
async fn upload_remote_file(
    app: AppHandle,
    state: State<'_, AppState>,
    base_url: String,
    remote_dir: String,
    file_name: String,
    bytes: Vec<u8>,
    username: Option<String>,
    password: Option<String>,
) -> Result<UploadResult, String> {
    upload_bytes_to_remote(
        &app,
        &state.file_client,
        &base_url,
        &remote_dir,
        &file_name,
        bytes,
        username.as_deref(),
        password.as_deref(),
    )
    .await
}

#[tauri::command]
async fn create_remote_folder(
    state: State<'_, AppState>,
    base_url: String,
    remote_dir: String,
    folder_name: String,
    username: Option<String>,
    password: Option<String>,
) -> Result<String, String> {
    let base = normalize_url(&base_url);
    let origin = extract_origin(&base);
    let clean_dir = remote_dir.trim_matches('/');
    let encoded_dir = encode_query_val(clean_dir);
    let clean_folder = folder_name.trim();
    if clean_folder.is_empty() {
        return Err("Folder name cannot be empty.".to_string());
    }

    let url = format!("{origin}/mkdir?d={encoded_dir}");
    let resp = apply_basic_auth(
        state
            .file_client
            .post(&url)
            .form(&[("folder", clean_folder)]),
        username.as_deref(),
        password.as_deref(),
    )
    .send()
    .await
    .map_err(|e| format!("Create folder failed: {e}"))?;

    if resp.status().as_u16() == 401 {
        return Err("AUTH_REQUIRED".to_string());
    }
    if resp.status().is_success() || resp.status().is_redirection() {
        Ok(format!("Created folder {clean_folder}"))
    } else {
        Err(format!("Create folder returned HTTP {}", resp.status().as_u16()))
    }
}

#[tauri::command]
async fn rename_remote_item(
    state: State<'_, AppState>,
    base_url: String,
    old_path: String,
    new_path: String,
    username: Option<String>,
    password: Option<String>,
) -> Result<String, String> {
    let base = normalize_url(&base_url);
    let origin = extract_origin(&base);
    let clean_old = old_path.trim_matches('/');
    let clean_new = new_path.trim_matches('/');
    if clean_new.is_empty() {
        return Err("Destination name/path cannot be empty.".to_string());
    }

    for endpoint in [
        format!("{origin}/rename"),
        format!("{origin}/move"),
        format!("{origin}/api/rename"),
    ] {
        if let Ok(resp) = apply_basic_auth(
            state.file_client.post(&endpoint).form(&[
                ("p", clean_old),
                ("old", clean_old),
                ("new", clean_new),
                ("dst", clean_new),
            ]),
            username.as_deref(),
            password.as_deref(),
        )
        .send()
        .await
        {
            if resp.status().as_u16() == 401 {
                return Err("AUTH_REQUIRED".to_string());
            }
            if resp.status().is_success() || resp.status().is_redirection() {
                return Ok(format!("Renamed/moved to {clean_new}"));
            }
        }
    }

    Err("Remote server does not expose a rename/move endpoint yet.".to_string())
}

#[tauri::command]
async fn delete_remote_file(
    state: State<'_, AppState>,
    base_url: String,
    remote_path: String,
    username: Option<String>,
    password: Option<String>,
) -> Result<String, String> {
    let base = normalize_url(&base_url);
    let origin = extract_origin(&base);
    let clean_path = remote_path.trim_start_matches('/');

    let trash_url = format!("{origin}/to_trash");
    if let Ok(resp) = apply_basic_auth(
        state.file_client.post(&trash_url).form(&[("p", clean_path)]),
        username.as_deref(),
        password.as_deref(),
    )
    .send()
    .await
    {
        if resp.status().as_u16() == 401 {
            return Err("AUTH_REQUIRED".to_string());
        }
        if resp.status().is_success() || resp.status().is_redirection() {
            return Ok(format!("Moved {clean_path} to Trash"));
        }
    }

    let delete_url = format!("{base}/{clean_path}");
    if let Ok(resp) = apply_basic_auth(
        state.file_client.delete(&delete_url),
        username.as_deref(),
        password.as_deref(),
    )
    .send()
    .await
    {
        if resp.status().is_success() {
            return Ok(format!("Deleted {clean_path}"));
        }
    }

    Err("Failed to trash/delete item on remote server.".to_string())
}

#[tauri::command]
async fn download_remote_file(
    app: AppHandle,
    state: State<'_, AppState>,
    base_url: String,
    remote_path: String,
    file_name: String,
    username: Option<String>,
    password: Option<String>,
) -> Result<DownloadResult, String> {
    let base = normalize_url(&base_url);
    let clean_path = remote_path.trim_start_matches('/');
    let url = format!("{base}/{}", encode_query_val(clean_path));

    let mut resp = apply_basic_auth(
        state.file_client.get(&url),
        username.as_deref(),
        password.as_deref(),
    )
    .send()
    .await
    .map_err(|e| format!("Download failed for {url}: {e}"))?;
    if resp.status().as_u16() == 401 {
        return Err("AUTH_REQUIRED".to_string());
    }
    if !resp.status().is_success() {
        return Err(format!("Download returned HTTP {}", resp.status().as_u16()));
    }

    let total_bytes = resp.content_length();
    let downloads_dir = app
        .path()
        .download_dir()
        .map_err(|e| format!("Could not resolve Downloads directory: {e}"))?;
    fs::create_dir_all(&downloads_dir)
        .map_err(|e| format!("Could not create Downloads directory: {e}"))?;

    let safe_name = Path::new(&file_name)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("download.bin");

    let mut dest = downloads_dir.join(safe_name);
    if dest.exists() {
        let stem = Path::new(safe_name)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("download");
        let ext = Path::new(safe_name).extension().and_then(|e| e.to_str());
        let mut idx = 1;
        loop {
            let candidate_name = match ext {
                Some(e) => format!("{stem} ({idx}).{e}"),
                None => format!("{stem} ({idx})"),
            };
            let candidate = downloads_dir.join(candidate_name);
            if !candidate.exists() {
                dest = candidate;
                break;
            }
            idx += 1;
        }
    }

    let file = fs::File::create(&dest).map_err(|e| format!("Failed creating file: {e}"))?;
    let mut writer = std::io::BufWriter::new(file);
    let started = Instant::now();
    let mut last_emit = Instant::now();
    let mut bytes_done: u64 = 0;

    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| format!("Failed reading downloaded bytes: {e}"))?
    {
        writer
            .write_all(&chunk)
            .map_err(|e| format!("Failed writing file: {e}"))?;
        bytes_done += chunk.len() as u64;

        if last_emit.elapsed() >= Duration::from_millis(120) {
            let secs = started.elapsed().as_secs_f64().max(0.001);
            let _ = app.emit(
                "transfer-progress",
                TransferProgress {
                    kind: "download".to_string(),
                    file_name: file_name.clone(),
                    bytes_done,
                    total_bytes,
                    speed_bps: bytes_done as f64 / secs,
                    done: false,
                },
            );
            last_emit = Instant::now();
        }
    }

    writer
        .flush()
        .map_err(|e| format!("Failed flushing file: {e}"))?;

    let secs = started.elapsed().as_secs_f64().max(0.001);
    let speed_bps = bytes_done as f64 / secs;
    let _ = app.emit(
        "transfer-progress",
        TransferProgress {
            kind: "download".to_string(),
            file_name: file_name.clone(),
            bytes_done,
            total_bytes: Some(bytes_done),
            speed_bps,
            done: true,
        },
    );

    Ok(DownloadResult {
        saved_path: dest.to_string_lossy().to_string(),
        bytes: bytes_done as usize,
        speed_bps,
    })
}

#[tauri::command]
async fn send_chat_completion(
    state: State<'_, AppState>,
    req: ChatCompletionRequest,
) -> Result<ChatCompletionResponse, String> {
    let base = normalize_url(&req.base_url);
    let endpoint = format!("{base}/v1/chat/completions");

    let mut payload = serde_json::json!({
        "model": req.model,
        "messages": req.messages,
        "temperature": req.temperature.unwrap_or(0.7),
        "max_tokens": req.max_tokens.unwrap_or(1024),
        "stream": false
    });
    if let Some(obj) = payload.as_object_mut() {
        if let Some(v) = req.top_k {
            obj.insert("top_k".to_string(), serde_json::json!(v));
        }
        if let Some(v) = req.top_p {
            obj.insert("top_p".to_string(), serde_json::json!(v));
        }
        if let Some(v) = req.min_p {
            obj.insert("min_p".to_string(), serde_json::json!(v));
        }
        if let Some(v) = req.repeat_penalty {
            obj.insert("repeat_penalty".to_string(), serde_json::json!(v));
        }
        if let Some(v) = req.seed.filter(|&s| s >= 0) {
            obj.insert("seed".to_string(), serde_json::json!(v));
        }
    }

    let started = Instant::now();
    let resp = state
        .chat_client
        .post(&endpoint)
        .json(&payload)
        .send()
        .await
        .map_err(|e| {
            if e.is_timeout() {
                format!("Request timed out after {CHAT_TIMEOUT_SECS}s")
            } else if e.is_connect() {
                format!("Could not connect to {endpoint} (node offline)")
            } else {
                format!("Request error: {e}")
            }
        })?;

    let elapsed = started.elapsed().as_millis();
    let status = resp.status();
    let body_text = resp
        .text()
        .await
        .map_err(|e| format!("Failed reading response body: {e}"))?;

    if !status.is_success() {
        return Err(format!("HTTP {}: {}", status.as_u16(), body_text));
    }

    let json: serde_json::Value = serde_json::from_str(&body_text)
        .map_err(|e| format!("Invalid JSON response: {e}"))?;

    let content = json
        .get("choices")
        .and_then(|c| c.get(0))
        .and_then(|c0| c0.get("message"))
        .and_then(|m| m.get("content"))
        .and_then(|s| s.as_str())
        .unwrap_or("")
        .trim()
        .to_string();

    if content.is_empty() {
        return Err("Empty completion returned by node".to_string());
    }

    let prompt_tokens = json
        .get("usage")
        .and_then(|u| u.get("prompt_tokens"))
        .and_then(|v| v.as_u64());
    let completion_tokens = json
        .get("usage")
        .and_then(|u| u.get("completion_tokens"))
        .and_then(|v| v.as_u64());
    let tokens_per_sec = json
        .get("timings")
        .and_then(|t| t.get("predicted_per_second"))
        .and_then(|v| v.as_f64());

    Ok(ChatCompletionResponse {
        node_id: req.node_id,
        content,
        latency_ms: elapsed,
        prompt_tokens,
        completion_tokens,
        tokens_per_sec,
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MacBookStats {
    pub ok: bool,
    pub disk_summary: String,
    pub ram_summary: String,
    pub temp_summary: String,
    pub raw: String,
}

async fn run_macbook_ssh(remote_cmd: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        let mut cmd = Command::new("ssh");
        cmd.args([
            "-o",
            "BatchMode=yes",
            "-o",
            "ConnectTimeout=5",
            "aryan@100.126.122.104",
            &remote_cmd,
        ]);
        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);

        let output = cmd
            .output()
            .map_err(|e| format!("Failed to invoke ssh: {e}"))?;

        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();

        if output.status.success() {
            Ok(stdout)
        } else if !stderr.is_empty() {
            Err(stderr)
        } else {
            Err(format!("SSH exited with code {}", output.status.code().unwrap_or(-1)))
        }
    })
    .await
    .map_err(|e| format!("SSH task error: {e}"))?
}

#[tauri::command]
async fn macbook_stats() -> Result<MacBookStats, String> {
    let raw = run_macbook_ssh("~/mesh_controller_backend.sh stats".to_string()).await?;
    let mut disk_summary = String::new();
    let mut ram_summary = String::new();
    let mut temp_summary = String::new();

    if let Ok(json) = serde_json::from_str::<serde_json::Value>(&raw) {
        if let Some(d) = json.get("disk").and_then(|v| v.as_str()) {
            disk_summary = d.to_string();
        } else if let (Some(used), Some(total)) = (
            json.get("disk_used").and_then(|v| v.as_str()),
            json.get("disk_total").and_then(|v| v.as_str()),
        ) {
            let free = json.get("disk_free").and_then(|v| v.as_str()).unwrap_or("");
            disk_summary = if free.is_empty() {
                format!("{used} / {total}")
            } else {
                format!("{used} / {total} ({free} free)")
            };
        }
        if let Some(r) = json.get("ram").and_then(|v| v.as_str()) {
            ram_summary = r.to_string();
        } else if let (Some(free), Some(total)) = (
            json.get("ram_free").or_else(|| json.get("ram_available")).and_then(|v| v.as_str()),
            json.get("ram_total").and_then(|v| v.as_str()),
        ) {
            ram_summary = format!("{free} free / {total} total");
        }
        if let Some(t) = json.get("temp").or_else(|| json.get("temperature")).and_then(|v| v.as_str()) {
            temp_summary = t.to_string();
        } else if let Some(t_num) = json.get("temp_c").or_else(|| json.get("temperature")).and_then(|v| v.as_f64()) {
            temp_summary = format!("{t_num:.1} °C");
        }
    }

    for line in raw.lines() {
        let trimmed = line.trim();
        let lower = trimmed.to_lowercase();
        let val = trimmed
            .split_once(':')
            .or_else(|| trimmed.split_once('='))
            .map(|(_, v)| v.trim().to_string())
            .unwrap_or_else(|| trimmed.to_string());

        if disk_summary.is_empty() && (lower.contains("disk") || lower.contains("storage")) {
            disk_summary = val;
        } else if ram_summary.is_empty() && (lower.contains("ram") || lower.contains("mem")) {
            ram_summary = val;
        } else if temp_summary.is_empty() && lower.contains("temp") {
            temp_summary = val;
        }
    }

    Ok(MacBookStats {
        ok: true,
        disk_summary: if disk_summary.is_empty() { "--".to_string() } else { disk_summary },
        ram_summary: if ram_summary.is_empty() { "--".to_string() } else { ram_summary },
        temp_summary: if temp_summary.is_empty() { "--".to_string() } else { temp_summary },
        raw,
    })
}

#[tauri::command]
async fn macbook_vault() -> Result<ServerActionResult, String> {
    match run_macbook_ssh("~/mesh_controller_backend.sh vault".to_string()).await {
        Ok(out) => Ok(ServerActionResult {
            ok: true,
            message: if out.is_empty() {
                "MacBook switched to Vault mode.".to_string()
            } else {
                out
            },
        }),
        Err(e) => Ok(ServerActionResult {
            ok: false,
            message: e,
        }),
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MacBookModelInfo {
    pub name: String,
    pub size: String,
    pub active: bool,
}

#[tauri::command]
async fn macbook_models() -> Result<Vec<MacBookModelInfo>, String> {
    let raw = run_macbook_ssh("~/MeshNode/bin/mesh ai list".to_string()).await?;
    let mut models = Vec::new();
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let active = trimmed.starts_with("[*ACTIVE*]");
        let rest = trimmed
            .trim_start_matches("[*ACTIVE*]")
            .trim_start_matches("[ ]")
            .trim();
        let left = rest.split("->").next().unwrap_or(rest).trim();
        let (name, size) = if let Some((n, sz)) = left.split_once('(') {
            (
                n.trim().to_string(),
                sz.trim_end_matches(')').trim().to_string(),
            )
        } else {
            (left.to_string(), String::new())
        };
        if !name.is_empty() {
            models.push(MacBookModelInfo { name, size, active });
        }
    }
    Ok(models)
}

#[tauri::command]
async fn macbook_start_ai(model: String) -> Result<ServerActionResult, String> {
    let clean = model.trim().to_string();
    if clean.is_empty()
        || !clean
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | '/' | ':'))
    {
        return Err("Invalid model name.".to_string());
    }
    let cmd = format!("~/MeshNode/bin/mesh ai start {clean}");
    match run_macbook_ssh(cmd).await {
        Ok(out) => Ok(ServerActionResult {
            ok: true,
            message: if out.is_empty() {
                format!("Started {clean} on MacBook Air.")
            } else {
                out
            },
        }),
        Err(e) => Ok(ServerActionResult {
            ok: false,
            message: e,
        }),
    }
}

#[tauri::command]
async fn macbook_stop() -> Result<ServerActionResult, String> {
    match run_macbook_ssh("~/mesh_controller_backend.sh off".to_string()).await {
        Ok(out) => Ok(ServerActionResult {
            ok: true,
            message: if out.is_empty() {
                "Stopped active task on MacBook Air.".to_string()
            } else {
                out
            },
        }),
        Err(e) => Ok(ServerActionResult {
            ok: false,
            message: e,
        }),
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MacModeResponse {
    pub ok: bool,
    pub mode: String,
    pub output: String,
    pub active_mode: Option<String>,
    pub ai_status: Option<String>,
    pub vault_status: Option<String>,
    pub model_name: Option<String>,
    pub ram: Option<String>,
    pub disk: Option<String>,
    pub temp: Option<String>,
    pub fan: Option<String>,
}

pub async fn run_mac_mode(mode_arg: &str) -> Result<String, String> {
    let arg = mode_arg.trim().to_string();
    let remote_cmd = match arg.as_str() {
        "ai-only" => "~/MeshNode/bin/mesh mode ai-only",
        "vault-only" => "~/MeshNode/bin/mesh mode vault-only",
        "off" => "~/MeshNode/bin/mesh mode off",
        "status" => "~/MeshNode/bin/mesh status",
        _ => return Err(format!("Unsupported mode argument: {arg}")),
    }
    .to_string();

    tokio::task::spawn_blocking(move || {
        let mut cmd = Command::new("ssh");
        cmd.args([
            "-o",
            "BatchMode=yes",
            "-o",
            "ConnectTimeout=6",
            "aryan@100.126.122.104",
            &remote_cmd,
        ]);

        #[cfg(target_os = "windows")]
        cmd.creation_flags(0x08000000);

        let output = cmd
            .output()
            .map_err(|e| format!("Failed to execute ssh: {e}"))?;

        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();

        if output.status.success() {
            Ok(stdout)
        } else if !stderr.is_empty() {
            Err(stderr)
        } else {
            Err(format!(
                "SSH command failed with exit code {}",
                output.status.code().unwrap_or(-1)
            ))
        }
    })
    .await
    .map_err(|e| format!("SSH task join error: {e}"))?
}

fn parse_kv_token(raw: &str, key: &str) -> Option<String> {
    let prefix = format!("{key}=");
    for line in raw.lines() {
        for part in line.split('|') {
            for token in part.split_whitespace() {
                if let Some(val) = token.strip_prefix(&prefix) {
                    return Some(val.trim().to_string());
                }
            }
        }
    }
    None
}

fn parse_pipe_kv(raw: &str, key: &str) -> Option<String> {
    let prefix = format!("{key}=");
    for line in raw.lines() {
        for part in line.split('|') {
            let trimmed = part.trim();
            if let Some(val) = trimmed.strip_prefix(&prefix) {
                return Some(val.trim().to_string());
            }
        }
    }
    None
}

#[tauri::command]
async fn macbook_mode(mode_arg: String) -> Result<MacModeResponse, String> {
    match run_mac_mode(&mode_arg).await {
        Ok(out) => {
            let active_mode = parse_kv_token(&out, "MODE");
            let ai_status = parse_kv_token(&out, "AI");
            let vault_status = parse_kv_token(&out, "VAULT");
            let model_name = parse_kv_token(&out, "MODEL").filter(|m| m != "NONE" && m != "-");
            let ram = parse_pipe_kv(&out, "RAM");
            let disk = parse_pipe_kv(&out, "DISK");
            let temp = parse_kv_token(&out, "TEMP");
            let fan = parse_pipe_kv(&out, "FAN");

            Ok(MacModeResponse {
                ok: true,
                mode: mode_arg,
                output: if out.is_empty() {
                    "Command completed.".to_string()
                } else {
                    out
                },
                active_mode,
                ai_status,
                vault_status,
                model_name,
                ram,
                disk,
                temp,
                fan,
            })
        }
        Err(err) => Ok(MacModeResponse {
            ok: false,
            mode: mode_arg,
            output: err,
            active_mode: None,
            ai_status: None,
            vault_status: None,
            model_name: None,
            ram: None,
            disk: None,
            temp: None,
            fan: None,
        }),
    }
}

#[tauri::command]
async fn wake_samsung_storage(state: State<'_, AppState>, host_url: String) -> Result<ServerActionResult, String> {
    let base = normalize_url(&host_url);
    if let Ok(resp) = state.health_client.get(&format!("{base}/")).send().await {
        if resp.status().is_success() {
            return Ok(ServerActionResult {
                ok: true,
                message: "Samsung Storage is awake and responding.".to_string(),
            });
        }
    }

    let target_host = reqwest::Url::parse(&base)
        .ok()
        .and_then(|u| u.host_str().map(str::to_string))
        .unwrap_or_else(|| "100.94.14.87".to_string());

    let ssh_res = tokio::task::spawn_blocking(move || {
        let mut cmd = Command::new("ssh");
        cmd.args([
            "-p",
            "8022",
            "-o",
            "BatchMode=yes",
            "-o",
            "ConnectTimeout=4",
            &target_host,
            "pgrep -f phone_cloud.py >/dev/null || nohup python3 ~/phone_cloud.py >/dev/null 2>&1 &",
        ]);
        #[cfg(target_os = "windows")]
        cmd.creation_flags(0x08000000);
        cmd.output()
    })
    .await;

    match ssh_res {
        Ok(Ok(out)) if out.status.success() => Ok(ServerActionResult {
            ok: true,
            message: "Triggered Termux storage service wake over SSH (:8022). Retrying...".to_string(),
        }),
        _ => Ok(ServerActionResult {
            ok: false,
            message: "Samsung phone is asleep or Termux SSH (:8022) is unreachable. Wake Termux on the phone and click Retry.".to_string(),
        }),
    }
}

#[cfg(windows)]
fn windows_hardware_stats() -> serde_json::Value {
    #[repr(C)]
    #[derive(Default)]
    struct FileTime { low: u32, high: u32 }
    #[repr(C)]
    struct MemoryStatus { length: u32, load: u32, physical_total: u64, physical_free: u64, other: [u64; 5] }
    #[link(name = "kernel32")]
    extern "system" {
        fn GetSystemTimes(idle: *mut FileTime, kernel: *mut FileTime, user: *mut FileTime) -> i32;
        fn GlobalMemoryStatusEx(status: *mut MemoryStatus) -> i32;
    }
    fn cpu_sample() -> Option<(u64, u64)> {
        let (mut idle, mut kernel, mut user) = (FileTime::default(), FileTime::default(), FileTime::default());
        let ticks = |t: FileTime| (u64::from(t.high) << 32) | u64::from(t.low);
        if unsafe { GetSystemTimes(&mut idle, &mut kernel, &mut user) } == 0 { return None; }
        Some((ticks(idle), ticks(kernel) + ticks(user)))
    }
    let mut memory = MemoryStatus { length: std::mem::size_of::<MemoryStatus>() as u32, load: 0, physical_total: 0, physical_free: 0, other: [0; 5] };
    let ram = (unsafe { GlobalMemoryStatusEx(&mut memory) } != 0).then(|| {
        let gib = 1_073_741_824.0;
        format!("{:.1} / {:.1} GiB", memory.physical_total.saturating_sub(memory.physical_free) as f64 / gib, memory.physical_total as f64 / gib)
    });
    let before = cpu_sample();
    std::thread::sleep(Duration::from_millis(350));
    let cpu = before.zip(cpu_sample()).and_then(|((idle0, total0), (idle1, total1))| {
        let total = total1.checked_sub(total0)?;
        (total > 0).then(|| format!("{:.0}%", 100.0 * total.saturating_sub(idle1.saturating_sub(idle0)) as f64 / total as f64))
    });
    let mut gpu = None;
    let mut temp = None;
    if let Ok(output) = Command::new("nvidia-smi.exe")
        .args(["--query-gpu=utilization.gpu,temperature.gpu", "--format=csv,noheader,nounits"])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
    {
        if output.status.success() {
            let values = String::from_utf8_lossy(&output.stdout);
            if let Some((usage, temperature)) = values.lines().next().and_then(|line| line.split_once(',')) {
                gpu = usage.trim().parse::<u32>().ok().map(|value| format!("{value}%"));
                temp = temperature.trim().parse::<i32>().ok().map(|value| format!("{value} °C"));
            }
        }
    }
    serde_json::json!({"ram": ram, "cpu": cpu, "gpu": gpu, "temp": temp})
}

#[tauri::command]
async fn llama_chat_ready(state: State<'_, AppState>, local: bool) -> Result<bool, String> {
    let url = if local { "http://127.0.0.1:8080/health" } else { "http://100.126.122.104:8080/health" };
    Ok(state.health_client.get(url).send().await.is_ok_and(|response| response.status().is_success()))
}

#[tauri::command]
async fn ai_hardware_stats(local: bool) -> Result<serde_json::Value, String> {
    if local {
        #[cfg(windows)]
        return tokio::task::spawn_blocking(windows_hardware_stats).await.map_err(|err| err.to_string());
        #[cfg(not(windows))]
        return Ok(serde_json::json!({}));
    }
    let command = r#"python3 - <<'PY'
import glob, json, time
def cpu_sample():
    values = list(map(int, open('/proc/stat').readline().split()[1:9]))
    return sum(values), values[3] + values[4]
t0, i0 = cpu_sample()
time.sleep(.35)
t1, i1 = cpu_sample()
mem = {line.split(':')[0]: int(line.split()[1]) for line in open('/proc/meminfo') if line.startswith(('MemTotal:', 'MemAvailable:'))}
result = dict(cpu=f'{100 * (1 - (i1-i0)/(t1-t0)):.0f}%' if t1 > t0 else None,
              ram=f'{(mem["MemTotal"]-mem["MemAvailable"])/1048576:.1f} / {mem["MemTotal"]/1048576:.1f} GiB')
for path in glob.glob('/sys/class/hwmon/hwmon*'):
    try:
        if open(path + '/name').read().strip() == 'coretemp':
            result['temp'] = f'{int(open(path + "/temp1_input").read()) / 1000:.0f} °C'
            break
    except OSError:
        pass
print(json.dumps(result))
PY"#;
    let output = run_macbook_ssh(command.to_string()).await?;
    serde_json::from_str(&output).map_err(|err| err.to_string())
}

#[tauri::command]
async fn samsung_live_stats(state: State<'_, AppState>, base_url: Option<String>) -> Result<serde_json::Value, String> {
    let root = base_url
        .map(|u| format!("{}/", normalize_url(&u)))
        .unwrap_or_else(|| "http://100.94.14.87:8005/".to_string());
    let response = state.health_client.get(&root).send().await.map_err(|e| e.to_string())?;
    let html = response.error_for_status().map_err(|e| e.to_string())?.text().await.map_err(|e| e.to_string())?;
    let body = html.split("</style>").last().unwrap_or(&html);
    let mut text = String::new();
    let mut in_tag = false;
    for ch in body.chars() {
        match ch {
            '<' => { in_tag = true; text.push(' '); },
            '>' => in_tag = false,
            _ if !in_tag => text.push(ch),
            _ => {},
        }
    }
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let ram = text.split_once("RAM ").and_then(|(_, s)| s.split_once(" GB")).map(|(s, _)| format!("{s} GB"));
    let storage = text.split_once("STORAGE ").map(|(_, s)| s).unwrap_or("");
    let free = storage.split_once(" FREE").map(|(s, _)| s.to_string());
    let used = storage.split_once("USED ").and_then(|(_, s)| s.split_once(" (")).map(|(s, _)| s.to_string());
    let total = storage.split_once("CAP ").and_then(|(_, s)| s.split_once(" GB")).map(|(s, _)| format!("{s} GB"));
    if ram.is_none() && free.is_none() { return Err("Phone dashboard did not provide system statistics".into()); }
    Ok(serde_json::json!({"ram": ram, "free": free, "used": used, "total": total}))
}

fn infer_media_mime(url: &str) -> &'static str {
    let clean = url.split('?').next().unwrap_or(url).to_lowercase();
    if clean.ends_with(".mp4") || clean.ends_with(".m4v") {
        "video/mp4"
    } else if clean.ends_with(".webm") {
        "video/webm"
    } else if clean.ends_with(".mov") {
        "video/quicktime"
    } else if clean.ends_with(".mkv") {
        "video/x-matroska"
    } else if clean.ends_with(".avi") {
        "video/x-msvideo"
    } else if clean.ends_with(".mp3") {
        "audio/mpeg"
    } else if clean.ends_with(".wav") {
        "audio/wav"
    } else if clean.ends_with(".ogg") || clean.ends_with(".opus") {
        "audio/ogg"
    } else if clean.ends_with(".m4a") || clean.ends_with(".aac") {
        "audio/mp4"
    } else if clean.ends_with(".flac") {
        "audio/flac"
    } else if clean.ends_with(".jpg") || clean.ends_with(".jpeg") {
        "image/jpeg"
    } else if clean.ends_with(".png") {
        "image/png"
    } else if clean.ends_with(".webp") {
        "image/webp"
    } else if clean.ends_with(".gif") {
        "image/gif"
    } else if clean.ends_with(".bmp") {
        "image/bmp"
    } else if clean.ends_with(".pdf") {
        "application/pdf"
    } else {
        "application/octet-stream"
    }
}

#[tauri::command]
async fn check_storage_online(state: State<'_, AppState>, base_url: String) -> Result<bool, String> {
    let url = format!("{}/", normalize_url(&base_url));
    Ok(matches!(state.health_client.get(&url).send().await, Ok(r) if r.status().is_success() || r.status().as_u16() == 401))
}

#[tauri::command]
fn get_media_proxy_port(state: State<'_, AppState>) -> u16 {
    state.media_proxy_port.load(Ordering::Relaxed)
}

#[tauri::command]
fn reveal_in_explorer(path: String) -> Result<(), String> {
    #[cfg(windows)]
    {
        let p = Path::new(&path);
        if p.exists() {
            Command::new("explorer.exe")
                .args(["/select,", &path])
                .spawn()
                .map_err(|e| format!("Failed to open Explorer: {e}"))?;
        } else if let Some(parent) = p.parent() {
            Command::new("explorer.exe")
                .arg(parent)
                .spawn()
                .map_err(|e| format!("Failed to open Explorer: {e}"))?;
        }
    }
    Ok(())
}

fn query_param(target_path: &str, key: &str) -> Option<String> {
    let (_, query) = target_path.split_once('?')?;
    let prefix = format!("{key}=");
    for pair in query.split('&') {
        if let Some(val) = pair.strip_prefix(&prefix) {
            return Some(percent_decode_basic(&val.replace('+', "%20")));
        }
    }
    None
}

fn start_media_proxy(
    app: AppHandle,
    client: reqwest::Client,
    auth_map: Arc<RwLock<HashMap<String, (String, String)>>>,
    port_store: Arc<AtomicU16>,
) {
    let Ok(std_listener) = std::net::TcpListener::bind("127.0.0.1:0") else {
        return;
    };
    let _ = std_listener.set_nonblocking(true);
    if let Ok(addr) = std_listener.local_addr() {
        port_store.store(addr.port(), Ordering::Relaxed);
    }

    tauri::async_runtime::spawn(async move {
        let Ok(listener) = tokio::net::TcpListener::from_std(std_listener) else {
            return;
        };
        loop {
            let Ok((mut socket, _)) = listener.accept().await else {
                continue;
            };
            let app = app.clone();
            let client = client.clone();
            let auth_map = auth_map.clone();
            tokio::spawn(async move {
                let mut raw_buf = Vec::with_capacity(8192);
                let mut tmp = [0u8; 4096];
                let header_end;
                loop {
                    let Ok(n) = socket.read(&mut tmp).await else {
                        return;
                    };
                    if n == 0 {
                        return;
                    }
                    raw_buf.extend_from_slice(&tmp[..n]);
                    if let Some(pos) = raw_buf.windows(4).position(|w| w == b"\r\n\r\n") {
                        header_end = pos + 4;
                        break;
                    }
                    if raw_buf.len() > 65536 {
                        return;
                    }
                }

                let head_str = String::from_utf8_lossy(&raw_buf[..header_end]);
                let mut lines = head_str.lines();
                let first_line = lines.next().unwrap_or("");
                let mut parts = first_line.split_whitespace();
                let method = parts.next().unwrap_or("");
                let target_path = parts.next().unwrap_or("");

                if method.eq_ignore_ascii_case("OPTIONS") {
                    let _ = socket
                        .write_all(b"HTTP/1.1 204 No Content\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                        .await;
                    return;
                }

                let mut range_hdr: Option<String> = None;
                let mut content_length: usize = 0;
                for line in lines {
                    if let Some((k, v)) = line.split_once(':') {
                        if k.trim().eq_ignore_ascii_case("range") {
                            range_hdr = Some(v.trim().to_string());
                        } else if k.trim().eq_ignore_ascii_case("content-length") {
                            content_length = v.trim().parse::<usize>().unwrap_or(0);
                        }
                    }
                }

                if method.eq_ignore_ascii_case("POST") && target_path.starts_with("/upload") {
                    let Some(base_url) = query_param(target_path, "base_url") else {
                        let _ = socket
                            .write_all(b"HTTP/1.1 400 Bad Request\r\nAccess-Control-Allow-Origin: *\r\nContent-Length: 0\r\n\r\n")
                            .await;
                        return;
                    };
                    let remote_dir = query_param(target_path, "remote_dir").unwrap_or_default();
                    let file_name = query_param(target_path, "file_name").unwrap_or_else(|| "upload.bin".to_string());

                    let mut body_bytes = Vec::with_capacity(content_length);
                    body_bytes.extend_from_slice(&raw_buf[header_end..]);
                    while body_bytes.len() < content_length {
                        let mut chunk = vec![0u8; 65536];
                        match socket.read(&mut chunk).await {
                            Ok(0) | Err(_) => break,
                            Ok(n) => {
                                let needed = content_length - body_bytes.len();
                                body_bytes.extend_from_slice(&chunk[..n.min(needed)]);
                            }
                        }
                    }

                    let origin = extract_origin(&normalize_url(&base_url));
                    let creds = auth_map.read().await.get(&origin).cloned();
                    let (u, p) = match creds {
                        Some((u, p)) => (Some(u), Some(p)),
                        None => (None, None),
                    };

                    let res = upload_bytes_to_remote(
                        &app,
                        &client,
                        &base_url,
                        &remote_dir,
                        &file_name,
                        body_bytes,
                        u.as_deref(),
                        p.as_deref(),
                    )
                    .await;

                    let (status_line, json_body) = match res {
                        Ok(up) => (
                            "HTTP/1.1 200 OK",
                            serde_json::to_string(&up).unwrap_or_else(|_| "{}".to_string()),
                        ),
                        Err(err) => (
                            if err == "AUTH_REQUIRED" {
                                "HTTP/1.1 401 Unauthorized"
                            } else {
                                "HTTP/1.1 502 Bad Gateway"
                            },
                            serde_json::json!({ "error": err }).to_string(),
                        ),
                    };
                    let resp_str = format!(
                        "{status_line}\r\nContent-Type: application/json\r\nAccess-Control-Allow-Origin: *\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        json_body.len(),
                        json_body
                    );
                    let _ = socket.write_all(resp_str.as_bytes()).await;
                    return;
                }

                let Some(decoded_url) = query_param(target_path, "url") else {
                    let _ = socket
                        .write_all(b"HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\n\r\n")
                        .await;
                    return;
                };

                let origin = extract_origin(&decoded_url);
                let creds = auth_map.read().await.get(&origin).cloned();
                let mut req_builder = client.get(&decoded_url);
                if let Some((u, p)) = creds {
                    if !u.is_empty() || !p.is_empty() {
                        req_builder = req_builder.basic_auth(u, Some(p));
                    }
                }
                if let Some(r) = range_hdr {
                    req_builder = req_builder.header(reqwest::header::RANGE, r);
                }

                let Ok(mut resp) = req_builder.send().await else {
                    let _ = socket
                        .write_all(b"HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n")
                        .await;
                    return;
                };

                let status_code = resp.status().as_u16();
                let reason = resp.status().canonical_reason().unwrap_or("OK");
                let raw_ctype = resp
                    .headers()
                    .get(reqwest::header::CONTENT_TYPE)
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("application/octet-stream")
                    .to_string();
                let ctype = if raw_ctype.starts_with("application/octet-stream") {
                    infer_media_mime(&decoded_url).to_string()
                } else {
                    raw_ctype
                };
                let clen = resp
                    .headers()
                    .get(reqwest::header::CONTENT_LENGTH)
                    .and_then(|v| v.to_str().ok())
                    .map(str::to_string);
                let crange = resp
                    .headers()
                    .get(reqwest::header::CONTENT_RANGE)
                    .and_then(|v| v.to_str().ok())
                    .map(str::to_string);
                let accept_ranges = resp
                    .headers()
                    .get(reqwest::header::ACCEPT_RANGES)
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("bytes")
                    .to_string();

                let mut head = format!(
                    "HTTP/1.1 {status_code} {reason}\r\nContent-Type: {ctype}\r\nAccept-Ranges: {accept_ranges}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n"
                );
                if let Some(len) = clen {
                    head.push_str(&format!("Content-Length: {len}\r\n"));
                }
                if let Some(rng) = crange {
                    head.push_str(&format!("Content-Range: {rng}\r\n"));
                }
                head.push_str("\r\n");

                if socket.write_all(head.as_bytes()).await.is_err() {
                    return;
                }
                while let Ok(Some(chunk)) = resp.chunk().await {
                    if socket.write_all(&chunk).await.is_err() {
                        break;
                    }
                }
            });
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let health_client = reqwest::Client::builder()
        .connect_timeout(Duration::from_millis(HEALTH_TIMEOUT_MS))
        .timeout(Duration::from_millis(HEALTH_TIMEOUT_MS + 500))
        .build()
        .expect("Failed to build health HTTP client");

    let file_client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(FILE_CONNECT_TIMEOUT_SECS))
        .read_timeout(Duration::from_secs(FILE_READ_TIMEOUT_SECS))
        .build()
        .expect("Failed to build file HTTP client");

    let chat_client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(CHAT_TIMEOUT_SECS))
        .build()
        .expect("Failed to build chat HTTP client");

    let auth_map = Arc::new(RwLock::new(HashMap::new()));
    let media_proxy_port = Arc::new(AtomicU16::new(0));
    let proxy_client = file_client.clone();
    let proxy_auth = auth_map.clone();
    let proxy_port = media_proxy_port.clone();

    tauri::Builder::default()
        .setup(move |app| {
            start_media_proxy(app.handle().clone(), proxy_client, proxy_auth, proxy_port);
            let pair_code = ensure_gateway_pairing_code();
            win_share::start_windows_storage_server(app.handle().clone(), pair_code);
            Ok(())
        })
        .manage(AppState {
            health_client,
            file_client,
            chat_client,
            auth_map,
            media_proxy_port,
        })
        .invoke_handler(tauri::generate_handler![
            get_media_proxy_port,
            check_storage_online,
            get_storage_overview,
            get_gateway_info,
            get_qr_pairing_info,
            reveal_in_explorer,
            ai_hardware_stats,
            llama_chat_ready,
            samsung_live_stats,
            load_nodes,
            save_nodes,
            check_mesh_health,
            start_msi_server,
            stop_msi_server,
            msi_server_state,
            list_remote_files,
            fetch_remote_storage,
            download_remote_file,
            upload_remote_file,
            create_remote_folder,
            rename_remote_item,
            delete_remote_file,
            wake_samsung_storage,
            control_ai_profile,
            detect_and_update_port,
            macbook_stats,
            macbook_vault,
            macbook_models,
            macbook_start_ai,
            macbook_stop,
            macbook_mode,
            send_chat_completion
        ])
        .run(tauri::generate_context!())
        .expect("error while running AI Mesh Controller");
}
