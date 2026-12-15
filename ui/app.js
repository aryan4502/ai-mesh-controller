const invoke = (...args) => window.__TAURI__.core.invoke(...args);

const sidebarToggle = document.getElementById("sidebar-toggle");
const appShell = document.querySelector(".app-shell");
function setAppSidebarCollapsed(collapsed) {
  appShell.classList.toggle("sidebar-collapsed", collapsed);
  sidebarToggle.setAttribute("aria-expanded", String(!collapsed));
  sidebarToggle.setAttribute("aria-label", collapsed ? "Expand sidebar" : "Collapse sidebar");
  sidebarToggle.title = collapsed ? "Expand sidebar" : "Collapse sidebar";
}
sidebarToggle.addEventListener("click", () => {
  setAppSidebarCollapsed(!appShell.classList.contains("sidebar-collapsed"));
});

const storageExplorerEl = document.getElementById("storage-explorer");
const folderPanelToggle = document.getElementById("folder-panel-toggle");
const folderPanelClose = document.getElementById("folder-panel-close");
function setFoldersCollapsed(collapsed) {
  if (!storageExplorerEl) return;
  storageExplorerEl.classList.toggle("folders-collapsed", collapsed);
  if (folderPanelToggle) {
    folderPanelToggle.setAttribute("aria-expanded", String(!collapsed));
    folderPanelToggle.title = collapsed ? "Expand folders sidebar" : "Collapse folders sidebar";
  }
}
folderPanelToggle?.addEventListener("click", () => {
  setFoldersCollapsed(!storageExplorerEl.classList.contains("folders-collapsed"));
});
folderPanelClose?.addEventListener("click", () => setFoldersCollapsed(true));

document.getElementById('mac-stop-home-btn').addEventListener('click', async () => {
  try {
    const result = await invoke('macbook_mode', { modeArg: 'off' });
    setStatusLog(result.output);
    await refreshMacMeshStatus();
    await pingMesh();
  } catch (error) { setStatusLog(`Could not stop MacBook AI: ${error}`); }
});

const DEFAULT_LLAMA_SETTINGS = {
  systemPrompt: "",
  temperature: 0.7,
  top_k: 40,
  top_p: 0.95,
  min_p: 0.05,
  repeat_penalty: 1.1,
  max_tokens: 4096,
  seed: -1,
  showThinking: true,
};

const state = {
  nodes: [],
  storageTargets: [],
  healthById: {},
  currentView: "home", // "home" | "storage" | "ai"
  activeStorageId: "macbook-vault",
  aiTargetNodeId: "macbook-air",
  activeMacModel: "",
  filesPath: "",
  currentEntries: [],
  fileFilter: "",
  filesBusy: false,
  mediaProxyPort: 0,
  selectedPaths: new Set(),
  selectionMode: false,
  viewMode: "list",
  previewList: [],
  previewIndex: 0,
  lastSavedPath: null,
  msiPhase: "checking",
  msiCommand: null,
  transferHideTimer: null,
  pendingDelete: null,
  promptMode: null,
  conversations: [],
  activeConvId: null,
  llamaSettings: { ...DEFAULT_LLAMA_SETTINGS },
  messages: [],
  busyChat: false,
  statsTimer: null,
  debugLogs: [],
  storageOverviewById: {},
  gatewayInfo: null,
  macVaultOnline: false,
};

const els = {
  topbarTitle: document.getElementById("topbar-title"),
  meshModePill: document.getElementById("mesh-mode-pill"),
  refreshViewBtn: document.getElementById("refresh-view-btn"),

  navHomeBtn: document.getElementById("nav-home-btn"),
  navMacAiBtn: document.getElementById("nav-mac-ai-btn"),
  navMacCloudBtn: document.getElementById("nav-mac-cloud-btn"),
  navSamsungBtn: document.getElementById("nav-samsung-btn"),

  viewHome: document.getElementById("view-home"),
  viewStorage: document.getElementById("view-storage"),
  viewAi: document.getElementById("view-ai"),

  cardSamsung: document.getElementById("card-samsung"),
  samsungLed: document.getElementById("samsung-led"),
  samsungStatusPill: document.getElementById("samsung-status-pill"),
  samsungIpLabel: document.getElementById("samsung-ip-label"),
  macCloudLed: document.getElementById("mac-cloud-led"),
  macAiLed: document.getElementById("mac-ai-led"),
  macbookIpLabel: document.getElementById("macbook-ip-label"),
  macbookHealthPill: document.getElementById("macbook-health-pill"),
  homeMacAiTag: document.getElementById("home-mac-ai-tag"),
  homeMacVaultTag: document.getElementById("home-mac-vault-tag"),
  homeMacModelsLabel: document.getElementById("home-mac-models-label"),
  homeMacModelSelect: document.getElementById("home-mac-model-select"),
  openMacCloudBtn: document.getElementById("open-mac-cloud-btn"),
  openMacAiBtn: document.getElementById("open-mac-ai-btn"),
  homeSamsungStorageText: document.getElementById("home-samsung-storage-text"),
  homeSamsungStorageBar: document.getElementById("home-samsung-storage-bar"),
  homeMacStorageText: document.getElementById("home-mac-storage-text"),
  homeMacStorageBar: document.getElementById("home-mac-storage-bar"),
  homeSamsungSettingsBtn: document.getElementById("home-samsung-settings-btn"),
  homeMacSettingsBtn: document.getElementById("home-mac-settings-btn"),
  winGwLed: document.getElementById("win-gw-led"),
  winGwTitle: document.getElementById("win-gw-title"),
  winGwSub: document.getElementById("win-gw-sub"),
  winPairCode: document.getElementById("win-pair-code"),
  copyPairCodeBtn: document.getElementById("copy-pair-code-btn"),

  msiLed: document.getElementById("msi-led"),
  msiStatusText: document.getElementById("msi-status-text"),
  msiStartBtn: document.getElementById("msi-start-btn"),
  msiStopBtn: document.getElementById("msi-stop-btn"),
  msiChatBtn: document.getElementById("msi-chat-btn"),

  macbookStatsGrid: document.getElementById("macbook-stats-grid"),
  statDisk: document.getElementById("stat-disk"),
  statRam: document.getElementById("stat-ram"),
  statTemp: document.getElementById("stat-temp"),
  vaultModePill: document.getElementById("vault-mode-pill"),
  macVaultOffBtn: document.getElementById("mac-vault-off-btn"),

  storageTitle: document.getElementById("storage-title"),
  storageUrlLabel: document.getElementById("storage-url-label"),
  storageUploadBtn: document.getElementById("storage-upload-btn"),
  uploadFileInput: document.getElementById("upload-file-input"),
  storageMkdirBtn: document.getElementById("storage-mkdir-btn"),
  storageRefreshBtn: document.getElementById("storage-refresh-btn"),
  storageEditBtn: document.getElementById("storage-edit-btn"),
  quickPathsRow: document.getElementById("quick-paths-row"),
  filesUpBtn: document.getElementById("files-up-btn"),
  filesBreadcrumb: document.getElementById("files-breadcrumb"),
  fileFilterInput: document.getElementById("file-filter-input"),
  selectAllBtn: document.getElementById("select-all-btn"),
  viewModeBtn: document.getElementById("view-mode-btn"),
  selectionBar: document.getElementById("selection-bar"),
  selectionCount: document.getElementById("selection-count"),
  batchDownloadBtn: document.getElementById("batch-download-btn"),
  batchTrashBtn: document.getElementById("batch-trash-btn"),
  clearSelectionBtn: document.getElementById("clear-selection-btn"),
  mediaModal: document.getElementById("media-modal"),
  mediaModalTitle: document.getElementById("media-modal-title"),
  mediaStage: document.getElementById("media-stage"),
  mediaPrevBtn: document.getElementById("media-prev-btn"),
  mediaNextBtn: document.getElementById("media-next-btn"),
  mediaDownloadBtn: document.getElementById("media-download-btn"),
  closeMediaBtn: document.getElementById("close-media-btn"),
  transferCard: document.getElementById("transfer-card"),
  transferLabel: document.getElementById("transfer-label"),
  transferSpeed: document.getElementById("transfer-speed"),
  transferOpenBtn: document.getElementById("transfer-open-btn"),
  transferBarFill: document.getElementById("transfer-bar-fill"),
  statusOpenFileBtn: document.getElementById("status-open-file-btn"),
  fileList: document.getElementById("file-list"),

  macbookAiBar: document.getElementById("macbook-ai-bar"),
  aiBarTitle: document.getElementById("ai-bar-title"),
  toggleLlamaSidebarBtn: document.getElementById("toggle-llama-sidebar-btn"),
  llamaSidebar: document.getElementById("llama-sidebar"),
  newChatBtn: document.getElementById("new-chat-btn"),
  llamaConvList: document.getElementById("llama-conv-list"),
  aiActiveLed: document.getElementById("ai-active-led"),
  aiActiveModel: document.getElementById("ai-active-model"),
  macModelSelect: document.getElementById("mac-model-select"),
  macModelRefreshBtn: document.getElementById("mac-model-refresh-btn"),
  aiEndpointPill: document.getElementById("ai-endpoint-pill"),
  llamaSettingsBtn: document.getElementById("llama-settings-btn"),
  aiStopBtn: document.getElementById("ai-stop-btn"),

  samplerSummaryPill: document.getElementById("sampler-summary-pill"),
  chatAttachInput: document.getElementById("chat-attach-input"),
  chatAttachBtn: document.getElementById("chat-attach-btn"),

  llamaSettingsModal: document.getElementById("llama-settings-modal"),
  llamaSettingsForm: document.getElementById("llama-settings-form"),
  closeLlamaSettingsBtn: document.getElementById("close-llama-settings-btn"),
  cancelLlamaSettingsBtn: document.getElementById("cancel-llama-settings-btn"),
  resetLlamaSettingsBtn: document.getElementById("reset-llama-settings-btn"),
  setSystemPrompt: document.getElementById("set-system-prompt"),
  setTemp: document.getElementById("set-temp"),
  setTopK: document.getElementById("set-top-k"),
  setTopP: document.getElementById("set-top-p"),
  setMinP: document.getElementById("set-min-p"),
  setRepeatPenalty: document.getElementById("set-repeat-penalty"),
  setMaxTokens: document.getElementById("set-max-tokens"),
  setSeed: document.getElementById("set-seed"),
  setShowThinking: document.getElementById("set-show-thinking"),

  chatStream: document.getElementById("chat-stream"),
  chatForm: document.getElementById("chat-form"),
  promptInput: document.getElementById("prompt-input"),
  clearChatBtn: document.getElementById("clear-chat-btn"),
  sendBtn: document.getElementById("send-btn"),

  statusLog: document.getElementById("status-log"),
  toggleDebugBtn: document.getElementById("toggle-debug-btn"),
  debugWrap: document.getElementById("debug-wrap"),
  clearDebugBtn: document.getElementById("clear-debug-btn"),
  debugDrawer: document.getElementById("debug-drawer"),

  authModal: document.getElementById("auth-modal"),
  authForm: document.getElementById("auth-form"),
  authUserInput: document.getElementById("auth-user-input"),
  authPassInput: document.getElementById("auth-pass-input"),
  closeAuthBtn: document.getElementById("close-auth-btn"),
  cancelAuthBtn: document.getElementById("cancel-auth-btn"),

  promptModal: document.getElementById("prompt-modal"),
  promptModalTitle: document.getElementById("prompt-modal-title"),
  promptFieldLabel: document.getElementById("prompt-field-label"),
  promptForm: document.getElementById("prompt-form"),
  promptTextInput: document.getElementById("prompt-text-input"),
  submitPromptBtn: document.getElementById("submit-prompt-btn"),
  closePromptBtn: document.getElementById("close-prompt-btn"),
  cancelPromptBtn: document.getElementById("cancel-prompt-btn"),

  storageModal: document.getElementById("storage-modal"),
  storageForm: document.getElementById("storage-form"),
  storageEditId: document.getElementById("storage-edit-id"),
  storageEditLabel: document.getElementById("storage-edit-label"),
  storageEditUrl: document.getElementById("storage-edit-url"),
  storageEditUser: document.getElementById("storage-edit-user"),
  storageEditPass: document.getElementById("storage-edit-pass"),
  storageEditLocked: document.getElementById("storage-edit-locked"),
  closeStorageBtn: document.getElementById("close-storage-btn"),
  cancelStorageBtn: document.getElementById("cancel-storage-btn"),

  deleteModal: document.getElementById("delete-modal"),
  deleteConfirmText: document.getElementById("delete-confirm-text"),
  closeDeleteBtn: document.getElementById("close-delete-btn"),
  cancelDeleteBtn: document.getElementById("cancel-delete-btn"),
  confirmDeleteBtn: document.getElementById("confirm-delete-btn"),
};

