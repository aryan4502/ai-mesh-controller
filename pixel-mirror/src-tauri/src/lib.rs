use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State};
mod native;

struct MirrorState {
    adb: PathBuf,
    scrcpy: PathBuf,
    process: Mutex<Option<Child>>,
    serial: Mutex<Option<String>>,
    settings_file: PathBuf,
}

#[derive(Clone, Serialize)]
struct Device {
    serial: String,
    state: String,
    details: String,
}

#[derive(Clone, Serialize)]
struct Snapshot {
    devices: Vec<Device>,
    mirroring: bool,
    active_serial: Option<String>,
    adb_path: String,
    scrcpy_path: String,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(default)]
struct MirrorSettings {
    last_address: String,
    last_serial: String,
    max_fps: u16,
    max_size: u16,
    bit_rate_mbps: u8,
    turn_screen_off: bool,
    stay_awake: bool,
    audio: bool,
}

impl Default for MirrorSettings {
    fn default() -> Self {
        Self {
            last_address: String::new(), last_serial: String::new(),
            max_fps: 60, max_size: 1920, bit_rate_mbps: 8,
            turn_screen_off: false, stay_awake: false, audio: true,
        }
    }
}

fn check_endpoint(input: &str) -> Result<String, String> {
    let trimmed = input.trim();
    let (host, port) = trimmed.rsplit_once(':').ok_or("Enter an address and port, such as 192.168.1.8:37123.")?;
    if host.is_empty() || host.len() > 253 || !host.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-')) {
        return Err("Enter a valid device IP address or hostname.".into());
    }
    let port: u16 = port.parse().map_err(|_| "Enter a valid port from Wireless debugging.")?;
    if port == 0 { return Err("Port must be above zero.".into()); }
    Ok(format!("{host}:{port}"))
}

fn validate_serial(serial: &str) -> Result<(), String> {
    if serial.is_empty() || serial.len() > 180 || !serial.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | ':' | '_' | '-')) {
        Err("Choose an authorized device from the list.".into())
    } else { Ok(()) }
}

fn command_result(mut command: Command) -> Result<String, String> {
    let output = command.output().map_err(|e| e.to_string())?;
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if output.status.success() { Ok(if stdout.is_empty() { stderr } else { stdout }) }
    else { Err(if stderr.is_empty() { stdout } else { stderr }) }
}

fn adb_command(adb: &Path, args: &[&str]) -> Result<String, String> {
    let mut command = Command::new(adb);
    command.args(args).stdin(Stdio::null());
    #[cfg(windows)]
    { use std::os::windows::process::CommandExt; command.creation_flags(0x08000000); }
    command_result(command)
}

fn devices(adb: &Path) -> Result<Vec<Device>, String> {
    let output = adb_command(adb, &["devices", "-l"])?;
    Ok(output.lines().skip(1).filter_map(|line| {
        let mut words = line.split_whitespace();
        let serial = words.next()?.to_string();
        let state = words.next()?.to_string();
        if !["device", "unauthorized", "offline", "recovery"].contains(&state.as_str()) { return None; }
        Some(Device { serial, state, details: words.collect::<Vec<_>>().join(" ") })
    }).collect())
}

fn authorized(adb: &Path, serial: &str) -> Result<(), String> {
    validate_serial(serial)?;
    if devices(adb)?.iter().any(|item| item.serial == serial && item.state == "device") { Ok(()) }
    else { Err("Pixel is not authorized in ADB. Approve the debugging prompt on the phone.".into()) }
}

#[tauri::command]
fn snapshot(state: State<'_, MirrorState>) -> Result<Snapshot, String> {
    let mirroring = {
        let mut guard = state.process.lock().map_err(|e| e.to_string())?;
        if guard.as_mut().is_some_and(|child| child.try_wait().ok().flatten().is_some()) { *guard = None; }
        guard.is_some()
    };
    Ok(Snapshot {
        devices: devices(&state.adb)?, mirroring,
        active_serial: state.serial.lock().map_err(|e| e.to_string())?.clone(),
        adb_path: state.adb.display().to_string(),
        scrcpy_path: state.scrcpy.display().to_string(),
    })
}

