# Pixel Mesh

Pixel Mesh connects a Pixel 9a to the existing MSI, Samsung and MacBook services over Tailscale.

## Install and connect

1. On Windows, run **Start Pixel Gateway.cmd** from this folder. Keep its console open while you use Pixel Mesh. It shows the pairing code. Windows Files includes Desktop, Documents, Downloads, Pictures, Videos and Music from your Windows account, plus MeshShare.
2. Copy **release/Pixel Mesh.apk** to the Pixel and install it. Android may ask you to allow APK installs from the app you used to open the file.
   If Tailscale disconnects, Pixel Mesh shows a connection screen and retries automatically. Reopening it loads a fresh dashboard instead of restoring a failed WebView page.
3. Connect the Pixel to Tailscale. Open Pixel Mesh and enter the pairing code from the Windows console.
4. Use **Windows Files** to browse the original Windows folders. Windows folder redirection, including OneDrive, is respected. **Samsung Storage** and **MacBook Cloud** open the app's file explorer through the gateway. Samsung shows current internal storage and RAM when its server reports them.

Use `Start-Pixel-Gateway.ps1 -Share "D:\MyShare"` to select a different Windows folder. Start the gateway under the same Windows account that already connects to the MacBook over SSH. Windows must remain awake for Windows files, MSI AI and the server controls.

The Android **Devices** menu opens MacBook AI directly. **Samsung Storage** and **MacBook Cloud** use the paired Windows gateway. MacBook Cloud uses the Vault login already saved in the desktop app's `nodes.json`. Keep this folder inside the AI Mesh Controller workspace. Opening Cloud switches the MacBook to Vault mode only when necessary.

## Service addresses

| Service | Address |
| --- | --- |
| Pixel Mesh gateway | `http://100.101.38.17:8791/` |
| Paired Pixel | `100.126.111.82` |
| MSI llama.cpp, accessed by the gateway on Windows | `http://127.0.0.1:8080/` |
| Samsung storage | `http://100.94.14.87:8005/` |
| MacBook Vault | `http://100.126.122.104:8005/vault/` |
| MacBook Llama Chat | `http://100.126.122.104:8080/` |

The gateway binds to the MSI Tailscale address and checks the Pixel source address and pairing session. If the Pixel cannot reach Windows while both are on Tailscale, run `Allow-Pixel-Firewall.ps1` in Windows PowerShell as Administrator. It allows Node.js on TCP 8791 on the Tailscale interface only from `100.126.111.82`. Keep the pairing code private. Samsung Storage and MacBook use their existing service authentication and tailnet permissions.

MacBook AI and Vault are exclusive modes. A stopped server shows **Start**. When it is ready, **Chat** and **Stop** appear. From **Devices → MSI AI** or **Devices → MacBook AI**, tap **Start** if prompted and Chat opens when the model is ready. **Switch AI** changes servers from the Android chat toolbar. MacBook Chat can fall back to the Windows gateway if the Pixel cannot open it directly. The Windows, Samsung and MacBook explorers support browsing, new folders, upload and download.

MSI AI is one shared Windows process. Keep `msi-control.ps1` in the AI Mesh Controller folder alongside the Windows executable and the `pixel-mesh` folder. The phone asks before stopping MSI AI because stopping it also interrupts work on the PC.

## Source and build

- `android/` contains the Android activity, manifest and network policy.
- `gateway/` contains the Node.js gateway and mobile screens. Node.js 22 or later is required on Windows.
- `Build-Android.ps1` builds and signs the APK using PowerShell 7, JDK 17, Android SDK platform 35 and Build Tools 35.0.0. Pass `-Sdk` if the SDK is installed elsewhere.

The local signing key remains on the Windows machine. Retain it to publish updates of this APK under the same app identifier. The source package contains no pairing code, Vault password or signing key.