function logDebug(line) {
  const ts = new Date().toTimeString().slice(0, 8);
  state.debugLogs.push(`[${ts}] ${line}`);
  if (state.debugLogs.length > 60) state.debugLogs.shift();
  els.debugDrawer.textContent = state.debugLogs.join("\n");
}

function setStatusLog(msg, debugDetail) {
  els.statusLog.textContent = msg;
  logDebug(debugDetail ? `${msg} | ${debugDetail}` : msg);
}

function getNode(id) {
  return state.nodes.find((n) => n.id === id) || null;
}

function getStorageTarget(id) {
  return state.storageTargets.find((t) => t.id === id) || null;
}

function stopStatsPolling() {
  if (state.statsTimer) {
    clearInterval(state.statsTimer);
    state.statsTimer = null;
  }
}

function updateNavPills() {
  document.getElementById("nav-msi-ai-btn").classList.toggle("active", state.currentView === "ai" && state.aiTargetNodeId === "msi-workstation");
  els.navHomeBtn.classList.toggle("active", state.currentView === "home");
  els.navMacAiBtn.classList.toggle(
    "active",
    state.currentView === "ai" && state.aiTargetNodeId === "macbook-air"
  );
  els.navMacCloudBtn.classList.toggle(
    "active",
    state.currentView === "storage" && state.activeStorageId === "macbook-vault"
  );
  els.navSamsungBtn.classList.toggle(
    "active",
    state.currentView === "storage" && state.activeStorageId === "samsung-storage"
  );
}

function showView(viewName, title) {
  document.body.classList.toggle("chat-view-active", viewName === "ai");
  state.currentView = viewName;
  els.viewHome.classList.toggle("hidden", viewName !== "home");
  els.viewStorage.classList.toggle("hidden", viewName !== "storage");
  els.viewAi.classList.toggle("hidden", viewName !== "ai");
  els.topbarTitle.title = title || "AI Mesh Controller";
  updateNavPills();

  if (viewName !== "storage") {
    stopStatsPolling();
  }
  updateHardwarePolling(viewName === "ai" ? state.aiTargetNodeId : null);
}

let hardwarePoll;
let hardwareRun = 0;
function updateHardwarePolling(nodeId) {
  clearTimeout(hardwarePoll);
  const run = ++hardwareRun;
  if (!nodeId) return;
  const local = nodeId === "msi-workstation";
  const metrics = ["ram", "cpu", "gpu", "temp"];
  document.getElementById("live-temp-label").textContent = local ? "GPU temp" : "CPU temp";
  function render(data, fallback) {
    for (const metric of metrics) {
      document.getElementById(`live-${metric}`).textContent = data[metric] ?? fallback;
    }
  }
  async function sample() {
    const data = await invoke("ai_hardware_stats", { local }).catch(() => ({}));
    if (run !== hardwareRun) return;
    render(data, "Unavailable");
    hardwarePoll = setTimeout(sample, 4000);
  }
  render({}, "…");
  sample();
}

function applyStorageMeter(textEl, barEl, storage, fallbackText) {
  if (!textEl || !barEl) return;
  if (!storage || !storage.total_bytes) {
    textEl.textContent = fallbackText || "Storage unavailable";
    barEl.style.width = "0%";
    barEl.className = "storage-meter-fill";
    return;
  }
  const pct = Math.min(100, Math.max(0, Math.round((storage.used_bytes / storage.total_bytes) * 100)));
  textEl.textContent = `${formatBytes(storage.free_bytes)} free · ${formatBytes(storage.used_bytes)} / ${formatBytes(storage.total_bytes)} (${pct}%)`;
  barEl.style.width = `${pct}%`;
  barEl.className = `storage-meter-fill${pct >= 90 ? " crit" : pct >= 75 ? " warn" : ""}`;
}

function renderGatewayStrip(info) {
  if (!info) return;
  state.gatewayInfo = info;
  if (els.winPairCode) els.winPairCode.textContent = info.pairing_code || "—";
  if (els.winGwLed) els.winGwLed.classList.toggle("online", Boolean(info.gateway_running));
  const disk = info.windows_storage;
  const diskText = disk ? `${formatBytes(disk.free_bytes)} free / ${formatBytes(disk.total_bytes)}` : "Local disk ready";
  if (!info.tailscale_ip) {
    if (els.winGwTitle) els.winGwTitle.textContent = "Windows Gateway · Tailscale disconnected";
    if (els.winGwSub) els.winGwSub.textContent = `${diskText} · Connect Tailscale on Windows to reach Mac & Phone`;
  } else if (!info.node_available) {
    if (els.winGwTitle) els.winGwTitle.textContent = "Windows Gateway · Node.js not found";
    if (els.winGwSub) els.winGwSub.textContent = `${diskText} · Install Node.js 22+ to host Phone Gateway (${info.tailscale_ip}:8791)`;
  } else if (info.gateway_running) {
    if (els.winGwTitle) els.winGwTitle.textContent = "Windows Phone Gateway · Connected";
    if (els.winGwSub) els.winGwSub.textContent = `${diskText} · ${info.tailscale_ip}:8791`;
  } else {
    if (els.winGwTitle) els.winGwTitle.textContent = "Windows Phone Gateway · Starting…";
    if (els.winGwSub) els.winGwSub.textContent = `${diskText} · ${info.tailscale_ip}:8791`;
  }
}

async function pingMesh() {
  const enabled = state.nodes.filter((n) => n.enabled !== false && n.id !== "msi-workstation");
  const msi = pollMsiState();

  const overviewPromise = invoke("get_storage_overview", { targets: state.storageTargets })
    .then((list) => {
      for (const item of list || []) {
        state.storageOverviewById[item.id] = item;
      }
      const sam = state.storageOverviewById["samsung-storage"];
      if (sam) {
        if (els.samsungLed) els.samsungLed.classList.toggle("online", Boolean(sam.online));
        if (els.samsungStatusPill) {
          els.samsungStatusPill.className = sam.online ? "pill pill-online" : "pill";
          els.samsungStatusPill.textContent = sam.online ? "Connected" : "Offline";
        }
        applyStorageMeter(
          els.homeSamsungStorageText,
          els.homeSamsungStorageBar,
          sam.storage,
          sam.online ? (sam.ram ? `Online · RAM ${sam.ram}` : "Connected · Tap Open storage") : "Offline · Check Tailscale & Termux"
        );
      }
      const mac = state.storageOverviewById["macbook-vault"];
      if (mac) {
        state.macVaultOnline = Boolean(mac.online);
        if (els.macCloudLed) els.macCloudLed.classList.toggle("online", Boolean(mac.online));
        if (mac.storage) {
          applyStorageMeter(els.homeMacStorageText, els.homeMacStorageBar, mac.storage, "");
        } else if (!mac.online) {
          applyStorageMeter(
            els.homeMacStorageText,
            els.homeMacStorageBar,
            null,
            state.healthById["macbook-air"]?.online ? "Vault paused while MacBook AI runs" : "Offline · Check Tailscale"
          );
        }
      }
      renderHomeStatus();
    })
    .catch(() => {});

  const gwPromise = invoke("get_gateway_info")
    .then(renderGatewayStrip)
    .catch(() => {});

  if (enabled.length > 0) {
    try {
      const results = await invoke("check_mesh_health", { nodes: enabled });
      for (const r of results) {
        state.healthById[r.id] = r;
      }
      renderHomeStatus();
      renderAiStatus();
    } catch (err) {
      logDebug(`Health check error: ${err}`);
    }
  }
  await Promise.allSettled([msi, overviewPromise, gwPromise]);
}

let msiProbe;
let msiGeneration = 0;
async function pollMsiState() {
  if (msiProbe || state.msiCommand) return msiProbe;
  const generation = msiGeneration;
  msiProbe = invoke("msi_server_state")
    .then(result => {
      if (generation !== msiGeneration) return;
      state.msiPhase = result.ok ? result.state : "unavailable";
      if (!result.ok) logDebug(result.message);
    })
    .catch(error => {
      if (generation !== msiGeneration) return;
      state.msiPhase = "unavailable";
      logDebug(String(error));
    })
    .finally(() => {
      msiProbe = null;
      renderHomeStatus();
      renderAiStatus();
    });
  return msiProbe;
}

async function changeMsiState(start) {
  if (state.msiCommand) return;
  msiGeneration++;
  state.msiCommand = start ? "starting" : "stopping";
  renderHomeStatus();
  setStatusLog(start ? "Starting MSI AI…" : "Stopping MSI AI…");
  try {
    const result = await invoke(start ? "start_msi_server" : "stop_msi_server");
    if (result.ok) state.msiPhase = result.state;
    setStatusLog(result.message);
  } catch (error) {
    setStatusLog(String(error));
  } finally {
    state.msiCommand = null;
    renderHomeStatus();
    renderAiStatus();
    pollMsiState();
  }
}

