use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::net::IpAddr;
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;
use tauri::{AppHandle, Manager};
use tokio::fs::File;
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

use crate::{infer_media_mime, percent_decode_basic, query_param, StorageInfo};

#[derive(Clone)]
struct WinShareState {
    app: AppHandle,
    roots: Arc<BTreeMap<String, PathBuf>>,
    pair_code: Arc<String>,
    session_token: Arc<String>,
}

#[derive(Serialize)]
struct FileItem {
    name: String,
    folder: bool,
    size: Option<u64>,
}

#[derive(Deserialize)]
struct PairBody {
    code: String,
}

#[derive(Deserialize)]
struct RenameBody {
    old_path: String,
    new_path: String,
}

fn is_allowed_peer(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let o = v4.octets();
            v4.is_loopback()
                || (o[0] == 100 && (64..=127).contains(&o[1]))
                || (o[0] == 192 && o[1] == 168)
                || o[0] == 10
        }
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                is_allowed_peer(IpAddr::V4(v4))
            } else {
                v6.is_loopback()
            }
        }
    }
}

pub fn resolve_windows_roots(app: &AppHandle) -> BTreeMap<String, PathBuf> {
    let mut map = BTreeMap::new();
    let candidates: [(&str, Option<PathBuf>); 6] = [
        ("Desktop", app.path().desktop_dir().ok()),
        ("Documents", app.path().document_dir().ok()),
        ("Downloads", app.path().download_dir().ok()),
        ("Pictures", app.path().picture_dir().ok()),
        ("Videos", app.path().video_dir().ok()),
        ("Music", app.path().audio_dir().ok()),
    ];
    for (label, opt) in candidates {
        if let Some(p) = opt {
            if p.is_dir() {
                if let Ok(canon) = fs::canonicalize(&p) {
                    map.insert(label.to_string(), canon);
                } else {
                    map.insert(label.to_string(), p);
                }
            }
        }
    }
    if let Ok(home) = app.path().home_dir() {
        let share = home.join("MeshShare");
        let _ = fs::create_dir_all(&share);
        if share.is_dir() {
            let canon = fs::canonicalize(&share).unwrap_or(share);
            map.insert("MeshShare".to_string(), canon);
        }
    }
    map
}

#[cfg(windows)]
fn disk_info_for_path(path: &Path) -> Option<StorageInfo> {
    #[link(name = "kernel32")]
    extern "system" {
        fn GetDiskFreeSpaceExW(
            directory_name: *const u16,
            free_bytes_available_to_caller: *mut u64,
            total_number_of_bytes: *mut u64,
            total_number_of_free_bytes: *mut u64,
        ) -> i32;
    }
    let dir = if path.is_dir() {
        path
    } else {
        path.parent().unwrap_or(path)
    };
    let s = dir.to_string_lossy();
    let clean = s.strip_prefix("\\\\?\\").unwrap_or(&s);
    let wide: Vec<u16> = clean.encode_utf16().chain(std::iter::once(0)).collect();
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
fn disk_info_for_path(_path: &Path) -> Option<StorageInfo> {
    None
}

fn sanitize_relative_parts(rel: &str) -> Result<Vec<String>, &'static str> {
    let mut parts = Vec::new();
    for seg in rel.trim_matches('/').split('/') {
        if seg.is_empty() {
            continue;
        }
        if seg == "." || seg == ".." || seg.contains('\\') || seg.contains('\0') {
            return Err("Invalid path segment");
        }
        let p = Path::new(seg);
        if p.components().any(|c| !matches!(c, Component::Normal(_))) {
            return Err("Invalid path component");
        }
        parts.push(seg.to_string());
    }
    Ok(parts)
}

fn resolve_target_path(
    roots: &BTreeMap<String, PathBuf>,
    rel: &str,
    allow_new: bool,
) -> Result<PathBuf, (u16, &'static str)> {
    let mut parts = sanitize_relative_parts(rel).map_err(|m| (400, m))?;
    if parts.is_empty() {
        return Err((400, "Choose a folder"));
    }
    let root_name = parts.remove(0);
    let root_dir = roots.get(&root_name).ok_or((404, "Shared folder not found"))?;
    if allow_new && parts.is_empty() {
        return Err((400, "Open a shared folder before creating or uploading"));
    }
    let mut cur = root_dir.clone();
    for (idx, seg) in parts.iter().enumerate() {
        cur = cur.join(seg);
        if cur.exists() {
            let meta = fs::symlink_metadata(&cur).map_err(|_| (404, "Item not found"))?;
            if meta.file_type().is_symlink() {
                return Err((403, "Symlinks are outside the share"));
            }
            let canon = fs::canonicalize(&cur).map_err(|_| (404, "Item not found"))?;
            if !canon.starts_with(root_dir) {
                return Err((403, "Outside shared folder"));
            }
            cur = canon;
        } else if allow_new && idx == parts.len() - 1 {
            return Ok(cur);
        } else {
            return Err((404, "Item not found"));
        }
    }
    Ok(cur)
}

