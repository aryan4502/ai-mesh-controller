# AI Mesh Controller

Native **Windows 11** desktop controller (Rust + Tauri v2) and **Android** companion app (**Pixel Mesh v2.0**) for fast Tailscale Cloud Storage & unified local AI management across **Windows PC (MSI Workstation)**, **MacBook Air (Zorin)**, and **Samsung / Pixel Android**.

Both installers are **100% standalone** — download and run directly even on a freshly reset PC with no source code or dev tools required.

---

## 📦 Direct Download — Standalone Installers

| Platform | Package | Direct Download | What It Includes |
| :--- | :--- | :--- | :--- |
| **💻 Windows 11 (PC)** | **Standalone Setup Installer** (Recommended) | [**Download `AI-Mesh-Controller-Setup.exe`**](https://github.com/aryan4502/ai-mesh-controller/raw/main/installers/PC-Windows/AI-Mesh-Controller-Setup.exe) | Full NSIS installer (`v0.2.0`): installs app, Desktop shortcut, firewall rule, `nodes.json`, `msi-control.ps1`, and Phone Gateway scripts. |
| **💻 Windows 11 (PC)** | **Portable ZIP** (No Install) | [**Download `AI-Mesh-Controller-Windows.zip`**](https://github.com/aryan4502/ai-mesh-controller/raw/main/installers/PC-Windows/AI-Mesh-Controller-Windows.zip) | Extract anywhere and double-click `ai-mesh-controller.exe` (includes all standalone scripts & `nodes.json`). |
| **📱 Android (Phone)** | **Pixel Mesh APK (`v2.0`)** | [**Download `Pixel-Mesh-Android.apk`**](https://github.com/aryan4502/ai-mesh-controller/raw/main/installers/Phone-Android/Pixel-Mesh-Android.apk) | Signed standalone APK (`v2` & `v3`) with editable Tailscale IPs, live storage bars, inline media streaming, and multi-file upload. |

> **Repo Paths:** [`installers/PC-Windows/AI-Mesh-Controller-Setup.exe`](installers/PC-Windows/AI-Mesh-Controller-Setup.exe) · [`installers/PC-Windows/AI-Mesh-Controller-Windows.zip`](installers/PC-Windows/AI-Mesh-Controller-Windows.zip) · [`installers/Phone-Android/Pixel-Mesh-Android.apk`](installers/Phone-Android/Pixel-Mesh-Android.apk)

---

## ✨ Key Features

- **Live Device Storage Overview & Capacity Bars**:
  - Home dashboard shows live **Connected / Offline** green status indicators and **Free / Used / Total GB** storage bars for **Samsung Storage**, **MacBook Cloud**, and **Windows Drive**.
- **Fast Cloud File Manager (PC & Phone)**:
  - Browse folders, filter files, switch between **List** and **Photo Grid** views, stream videos/audio/images inline via the built-in local media proxy, rename, trash, and create folders.
  - **Streaming Proxy Uploads** on Windows (`POST /upload`) + **Drag & Drop** upload + **Multi-file Upload** on Android with live progress & transfer speed (`MB/s`).
- **Standalone & Editable Network Settings**:
  - Click **⚙** on any storage card (Windows) or **⚙** in the header (Android) to update Tailscale IPs (`100.x.y.z`) or Vault credentials anytime without rebuilding.
  - Windows Home screen displays your active **Tailscale IP**, **Phone Gateway (`:8791`)** status, and one-click **Copy Phone Pair Code**.
- **Unified AI Server Control**:
  - Start/Stop **MSI Local AI** (`:8080`) and **MacBook Air AI** (`:8080`) with live CPU/RAM/GPU/Temp telemetry and model switching.

---

## 🚀 Quick Start (After Fresh PC Reset)

1. **Install Tailscale** on your Windows PC, MacBook Air, and Android phone(s), and sign into the same Tailnet.
2. **Windows PC**: Run **`AI-Mesh-Controller-Setup.exe`** (it automatically creates the Desktop shortcut and configures the firewall rule).
   - *(Optional for Windows Files sharing on phone)*: Ensure [Node.js 22+](https://nodejs.org/) is installed so the background Phone Gateway (`:8791`) can serve Windows folders.
   - *(Optional for MacBook SSH mode switching)*: Copy or generate your SSH key (`ssh-copy-id aryan@100.126.122.104`).
3. **Android Phone**: Install **`Pixel-Mesh-Android.apk`**, open it, tap **⚙** if your Tailscale IPs changed, and enter the **Phone Pair Code** shown on the Windows app home screen when opening **Windows Files**.

---

## 🗂️ Source Code Structure

- **`src-tauri/`** — Rust + Tauri v2 backend (fast timeouts, local streaming upload/media proxy, Tailscale auto-detection, SSH mode control, NSIS installer hooks)
- **`ui/`** — Desktop HTML/CSS/JS frontend (storage capacity cards, drag-and-drop file explorer, AI chat & telemetry)
- **`pixel-mesh/`** — Android app (`android/MainActivity.java`, `android/res/raw/dashboard.html`, `Build-Android.ps1`) & Windows Phone Gateway (`gateway/server.mjs`, `Start-Pixel-Gateway.ps1`)
- **`nodes.json`** — Default node & storage target registry (bundled inside the Windows installer)