async function refreshMacMeshStatus() {
  try {
    const res = await invoke("macbook_mode", { modeArg: "status" });
    if (res.ok) {
      if (res.active_mode) {
        els.meshModePill.textContent = `Mac: ${res.active_mode}`;
      }
      if (res.ai_status) {
        const up = res.ai_status.toUpperCase().startsWith("UP");
        els.homeMacAiTag.textContent = `AI :8080 · ${up ? "UP" : "DOWN"}`;
        els.homeMacAiTag.classList.toggle("is-on", up);
      }
      if (res.vault_status) {
        const up = res.vault_status.toUpperCase().startsWith("UP");
        els.homeMacVaultTag.textContent = `Vault :8005 · ${up ? "UP" : "DOWN"}`;
        els.homeMacVaultTag.classList.toggle("is-on", up);
        if (els.macCloudLed) els.macCloudLed.classList.toggle("online", up);
      }
      if (res.disk) {
        els.statDisk.textContent = res.disk;
        const macOv = state.storageOverviewById["macbook-vault"];
        if (!macOv?.storage && els.homeMacStorageText) {
          els.homeMacStorageText.textContent = `Disk: ${res.disk}`;
        }
      }
      if (res.ram) els.statRam.textContent = res.ram;
      if (res.temp) {
        els.statTemp.textContent = res.fan ? `${res.temp} · ${res.fan}` : res.temp;
      }
      if (res.model_name) state.activeMacModel = res.model_name;
      logDebug(`Mac status: ${res.output.replace(/\n/g, " | ")}`);
    }
    return res;
  } catch (err) {
    logDebug(`Mac status error: ${err}`);
    return null;
  }
}

function renderHomeStatus() {
  const macH = state.healthById["macbook-air"];
  const macOv = state.storageOverviewById["macbook-vault"];
  const vaultUp = Boolean(macOv?.online || state.macVaultOnline);
  if (els.macAiLed) els.macAiLed.classList.toggle("online", Boolean(macH?.online));
  if (els.macCloudLed) els.macCloudLed.classList.toggle("online", vaultUp);
  els.openMacAiBtn.textContent = macH?.online ? "Open chat" : "Start AI";
  document.getElementById("mac-stop-home-btn").classList.toggle("hidden", !macH?.online);
  if (macH?.online) {
    els.macbookHealthPill.className = "pill";
    els.macbookHealthPill.textContent = "Vault paused (AI on)";
  } else if (macOv?.auth_required) {
    els.macbookHealthPill.className = "pill pill-online";
    els.macbookHealthPill.textContent = "Connected (Login)";
  } else if (vaultUp) {
    els.macbookHealthPill.className = "pill pill-online";
    els.macbookHealthPill.textContent = "Connected";
  } else {
    els.macbookHealthPill.className = "pill";
    els.macbookHealthPill.textContent = "Offline";
  }

  const phase = state.msiCommand || state.msiPhase;
  const ready = phase === "ready";
  els.msiLed.classList.toggle("online", ready);
  els.msiStartBtn.classList.toggle("hidden", phase !== "stopped");
  els.msiStopBtn.classList.toggle("hidden", !ready);
  els.msiChatBtn.classList.toggle("hidden", !ready);
  els.msiStatusText.textContent = {
    ready: "Ready", starting: "Starting…", stopping: "Stopping…", stopped: "Server stopped",
    checking: "Checking status…", unavailable: "Windows status unavailable",
  }[phase];

  const samsung = getStorageTarget("samsung-storage");
  if (samsung) {
    try {
      els.samsungIpLabel.textContent = new URL(samsung.base_url).host;
    } catch {
      els.samsungIpLabel.textContent = samsung.base_url;
    }
  }
}

/* ==================== NATIVE FILE MANAGER ==================== */

async function openStorage(targetId) {
  state.activeStorageId = targetId;
  state.filesPath = "";
  state.fileFilter = "";
  els.fileFilterInput.value = "";
  const target = getStorageTarget(targetId);
  if (!target) return;

  const isMac = targetId === "macbook-vault";
  showView("storage", target.label);
  els.storageTitle.textContent = target.label;
  els.storageUrlLabel.textContent = target.base_url;
  els.macbookStatsGrid.classList.toggle("hidden", !isMac);
  document.getElementById('samsung-stats-grid').classList.toggle('hidden', isMac);
  if (!isMac) refreshSamsungStorage(target);
  renderQuickPaths(target);
  renderBreadcrumbs("");

  if (isMac) {
    setStatusLog("Connecting to MacBook Cloud...");
    const alreadyOnline = await invoke("check_storage_online", { baseUrl: target.base_url }).catch(() => false);
    if (!alreadyOnline) {
      els.fileList.innerHTML = `
        <div class="empty-state">
          <div class="empty-title">Starting MacBook Cloud Vault</div>
          <p class="empty-desc">Switching MacBook to vault-only mode over Tailscale SSH...</p>
        </div>
      `;
      const modeRes = await invoke("macbook_mode", { modeArg: "vault-only" });
      if (modeRes.ok) {
        els.vaultModePill.textContent = "vault-only";
        els.vaultModePill.className = "pill pill-online";
        els.meshModePill.textContent = "Mac: vault-only";
        setStatusLog("MacBook Cloud Vault is active.", modeRes.output);
      } else {
        setStatusLog("Could not reach MacBook via SSH; trying HTTP directly...", modeRes.output);
      }
    } else {
      els.vaultModePill.textContent = "online";
      els.vaultModePill.className = "pill pill-online";
    }
    refreshMacMeshStatus();
    stopStatsPolling();
    state.statsTimer = setInterval(refreshMacMeshStatus, 10000);
  } else {
    setStatusLog(`Opening ${target.label}...`);
  }

  await loadRemoteDirectory("");
}

function renderQuickPaths(target) {
  els.quickPathsRow.innerHTML = "";
  for (const qp of target.quick_paths || []) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `btn btn-subtle quick-path-btn${state.filesPath === qp.path ? " active" : ""}`;
    btn.textContent = qp.label === "MeshCloud" ? "Vault" : qp.label === "Root" ? "All files" : qp.label;
    btn.addEventListener("click", () => loadRemoteDirectory(qp.path));
    els.quickPathsRow.appendChild(btn);
  }
}

function renderBreadcrumbs(path) {
  els.filesBreadcrumb.innerHTML = "";
  const rootBtn = document.createElement("button");
  rootBtn.type = "button";
  rootBtn.className = `crumb-link${!path ? " is-current" : ""}`;
  rootBtn.textContent = state.activeStorageId === "macbook-vault" ? "MacBook Cloud / Vault" : "Samsung / Internal storage";
  rootBtn.addEventListener("click", () => loadRemoteDirectory(""));
  els.filesBreadcrumb.appendChild(rootBtn);

  if (!path) return;
  const parts = path.split("/").filter(Boolean);
  let acc = "";
  parts.forEach((part, idx) => {
    const sep = document.createElement("span");
    sep.className = "crumb-sep";
    sep.textContent = "/";
    els.filesBreadcrumb.appendChild(sep);

    acc = acc ? `${acc}/${part}` : part;
    const targetPath = acc;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `crumb-link${idx === parts.length - 1 ? " is-current" : ""}`;
    btn.textContent = part;
    btn.addEventListener("click", () => loadRemoteDirectory(targetPath));
    els.filesBreadcrumb.appendChild(btn);
  });
}

function formatBytes(bytes) {
  if (bytes == null) return "";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let val = bytes / 1024;
  let i = 0;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i++;
  }
  return `${val.toFixed(val >= 100 ? 0 : 1)} ${units[i]}`;
}

function formatSpeed(bps) {
  if (!bps || bps <= 0) return "0 KB/s";
  return `${formatBytes(bps)}/s`;
}

function updateTransferBar(p) {
  if (state.transferHideTimer) {
    clearTimeout(state.transferHideTimer);
    state.transferHideTimer = null;
  }
  els.transferCard.classList.remove("hidden");
  const verb = p.error ? "Transfer failed" : p.kind === "upload"
    ? (p.done ? "Uploaded" : "Uploading") : (p.done ? "Downloaded" : "Downloading");
  const totalTxt = p.total_bytes ? ` / ${formatBytes(p.total_bytes)}` : "";
  const pct =
    p.total_bytes && p.total_bytes > 0
      ? Math.min(100, Math.round((p.bytes_done / p.total_bytes) * 100))
      : p.done
      ? 100
      : 0;

  const track = els.transferBarFill.parentElement;
  track.classList.toggle("indeterminate", !p.total_bytes && !p.done && !p.error);
  if (p.total_bytes && !p.error || p.done) track.setAttribute("aria-valuenow", pct);
  else track.removeAttribute("aria-valuenow");
  els.transferLabel.textContent = p.error ? `${verb} · ${p.file_name}` :
    `${verb} ${p.file_name} · ${formatBytes(p.bytes_done)}${totalTxt}${p.total_bytes || p.done ? ` · ${pct}%` : ""}`;
  els.transferSpeed.textContent = p.error ? "" : formatSpeed(p.speed_bps);
  els.transferBarFill.style.width = `${pct}%`;

  if (p.done || p.error) {
    if (p.done && p.kind === "download" && state.lastSavedPath) {
      els.transferOpenBtn.classList.remove("hidden");
    }
    state.transferHideTimer = setTimeout(() => {
      els.transferCard.classList.add("hidden");
    }, 8000);
  } else {
    els.transferOpenBtn.classList.add("hidden");
  }
}

function openAuthModal(target) {
  els.authUserInput.value = target.username || "aryan";
  els.authPassInput.value = target.password || "";
  els.authModal.classList.remove("hidden");
  els.authPassInput.focus();
}

async function loadRemoteDirectory(path) {
  const target = getStorageTarget(state.activeStorageId);
  if (!target || state.filesBusy) return;

  const baseUrl = target.base_url.replace(/\/+$/, "");
  state.filesPath = path;
  state.fileFilter = "";
  state.selectedPaths.clear();
  state.selectionMode = false;
  updateSelectionBar();
  els.fileFilterInput.value = "";
  renderQuickPaths(target);
  renderBreadcrumbs(path);
  els.filesUpBtn.disabled = !path;
  state.filesBusy = true;
  els.storageRefreshBtn.disabled = true;
  els.fileList.innerHTML = `
    <div class="empty-state">
      <div class="empty-title">Loading ${escapeHtml(target.label)}...</div>
      <p class="empty-desc mono">/${escapeHtml(path)}</p>
    </div>
  `;

  try {
    const listing = await invoke("list_remote_files", {
      baseUrl,
      path,
      username: target.username || null,
      password: target.password || null,
    });
    state.currentEntries = listing.entries || [];
    if (listing.storage) {
      state.storageOverviewById[target.id] = {
        ...(state.storageOverviewById[target.id] || { id: target.id }),
        online: true,
        storage: listing.storage,
      };
      if (target.id === "samsung-storage") {
        applyStorageMeter(els.homeSamsungStorageText, els.homeSamsungStorageBar, listing.storage, "");
      } else if (target.id === "macbook-vault") {
        applyStorageMeter(els.homeMacStorageText, els.homeMacStorageBar, listing.storage, "");
      }
    }
    renderFileList(state.currentEntries, target);
    setStatusLog(`Loaded ${state.currentEntries.length} item(s) in /${path || ""}.`);
  } catch (err) {
    state.currentEntries = [];
    const msg = String(err);
    if (msg.includes("AUTH_REQUIRED")) {
      els.fileList.innerHTML = `
        <div class="empty-state">
          <div class="empty-title">Authentication Required</div>
          <p class="empty-desc">Enter your MacBook Vault credentials to access files.</p>
          <div style="margin-top:12px">
            <button type="button" class="btn btn-primary" id="inline-signin-btn">Sign In</button>
          </div>
        </div>
      `;
      document
        .getElementById("inline-signin-btn")
        ?.addEventListener("click", () => openAuthModal(target));
      openAuthModal(target);
    } else if (target.id === "samsung-storage") {
      els.fileList.innerHTML = `
        <div class="empty-state">
          <div class="empty-title">Samsung Storage Asleep or Unreachable</div>
          <p class="empty-desc">
            Could not reach <span class="mono">${escapeHtml(baseUrl)}</span>.
          </p>
          <div style="margin-top:12px;display:flex;gap:8px;justify-content:center">
            <button type="button" class="btn btn-primary" id="wake-samsung-btn">Wake / Retry</button>
          </div>
        </div>
      `;
      document.getElementById("wake-samsung-btn")?.addEventListener("click", async () => {
        setStatusLog("Attempting to wake Samsung Storage...");
        const res = await invoke("wake_samsung_storage", { hostUrl: baseUrl });
        setStatusLog(res.message);
        setTimeout(() => loadRemoteDirectory(state.filesPath), 1200);
      });
    } else {
      els.fileList.innerHTML = `
        <div class="empty-state">
          <div class="empty-title">Storage Unavailable</div>
          <p class="empty-desc">${escapeHtml(msg)}</p>
        </div>
      `;
    }
  } finally {
    state.filesBusy = false;
    els.storageRefreshBtn.disabled = false;
  }
}