async fn write_json(socket: &mut TcpStream, status: u16, reason: &str, extra_hdr: &str, val: serde_json::Value) {
    let body = val.to_string();
    let head = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\n{extra_hdr}Connection: close\r\n\r\n",
        body.len()
    );
    let _ = socket.write_all(head.as_bytes()).await;
    let _ = socket.write_all(body.as_bytes()).await;
}

async fn write_err(socket: &mut TcpStream, status: u16, msg: &str) {
    let reason = match status {
        400 => "Bad Request",
        401 => "Unauthorized",
        403 => "Forbidden",
        404 => "Not Found",
        409 => "Conflict",
        _ => "Internal Server Error",
    };
    write_json(socket, status, reason, "", serde_json::json!({ "error": msg })).await;
}

fn is_authorized(headers: &[(String, String)], state: &WinShareState) -> bool {
    for (k, v) in headers {
        if k.eq_ignore_ascii_case("x-mesh-pair") && v.trim().eq_ignore_ascii_case(&state.pair_code) {
            return true;
        }
        if k.eq_ignore_ascii_case("cookie") {
            for part in v.split(';') {
                if let Some(tok) = part.trim().strip_prefix("mesh=") {
                    if tok == state.session_token.as_str() {
                        return true;
                    }
                }
            }
        }
    }
    false
}

fn parse_range(range_hdr: Option<&str>, size: u64) -> Option<(u64, u64)> {
    if size == 0 {
        return None;
    }
    let hdr = range_hdr?.trim();
    let spec = hdr.strip_prefix("bytes=")?;
    let (s, e) = spec.split_once('-')?;
    let start = if s.is_empty() {
        let suffix = e.parse::<u64>().ok()?;
        size.saturating_sub(suffix)
    } else {
        s.parse::<u64>().ok()?
    };
    let end = if s.is_empty() || e.is_empty() {
        size - 1
    } else {
        e.parse::<u64>().ok()?.min(size - 1)
    };
    if start <= end && end < size {
        Some((start, end))
    } else {
        None
    }
}