#[tauri::command]
async fn pair_device(state: State<'_, MirrorState>, address: String, code: String) -> Result<String, String> {
    let address = check_endpoint(&address)?;
    if code.len() != 6 || !code.chars().all(|c| c.is_ascii_digit()) { return Err("Enter the six-digit pairing code shown on the Pixel.".into()); }
    let adb = state.adb.clone();
    tokio::task::spawn_blocking(move || adb_command(&adb, &["pair", &address, &code]))
        .await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn connect_device(state: State<'_, MirrorState>, address: String) -> Result<String, String> {
    let address = check_endpoint(&address)?;
    let adb = state.adb.clone();
    tokio::task::spawn_blocking(move || adb_command(&adb, &["connect", &address]))
        .await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn start_mirror(app: AppHandle, state: State<'_, MirrorState>, serial: String, settings: MirrorSettings) -> Result<String, String> {
    authorized(&state.adb, &serial)?;
    if ![30, 60, 90, 120].contains(&settings.max_fps) || !(720..=2424).contains(&settings.max_size) || !(2..=20).contains(&settings.bit_rate_mbps) {
        return Err("Choose supported streaming settings.".into());
    }
    let mut guard = state.process.lock().map_err(|e| e.to_string())?;
    if guard.as_mut().is_some_and(|child| child.try_wait().ok().flatten().is_none()) {
        return Err("A mirror session is already running. Stop it before starting another.".into());
    }
    let mut command = Command::new(&state.scrcpy);
    command.current_dir(state.scrcpy.parent().ok_or("scrcpy location is invalid.")?)
        .env("ADB", &state.adb)
        .args(["--serial", &serial, "--window-title", "Pixel Mirror Screen", "--window-borderless", "--hwdec=auto"])
        .arg(format!("--max-fps={}", settings.max_fps))
        .arg(format!("--max-size={}", settings.max_size))
        .arg(format!("--video-bit-rate={}M", settings.bit_rate_mbps))
        .args(["--window-width=358", "--window-height=802"])
        .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    if settings.turn_screen_off { command.arg("--turn-screen-off"); }
    if settings.stay_awake { command.arg("--stay-awake"); }
    if !settings.audio { command.arg("--no-audio"); }
    #[cfg(windows)]
    { use std::os::windows::process::CommandExt; command.creation_flags(0x08000000); }
    let child = command.spawn().map_err(|e| format!("Could not start scrcpy: {e}"))?;
    *guard = Some(child);
    *state.serial.lock().map_err(|e| e.to_string())? = Some(serial.clone());
    if let Some(phone) = app.get_webview_window("phone") { let _ = phone.show(); let _ = phone.set_focus(); }
    Ok(format!("Mirroring {serial} through the physical phone."))
}

#[tauri::command]
fn stop_mirror(app: AppHandle, state: State<'_, MirrorState>) -> Result<(), String> {
    if let Some(mut child) = state.process.lock().map_err(|e| e.to_string())?.take() {
        child.kill().map_err(|e| e.to_string())?;
        let _ = child.wait();
    }
    if let Some(phone) = app.get_webview_window("phone") { let _ = phone.hide(); }
    Ok(())
}

#[tauri::command]
async fn device_key(state: State<'_, MirrorState>, serial: String, key: String) -> Result<(), String> {
    const KEYS: &[(&str, &str)] = &[
        ("back", "KEYCODE_BACK"), ("home", "KEYCODE_HOME"), ("recent", "KEYCODE_APP_SWITCH"),
        ("volume-up", "KEYCODE_VOLUME_UP"), ("volume-down", "KEYCODE_VOLUME_DOWN"),
        ("power", "KEYCODE_POWER"),
    ];
    let code = KEYS.iter().find(|(name, _)| *name == key).map(|(_, value)| *value)
        .ok_or("Unknown phone control.")?.to_string();
    let adb = state.adb.clone();
    tokio::task::spawn_blocking(move || {
        authorized(&adb, &serial)?;
        adb_command(&adb, &["-s", &serial, "shell", "input", "keyevent", &code]).map(|_| ())
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn install_apk(state: State<'_, MirrorState>, serial: String, path: String) -> Result<String, String> {
    let apk = PathBuf::from(path);
    if !apk.is_file() || apk.extension().and_then(|x| x.to_str()).is_none_or(|x| !x.eq_ignore_ascii_case("apk")) {
        return Err("Choose an existing .apk file.".into());
    }
    let adb = state.adb.clone();
    let file = apk.to_string_lossy().into_owned();
    tokio::task::spawn_blocking(move || {
        authorized(&adb, &serial)?;
        adb_command(&adb, &["-s", &serial, "install", "-r", &file])
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn launch_package(state: State<'_, MirrorState>, serial: String, package: String) -> Result<String, String> {
    if package.is_empty() || package.len() > 180 || !package.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_')) {
        return Err("Enter a valid Android package name.".into());
    }
    let adb = state.adb.clone();
    tokio::task::spawn_blocking(move || {
        authorized(&adb, &serial)?;
        adb_command(&adb, &["-s", &serial, "shell", "monkey", "-p", &package, "1"])
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn reverse_port(state: State<'_, MirrorState>, serial: String, port: u16) -> Result<String, String> {
    if port == 0 { return Err("Enter a valid local development port.".into()); }
    let adb = state.adb.clone();
    tokio::task::spawn_blocking(move || {
        authorized(&adb, &serial)?;
        let mapping = format!("tcp:{port}");
        adb_command(&adb, &["-s", &serial, "reverse", &mapping, &mapping])
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn load_settings(state: State<'_, MirrorState>) -> Result<MirrorSettings, String> {
    if !state.settings_file.exists() { return Ok(MirrorSettings::default()); }
    serde_json::from_slice(&fs::read(&state.settings_file).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn save_settings(state: State<'_, MirrorState>, settings: MirrorSettings) -> Result<(), String> {
    if let Some(parent) = state.settings_file.parent() { fs::create_dir_all(parent).map_err(|e| e.to_string())?; }
    fs::write(&state.settings_file, serde_json::to_vec_pretty(&settings).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn show_phone(app: AppHandle) -> Result<(), String> {
    app.get_webview_window("phone").ok_or("Phone window is unavailable.")?
        .show().map_err(|e| e.to_string())
}

#[tauri::command]
fn show_control(app: AppHandle) -> Result<(), String> {
    let window = app.get_webview_window("control").ok_or("Control window is unavailable.")?;
    window.show().map_err(|e| e.to_string())?;
    window.set_focus().map_err(|e| e.to_string())
}

pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let resource = app.path().resource_dir().map_err(|e| e.to_string())?;
            let bundled = resource.join("scrcpy");
            let portable = std::env::current_exe().map_err(|e| e.to_string())?
                .parent().ok_or("Executable directory is unavailable.")?.join("scrcpy");
            let source = Path::new(env!("CARGO_MANIFEST_DIR")).join("../vendor/scrcpy");
            let base = if bundled.join("scrcpy.exe").is_file() { bundled }
                else if portable.join("scrcpy.exe").is_file() { portable } else { source };
            let config = app.path().app_config_dir().map_err(|e| e.to_string())?;
            app.manage(MirrorState {
                adb: base.join("adb.exe"), scrcpy: base.join("scrcpy.exe"),
                process: Mutex::new(None), serial: Mutex::new(None),
                settings_file: config.join("settings.json"),
            });
            #[cfg(windows)]
            native::start_alignment(app.handle().clone(), {
                let handle = app.handle().clone();
                move || {
                    let state = handle.state::<MirrorState>();
                    let mut process = state.process.lock().ok()?;
                    let child = process.as_mut()?;
                    if child.try_wait().ok().flatten().is_some() { None } else { Some(child.id()) }
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            snapshot, pair_device, connect_device, start_mirror, stop_mirror, device_key,
            install_apk, launch_package, reverse_port, load_settings, save_settings,
            show_phone, show_control,
        ])
        .run(tauri::generate_context!())
        .expect("Pixel Mirror failed to start");
}