function isVideoFile(name) {
  return /\.(mp4|mkv|webm|mov|avi|m4v)$/i.test(name || "");
}

function isAudioFile(name) {
  return /\.(mp3|wav|flac|ogg|m4a|aac|opus)$/i.test(name || "");
}

function isImageFile(name) {
  return /\.(jpg|jpeg|png|webp|gif|bmp)$/i.test(name || "");
}

function isPdfFile(name) {
  return /\.pdf$/i.test(name || "");
}

function isTextFile(name) {
  return /\.(txt|md|json|log|csv|py|js|ts|rs|html|css|xml|yaml|yml|sh|bat|ps1|ini|conf)$/i.test(name || "");
}

function getMediaStreamUrl(target, entry) {
  const baseUrl = target.base_url.replace(/\/+$/, "");
  const cleanPath = String(entry.path || "").replace(/^\/+/, "");
  const direct = `${baseUrl}/${cleanPath.split("/").map(encodeURIComponent).join("/")}`;
  if (state.mediaProxyPort > 0) {
    return `http://127.0.0.1:${state.mediaProxyPort}/stream?url=${encodeURIComponent(direct)}`;
  }
  return direct;
}

function updateSelectionBar() {
  const count = state.selectedPaths.size;
  if (count > 0 || state.selectionMode) {
    els.selectionBar.classList.remove("hidden");
    els.selectionCount.textContent = `${count} selected`;
  } else {
    els.selectionBar.classList.add("hidden");
  }
  const visibleCount = state.currentEntries.length;
  els.selectAllBtn.textContent =
    visibleCount > 0 && count === visibleCount ? "Deselect All" : "Select All";
}

function toggleSelectEntry(entry) {
  if (state.selectedPaths.has(entry.path)) {
    state.selectedPaths.delete(entry.path);
  } else {
    state.selectedPaths.add(entry.path);
  }
  if (state.selectedPaths.size === 0) state.selectionMode = false;
  updateSelectionBar();
  const target = getStorageTarget(state.activeStorageId);
  if (target) renderFileList(state.currentEntries, target);
}

function attachLongPress(el, entry) {
  let timer = null;
  let fired = false;
  const start = () => {
    fired = false;
    timer = setTimeout(() => {
      fired = true;
      state.selectionMode = true;
      state.selectedPaths.add(entry.path);
      updateSelectionBar();
      const target = getStorageTarget(state.activeStorageId);
      if (target) renderFileList(state.currentEntries, target);
    }, 450);
  };
  const cancel = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };
  el.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || e.target.closest("button") || e.target.closest("input")) return;
    start();
  });
  el.addEventListener("pointerup", cancel);
  el.addEventListener("pointerleave", cancel);
  el.addEventListener("pointercancel", cancel);
  el.addEventListener("click", (e) => {
    if (fired) {
      e.preventDefault();
      e.stopImmediatePropagation();
      fired = false;
    }
  }, true);
}

async function downloadSingleEntry(entry, target) {
  const baseUrl = target.base_url.replace(/\/+$/, "");
  const progress = { kind: "download", file_name: entry.name, bytes_done: 0 };
  updateTransferBar(progress);
  const res = await invoke("download_remote_file", {
    baseUrl,
    remotePath: entry.path,
    fileName: entry.name,
    username: target.username || null,
    password: target.password || null,
  });
  state.lastSavedPath = res.saved_path;
  els.transferOpenBtn.classList.remove("hidden");
  els.statusOpenFileBtn.classList.remove("hidden");
  setStatusLog(
    `Saved ${entry.name} (${formatBytes(res.bytes)}) at ${formatSpeed(res.speed_bps)}.`
  );
  return res;
}

function openMediaPreview(entry, target) {
  const fileEntries = state.currentEntries.filter((e) => !e.is_dir);
  state.previewList = fileEntries;
  state.previewIndex = Math.max(
    0,
    fileEntries.findIndex((e) => e.path === entry.path)
  );
  renderMediaPreview(target);
  els.mediaModal.classList.remove("hidden");
}

function renderMediaPreview(target) {
  const entry = state.previewList[state.previewIndex];
  if (!entry) return;
  els.mediaModalTitle.textContent = entry.name;
  els.mediaPrevBtn.disabled = state.previewIndex <= 0;
  els.mediaNextBtn.disabled = state.previewIndex >= state.previewList.length - 1;
  const streamUrl = getMediaStreamUrl(target, entry);

  els.mediaStage.innerHTML = "";
  if (isVideoFile(entry.name)) {
    const video = document.createElement("video");
    video.controls = true;
    video.autoplay = true;
    video.playsInline = true;
    video.preload = "metadata";
    video.src = streamUrl;
    els.mediaStage.appendChild(video);
  } else if (isAudioFile(entry.name)) {
    const wrap = document.createElement("div");
    wrap.style.cssText = "width:90%;padding:28px 16px;text-align:center;";
    const title = document.createElement("div");
    title.className = "mono";
    title.style.marginBottom = "14px";
    title.textContent = `♪ ${entry.name}`;
    const audio = document.createElement("audio");
    audio.controls = true;
    audio.autoplay = true;
    audio.style.width = "100%";
    audio.src = streamUrl;
    wrap.append(title, audio);
    els.mediaStage.appendChild(wrap);
  } else if (isImageFile(entry.name)) {
    const img = document.createElement("img");
    img.src = streamUrl;
    img.alt = entry.name;
    els.mediaStage.appendChild(img);
  } else if (isPdfFile(entry.name)) {
    const frame = document.createElement("iframe");
    frame.src = streamUrl;
    frame.style.cssText = "width:100%;height:66vh;border:0;background:#111;";
    els.mediaStage.appendChild(frame);
  } else if (isTextFile(entry.name)) {
    const pre = document.createElement("pre");
    pre.className = "mono";
    pre.style.cssText = "width:100%;max-height:66vh;overflow:auto;padding:14px;margin:0;font-size:12px;color:#e2e8f0;white-space:pre-wrap;";
    pre.textContent = "Loading preview...";
    els.mediaStage.appendChild(pre);
    fetch(streamUrl)
      .then((r) => r.text())
      .then((t) => { pre.textContent = t.slice(0, 60000); })
      .catch((e) => { pre.textContent = `Preview unavailable: ${e}`; });
  } else {
    const box = document.createElement("div");
    box.style.cssText = "padding:32px;text-align:center;";
    const sizeTxt = entry.size_label || formatBytes(entry.size_bytes) || "Unknown size";
    box.innerHTML = `<div class="mono" style="font-size:14px;margin-bottom:8px;">${escapeHtml(entry.name)}</div><div class="mono" style="color:#9aa5b5;font-size:12px;">Size: ${escapeHtml(sizeTxt)}<br/>Click Download above to save this file to your PC.</div>`;
    els.mediaStage.appendChild(box);
  }
}

function closeMediaPreview() {
  els.mediaStage.innerHTML = "";
  els.mediaModal.classList.add("hidden");
}

