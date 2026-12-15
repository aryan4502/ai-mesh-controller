<div align="center">

# AI Mesh Controller · Cloud Storage

**Standalone Windows 11 & Android (Pixel) apps to access MSI Storage, MacBook Cloud, and Samsung Storage over Tailscale — Pre-Configured & Ready Out of the Box.**

[![Download Windows Setup](https://img.shields.io/badge/Download_for_Windows-AI--Mesh--Controller--Setup.exe-0078D4?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/aryan4502/ai-mesh-controller/raw/main/installers/PC-Windows/AI-Mesh-Controller-Setup.exe)
&nbsp;&nbsp;
[![Download Android APK](https://img.shields.io/badge/Download_for_Pixel_%2F_Android-Pixel--Mesh--Android.apk_(v2.5)-3DDC84?style=for-the-badge&logo=android&logoColor=black)](https://github.com/aryan4502/ai-mesh-controller/raw/main/installers/Phone-Android/Pixel-Mesh-Android.apk)

</div>

---

## 📦 Download Installers (Standalone — No Source Code Needed)

### 💻 1. Windows PC Installer (MSI / Windows 11)

> [!IMPORTANT]
> **Direct Download:** [**`AI-Mesh-Controller-Setup.exe` (`v0.2.0` · 2.63 MB)**](https://github.com/aryan4502/ai-mesh-controller/raw/main/installers/PC-Windows/AI-Mesh-Controller-Setup.exe)
>
> - File location in repo: [`installers/PC-Windows/AI-Mesh-Controller-Setup.exe`](installers/PC-Windows/AI-Mesh-Controller-Setup.exe)
> - Portable ZIP (no installation): [**`AI-Mesh-Controller-Windows.zip`**](https://github.com/aryan4502/ai-mesh-controller/raw/main/installers/PC-Windows/AI-Mesh-Controller-Windows.zip)

**What it does:**
- Installs the native desktop app, adds a **Desktop shortcut**, and configures the Windows Firewall rule (`:8791`).
- Built-in **Windows Storage Server** (`Desktop`, `Documents`, `Downloads`, `Pictures`, `Videos`, `Music`, `MeshShare`) — no Node.js or external scripts needed.
- Shows live storage usage & capacity bars for **Samsung Storage** and **MacBook Cloud**, plus a **Pair Phone (QR)** button.

---

### 📱 2. Android Phone Installer (Pixel / Samsung)

> [!TIP]
> **Direct Download (Tap on your Pixel):** [**`Pixel-Mesh-Android.apk` (`v2.5` · Signed APK)**](https://github.com/aryan4502/ai-mesh-controller/raw/main/installers/Phone-Android/Pixel-Mesh-Android.apk)
>
> - File location in repo: [`installers/Phone-Android/Pixel-Mesh-Android.apk`](installers/Phone-Android/Pixel-Mesh-Android.apk)

**What it does:**
- Clean mobile Cloud Storage app showing **3 devices**: **MSI Storage**, **MacBook Cloud**, and **Samsung Storage**.
- Live **Free / Used / Total GB** storage bars and green **Connected** indicators.
- Pre-configured with **MSI Storage**, **MacBook Cloud**, and **Samsung Storage** out of the box (no QR scan or setup screen needed).
- Fast inline **Photo / Video / Audio / PDF / Text** preview, **Grid / List** toggle, search filter, **New Folder**, **Rename**, **Trash**, and **Multi-File Upload** with live progress.

---

## 🚀 3-Step Setup (Even After a PC Reset)

1. **Tailscale:** Install & sign into Tailscale on your **Windows PC**, **MacBook Air**, and **Android phone(s)**.
2. **Windows:** Download & run [**`AI-Mesh-Controller-Setup.exe`**](https://github.com/aryan4502/ai-mesh-controller/raw/main/installers/PC-Windows/AI-Mesh-Controller-Setup.exe), open **AI Mesh Controller**, and click **Pair Phone (QR)**.
3. **Pixel Phone:** Download & install [**`Pixel-Mesh-Android.apk`**](https://github.com/aryan4502/ai-mesh-controller/raw/main/installers/Phone-Android/Pixel-Mesh-Android.apk), open **Pixel Mesh**, tap **Scan QR**, and point at the QR code on your PC screen.

---

## 🗂️ Source Structure

| Folder | Purpose |
| :--- | :--- |
| [`installers/PC-Windows/`](installers/PC-Windows/) | Standalone Windows Setup (`.exe`) & Portable ZIP |
| [`installers/Phone-Android/`](installers/Phone-Android/) | Signed standalone Android APK (`v2.5`) |
| [`src-tauri/`](src-tauri/) | Rust + Tauri v2 backend, native Windows storage server (`win_share.rs`), streaming upload/media proxy |
| [`ui/`](ui/) | Windows desktop Cloud Storage UI & offline SVG QR code generator |
| [`pixel-mesh/`](pixel-mesh/) | Android APK source (`android/MainActivity.java`, `android/res/raw/dashboard.html`, `Build-Android.ps1`) |
| [`nodes.json`](nodes.json) | Default device registry (bundled inside Windows installer) |
