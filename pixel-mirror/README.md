# Pixel Mirror

Pixel Mirror shows and controls a **physical Android phone** on Windows. It uses the official scrcpy desktop binary for the video and input stream and the Android Debug Bridge (ADB) for device discovery and development commands. It does not start an Android emulator, create an ADB device, or alter the existing AI Mesh Controller.

## Use it

1. Install `Pixel Mirror_0.1.0_x64-setup.exe` from `release/`.
2. On the Pixel, enable **Developer options → USB debugging**. Plug the phone into Windows and accept its debugging authorization prompt.
3. Open Pixel Mirror. Confirm the device state is **Connected**, then choose **Start mirror**. Move the floating phone by dragging its bezel. Its screen receives mouse and keyboard input directly through scrcpy.
4. In VS Code, Flutter, or Android Studio, select the **same physical phone**. Run `adb devices -l` or `flutter devices` to confirm it is available. Build and deploy normally; the mirrored screen follows the real phone.

The app also supports **Wireless debugging**. On the Pixel, open **Developer options → Wireless debugging → Pair device with pairing code**. Enter that screen's pairing IP:port and six-digit code in **Connections**. Then enter the *separate* connection IP:port listed on the main Wireless debugging page and press **Connect wirelessly**. The phone and laptop need a route to the shown IP and port; Tailscale may provide that route when Wireless debugging is reachable over it. A fixed port is deliberately not assumed.

## Controls

- **Overview:** connected devices, start/stop/show mirror.
- **Connections:** USB status, wireless pairing and connection.
- **Display & stream:** resolution cap, frame rate cap, bit rate, audio, screen off, stay awake.
- **Developer:** install an existing APK, launch a package, or reverse a localhost port for a web development server.
- **Floating phone:** Back, Home, Recent, volume, power, pin, collapse, and control center. Clicks and swipes inside the live screen go to scrcpy.

The bundled ADB executable talks to the normal ADB server on port 5037. Pixel Mirror never stops that server, so VS Code and Flutter can use the device at the same time. A mirror session owns only the scrcpy child process it launched.

## Build from source

Prerequisites: Windows 10/11, Rust toolchain for Windows, Node.js, npm, Tauri CLI 2. The repository includes scrcpy 5.0.1 Windows binaries in `vendor/scrcpy` with its accompanying license files.

```powershell
cd pixel-mirror
npm install
npm run typecheck
npx tauri dev
npx tauri build --bundles nsis
```

The Rust target directory in `.cargo/config.toml` uses a path without spaces because GNU `windres` fails when the build output path contains spaces. Change that path if building under another Windows account.

## Design and runtime notes

The desktop uses Tauri/Svelte for the control center and phone bezel. A small Win32 positioning loop keeps the native scrcpy window aligned behind a rounded cutout in the transparent bezel. This keeps video decoding and input in scrcpy; the webview does not process every frame. The Win32 loop checks the scrcpy window's process ID before moving it. When the phone collapses, the native video window hides and the ADB connection remains available.

The phone is a **real device**, so it must be connected and authorized for live mirroring and deployment. Pixel Mirror does not bypass Android's debugging authorization. Network mirroring performance and wireless pairing require testing with the actual device and network.