function renderFileList(entries, target) {
  const baseUrl = target.base_url.replace(/\/+$/, "");
  const query = state.fileFilter.trim().toLowerCase();
  const visible = query
    ? entries.filter((e) => e.name.toLowerCase().includes(query))
    : entries;

  updateSelectionBar();

  if (!visible || visible.length === 0) {
    els.fileList.classList.remove("grid-view");
    els.fileList.innerHTML = `
      <div class="empty-state">
        <div class="empty-title">${query ? "No Matching Items" : "Empty Folder"}</div>
        <p class="empty-desc">${query ? "Try clearing the filter." : "No files or subfolders here."}</p>
      </div>
    `;
    return;
  }

  els.fileList.classList.toggle("grid-view", state.viewMode === "grid");
  els.fileList.innerHTML = "";

  for (const entry of visible) {
    const isSelected = state.selectedPaths.has(entry.path);
    const isMedia =
      !entry.is_dir &&
      (isVideoFile(entry.name) || isAudioFile(entry.name) || isImageFile(entry.name));

    if (state.viewMode === "grid") {
      const card = document.createElement("div");
      card.className = `grid-card${isSelected ? " is-selected" : ""}`;

      if (state.selectionMode || isSelected) {
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.className = "select-check grid-check";
        cb.checked = isSelected;
        cb.addEventListener("click", (e) => {
          e.stopPropagation();
          toggleSelectEntry(entry);
        });
        card.appendChild(cb);
      }

      const thumb = document.createElement("div");
      thumb.className = "grid-thumb";
      if (!entry.is_dir && isImageFile(entry.name)) {
        const img = document.createElement("img");
        img.loading = "lazy";
        img.src = getMediaStreamUrl(target, entry);
        img.alt = entry.name;
        thumb.appendChild(img);
      } else if (entry.is_dir) {
        thumb.textContent = "📁 Folder";
      } else if (isVideoFile(entry.name)) {
        thumb.textContent = "▶ Video";
      } else {
        thumb.textContent = "📄 File";
      }

      const nameEl = document.createElement("div");
      nameEl.className = "grid-name";
      nameEl.title = entry.name;
      nameEl.textContent = entry.name;

      card.append(thumb, nameEl);
      attachLongPress(card, entry);
      card.addEventListener("click", () => {
        if (state.selectionMode) {
          toggleSelectEntry(entry);
        } else if (entry.is_dir) {
          loadRemoteDirectory(entry.path);
        } else {
          openMediaPreview(entry, target);
        }
      });
      els.fileList.appendChild(card);
      continue;
    }

    const row = document.createElement("div");
    row.className = `file-row${entry.is_dir ? " is-dir" : ""}${isSelected ? " is-selected" : ""}`;

    const sizeText = entry.is_dir
      ? ""
      : entry.size_label || formatBytes(entry.size_bytes);

    row.innerHTML = `
      <div class="file-main">
        <i class="desk-icon ${entry.is_dir ? "icon-folder" : "icon-file"}" aria-hidden="true"></i>
        <span class="file-name" title="${escapeHtml(entry.name)}">${escapeHtml(entry.name)}</span>
      </div>
      <span class="file-kind">${entry.is_dir ? "Folder" : isVideoFile(entry.name) ? "Video" : isAudioFile(entry.name) ? "Audio" : isImageFile(entry.name) ? "Photo" : "File"}</span>
      <span class="file-size">${escapeHtml(sizeText || "—")}</span>
      <div class="file-right"></div>
    `;

    if (state.selectionMode || isSelected) {
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.className = "select-check";
      cb.checked = isSelected;
      cb.addEventListener("click", (e) => {
        e.stopPropagation();
        toggleSelectEntry(entry);
      });
      row.querySelector(".file-main").prepend(cb);
    }

    attachLongPress(row, entry);
    const actions = row.querySelector(".file-right");
    const menu = document.createElement("div");
    menu.className = "file-menu";
    menu.setAttribute("popover", "auto");
    menu.addEventListener("click", event => {
      event.stopPropagation();
      if (event.target.closest("button") && menu.matches(":popover-open")) menu.hidePopover();
    });
    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "btn btn-ghost file-more";
    trigger.textContent = "⋯";
    trigger.setAttribute("aria-label", `Actions for ${entry.name}`);
    trigger.addEventListener("click", event => {
      event.stopPropagation();
      if (menu.matches(":popover-open")) { menu.hidePopover(); return; }
      menu.showPopover();
      const anchor = trigger.getBoundingClientRect();
      menu.style.left = Math.max(8, anchor.right - menu.offsetWidth) + "px";
      const top = anchor.bottom + menu.offsetHeight + 12 < window.innerHeight ? anchor.bottom + 4 : anchor.top - menu.offsetHeight - 4;
      menu.style.top = Math.max(8, top) + "px";
    });
    actions.append(trigger, menu);

    if (entry.is_dir) {
      row.tabIndex = 0;
      row.setAttribute('role', 'button');
      row.setAttribute('aria-label', `Open folder ${entry.name}`);
      row.addEventListener('keydown', event => {
        if ((event.key === 'Enter' || event.key === ' ') && event.target === row) {
          event.preventDefault();
          loadRemoteDirectory(entry.path);
        }
      });
      row.addEventListener("click", (e) => {
        if (e.target.closest("button")) return;
        loadRemoteDirectory(entry.path);
      });
    } else {
      row.style.cursor = "pointer";
      row.addEventListener("click", (e) => {
        if (e.target.closest("button") || e.target.closest("input")) return;
        if (state.selectionMode) {
          toggleSelectEntry(entry);
        } else {
          openMediaPreview(entry, target);
        }
      });
      const playBtn = document.createElement("button");
      playBtn.type = "button";
      playBtn.className = "btn btn-subtle btn-xs";
      playBtn.textContent = isVideoFile(entry.name) ? "Play Live" : isAudioFile(entry.name) ? "Play Song" : "Preview";
      playBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        openMediaPreview(entry, target);
      });
      menu.appendChild(playBtn);

      const dlBtn = document.createElement("button");
      dlBtn.type = "button";
      dlBtn.className = "btn btn-primary btn-xs";
      dlBtn.textContent = "Download";
      dlBtn.addEventListener("click", async (e) => {
        e.stopPropagation();
        dlBtn.disabled = true;
        dlBtn.textContent = "Saving...";
        const progress = { kind: "download", file_name: entry.name, bytes_done: 0 };
        updateTransferBar(progress);
        try {
          const res = await invoke("download_remote_file", {
            baseUrl,
            remotePath: entry.path,
            fileName: entry.name,
            username: target.username || null,
            password: target.password || null,
          });
          setStatusLog(
            `Saved ${entry.name} (${formatBytes(res.bytes)}) at ${formatSpeed(res.speed_bps)}.`
          );
          dlBtn.textContent = "Saved";
          setTimeout(() => {
            dlBtn.textContent = "Download";
            dlBtn.disabled = false;
          }, 1500);
        } catch (err) {
          updateTransferBar({ ...progress, error: true });
          setStatusLog(`Download failed: ${err}`);
          dlBtn.textContent = "Download";
          dlBtn.disabled = false;
        }
      });
      menu.appendChild(dlBtn);
    }

    const renameBtn = document.createElement("button");
    renameBtn.type = "button";
    renameBtn.className = "btn btn-ghost btn-xs";
    renameBtn.textContent = "Rename";
    renameBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      openPromptModal({ kind: "rename", entry });
    });
    menu.appendChild(renameBtn);

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "btn btn-stop btn-xs";
    delBtn.textContent = "Trash";
    delBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      state.pendingDelete = { entry, target };
      els.deleteConfirmText.textContent = `Move "${entry.name}" to Trash?`;
      els.deleteModal.classList.remove("hidden");
      els.confirmDeleteBtn.focus();
    });
    menu.appendChild(delBtn);

    els.fileList.appendChild(row);
  }
}

function openPromptModal(mode) {
  state.promptMode = mode;
  if (mode.kind === "mkdir") {
    els.promptModalTitle.textContent = "New Folder";
    els.promptFieldLabel.textContent = "Folder Name";
    els.promptTextInput.value = "";
    els.submitPromptBtn.textContent = "Create";
  } else {
    els.promptModalTitle.textContent = "Rename / Move";
    els.promptFieldLabel.textContent = "New Path or Name";
    els.promptTextInput.value = mode.entry.path;
    els.submitPromptBtn.textContent = "Save";
  }
  els.promptModal.classList.remove("hidden");
  els.promptTextInput.focus();
}

/* ==================== LLAMA.CPP WEB UI STATE & HELPERS ==================== */

function loadLlamaSettings() {
  try {
    const raw = localStorage.getItem("ai_mesh_llama_settings_v1");
    if (raw) {
      state.llamaSettings = { ...DEFAULT_LLAMA_SETTINGS, ...JSON.parse(raw) };
    }
  } catch {
    state.llamaSettings = { ...DEFAULT_LLAMA_SETTINGS };
  }
  updateSamplerSummary();
}

function saveLlamaSettings() {
  localStorage.setItem(
    "ai_mesh_llama_settings_v1",
    JSON.stringify(state.llamaSettings)
  );
  updateSamplerSummary();
}

function updateSamplerSummary() {
  const s = state.llamaSettings;
  els.samplerSummaryPill.textContent = `Temp ${s.temperature} · Top-K ${s.top_k} · Top-P ${s.top_p} · Output ${s.max_tokens === -1 ? "server limit" : s.max_tokens}`;
}

function openLlamaSettings() {
  const s = state.llamaSettings;
  els.setSystemPrompt.value = s.systemPrompt || "";
  els.setTemp.value = s.temperature;
  els.setTopK.value = s.top_k;
  els.setTopP.value = s.top_p;
  els.setMinP.value = s.min_p;
  els.setRepeatPenalty.value = s.repeat_penalty;
  els.setMaxTokens.value = s.max_tokens;
  els.setSeed.value = s.seed;
  els.setShowThinking.checked = Boolean(s.showThinking);
  els.llamaSettingsModal.classList.remove("hidden");
}

function loadConversations() {
  try {
    const raw = localStorage.getItem("ai_mesh_conversations_v1");
    state.conversations = raw ? JSON.parse(raw) : [];
  } catch {
    state.conversations = [];
  }
  if (state.conversations.length === 0) {
    createNewConversation(false);
  } else {
    state.activeConvId = state.conversations[0].id;
    state.messages = state.conversations[0].messages || [];
  }
  renderConversationList();
}

function saveConversations() {
  const active = state.conversations.find((c) => c.id === state.activeConvId);
  if (active) {
    active.messages = state.messages;
    const firstUser = state.messages.find((m) => m.role === "user");
    if (firstUser && active.title === "New Chat") {
      active.title = firstUser.content.slice(0, 32).replace(/\s+/g, " ");
    }
  }
  localStorage.setItem(
    "ai_mesh_conversations_v1",
    JSON.stringify(state.conversations.slice(0, 30))
  );
  renderConversationList();
}

function createNewConversation(render = true) {
  const conv = {
    id: `conv-${Date.now()}`,
    title: "New Chat",
    messages: [],
  };
  state.conversations.unshift(conv);
  state.activeConvId = conv.id;
  state.messages = conv.messages;
  if (render) {
    saveConversations();
    renderChat();
  }
}

function renderConversationList() {
  els.llamaConvList.innerHTML = "";
  for (const conv of state.conversations) {
    const row = document.createElement("div");
    row.className = `conv-item${conv.id === state.activeConvId ? " active" : ""}`;
    row.innerHTML = `<span class="conv-title" title="${escapeHtml(conv.title)}">${escapeHtml(conv.title)}</span>`;
    row.addEventListener("click", () => {
      state.activeConvId = conv.id;
      state.messages = conv.messages || [];
      renderConversationList();
      renderChat();
    });

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "btn btn-ghost btn-xs";
    delBtn.textContent = "×";
    delBtn.title = "Delete chat";
    delBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      state.conversations = state.conversations.filter((c) => c.id !== conv.id);
      if (state.conversations.length === 0) {
        createNewConversation(false);
      } else if (state.activeConvId === conv.id) {
        state.activeConvId = state.conversations[0].id;
        state.messages = state.conversations[0].messages || [];
      }
      saveConversations();
      renderChat();
    });
    row.appendChild(delBtn);
    els.llamaConvList.appendChild(row);
  }
}