async fn handle_conn(mut socket: TcpStream, peer_ip: IpAddr, state: WinShareState) {
    if !is_allowed_peer(peer_ip) {
        write_err(&mut socket, 403, "Only Tailscale or local connections are allowed.").await;
        return;
    }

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
    let first = lines.next().unwrap_or("");
    let mut parts = first.split_whitespace();
    let method = parts.next().unwrap_or("");
    let target = parts.next().unwrap_or("/");
    let path_only = target.split('?').next().unwrap_or(target);

    if method.eq_ignore_ascii_case("OPTIONS") {
        let _ = socket
            .write_all(b"HTTP/1.1 204 No Content\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type, X-Mesh-Client, X-Mesh-Pair\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
            .await;
        return;
    }

    let mut headers = Vec::new();
    let mut content_length: u64 = 0;
    let mut range_hdr: Option<String> = None;
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            let key = k.trim().to_string();
            let val = v.trim().to_string();
            if key.eq_ignore_ascii_case("content-length") {
                content_length = val.parse::<u64>().unwrap_or(0);
            } else if key.eq_ignore_ascii_case("range") {
                range_hdr = Some(val.clone());
            }
            headers.push((key, val));
        }
    }

    if method == "GET" && path_only == "/health" {
        write_json(&mut socket, 200, "OK", "", serde_json::json!({ "ok": true, "service": "msi-storage" })).await;
        return;
    }

    if method == "POST" && path_only == "/api/pair" {
        let mut body_bytes = raw_buf[header_end..].to_vec();
        while (body_bytes.len() as u64) < content_length && body_bytes.len() < 16384 {
            let mut chunk = [0u8; 4096];
            match socket.read(&mut chunk).await {
                Ok(0) | Err(_) => break,
                Ok(n) => body_bytes.extend_from_slice(&chunk[..n]),
            }
        }
        let Ok(parsed) = serde_json::from_slice::<PairBody>(&body_bytes) else {
            write_err(&mut socket, 400, "Invalid pairing request.").await;
            return;
        };
        if !parsed.code.trim().eq_ignore_ascii_case(&state.pair_code) {
            write_err(&mut socket, 401, "Incorrect pairing code.").await;
            return;
        }
        let cookie = format!(
            "Set-Cookie: mesh={}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000\r\n",
            state.session_token
        );
        let cfg = crate::load_nodes_inner(&state.app).unwrap_or_else(|_| crate::default_mesh_config());
        let mac_t = cfg.storage_targets.iter().find(|t| t.id == "macbook-vault");
        let sam_t = cfg.storage_targets.iter().find(|t| t.id == "samsung-storage");
        let host_of = |url: &str, fb: &str| {
            reqwest::Url::parse(url)
                .ok()
                .and_then(|u| u.host_str().map(str::to_string))
                .unwrap_or_else(|| fb.to_string())
        };
        let mac_ip = mac_t.map(|t| host_of(&t.base_url, "100.126.122.104")).unwrap_or_else(|| "100.126.122.104".to_string());
        let mac_user = mac_t.and_then(|t| t.username.clone()).unwrap_or_default();
        let mac_pass = mac_t.and_then(|t| t.password.clone()).unwrap_or_default();
        let samsung_ip = sam_t.map(|t| host_of(&t.base_url, "100.94.14.87")).unwrap_or_else(|| "100.94.14.87".to_string());
        write_json(
            &mut socket,
            200,
            "OK",
            &cookie,
            serde_json::json!({
                "ok": true,
                "mac_ip": mac_ip,
                "mac_user": mac_user,
                "mac_pass": mac_pass,
                "samsung_ip": samsung_ip,
            }),
        )
        .await;
        return;
    }

    if !is_authorized(&headers, &state) {
        write_err(&mut socket, 401, "Pair with Windows first.").await;
        return;
    }

    if method == "GET" && path_only == "/api/session" {
        write_json(&mut socket, 200, "OK", "", serde_json::json!({ "ok": true })).await;
        return;
    }

    let rel = query_param(target, "path").unwrap_or_default();

    if method == "GET" && path_only == "/api/files" {
        if rel.trim_matches('/').is_empty() {
            let entries: Vec<FileItem> = state
                .roots
                .keys()
                .map(|name| FileItem {
                    name: name.clone(),
                    folder: true,
                    size: None,
                })
                .collect();
            let disk = state.roots.values().next().and_then(|p| disk_info_for_path(p));
            write_json(
                &mut socket,
                200,
                "OK",
                "",
                serde_json::json!({
                    "virtual": true,
                    "entries": entries,
                    "free": disk.as_ref().map(|d| d.free_bytes),
                    "total": disk.as_ref().map(|d| d.total_bytes),
                }),
            )
            .await;
            return;
        }

        let dir = match resolve_target_path(&state.roots, &rel, false) {
            Ok(p) => p,
            Err((code, msg)) => {
                write_err(&mut socket, code, msg).await;
                return;
            }
        };
        let Ok(read_dir) = fs::read_dir(&dir) else {
            write_err(&mut socket, 400, "Choose a folder.").await;
            return;
        };
        let mut entries = Vec::new();
        for entry in read_dir.flatten() {
            let Ok(meta) = entry.metadata() else { continue; };
            if meta.file_type().is_symlink() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with('.') && name == ".trash" {
                continue;
            }
            entries.push(FileItem {
                name,
                folder: meta.is_dir(),
                size: if meta.is_file() { Some(meta.len()) } else { None },
            });
        }
        entries.sort_by(|a, b| {
            b.folder
                .cmp(&a.folder)
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });
        let disk = disk_info_for_path(&dir);
        write_json(
            &mut socket,
            200,
            "OK",
            "",
            serde_json::json!({
                "entries": entries,
                "free": disk.as_ref().map(|d| d.free_bytes),
                "total": disk.as_ref().map(|d| d.total_bytes),
            }),
        )
        .await;
        return;
    }

    if method == "GET" && (path_only == "/api/download" || path_only == "/api/preview") {
        let is_preview = path_only == "/api/preview";
        let file_path = match resolve_target_path(&state.roots, &rel, false) {
            Ok(p) => p,
            Err((code, msg)) => {
                write_err(&mut socket, code, msg).await;
                return;
            }
        };
        let Ok(meta) = fs::metadata(&file_path) else {
            write_err(&mut socket, 404, "File not found.").await;
            return;
        };
        if !meta.is_file() {
            write_err(&mut socket, 400, "Choose a file.").await;
            return;
        }
        let total = meta.len();
        let Ok(mut file) = File::open(&file_path).await else {
            write_err(&mut socket, 404, "Could not open file.").await;
            return;
        };
        let mime = if is_preview {
            infer_media_mime(&file_path.to_string_lossy())
        } else {
            "application/octet-stream"
        };
        let fname = file_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("file")
            .replace('"', "_");
        let disp = if is_preview {
            format!("inline; filename=\"{fname}\"")
        } else {
            format!("attachment; filename=\"{fname}\"")
        };

        let (status_line, start, mut remaining, range_line) =
            if is_preview && range_hdr.is_some() {
                if let Some((s, e)) = parse_range(range_hdr.as_deref(), total) {
                    (
                        "HTTP/1.1 206 Partial Content",
                        s,
                        e - s + 1,
                        format!("Content-Range: bytes {s}-{e}/{total}\r\n"),
                    )
                } else {
                    ("HTTP/1.1 200 OK", 0, total, String::new())
                }
            } else {
                ("HTTP/1.1 200 OK", 0, total, String::new())
            };

        if start > 0 && file.seek(std::io::SeekFrom::Start(start)).await.is_err() {
            write_err(&mut socket, 500, "Seek failed.").await;
            return;
        }

        let head = format!(
            "{status_line}\r\nContent-Type: {mime}\r\nAccept-Ranges: bytes\r\nContent-Length: {remaining}\r\nContent-Disposition: {disp}\r\n{range_line}Connection: close\r\n\r\n"
        );
        if socket.write_all(head.as_bytes()).await.is_err() {
            return;
        }

        let mut buf = vec![0u8; 65536];
        while remaining > 0 {
            let to_read = (remaining as usize).min(buf.len());
            match file.read(&mut buf[..to_read]).await {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    if socket.write_all(&buf[..n]).await.is_err() {
                        break;
                    }
                    remaining -= n as u64;
                }
            }
        }
        return;
    }

    if method == "POST" && path_only == "/api/folder" {
        let dir_path = match resolve_target_path(&state.roots, &rel, true) {
            Ok(p) => p,
            Err((code, msg)) => {
                write_err(&mut socket, code, msg).await;
                return;
            }
        };
        if dir_path.exists() {
            write_err(&mut socket, 409, "Folder already exists.").await;
            return;
        }
        if fs::create_dir(&dir_path).is_err() {
            write_err(&mut socket, 500, "Could not create folder.").await;
            return;
        }
        write_json(&mut socket, 201, "Created", "", serde_json::json!({ "ok": true })).await;
        return;
    }

    if method == "POST" && path_only == "/api/upload" {
        let mut dest_path = match resolve_target_path(&state.roots, &rel, true) {
            Ok(p) => p,
            Err((code, msg)) => {
                write_err(&mut socket, code, msg).await;
                return;
            }
        };
        if dest_path.exists() {
            let stem = dest_path
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("upload")
                .to_string();
            let ext = dest_path
                .extension()
                .and_then(|e| e.to_str())
                .map(str::to_string);
            let parent = dest_path.parent().unwrap_or(Path::new(".")).to_path_buf();
            for idx in 1..1000 {
                let cand = match &ext {
                    Some(e) => parent.join(format!("{stem} ({idx}).{e}")),
                    None => parent.join(format!("{stem} ({idx})")),
                };
                if !cand.exists() {
                    dest_path = cand;
                    break;
                }
            }
        }

        let Ok(mut out) = File::create(&dest_path).await else {
            write_err(&mut socket, 500, "Could not create upload file.").await;
            return;
        };
        let initial = &raw_buf[header_end..];
        let mut written: u64 = 0;
        if !initial.is_empty() {
            let take = (initial.len() as u64).min(content_length) as usize;
            if out.write_all(&initial[..take]).await.is_err() {
                let _ = fs::remove_file(&dest_path);
                write_err(&mut socket, 500, "Upload write failed.").await;
                return;
            }
            written += take as u64;
        }
        let mut buf = vec![0u8; 65536];
        while written < content_length {
            let need = ((content_length - written) as usize).min(buf.len());
            match socket.read(&mut buf[..need]).await {
                Ok(0) => break,
                Err(_) => {
                    let _ = fs::remove_file(&dest_path);
                    write_err(&mut socket, 500, "Upload interrupted.").await;
                    return;
                }
                Ok(n) => {
                    if out.write_all(&buf[..n]).await.is_err() {
                        let _ = fs::remove_file(&dest_path);
                        write_err(&mut socket, 500, "Upload write failed.").await;
                        return;
                    }
                    written += n as u64;
                }
            }
        }
        let _ = out.flush().await;
        write_json(&mut socket, 201, "Created", "", serde_json::json!({ "ok": true, "bytes": written })).await;
        return;
    }

    if method == "POST" && (path_only == "/api/rename" || path_only == "/api/trash") {
        let mut body_bytes = raw_buf[header_end..].to_vec();
        while (body_bytes.len() as u64) < content_length && body_bytes.len() < 16384 {
            let mut chunk = [0u8; 4096];
            match socket.read(&mut chunk).await {
                Ok(0) | Err(_) => break,
                Ok(n) => body_bytes.extend_from_slice(&chunk[..n]),
            }
        }
        if path_only == "/api/rename" {
            let Ok(rb) = serde_json::from_slice::<RenameBody>(&body_bytes) else {
                write_err(&mut socket, 400, "Invalid rename request.").await;
                return;
            };
            let src = match resolve_target_path(&state.roots, &rb.old_path, false) {
                Ok(p) => p,
                Err((code, msg)) => {
                    write_err(&mut socket, code, msg).await;
                    return;
                }
            };
            let dst = match resolve_target_path(&state.roots, &rb.new_path, true) {
                Ok(p) => p,
                Err((code, msg)) => {
                    write_err(&mut socket, code, msg).await;
                    return;
                }
            };
            if dst.exists() {
                write_err(&mut socket, 409, "Destination already exists.").await;
                return;
            }
            if fs::rename(&src, &dst).is_err() {
                write_err(&mut socket, 500, "Rename failed.").await;
                return;
            }
            write_json(&mut socket, 200, "OK", "", serde_json::json!({ "ok": true })).await;
            return;
        } else {
            let target_rel = serde_json::from_slice::<serde_json::Value>(&body_bytes)
                .ok()
                .and_then(|v| v.get("path").and_then(|s| s.as_str()).map(str::to_string))
                .unwrap_or_else(|| percent_decode_basic(&rel));
            let src = match resolve_target_path(&state.roots, &target_rel, false) {
                Ok(p) => p,
                Err((code, msg)) => {
                    write_err(&mut socket, code, msg).await;
                    return;
                }
            };
            if state.roots.values().any(|r| r == &src) {
                write_err(&mut socket, 403, "Cannot remove root folder.").await;
                return;
            }
            let res = if src.is_dir() {
                fs::remove_dir_all(&src)
            } else {
                fs::remove_file(&src)
            };
            if res.is_err() {
                write_err(&mut socket, 500, "Delete failed.").await;
                return;
            }
            write_json(&mut socket, 200, "OK", "", serde_json::json!({ "ok": true })).await;
            return;
        }
    }

    write_err(&mut socket, 404, "Endpoint not found.").await;
}

pub fn start_windows_storage_server(app: AppHandle, pair_code: String) {
    let roots = Arc::new(resolve_windows_roots(&app));
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(1);
    let session_token = format!("{:032x}", nanos ^ ((std::process::id() as u128) << 64));
    let state = WinShareState {
        app,
        roots,
        pair_code: Arc::new(pair_code),
        session_token: Arc::new(session_token),
    };

    let Ok(std_listener) = std::net::TcpListener::bind("0.0.0.0:8791") else {
        return;
    };
    let _ = std_listener.set_nonblocking(true);

    tauri::async_runtime::spawn(async move {
        let Ok(listener) = TcpListener::from_std(std_listener) else {
            return;
        };
        loop {
            let Ok((socket, addr)) = listener.accept().await else {
                continue;
            };
            let st = state.clone();
            tokio::spawn(async move {
                handle_conn(socket, addr.ip(), st).await;
            });
        }
    });
}
