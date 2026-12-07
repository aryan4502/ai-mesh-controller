<script lang="ts">
  import { onMount } from "svelte";
  import { invoke } from "@tauri-apps/api/core";
  import { getCurrentWindow } from "@tauri-apps/api/window";
  import Icon from "./Icon.svelte";

  type Device = { serial: string; state: string; details: string };
  type Snapshot = { devices: Device[]; mirroring: boolean; active_serial: string | null; adb_path: string; scrcpy_path: string };
  type Settings = { last_address: string; last_serial: string; max_fps: number; max_size: number; bit_rate_mbps: number; turn_screen_off: boolean; stay_awake: boolean; audio: boolean };
  const defaults: Settings = { last_address: "", last_serial: "", max_fps: 60, max_size: 1920, bit_rate_mbps: 8, turn_screen_off: false, stay_awake: false, audio: true };
  const phone = new URLSearchParams(location.search).has("phone");
  const win = getCurrentWindow();
  let tab = $state<"overview" | "connections" | "display" | "developer">("overview");
  let shot = $state<Snapshot>({ devices: [], mirroring: false, active_serial: null, adb_path: "", scrcpy_path: "" });
  let settings = $state<Settings>({ ...defaults });
  let serial = $state("");
  let pairAddress = $state("");
  let pairCode = $state("");
  let connectAddress = $state("");
  let apkPath = $state("");
  let packageName = $state("");
  let reversePort = $state(3000);
  let busy = $state(false);
  let message = $state("");
  let error = $state(false);
  let collapsed = $state(false);
  let pinned = $state(true);
  let toolbar = $state(false);

  const authorized = $derived(shot.devices.filter(item => item.state === "device"));
  const active = $derived(shot.devices.find(item => item.serial === serial));

  async function refresh() {
    try {
      const next = await invoke<Snapshot>("snapshot");
      shot = next;
      if (!serial || !next.devices.some(item => item.serial === serial)) {
        serial = next.devices.find(item => item.state === "device")?.serial || next.devices[0]?.serial || "";
      }
    } catch (reason) { message = String(reason); error = true; }
  }
  async function action(job: () => Promise<unknown>, success = "Done") {
    busy = true; error = false; message = "";
    try { const result = await job(); message = typeof result === "string" && result ? result : success; await refresh(); }
    catch (reason) { message = String(reason); error = true; }
    finally { busy = false; }
  }
  async function save() {
    await action(() => invoke("save_settings", { settings }), "Streaming settings saved.");
  }
  async function start() {
    if (!serial) { tab = "connections"; message = "Connect and authorize Pixel 9a first."; error = true; return; }
    settings.last_serial = serial;
    await action(async () => {
      await invoke("save_settings", { settings });
      return invoke("start_mirror", { serial, settings });
    });
  }
  async function key(name: string) {
    if (!serial) return;
    await action(() => invoke("device_key", { serial, key: name }), "Sent to Pixel.");
  }
  async function toggleCollapse() {
    collapsed = !collapsed;
    if (collapsed) await win.setSize({ type: "Logical", width: 246, height: 72 });
    else await win.setSize({ type: "Logical", width: 442, height: 842 });
  }

  onMount(() => {
    if (!phone) {
      invoke<Settings>("load_settings").then(value => { settings = value; connectAddress = value.last_address; }).catch(() => {});
    }
    refresh();
    const poll = window.setInterval(() => { if (!document.hidden) refresh(); }, 4000);
    return () => window.clearInterval(poll);
  });
</script>