function renderFormattedText(rawText) {
  const container = document.createElement("div");
  container.className = "msg-body";

  let text = String(rawText ?? "");
  const thinkMatch = text.match(/<think>([\s\S]*?)<\/think>/i);
  if (thinkMatch) {
    const thinkContent = thinkMatch[1].trim();
    text = text.replace(thinkMatch[0], "").trim();
    if (state.llamaSettings.showThinking && thinkContent) {
      const details = document.createElement("details");
      details.className = "think-block";
      details.innerHTML = `<summary>Thinking Process</summary><div class="think-body">${escapeHtml(thinkContent)}</div>`;
      container.appendChild(details);
    }
  }

  const parts = text.split(/(```[\s\S]*?```)/g);
  for (const part of parts) {
    if (part.startsWith("```") && part.endsWith("```")) {
      const inner = part.slice(3, -3);
      const nlIdx = inner.indexOf("\n");
      const lang = nlIdx !== -1 ? inner.slice(0, nlIdx).trim() : "code";
      const code = nlIdx !== -1 ? inner.slice(nlIdx + 1) : inner;

      const wrap = document.createElement("div");
      wrap.className = "code-block-wrap";
      wrap.innerHTML = `
        <div class="code-block-head">
          <span>${escapeHtml(lang || "code")}</span>
          <button type="button" class="btn btn-ghost btn-xs copy-code-btn">Copy</button>
        </div>
        <pre class="code-block-pre">${escapeHtml(code)}</pre>
      `;
      wrap.querySelector(".copy-code-btn").addEventListener("click", async (e) => {
        await navigator.clipboard.writeText(code);
        e.target.textContent = "Copied";
        setTimeout(() => (e.target.textContent = "Copy"), 1000);
      });
      container.appendChild(wrap);
    } else if (part) {
      const span = document.createElement("span");
      const formatted = escapeHtml(part)
        .replace(/`([^`]+)`/g, '<code class="inline-code">$1</code>')
        .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
      span.innerHTML = formatted;
      container.appendChild(span);
    }
  }

  return container;
}

/* ==================== AI VIEW ==================== */

async function loadMacBookModels() {
  const selects = [els.macModelSelect, els.homeMacModelSelect].filter(Boolean);
  for (const s of selects) {
    s.disabled = true;
    s.innerHTML = `<option value="">Loading models...</option>`;
  }
  try {
    const models = await invoke("macbook_models");
    for (const s of selects) s.innerHTML = "";
    if (!models || models.length === 0) {
      for (const s of selects) s.innerHTML = `<option value="">No GGUF models found</option>`;
      if (els.homeMacModelsLabel) els.homeMacModelsLabel.textContent = "No GGUF models found";
      return;
    }
    if (els.homeMacModelsLabel) {
      els.homeMacModelsLabel.textContent = `${models.length} model(s) installed`;
    }
    for (const m of models) {
      for (const s of selects) {
        const opt = document.createElement("option");
        opt.value = m.name;
        opt.textContent = `${m.name}${m.size ? ` (${m.size})` : ""}${m.active ? " · Active" : ""}`;
        if (m.active) opt.selected = true;
        s.appendChild(opt);
      }
      if (m.active) state.activeMacModel = m.name;
    }
  } catch (err) {
    for (const s of selects) s.innerHTML = `<option value="">SSH unavailable</option>`;
    if (els.homeMacModelsLabel) els.homeMacModelsLabel.textContent = "Llama Chat (SSH offline)";
    logDebug(`Load MacBook models error: ${err}`);
  } finally {
    for (const s of selects) s.disabled = false;
  }
}

function openMacBookAi() {
  state.aiTargetNodeId = "macbook-air";
  showView("ai", "MacBook Air · Llama Chat");
  els.macbookAiBar.classList.remove("hidden");
  els.macModelSelect.classList.remove("hidden");
  els.macModelRefreshBtn.classList.remove("hidden");
  els.aiBarTitle.textContent = "MacBook AI Mode (:8080)";
  els.aiEndpointPill.textContent = "http://100.126.122.104:8080";
  els.aiStopBtn.classList.remove("hidden");
  els.aiActiveModel.textContent = "Starting AI mode (stopping Vault)...";
  els.aiActiveLed.classList.remove("online");
  renderChat();

  openReadyChat("macbook-air");
  loadMacBookModels();
}

function openMsiAi() {
  state.aiTargetNodeId = "msi-workstation";
  showView("ai", "MSI Workstation · Llama Chat");
  openReadyChat("msi-workstation");
  els.macbookAiBar.classList.remove("hidden");
  els.macModelSelect.classList.add("hidden");
  els.macModelRefreshBtn.classList.add("hidden");
  els.aiBarTitle.textContent = "MSI Local AI (:8080)";
  els.aiEndpointPill.textContent = "http://127.0.0.1:8080";
  els.aiStopBtn.classList.add("hidden");
  renderChat();
  pingMesh();
}

function renderAiStatus() {
  const targetH = state.healthById[state.aiTargetNodeId];
  const local = state.aiTargetNodeId === "msi-workstation";
  const isOnline = local ? state.msiPhase === "ready" && !state.msiCommand : Boolean(targetH?.online);
  els.aiActiveLed.classList.toggle("online", isOnline);
  const label =
    state.aiTargetNodeId === "msi-workstation"
      ? "Qwen3.5-9B (Local)"
      : state.activeMacModel || "llama-server";
  if (isOnline) {
    els.aiActiveModel.textContent = local ? `${label} · Online` : `${label} · Online (${targetH.latency_ms} ms)`;
  } else {
    els.aiActiveModel.textContent = "Offline / Starting...";
  }
}

function mountLlamaChat() {
  const node = getNode(state.aiTargetNodeId);
  const frame = document.getElementById('native-llama-frame');
  const url = node.url.replace(/\/+$/, '') + '/';
  if (frame.getAttribute("src") !== url) frame.src = url;
}

let chatAttempt = 0;
let macStarting;
async function openReadyChat(nodeId) {
  const attempt = ++chatAttempt;
  const stillHere = () => attempt === chatAttempt && state.currentView === "ai" && state.aiTargetNodeId === nodeId;
  const startup = document.getElementById("chat-startup");
  const title = document.getElementById("chat-startup-title");
  const detail = document.getElementById("chat-startup-detail");
  const retry = document.getElementById("chat-retry");
  const frame = document.getElementById("native-llama-frame");
  const node = getNode(nodeId);
  if (!node) return;
  const ready = () => invoke("llama_chat_ready", { local: nodeId === "msi-workstation" }).catch(() => false);
  startup.classList.remove("hidden");
  frame.classList.add("hidden");
  retry.classList.add("hidden");
  title.textContent = "Connecting to Llama Chat";
  detail.textContent = node.name;
  try {
    let online = await ready();
    if (!stillHere()) return;
    if (!online && nodeId === "macbook-air") {
      title.textContent = "Starting MacBook AI";
      detail.textContent = "Chat opens when the model is ready.";
      macStarting ||= invoke("macbook_mode", { modeArg: "ai-only" }).finally(() => { macStarting = null; });
      const mode = macStarting.then(result => result.ok ? null : result.output, error => String(error));
      let failure;
      mode.then(error => { failure = error; });
      for (let i = 0; i < 65 && !online && stillHere(); i++) {
        if (failure) throw Error(failure);
        await new Promise(resolve => setTimeout(resolve, 900));
        if (!stillHere()) return;
        online = await ready();
      }
    }
    if (!stillHere()) return;
    if (!online) throw Error("The AI server is not ready. Check the device and try again.");
    mountLlamaChat();
    startup.classList.add("hidden");
    frame.classList.remove("hidden");
  } catch (error) {
    if (!stillHere()) return;
    title.textContent = "Chat unavailable";
    detail.textContent = error.message;
    retry.onclick = () => openReadyChat(nodeId);
    retry.classList.remove("hidden");
  }
}

async function refreshSamsungStorage(target) {
  const used = document.getElementById('samsung-used');
  const free = document.getElementById('samsung-free');
  used.textContent = free.textContent = 'Checking…';
  try {
    const info = await invoke('samsung_live_stats', { baseUrl: target?.base_url || null });
    used.textContent = info.used || 'Unavailable';
    free.textContent = info.free || 'Unavailable';
    document.getElementById('samsung-total').textContent = info.total || 'Unavailable';
    document.getElementById('samsung-ram').textContent = info.ram || 'Unavailable';
  } catch {
    used.textContent = free.textContent = 'Device unreachable';
    document.getElementById('samsung-total').textContent = 'Unavailable';
    document.getElementById('samsung-ram').textContent = 'Unavailable';
  }
}

function renderChat() {
  if (state.messages.length === 0) {
    const label =
      state.aiTargetNodeId === "msi-workstation"
        ? "MSI Workstation (Local :8080)"
        : "MacBook Air (:8080)";
    els.chatStream.innerHTML = `
      <div class="empty-state">
        <div class="empty-title">${label}</div>
        <p class="empty-desc">llama.cpp Web UI ready. Configure samplers via ⚙ Settings or start chatting below.</p>
      </div>
    `;
    return;
  }

  els.chatStream.innerHTML = "";
  state.messages.forEach((m, idx) => {
    const div = document.createElement("div");
    div.className = `msg ${m.role}`;
    div.innerHTML = `
      <div class="msg-meta">
        <span class="msg-role">${escapeHtml(m.label)}</span>
        <div class="msg-meta-right">
          <span class="mono">${escapeHtml(m.telemetry || "")}</span>
        </div>
      </div>
    `;

    const actions = div.querySelector(".msg-meta-right");

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "btn btn-ghost btn-xs";
    copyBtn.textContent = "Copy";
    copyBtn.addEventListener("click", async () => {
      await navigator.clipboard.writeText(m.content);
      copyBtn.textContent = "Copied";
      setTimeout(() => (copyBtn.textContent = "Copy"), 1000);
    });
    actions.appendChild(copyBtn);

    if (m.role === "user") {
      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "btn btn-ghost btn-xs";
      editBtn.textContent = "Edit";
      editBtn.addEventListener("click", () => {
        els.promptInput.value = m.content;
        state.messages = state.messages.slice(0, idx);
        saveConversations();
        renderChat();
        els.promptInput.focus();
      });
      actions.appendChild(editBtn);
    }

    if (m.role === "assistant" && idx === state.messages.length - 1) {
      const regenBtn = document.createElement("button");
      regenBtn.type = "button";
      regenBtn.className = "btn btn-ghost btn-xs";
      regenBtn.textContent = "Regenerate";
      regenBtn.addEventListener("click", () => regenerateLast());
      actions.appendChild(regenBtn);
    }

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "btn btn-ghost btn-xs";
    delBtn.textContent = "×";
    delBtn.title = "Delete message";
    delBtn.addEventListener("click", () => {
      state.messages.splice(idx, 1);
      saveConversations();
      renderChat();
    });
    actions.appendChild(delBtn);

    div.appendChild(renderFormattedText(m.content));
    els.chatStream.appendChild(div);
  });
  els.chatStream.scrollTop = els.chatStream.scrollHeight;
}

async function runCompletion() {
  const target = getNode(state.aiTargetNodeId);
  if (!target || state.busyChat) return;

  const baseUrl = target.url.replace(/\/+$/, "");
  const modelName =
    state.aiTargetNodeId === "macbook-air" && state.activeMacModel
      ? state.activeMacModel
      : target.model;

  const s = state.llamaSettings;
  const history = [];
  if (s.systemPrompt && s.systemPrompt.trim()) {
    history.push({ role: "system", content: s.systemPrompt.trim() });
  }
  for (const m of state.messages) {
    if (m.role === "user" || m.role === "assistant") {
      history.push({ role: m.role, content: m.content });
    }
  }

  state.busyChat = true;
  els.sendBtn.disabled = true;
  els.sendBtn.textContent = "...";
  setStatusLog(`Generating on ${target.name}...`);

  try {
    const res = await invoke("send_chat_completion", {
      req: {
        node_id: target.id,
        base_url: baseUrl,
        model: modelName,
        messages: history,
        temperature: Number(s.temperature),
        max_tokens: Number(s.max_tokens),
        top_k: Number(s.top_k),
        top_p: Number(s.top_p),
        min_p: Number(s.min_p),
        repeat_penalty: Number(s.repeat_penalty),
        seed: Number(s.seed),
      },
    });
    const tokParts = [];
    if (res.completion_tokens != null) tokParts.push(`${res.completion_tokens} tok`);
    if (res.tokens_per_sec != null) tokParts.push(`${res.tokens_per_sec.toFixed(1)} t/s`);
    tokParts.push(`${res.latency_ms} ms`);

    state.messages.push({
      role: "assistant",
      label: modelName,
      telemetry: tokParts.join(" · "),
      content: res.content,
    });
    saveConversations();
    setStatusLog(`Reply received (${tokParts.join(" · ")}).`);
  } catch (err) {
    state.messages.push({
      role: "error",
      label: "Error",
      telemetry: baseUrl,
      content: String(err),
    });
    setStatusLog(`Chat error: ${err}`);
  } finally {
    state.busyChat = false;
    els.sendBtn.disabled = false;
    els.sendBtn.textContent = "Send";
    renderChat();
  }
}

async function sendPrompt() {
  const text = els.promptInput.value.trim();
  if (!text || state.busyChat) return;

  const target = getNode(state.aiTargetNodeId);
  if (!target) return;

  const modelName =
    state.aiTargetNodeId === "macbook-air" && state.activeMacModel
      ? state.activeMacModel
      : target.model;

  state.messages.push({
    role: "user",
    label: "You",
    telemetry: modelName,
    content: text,
  });
  els.promptInput.value = "";
  saveConversations();
  renderChat();
  await runCompletion();
}

async function regenerateLast() {
  if (state.busyChat || state.messages.length === 0) return;
  if (state.messages[state.messages.length - 1].role === "assistant") {
    state.messages.pop();
    saveConversations();
    renderChat();
    await runCompletion();
  }
}

async function persistConfig() {
  try {
    const saved = await invoke("save_nodes", {
      config: {
        nodes: state.nodes,
        ai_profiles: [],
        storage_targets: state.storageTargets,
      },
    });
    state.nodes = saved.nodes || [];
    state.storageTargets = saved.storage_targets || [];
  } catch (err) {
    setStatusLog(`Save error: ${err}`);
  }
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/* ==================== EVENT LISTENERS ==================== */

els.navHomeBtn.addEventListener("click", () => {
  showView("home", "AI Mesh Controller");
  pingMesh();
  refreshMacMeshStatus();
});
els.navMacAiBtn.addEventListener("click", openMacBookAi);
document.getElementById("nav-msi-ai-btn").addEventListener("click", openMsiAi);
els.navMacCloudBtn.addEventListener("click", () => openStorage("macbook-vault"));
els.navSamsungBtn.addEventListener("click", () => openStorage("samsung-storage"));

els.refreshViewBtn.addEventListener("click", () => {
  if (state.currentView === "home") {
    pingMesh();
    refreshMacMeshStatus();
  } else if (state.currentView === "storage") {
    if (state.activeStorageId === 'samsung-storage') refreshSamsungStorage(getStorageTarget('samsung-storage'));
    if (state.activeStorageId === "macbook-vault") refreshMacMeshStatus();
    loadRemoteDirectory(state.filesPath);
  } else if (state.currentView === "ai") {
    pingMesh();
    refreshMacMeshStatus();
  }
});

document.getElementById("open-samsung-storage").addEventListener("click", () => openStorage("samsung-storage"));

els.openMacCloudBtn.addEventListener("click", () => openStorage("macbook-vault"));
els.openMacAiBtn.addEventListener("click", openMacBookAi);

els.macVaultOffBtn.addEventListener("click", async () => {
  setStatusLog("Stopping MacBook services...");
  const res = await invoke("macbook_mode", { modeArg: "off" });
  setStatusLog(res.ok ? "MacBook services stopped." : res.output);
  els.meshModePill.textContent = "Mac: off";
  els.vaultModePill.textContent = "off";
  els.vaultModePill.className = "pill";
});

els.msiStartBtn.addEventListener("click", () => changeMsiState(true));
els.msiStopBtn.addEventListener("click", () => changeMsiState(false));
els.msiChatBtn.addEventListener("click", openMsiAi);

els.storageRefreshBtn.addEventListener("click", () => {
  loadRemoteDirectory(state.filesPath);
  if (state.activeStorageId === 'samsung-storage') refreshSamsungStorage(getStorageTarget('samsung-storage'));
});
els.filesUpBtn.addEventListener("click", () => {
  if (!state.filesPath) return;
  const parts = state.filesPath.split("/").filter(Boolean);
  parts.pop();
  loadRemoteDirectory(parts.join("/"));
});
els.fileFilterInput.addEventListener("input", (e) => {
  state.fileFilter = e.target.value;
  const target = getStorageTarget(state.activeStorageId);
  if (target) renderFileList(state.currentEntries, target);
});

function streamUploadViaProxy(baseUrl, remoteDir, file) {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const url = `http://127.0.0.1:${state.mediaProxyPort}/upload?base_url=${encodeURIComponent(baseUrl)}&remote_dir=${encodeURIComponent(remoteDir)}&file_name=${encodeURIComponent(file.name)}`;
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) {
        const secs = Math.max(0.001, (performance.now() - started) / 1000);
        updateTransferBar({
          kind: "upload",
          file_name: file.name,
          bytes_done: ev.loaded,
          total_bytes: ev.total,
          speed_bps: ev.loaded / secs,
          done: false,
        });
      }
    };
    xhr.onload = () => {
      try {
        const data = JSON.parse(xhr.responseText || "{}");
        if (xhr.status >= 200 && xhr.status < 300) resolve(data);
        else reject(new Error(data.error || `Upload HTTP ${xhr.status}`));
      } catch {
        if (xhr.status >= 200 && xhr.status < 300) resolve({ bytes: file.size, speed_bps: 0 });
        else reject(new Error(`Upload HTTP ${xhr.status}`));
      }
    };
    xhr.onerror = () => reject(new Error("Local upload proxy connection failed"));
    xhr.send(file);
  });
}

