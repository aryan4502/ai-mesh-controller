# AI Mesh Controller

Native **Windows 11** desktop controller (Rust + Tauri v2) + **Android** companion APK for unified AI inference & Tailscale Cloud Storage management across **MacBook Air (Zorin)**, **Samsung / Pixel Android**, and **MSI Workstation**.

---

## 📦 Installers (Ready to Download & Run)

| Platform | Target | Installer / Package | Notes |
| :--- | :--- | :--- | :--- |
| **💻 PC (Windows 11)** | Desktop Controller | [`installers/PC-Windows/AI-Mesh-Controller-Windows.zip`](installers/PC-Windows/AI-Mesh-Controller-Windows.zip) | Extract and double-click `ai-mesh-controller.exe` (includes `WebView2Loader.dll` & `nodes.json`). |
| **📱 Phone (Android)** | Pixel / Android App | [`installers/Phone-Android/Pixel-Mesh-Android.apk`](installers/Phone-Android/Pixel-Mesh-Android.apk) | Signed Android APK (`v2` & `v3`) — install directly on your phone. |

> **Tip:** Both installers are also attached directly under the **GitHub Releases** section on the right!

---

## 🗂️ Source Code Structure

- **`src-tauri/`** — Rust + Tauri v2 backend:
  - Passwordless SSH mode controller (`~/MeshNode/bin/mesh`) with `CREATE_NO_WINDOW`
  - Concurrent `/health` mesh monitoring & `/v1/chat/completions` inference proxy
  - Native File Manager APIs (browse, upload/download with live speed, mkdir, rename, trash, Basic Auth)
- **`ui/`** — Lightweight vanilla HTML/CSS/JS frontend:
  - Collapsible sidebars & auto-collapse on AI chat
  - `llama.cpp`-style AI Web UI (conversations history, `<think>` blocks, sampler settings)
  - Native File Manager with live transfer progress & speed (`MB/s`)
- **`pixel-mesh/`** — Android (`android/MainActivity.java`, `Build-Android.ps1`) & gateway source code
- **`nodes.json`** — Node & storage endpoint registry