{#if phone}
  <div class:collapsed class="floating" role="presentation" onmouseenter={() => toolbar = true} onmouseleave={() => toolbar = false}>
    {#if collapsed}
      <div class="pill-window" data-tauri-drag-region>
        <span class="pill-icon"><Icon name="phone" size={22}/></span><span><strong>Pixel 9a</strong><small>{shot.mirroring ? "Live mirror" : "Waiting for Pixel"}</small></span>
        <button class="pill-expand" aria-label="Expand phone" onclick={toggleCollapse}><Icon name="expand" size={18}/></button>
      </div>
    {:else}
      <div class="phone-body" data-tauri-drag-region>
        <div class="phone-power" aria-hidden="true"></div><div class="phone-volume" aria-hidden="true"></div>
        <div class="phone-glass" data-tauri-drag-region>
          <div class="screen-cutout" aria-label="Live Pixel 9a screen">
            {#if !shot.mirroring}<div class="screen-wait"><Icon name="phone" size={32}/><strong>Pixel 9a</strong><span>Connect the physical phone to begin</span></div>{/if}
          </div>
          <div class="camera" aria-hidden="true"></div>
        </div>
      </div>
      <div class:visible={toolbar} class="phone-tools">
        <button aria-label="Back" title="Back" onclick={() => key("back")}><Icon name="back"/></button>
        <button aria-label="Home" title="Home" onclick={() => key("home")}><Icon name="home"/></button>
        <button aria-label="Recent apps" title="Recent apps" onclick={() => key("recent")}><Icon name="recent"/></button>
        <i></i>
        <button aria-label="Volume up" title="Volume up" onclick={() => key("volume-up")}><Icon name="up"/></button>
        <button aria-label="Volume down" title="Volume down" onclick={() => key("volume-down")}><Icon name="down"/></button>
        <button aria-label="Power" title="Power" onclick={() => key("power")}><Icon name="power"/></button>
        <i></i>
        <button aria-label="Pin" title="Always on top" class:active={pinned} onclick={async () => { pinned = !pinned; await win.setAlwaysOnTop(pinned); }}><Icon name="pin"/></button>
        <button aria-label="Collapse" title="Collapse" onclick={toggleCollapse}><Icon name="collapse"/></button>
        <button aria-label="Settings" title="Open control center" onclick={() => invoke("show_control")}><Icon name="settings"/></button>
      </div>
    {/if}
  </div>
{:else}
  <div class="shell">
    <aside class="rail">
      <div class="wordmark"><span class="mark"><Icon name="phone" size={20}/></span><span>Pixel Mirror<small>Physical device workspace</small></span></div>
      <nav aria-label="Control center">
        <button class:current={tab === "overview"} onclick={() => tab = "overview"}><Icon name="home"/> Overview</button>
        <button class:current={tab === "connections"} onclick={() => tab = "connections"}><Icon name="link"/> Connections</button>
        <button class:current={tab === "display"} onclick={() => tab = "display"}><Icon name="display"/> Display & stream</button>
        <button class:current={tab === "developer"} onclick={() => tab = "developer"}><Icon name="terminal"/> Developer</button>
      </nav>
      <div class="rail-foot"><span class:online={authorized.length > 0} class="dot"></span><span>{authorized.length ? "ADB device ready" : "No authorized ADB device"}</span></div>
    </aside>
    <main class="content">
      <header class="top"><div><h1>{tab === "overview" ? "Your phone, on your desk." : tab === "connections" ? "Connect Pixel 9a" : tab === "display" ? "Display & streaming" : "Developer workspace"}</h1><p>{tab === "overview" ? "The real Pixel does the work. Your laptop shows and controls it." : tab === "connections" ? "Pair once. Use the same ADB device in your tools." : tab === "display" ? "Set quality for your network and device." : "Build on Windows. Run on the physical Pixel."}</p></div><button class="icon-btn" aria-label="Refresh devices" title="Refresh devices" onclick={refresh}><Icon name="refresh"/></button></header>
      {#if message}<div class:error class="notice" role="status">{message}</div>{/if}
      {#if tab === "overview"}
        <div class="device-banner"><div class="device-emblem"><Icon name="phone" size={32}/></div><div><div class="banner-top"><h2>Pixel 9a</h2><span class:ready={active?.state === "device"} class="state-tag">{active?.state === "device" ? "Connected" : active?.state === "unauthorized" ? "Authorization needed" : "Disconnected"}</span></div><p>{active?.serial || "Connect through USB or Wireless debugging"}</p></div></div>
        <div class="hero-actions"><button class="primary" disabled={busy || !active || active.state !== "device" || shot.mirroring} onclick={start}><Icon name="play" size={17}/> Start mirror</button><button disabled={!shot.mirroring} onclick={() => action(() => invoke("stop_mirror"), "Mirror stopped.")}><Icon name="stop" size={17}/> Stop</button><button disabled={!shot.mirroring} onclick={() => invoke("show_phone")}><Icon name="phone" size={17}/> Show phone</button></div>
        <div class="section-head"><h2>Available devices</h2><button class="text-button" onclick={() => tab = "connections"}>Connection setup <span>→</span></button></div>
        <div class="device-list">{#each shot.devices as item}<button class:selected={serial === item.serial} onclick={() => serial = item.serial}><span class:online={item.state === "device"} class="dot"></span><span><strong>{item.details.match(/model:([^ ]+)/)?.[1]?.replaceAll("_", " ") || item.serial}</strong><small>{item.serial}</small></span><span class="device-state">{item.state}</span></button>{:else}<div class="empty-device"><Icon name="usb" size={27}/><strong>No ADB devices found</strong><span>Connect Pixel 9a by USB and approve the debugging prompt, or pair wirelessly.</span><button onclick={() => tab = "connections"}>Connect a device</button></div>{/each}</div>
        <div class="hint"><Icon name="terminal" size={20}/><div><strong>Ready for VS Code and Flutter</strong><p>When Pixel appears above as “device”, it is available to <code>adb devices</code>, Flutter, Android Studio and VS Code. The mirror follows whatever runs on the phone.</p></div></div>
      {:else if tab === "connections"}
        <div class="connection-columns"><section><div class="section-head"><h2>USB</h2><Icon name="usb"/></div><p>Connect the cable, enable USB debugging in Developer options, then approve the phone's RSA prompt.</p><button onclick={refresh}><Icon name="refresh" size={17}/> Check devices</button></section><section><div class="section-head"><h2>Wireless debugging</h2><Icon name="wifi"/></div><p>On Pixel: Developer options → Wireless debugging → Pair device with pairing code. The pairing and connection ports are different.</p><label>Pairing address and port<input placeholder="192.168.1.34:37123" bind:value={pairAddress}/></label><label>Six-digit code<input inputmode="numeric" maxlength="6" placeholder="000000" bind:value={pairCode}/></label><button disabled={busy || !pairAddress || pairCode.length !== 6} onclick={() => action(() => invoke("pair_device", { address: pairAddress, code: pairCode }), "Pixel paired.")}><Icon name="link" size={17}/> Pair Pixel</button><div class="divider"></div><label>Connection address and port<input placeholder="192.168.1.34:38971" bind:value={connectAddress}/></label><button class="primary" disabled={busy || !connectAddress} onclick={() => action(async () => { settings.last_address = connectAddress; await invoke("save_settings", { settings }); return invoke("connect_device", { address: connectAddress }); })}><Icon name="wifi" size={17}/> Connect wirelessly</button></section></div>
        <div class="section-head"><h2>ADB devices</h2><button class="text-button" onclick={refresh}>Refresh</button></div>
        <div class="device-list">{#each shot.devices as item}<button class:selected={serial === item.serial} onclick={() => serial = item.serial}><span class:online={item.state === "device"} class="dot"></span><span><strong>{item.serial}</strong><small>{item.details || "Android device"}</small></span><span class="device-state">{item.state}</span></button>{:else}<p class="empty-line">Waiting for an authorized Pixel.</p>{/each}</div>
        <p class="footnote">ADB executable: <code>{shot.adb_path || "Checking…"}</code>. Other development tools share the same ADB server; Pixel Mirror never stops it.</p>
      {:else if tab === "display"}
        <div class="settings-list"><div><span><strong>Target frame rate</strong><small>Actual FPS depends on the Pixel and connection.</small></span><select bind:value={settings.max_fps}><option value={30}>30 FPS</option><option value={60}>60 FPS</option><option value={90}>90 FPS</option><option value={120}>120 FPS</option></select></div><div><span><strong>Maximum image size</strong><small>Smaller values reduce bandwidth and decoding work.</small></span><select bind:value={settings.max_size}><option value={720}>720 px</option><option value={1080}>1080 px</option><option value={1440}>1440 px</option><option value={1920}>1920 px</option><option value={2424}>Native height</option></select></div><div><span><strong>Video bit rate</strong><small>Raise for detail, lower for slower Wi-Fi.</small></span><select bind:value={settings.bit_rate_mbps}><option value={2}>2 Mbps</option><option value={4}>4 Mbps</option><option value={8}>8 Mbps</option><option value={12}>12 Mbps</option><option value={20}>20 Mbps</option></select></div><div><span><strong>Phone screen off</strong><small>Mirror keeps running while the physical display is off.</small></span><input type="checkbox" bind:checked={settings.turn_screen_off}/></div><div><span><strong>Stay awake</strong><small>When plugged in, keep the device awake.</small></span><input type="checkbox" bind:checked={settings.stay_awake}/></div><div><span><strong>Forward audio</strong><small>Play device audio on Windows when supported.</small></span><input type="checkbox" bind:checked={settings.audio}/></div></div><div class="settings-actions"><button class="primary" onclick={save}>Save settings</button><span>New settings take effect next time mirroring starts.</span></div>
      {:else}
        <div class="dev-device"><span class:online={active?.state === "device"} class="dot"></span><strong>{active?.serial || "Connect a Pixel first"}</strong><span>{active?.state || "offline"}</span></div>
        <div class="connection-columns"><section><div class="section-head"><h2>Install an APK</h2><Icon name="file"/></div><p>Build in VS Code or Flutter, then install on the same physical Pixel.</p><label>APK path<input placeholder="C:\project\build\app.apk" bind:value={apkPath}/></label><button disabled={busy || !serial || !apkPath} onclick={() => action(() => invoke("install_apk", { serial, path: apkPath }), "APK installed on Pixel.")}><Icon name="file" size={17}/> Install on Pixel</button></section><section><div class="section-head"><h2>Launch an app</h2><Icon name="play"/></div><p>Enter an installed Android package. The live mirror will show it immediately.</p><label>Package name<input placeholder="com.example.myapp" bind:value={packageName}/></label><button disabled={busy || !serial || !packageName} onclick={() => action(() => invoke("launch_package", { serial, package: packageName }), "Opened on Pixel.")}><Icon name="play" size={17}/> Launch app</button></section></div>
        <div class="reverse"><div><strong>Preview your local dev server</strong><p>ADB reverse maps a Windows localhost port to the phone, for example Vite or React on port 3000.</p></div><div><input type="number" min="1" max="65535" bind:value={reversePort} aria-label="Local port"/><button disabled={busy || !serial} onclick={() => action(() => invoke("reverse_port", { serial, port: reversePort }), `Port ${reversePort} forwarded.`)}>Reverse port</button></div></div>
        <div class="hint"><Icon name="terminal" size={20}/><div><strong>Use it in your editor</strong><p><code>adb devices</code> or <code>flutter devices</code> lists the physical phone. Run your app from VS Code; Pixel Mirror displays the same live screen.</p></div></div>
      {/if}
    </main>
  </div>
{/if}