async function uploadFilesToActiveStorage(files) {
  const target = getStorageTarget(state.activeStorageId);
  if (!files.length || !target) return;

  const baseUrl = target.base_url.replace(/\/+$/, "");
  els.storageUploadBtn.disabled = true;
  els.storageUploadBtn.textContent = "Uploading...";
  let uploadingName = files[0].name;
  try {
    if (!state.mediaProxyPort) {
      state.mediaProxyPort = await invoke("get_media_proxy_port").catch(() => 0);
    }
    for (const file of files) {
      uploadingName = file.name;
      updateTransferBar({ kind: "upload", file_name: file.name, bytes_done: 0, total_bytes: file.size });
      let res;
      if (state.mediaProxyPort > 0) {
        res = await streamUploadViaProxy(baseUrl, state.filesPath, file);
      } else {
        const buffer = await file.arrayBuffer();
        const bytes = Array.from(new Uint8Array(buffer));
        res = await invoke("upload_remote_file", {
          baseUrl,
          remoteDir: state.filesPath,
          fileName: file.name,
          bytes,
          username: target.username || null,
          password: target.password || null,
        });
      }
      setStatusLog(
        `Uploaded ${file.name} (${formatBytes(res.bytes || file.size)}) at ${formatSpeed(res.speed_bps)}.`
      );
    }
    await loadRemoteDirectory(state.filesPath);
  } catch (err) {
    updateTransferBar({ kind: "upload", file_name: uploadingName, bytes_done: 0, error: true });
    setStatusLog(`Upload error: ${err}`);
  } finally {
    els.uploadFileInput.value = "";
    els.storageUploadBtn.disabled = false;
    els.storageUploadBtn.textContent = "Upload";
  }
}

els.storageUploadBtn.addEventListener("click", () => els.uploadFileInput.click());
els.uploadFileInput.addEventListener("change", (e) => {
  uploadFilesToActiveStorage(Array.from(e.target.files || []));
});
els.fileList?.addEventListener("dragover", (e) => {
  if (e.dataTransfer?.types?.includes("Files")) {
    e.preventDefault();
    els.fileList.classList.add("drag-over");
  }
});
els.fileList?.addEventListener("dragleave", () => {
  els.fileList.classList.remove("drag-over");
});
els.fileList?.addEventListener("drop", (e) => {
  e.preventDefault();
  els.fileList.classList.remove("drag-over");
  const files = Array.from(e.dataTransfer?.files || []);
  if (files.length) uploadFilesToActiveStorage(files);
});

els.storageMkdirBtn.addEventListener("click", () => openPromptModal({ kind: "mkdir" }));
els.closePromptBtn.addEventListener("click", () => els.promptModal.classList.add("hidden"));
els.cancelPromptBtn.addEventListener("click", () => els.promptModal.classList.add("hidden"));
els.promptForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const target = getStorageTarget(state.activeStorageId);
  const val = els.promptTextInput.value.trim();
  if (!target || !val || !state.promptMode) return;

  const baseUrl = target.base_url.replace(/\/+$/, "");
  els.submitPromptBtn.disabled = true;
  try {
    if (state.promptMode.kind === "mkdir") {
      const msg = await invoke("create_remote_folder", {
        baseUrl,
        remoteDir: state.filesPath,
        folderName: val,
        username: target.username || null,
        password: target.password || null,
      });
      setStatusLog(msg);
    } else {
      const msg = await invoke("rename_remote_item", {
        baseUrl,
        oldPath: state.promptMode.entry.path,
        newPath: val,
        username: target.username || null,
        password: target.password || null,
      });
      setStatusLog(msg);
    }
    els.promptModal.classList.add("hidden");
    await loadRemoteDirectory(state.filesPath);
  } catch (err) {
    setStatusLog(`Operation failed: ${err}`);
  } finally {
    els.submitPromptBtn.disabled = false;
  }
});

els.closeAuthBtn.addEventListener("click", () => els.authModal.classList.add("hidden"));
els.cancelAuthBtn.addEventListener("click", () => els.authModal.classList.add("hidden"));
els.authForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const target = getStorageTarget(state.activeStorageId);
  if (!target) return;
  target.username = els.authUserInput.value.trim();
  target.password = els.authPassInput.value;
  await persistConfig();
  els.authModal.classList.add("hidden");
  await loadRemoteDirectory(state.filesPath);
});

function openStorageSettings(targetId) {
  const target = getStorageTarget(targetId);
  if (!target) return;
  els.storageEditId.value = target.id;
  els.storageEditLabel.value = target.label;
  els.storageEditUrl.value = target.base_url;
  els.storageEditUser.value = target.username || "";
  els.storageEditPass.value = target.password || "";
  els.storageEditLocked.checked = target.locked !== false;
  els.storageModal.classList.remove("hidden");
  els.storageEditUrl.focus();
}

els.storageEditBtn.addEventListener("click", () => openStorageSettings(state.activeStorageId));
els.homeSamsungSettingsBtn?.addEventListener("click", () => openStorageSettings("samsung-storage"));
els.homeMacSettingsBtn?.addEventListener("click", () => openStorageSettings("macbook-vault"));
els.copyPairCodeBtn?.addEventListener("click", async () => {
  const code = state.gatewayInfo?.pairing_code || els.winPairCode?.textContent || "";
  if (!code || code === "—") return;
  await navigator.clipboard.writeText(code).catch(() => {});
  els.copyPairCodeBtn.textContent = "Copied";
  setStatusLog("Phone pairing code copied to clipboard.");
  setTimeout(() => { els.copyPairCodeBtn.textContent = "Copy"; }, 1400);
});
els.closeStorageBtn.addEventListener("click", () => els.storageModal.classList.add("hidden"));
els.cancelStorageBtn.addEventListener("click", () => els.storageModal.classList.add("hidden"));
els.storageForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const target = getStorageTarget(els.storageEditId.value);
  if (!target) return;
  target.label = els.storageEditLabel.value.trim();
  target.base_url = els.storageEditUrl.value.trim();
  target.username = els.storageEditUser.value.trim() || null;
  target.password = els.storageEditPass.value || null;
  target.locked = els.storageEditLocked.checked;
  await persistConfig();
  els.storageModal.classList.add("hidden");
  els.storageTitle.textContent = target.label;
  els.storageUrlLabel.textContent = target.base_url;
  renderHomeStatus();
  if (state.currentView === "storage") {
    loadRemoteDirectory("");
  } else {
    pingMesh();
  }
  setStatusLog(`Saved ${target.label}.`);
});

