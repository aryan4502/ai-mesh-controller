# AI Mesh Controller

Fast, standalone **Cloud Storage** controller for **Windows 11** (Rust + Tauri v2) and **Android** (**Pixel Mesh v2.1** APK) across **MSI Storage (Windows)**, **MacBook Cloud (Zorin)**, and **Samsung Storage (Android)** over Tailscale.

No AI server clutter, no Node.js dependency, and no source code needed — download either installer and run directly.

---

## 📦 Direct Download — Standalone Installers

| Platform | Package | Direct Download | What It Includes |
| :--- | :--- | :--- | :--- |
| **💻 Windows 11 (PC)** | **Standalone Setup Installer** (Recommended) | [**Download `AI-Mesh-Controller-Setup.exe`**](https://github.com/aryan4502/ai-mesh-controller/raw/main/installers/PC-Windows/AI-Mesh-Controller-Setup.exe) | Full NSIS installer (`v0.2.0`): installs app, Desktop shortcut, Windows Firewall rule (`:8791`), built-in Rust Windows Storage server, and default `nodes.json`. |
| **💻 Windows 11 (PC)** | **Portable ZIP** (No Install) | [**Download `AI-Mesh-Controller-Windows.zip`**](https://github.com/aryan4502/ai-mesh-controller/raw/main/installers/PC-Windows/AI-Mesh-Controller-Windows.zip) | Extract anywhere and double-click `ai-mesh-controller.exe`. |
| **📱 Android (Phone)** | **Pixel Mesh APK (`v2.1`)** | [**Download `Pixel-Mesh-Android.apk`**](https://github.com/aryan4502/ai-mesh-controller/raw/main/installers/Phone-Android/Pixel-Mesh-Android.apk) | Signed standalone APK (`v2` & `v3`) for **MSI Storage**, **MacBook Cloud**, and **Samsung Storage**, with built-in **Scan QR** one-tap pairing. |

> **Repo Paths:** [`installers/PC-Windows/AI-Mesh-Controller-Setup.exe`](installers/PC-Windows/AI-Mesh-Controller-Setup.exe) · [`installers/PC-Windows/AI-Mesh-Controller-Windows.zip`](installers/PC-Windows/AI-Mesh-Controller-Windows.zip) · [`installers/Phone-Android/Pixel-Mesh-Android.apk`](installers/Phone-Android/Pixel-Mesh-Android.apk)

---

## ✨ Key Features

- **1-Scan QR Phone Pairing**:
  - Click **Pair Phone (QR)** in the Windows app and scan it with **Scan QR** in the Android app — automatically connects **MSI Storage**, **MacBook Cloud**, and **Samsung Storage** in one step.
- **Live Device Storage & Capacity Bars**:
  - Home dashboard on both Windows and Android shows **Connected / Offline** green status dots and live **Free / Used / Total GB** storage bars.
- **Built-in Native Windows Storage Server (`:8791`)**:
  - Runs directly inside `ai-mesh-controller.exe` (no Node.js or external scripts needed) — shares `Desktop`, `Documents`, `Downloads`, `Pictures`, `Videos`, `Music`, and `MeshShare` with byte-range streaming & fast uploads.
- **Fast Cloud File Manager**:
  - Browse, search, List / Photo Grid views, inline video/audio/photo/PDF/text preview, Drag & Drop upload (Windows), Multi-file upload (Android), New Folder, Rename, and Trash.

---

## 🚀 Quick Setup (Even on a Freshly Reset PC)

1. Install & sign into **Tailscale** on your Windows PC, MacBook Air, and Android phone(s).
2. Run **`AI-Mesh-Controller-Setup.exe`** on Windows and open **AI Mesh Controller**.
3. Install **`Pixel-Mesh-Android.apk`** on your phone, tap **Scan QR**, and point at the QR code on your Windows app (**Pair Phone (QR)**).