els.closeDeleteBtn.addEventListener("click", () => els.deleteModal.classList.add("hidden"));
els.cancelDeleteBtn.addEventListener("click", () => els.deleteModal.classList.add("hidden"));
els.confirmDeleteBtn.addEventListener("click", async () => {
  if (!state.pendingDelete) return;
  const { entry, target } = state.pendingDelete;
  const baseUrl = target.base_url.replace(/\/+$/, "");
  els.confirmDeleteBtn.disabled = true;
  els.confirmDeleteBtn.textContent = "Moving...";
  try {
    const msg = await invoke("delete_remote_file", {
      baseUrl,
      remotePath: entry.path,
      username: target.username || null,
      password: target.password || null,
    });
    setStatusLog(msg);
    els.deleteModal.classList.add("hidden");
    state.pendingDelete = null;
    await loadRemoteDirectory(state.filesPath);
  } catch (err) {
    setStatusLog(`Trash error: ${err}`);
  } finally {
    els.confirmDeleteBtn.disabled = false;
    els.confirmDeleteBtn.textContent = "Trash";
  }
});

els.aiStopBtn.addEventListener("click", async () => {
  setStatusLog("Stopping MacBook AI...");
  const res = await invoke("macbook_mode", { modeArg: "off" });
  els.meshModePill.textContent = "Mac: off";
  state.activeMacModel = "";
  await pingMesh();
  setStatusLog(res.ok ? "MacBook AI stopped." : res.output);
});

els.chatForm.addEventListener("submit", (e) => {
  e.preventDefault();
  sendPrompt();
});
els.promptInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    sendPrompt();
  }
});
els.toggleLlamaSidebarBtn.addEventListener("click", () => {
  mountLlamaChat();
});
els.newChatBtn.addEventListener("click", () => createNewConversation(true));
els.llamaSettingsBtn.addEventListener("click", openLlamaSettings);
els.samplerSummaryPill.addEventListener("click", openLlamaSettings);
els.closeLlamaSettingsBtn.addEventListener("click", () =>
  els.llamaSettingsModal.classList.add("hidden")
);
els.cancelLlamaSettingsBtn.addEventListener("click", () =>
  els.llamaSettingsModal.classList.add("hidden")
);
els.resetLlamaSettingsBtn.addEventListener("click", () => {
  state.llamaSettings = { ...DEFAULT_LLAMA_SETTINGS };
  saveLlamaSettings();
  openLlamaSettings();
});
els.llamaSettingsForm.addEventListener("submit", (e) => {
  e.preventDefault();
  state.llamaSettings = {
    systemPrompt: els.setSystemPrompt.value,
    temperature: Number(els.setTemp.value),
    top_k: Number(els.setTopK.value),
    top_p: Number(els.setTopP.value),
    min_p: Number(els.setMinP.value),
    repeat_penalty: parseFloat(els.setRepeatPenalty.value) || 1.1,
    max_tokens: Number.isNaN(parseInt(els.setMaxTokens.value, 10)) ? 4096 : parseInt(els.setMaxTokens.value, 10),
    seed: parseInt(els.setSeed.value, 10) ?? -1,
    showThinking: els.setShowThinking.checked,
  };
  saveLlamaSettings();
  els.llamaSettingsModal.classList.add("hidden");
  renderChat();
  setStatusLog("Saved llama.cpp generation settings.");
});

els.chatAttachBtn.addEventListener("click", () => els.chatAttachInput.click());
els.chatAttachInput.addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    const block = `\n\`\`\`${file.name}\n${text.slice(0, 12000)}\n\`\`\`\n`;
    els.promptInput.value = `${els.promptInput.value}${block}`;
    setStatusLog(`Attached ${file.name}.`);
  } catch (err) {
    setStatusLog(`Attach error: ${err}`);
  } finally {
    els.chatAttachInput.value = "";
  }
});

els.clearChatBtn.addEventListener("click", () => {
  state.messages = [];
  saveConversations();
  renderChat();
});

els.selectAllBtn.addEventListener("click", () => {
  const target = getStorageTarget(state.activeStorageId);
  if (!target) return;
  if (state.selectedPaths.size === state.currentEntries.length && state.currentEntries.length > 0) {
    state.selectedPaths.clear();
    state.selectionMode = false;
  } else {
    state.selectionMode = true;
    state.currentEntries.forEach((e) => state.selectedPaths.add(e.path));
  }
  updateSelectionBar();
  renderFileList(state.currentEntries, target);
});

els.viewModeBtn.addEventListener("click", () => {
  state.viewMode = state.viewMode === "list" ? "grid" : "list";
  els.viewModeBtn.textContent = state.viewMode === "grid" ? "List" : "Grid";
  const target = getStorageTarget(state.activeStorageId);
  if (target) renderFileList(state.currentEntries, target);
});

els.clearSelectionBtn.addEventListener("click", () => {
  state.selectedPaths.clear();
  state.selectionMode = false;
  updateSelectionBar();
  const target = getStorageTarget(state.activeStorageId);
  if (target) renderFileList(state.currentEntries, target);
});

els.batchDownloadBtn.addEventListener("click", async () => {
  const target = getStorageTarget(state.activeStorageId);
  if (!target) return;
  const files = state.currentEntries.filter(
    (e) => !e.is_dir && state.selectedPaths.has(e.path)
  );
  if (files.length === 0) {
    setStatusLog("Select at least one file to download.");
    return;
  }
  els.batchDownloadBtn.disabled = true;
  try {
    for (const f of files) {
      await downloadSingleEntry(f, target);
    }
    setStatusLog(`Downloaded ${files.length} file(s) to Downloads.`);
  } catch (err) {
    setStatusLog(`Batch download error: ${err}`);
  } finally {
    els.batchDownloadBtn.disabled = false;
  }
});

els.batchTrashBtn.addEventListener("click", async () => {
  const target = getStorageTarget(state.activeStorageId);
  if (!target) return;
  const items = state.currentEntries.filter((e) => state.selectedPaths.has(e.path));
  if (items.length === 0) return;
  const baseUrl = target.base_url.replace(/\/+$/, "");
  els.batchTrashBtn.disabled = true;
  try {
    for (const item of items) {
      await invoke("delete_remote_file", {
        baseUrl,
        remotePath: item.path,
        username: target.username || null,
        password: target.password || null,
      });
    }
    state.selectedPaths.clear();
    state.selectionMode = false;
    setStatusLog(`Moved ${items.length} item(s) to Trash.`);
    await loadRemoteDirectory(state.filesPath);
  } catch (err) {
    setStatusLog(`Batch trash error: ${err}`);
  } finally {
    els.batchTrashBtn.disabled = false;
  }
});

const openLastDownloadedFile = () => {
  if (state.lastSavedPath) {
    invoke("reveal_in_explorer", { path: state.lastSavedPath }).catch((e) =>
      setStatusLog(`Could not open File Manager: ${e}`)
    );
  }
};
els.transferOpenBtn?.addEventListener("click", openLastDownloadedFile);
els.statusOpenFileBtn?.addEventListener("click", openLastDownloadedFile);

els.closeMediaBtn.addEventListener("click", closeMediaPreview);
els.mediaPrevBtn.addEventListener("click", () => {
  const target = getStorageTarget(state.activeStorageId);
  if (target && state.previewIndex > 0) {
    state.previewIndex--;
    renderMediaPreview(target);
  }
});
els.mediaNextBtn.addEventListener("click", () => {
  const target = getStorageTarget(state.activeStorageId);
  if (target && state.previewIndex < state.previewList.length - 1) {
    state.previewIndex++;
    renderMediaPreview(target);
  }
});
els.mediaDownloadBtn.addEventListener("click", async () => {
  const target = getStorageTarget(state.activeStorageId);
  const entry = state.previewList[state.previewIndex];
  if (!target || !entry) return;
  els.mediaDownloadBtn.disabled = true;
  els.mediaDownloadBtn.textContent = "Saving...";
  try {
    await downloadSingleEntry(entry, target);
    els.mediaDownloadBtn.textContent = "Saved";
    setTimeout(() => {
      els.mediaDownloadBtn.textContent = "Download";
      els.mediaDownloadBtn.disabled = false;
    }, 1500);
  } catch (err) {
    setStatusLog(`Download failed: ${err}`);
    els.mediaDownloadBtn.textContent = "Download";
    els.mediaDownloadBtn.disabled = false;
  }
});

els.macModelRefreshBtn?.addEventListener("click", loadMacBookModels);
els.macModelSelect?.addEventListener("change", async (e) => {
  const model = e.target.value;
  if (!model) return;
  els.macModelSelect.disabled = true;
  els.aiActiveModel.textContent = `Starting ${model}...`;
  setStatusLog(`Starting ${model} on MacBook Air...`);
  try {
    const res = await invoke("macbook_start_ai", { model });
    setStatusLog(res.message);
    if (res.ok) {
      state.activeMacModel = model;
      await loadMacBookModels();
      setTimeout(() => {
        pingMesh();
        mountLlamaChat();
      }, 2000);
    }
  } catch (err) {
    setStatusLog(`Model switch error: ${err}`);
  } finally {
    els.macModelSelect.disabled = false;
  }
});

els.homeMacModelSelect?.addEventListener("change", async (e) => {
  const model = e.target.value;
  if (!model) return;
  setStatusLog(`Starting ${model} on MacBook Air...`);
  try {
    const res = await invoke("macbook_start_ai", { model });
    setStatusLog(res.message);
    if (res.ok) {
      state.activeMacModel = model;
      await loadMacBookModels();
      setTimeout(() => { pingMesh(); }, 2000);
    }
  } catch (err) {
    setStatusLog(`Model switch error: ${err}`);
  }
});

els.toggleDebugBtn.addEventListener("click", () => {
  els.debugWrap.classList.toggle("hidden");
});
els.clearDebugBtn.addEventListener("click", () => {
  state.debugLogs = [];
  els.debugDrawer.textContent = "";
});

window.addEventListener("DOMContentLoaded", async () => {
  try {
    if (window.__TAURI__?.event?.listen) {
      window.__TAURI__.event.listen("transfer-progress", (e) => {
        if (e?.payload) updateTransferBar(e.payload);
      });
    }
    loadLlamaSettings();
    loadConversations();
    const cfg = await invoke("load_nodes");
    state.mediaProxyPort = await invoke("get_media_proxy_port").catch(() => 0);
    state.nodes = cfg.nodes || [];
    state.storageTargets = cfg.storage_targets || [];
    renderHomeStatus();
    setInterval(pollMsiState, 2200);
    window.addEventListener("focus", pollMsiState);
    await pingMesh();
    await refreshMacMeshStatus();
    loadMacBookModels();
  } catch (err) {
    setStatusLog(`Startup error: ${err}`);
  }
});
