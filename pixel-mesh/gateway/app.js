const get = id => document.getElementById(id);
const status = message => { get("status").textContent = message; };
const headers = { "X-Mesh-Client": "pixel-mesh" };
let currentPath = "";
let locationName = "windows";
let navigation = 0;
let folderEntries = [];
let selectedItems = new Set();
let selectMode = false;
let gridMode = false;
let previewMedia = [];
let previewAt = 0;

const isImg = n => /\.(jpg|jpeg|png|webp|gif|bmp|svg)$/i.test(n || "");
const isVid = n => /\.(mp4|mkv|webm|mov|avi|m4v)$/i.test(n || "");
const isAud = n => /\.(mp3|wav|flac|ogg|m4a|aac|opus)$/i.test(n || "");
const isPdf = n => /\.pdf$/i.test(n || "");
const isTxt = n => /\.(txt|md|json|log|csv|py|js|ts|rs|html|css|xml|yaml|yml|sh|bat|ps1|ini|conf)$/i.test(n || "");
const isMedia = n => isImg(n) || isVid(n) || isAud(n);
function view(name) {
  navigation++;
  for (const id of ["home", "files", "chat"]) get(id).hidden = id !== name;
  status("");
}
function pairing() {
  get("pair").hidden = false;
  get("workspace").hidden = true;
}
async function api(route, payload) {
  const options = payload === undefined ? {} : {
    method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(payload),
  };
  const response = await fetch(route, options);
  const result = await response.json();
  if (!response.ok) {
    if (response.status === 401 && result.error === "Pair with Windows first.") pairing();
    throw Error(result.error);
  }
  return result;
}
function task(button, action) {
  return async () => {
    button.disabled = true;
    try { await action(); } catch (error) { status(error.message); }
    finally { button.disabled = false; }
  };
}
const ref = (action, path) => `/api/${action}?path=${encodeURIComponent(path)}`;
const storageRef = (action, path) => ref(locationName === "mac" ? "vault/" + action :
  locationName === "samsung" ? "samsung/" + action : action, path);
const join = (parent, name) => parent ? `${parent}/${name}` : name;
async function files(path) {
  const visit = ++navigation;
  const data = await api(storageRef("files", path));
  if (visit !== navigation) return;
  currentPath = path;
  view("files");
  const gb = bytes => `${(bytes / 1073741824).toFixed(1)} GiB`;
  const phone = locationName === "samsung";
  get("files-title").textContent = { mac: "MacBook Cloud", samsung: "Samsung Storage", windows: "Windows Files" }[locationName];
  get("capacity").textContent = data.total ? `${gb(data.free)} free of ${gb(data.total)}` : "";
  get("path").textContent = "/" + currentPath;
  get("up").disabled = !currentPath;
  get("up").hidden = phone && !currentPath;
  get("path").hidden = Boolean(data.virtual) || (phone && !currentPath);
  get("up").parentElement.hidden = Boolean(data.virtual);
  get("phone-trash").hidden = !phone;
  get("file-search").value = "";
  folderEntries = data.entries;
  selectedItems.clear();
  selectMode = false;
  updateBatchBar();
  get("phone-overview").hidden = !phone || Boolean(currentPath) || !(data.stats?.disk || data.stats?.ram);
  get("phone-free").textContent = data.stats?.disk ? `${data.stats.disk.free.toFixed(1)} GB free` : "Unavailable";
  get("phone-capacity").textContent = data.stats?.disk ? `${data.stats.disk.used.toFixed(1)} GB used · ${data.stats.disk.total.toFixed(1)} GB total` : "";
  get("phone-ram").textContent = data.stats?.ram ? `${data.stats.ram.used.toFixed(1)} / ${data.stats.ram.total.toFixed(1)} GB` : "Unavailable";
  const quick = get("phone-quick-folders");
  quick.replaceChildren();
  if (phone && !currentPath) {
    for (const [name, label] of [["DCIM", "Camera"], ["Download", "Downloads"], ["Pictures", "Pictures"]]) {
      if (!folderEntries.some(entry => entry.folder && entry.name === name)) continue;
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      button.onclick = task(button, () => files(name));
      quick.append(button);
    }
  }
  quick.hidden = !quick.childElementCount;
  renderFiles();
}
function updateBatchBar() {
  get("batch-bar").hidden = !selectMode && selectedItems.size === 0;
  get("batch-count").textContent = `${selectedItems.size} selected`;
  get("select-all").textContent = folderEntries.length && selectedItems.size === folderEntries.length ? "Deselect" : "Select All";
}
function openPreview(target) {
  previewMedia = folderEntries.filter(e => !e.folder);
  previewAt = Math.max(0, previewMedia.findIndex(e => join(currentPath, e.name) === target));
  renderPreview();
  get("media-preview").showModal();
}
function renderPreview() {
  const entry = previewMedia[previewAt];
  if (!entry) return;
  const target = join(currentPath, entry.name);
  const previewUrl = storageRef("preview", target);
  get("media-name").textContent = entry.name;
  get("media-prev").disabled = previewAt <= 0;
  get("media-next").disabled = previewAt >= previewMedia.length - 1;
  get("media-dl").href = storageRef("download", target);
  get("media-dl").onclick = () => status(`Downloading ${entry.name} to your Downloads folder...`);
  const stage = get("media-stage");
  stage.replaceChildren();
  if (isVid(entry.name)) {
    const v = document.createElement("video");
    v.controls = true; v.autoplay = true; v.playsInline = true; v.preload = "metadata"; v.src = previewUrl;
    stage.append(v);
  } else if (isAud(entry.name)) {
    const a = document.createElement("audio");
    a.controls = true; a.autoplay = true; a.src = previewUrl;
    stage.append(a);
  } else if (isImg(entry.name)) {
    const img = document.createElement("img");
    img.src = previewUrl; img.alt = entry.name;
    stage.append(img);
  } else if (isPdf(entry.name)) {
    const f = document.createElement("iframe");
    f.src = previewUrl; f.style.cssText = "width:100%;height:65vh;border:0;background:#111;";
    stage.append(f);
  } else if (isTxt(entry.name)) {
    const pre = document.createElement("pre");
    pre.style.cssText = "width:100%;max-height:65vh;overflow:auto;padding:12px;margin:0;font-size:12px;color:#ecece9;white-space:pre-wrap;";
    pre.textContent = "Loading preview...";
    stage.append(pre);
    fetch(previewUrl).then(r => r.text()).then(t => { pre.textContent = t.slice(0, 60000); }).catch(() => { pre.textContent = "Preview unavailable."; });
  } else {
    const info = document.createElement("div");
    info.style.cssText = "padding:24px;text-align:center;color:#bfc0bc;font-size:13px;";
    info.textContent = `${entry.name} (${entry.size || "File"}) — Tap Download above to save.`;
    stage.append(info);
  }
}
function renderFiles() {
  const query = get("file-search").value.trim().toLowerCase();
  const visible = folderEntries.filter(entry => entry.name.toLowerCase().includes(query));
  const listEl = get("entries");
  listEl.classList.toggle("grid", gridMode);
  updateBatchBar();
  listEl.replaceChildren(...visible.map(entry => {
    const row = document.createElement("li");
    const target = join(currentPath, entry.name);
    const checked = selectedItems.has(target);
    const item = document.createElement("button");
    item.type = "button";
    item.className = `${entry.folder ? "entry folder" : "entry file"}${checked ? " selected" : ""}`;
    if (gridMode) {
      const box = document.createElement("div");
      box.className = "thumb-box";
      if (!entry.folder && isImg(entry.name)) {
        const img = document.createElement("img");
        img.loading = "lazy"; img.src = storageRef("preview", target); img.alt = entry.name;
        box.append(img);
      } else {
        box.textContent = entry.folder ? "Folder" : isVid(entry.name) ? "Video" : isAud(entry.name) ? "Audio" : "File";
      }
      item.append(box);
    }
    const name = document.createElement("span");
    name.textContent = (checked ? "✓ " : "") + entry.name;
    const meta = document.createElement("small");
    meta.textContent = entry.folder ? "Folder ›" : (isVid(entry.name) ? "Play" : isAud(entry.name) ? "Listen" : isImg(entry.name) ? "View" : (entry.size || "Preview"));
    item.append(name, meta);

    let holdTimer = null;
    let held = false;
    item.addEventListener("pointerdown", () => {
      held = false;
      holdTimer = setTimeout(() => {
        held = true; selectMode = true;
        if (selectedItems.has(target)) selectedItems.delete(target); else selectedItems.add(target);
        renderFiles();
      }, 450);
    });
    const clearHold = () => { if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; } };
    item.addEventListener("pointerup", clearHold);
    item.addEventListener("pointerleave", clearHold);
    item.addEventListener("pointercancel", clearHold);

    item.onclick = () => {
      if (held) { held = false; return; }
      if (selectMode) {
        if (selectedItems.has(target)) selectedItems.delete(target); else selectedItems.add(target);
        if (selectedItems.size === 0) selectMode = false;
        renderFiles();
        return;
      }
      if (entry.folder) task(item, () => files(target))();
      else openPreview(target);
    };
    row.append(item);
    return row;
  }));
  get("empty-list").hidden = visible.length > 0;
  get("empty-list").textContent = query ? "No matching items." : "This folder is empty.";
}
get("select-all").onclick = () => {
  if (folderEntries.length && selectedItems.size === folderEntries.length) {
    selectedItems.clear(); selectMode = false;
  } else {
    selectMode = true;
    folderEntries.forEach(e => selectedItems.add(join(currentPath, e.name)));
  }
  renderFiles();
};
get("view-grid").onclick = () => {
  gridMode = !gridMode;
  get("view-grid").textContent = gridMode ? "List" : "Grid";
  renderFiles();
};
get("batch-clear").onclick = () => { selectedItems.clear(); selectMode = false; renderFiles(); };
get("batch-download").onclick = () => {
  const targets = [...selectedItems];
  targets.forEach((t, i) => setTimeout(() => {
    const a = document.createElement("a");
    a.href = storageRef("download", t); a.download = t.split("/").at(-1);
    document.body.append(a); a.click(); a.remove();
  }, i * 350));
};
get("media-close").onclick = () => { get("media-stage").replaceChildren(); get("media-preview").close(); };
get("media-prev").onclick = () => { if (previewAt > 0) { previewAt--; renderPreview(); } };
get("media-next").onclick = () => { if (previewAt < previewMedia.length - 1) { previewAt++; renderPreview(); } };
get("file-search").oninput = renderFiles;
function openRequestedView() {
  const view = new URLSearchParams(location.search).get("view");
  if (view === "mac") get("mac-files").click();
  if (view === "samsung") get("samsung-files").click();
  if (view === "mac-ai") openChatEntry("mac");
  if (view === "msi-ai") openChatEntry("msi");
}
get("pair").onsubmit = async event => {
  event.preventDefault();
  const button = event.target.querySelector("button");
  await task(button, async () => {
    await api("/api/pair", { code: get("code").value });
    get("code").value = "";
    get("pair").hidden = true;
    get("workspace").hidden = false;
    view("home");
    startStatusPolling();
    openRequestedView();
  })();
};
get("windows-files").onclick = task(get("windows-files"), () => { locationName = "windows"; return files(""); });
get("samsung-files").onclick = task(get("samsung-files"), async () => {
  locationName = "samsung";
  status("Opening Samsung Storage…");
  await files("");
});
async function openMacFiles() {
  locationName = "mac";
  const visit = ++navigation;
  status("Opening MacBook Cloud…");
  await api("/api/vault/open", {});
  if (visit === navigation) await files("");
}
get("mac-files").onclick = task(get("mac-files"), openMacFiles);
get("up").onclick = async () => {
  try { await files(currentPath.split("/").slice(0, -1).join("/")); }
  catch (error) { status(error.message); }
};
get("folder").onclick = task(get("folder"), async () => {
  const name = window.prompt("New folder name");
  if (!name) return;
  if (name.includes("/")) throw Error("Enter a single folder name.");
  await api(storageRef("folder", join(currentPath, name)), {});
  await files(currentPath);
});
get("pick").onchange = async event => {
  const file = event.target.files[0];
  if (!file) return;
  const folder = currentPath;
  const remote = locationName !== "windows";
  const progress = get("upload-progress");
  progress.hidden = false;
  progress.value = 0;
  event.target.disabled = true;
  status(`Uploading ${file.name}…`);
  try {
    await new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", storageRef("upload", remote ? folder : join(folder, file.name)));
      xhr.setRequestHeader("X-Mesh-Client", "pixel-mesh");
      xhr.upload.onprogress = e => { if (e.lengthComputable) progress.value = 100 * e.loaded / e.total; };
      xhr.onload = () => {
        if (xhr.status === 401) pairing();
        if (xhr.status >= 200 && xhr.status < 300) resolve();
        else {
          let message = "Upload failed.";
          try { message = JSON.parse(xhr.responseText).error || message; } catch {}
          reject(Error(message));
        }
      };
      xhr.onerror = () => reject(Error("Connection lost during upload."));
      if (remote) {
        const form = new FormData();
        form.set("f", file);
        form.set("target_dir", folder);
        xhr.send(form);
      } else xhr.send(file);
    });
    if (!get("files").hidden && currentPath === folder) await files(folder);
    status(`Uploaded ${file.name}.`);
  } catch (error) { status(error.message); }
  finally { progress.hidden = true; event.target.disabled = false; event.target.value = ""; }
};
const aiStates = { msi: "checking", mac: "checking" };
const aiModels = { msi: [], mac: [] };
const selectedModels = { msi: "", mac: "" };
const commandsPending = new Map();
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
let activeServer = null;
let autoOpen = false;
let aiPoll;
let statusGeneration = 0;
let aiRequest;
let leavingForChat = false;
const stateLabel = { stopped: "Stopped", ready: "Ready", starting: "Starting…", stopping: "Stopping…", checking: "Checking…", unavailable: "Gateway unavailable" };

function controlButton(label, callback, primary = false) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  if (primary) button.className = "ai-primary";
  button.onclick = callback;
  return button;
}
function controlsFor(server, state, fromEntry) {
  if (state === "ready") return [
    controlButton("Chat", () => openChatEntry(server), true),
    controlButton("Stop", () => changeServer(server, false, fromEntry)),
  ];
  if (state === "stopped") return [controlButton("Start", () => changeServer(server, true, fromEntry), true)];
  if (state === "unavailable") return [controlButton("Retry", refreshAI, true)];
  return [];
}
function renderAI() {
  get("dot-msi")?.classList.toggle("online", aiStates.msi === "ready");
  get("dot-mac")?.classList.toggle("online", aiStates.mac === "ready");
  get("dot-mac-cloud")?.classList.toggle("online", Boolean(aiStates.macCloud));
  get("dot-samsung")?.classList.toggle("online", Boolean(aiStates.samsung));
  for (const server of ["msi", "mac"]) {
    const state = commandsPending.get(server) || aiStates[server];
    get(server + "-state").textContent = stateLabel[state];
    get(server + "-actions").replaceChildren(...controlsFor(server, state, false));
    get(server + "-model").disabled = state !== "stopped" || aiModels[server].length === 0;
  }
  const windowsPaused = ["ready", "starting", "stopping"].includes(commandsPending.get("msi") || aiStates.msi);
  get("windows-files").disabled = windowsPaused;
  get("windows-files").querySelector("small").textContent = windowsPaused
    ? "Paused while MSI AI runs" : "Desktop, Downloads and more";
  if (!activeServer || get("chat").hidden) return;
  const state = commandsPending.get(activeServer) || aiStates[activeServer];
  get("chat-state").textContent = stateLabel[state];
  get("chat-note").textContent = state === "stopped"
    ? (activeServer === "mac" ? "Start the model to open Chat. MacBook Cloud will pause." : "Start the model to open Chat.")
    : state === "starting" ? "Chat opens automatically when the model is ready."
      : state === "unavailable" ? "Reconnect to Tailscale and check the Windows gateway." : "";
  get("chat-actions").replaceChildren(...controlsFor(activeServer, state, true));
  get("chat-model").disabled = state !== "stopped" || aiModels[activeServer].length === 0;
  if (state === "ready" && autoOpen && !leavingForChat) {
    leavingForChat = true;
    const relay = new URLSearchParams(location.search).get("relay") === "1";
    window.location.assign(activeServer === "msi" ? "/llama/" :
      relay ? "/mac-llama/" : "http://100.126.122.104:8080/");
  }
  if (state === "stopped" && !commandsPending.has(activeServer)) autoOpen = false;
}
function fillModels(select, server) {
  const models = aiModels[server];
  select.replaceChildren(...(models.length ? models : ["No models reported"]).map(name => {
    const option = document.createElement("option");
    option.value = models.length ? name : "";
    option.textContent = name;
    return option;
  }));
  select.value = selectedModels[server] || "";
}
async function refreshModels() {
  try {
    const data = await api("/api/ai/models");
    for (const server of ["msi", "mac"]) {
      aiModels[server] = Array.isArray(data[server]) ? data[server] : [];
      if (!aiModels[server].includes(selectedModels[server])) selectedModels[server] = aiModels[server][0] || "";
      fillModels(get(server + "-model"), server);
    }
    if (activeServer) fillModels(get("chat-model"), activeServer);
    renderAI();
  } catch { /* The existing server controls remain available while discovery is offline. */ }
}
for (const server of ["msi", "mac"]) get(server + "-model").onchange = event => {
  selectedModels[server] = event.target.value;
  if (activeServer === server) fillModels(get("chat-model"), server);
};
get("chat-model").onchange = event => {
  selectedModels[activeServer] = event.target.value;
  fillModels(get(activeServer + "-model"), activeServer);
};
async function refreshAI() {
  if (aiRequest) return aiRequest;
  const run = ++statusGeneration;
  aiRequest = readAI(run);
  try { await aiRequest; } finally { aiRequest = null; }
}
async function readAI(run) {
  try {
    const data = await api("/api/ai/status");
    if (run !== statusGeneration) return;
    Object.assign(aiStates, data);
  } catch {
    if (run !== statusGeneration) return;
    aiStates.msi = aiStates.mac = "unavailable";
  }
  renderAI();
}
function startStatusPolling() {
  if (aiPoll) return;
  aiPoll = setInterval(() => {
    if (!document.hidden && (!get("home").hidden || !get("chat").hidden)) refreshAI();
  }, 3000);
  refreshAI();
  refreshModels();
}
async function openChatEntry(server) {
  view("chat");
  activeServer = server;
  autoOpen = true;
  leavingForChat = false;
  get("chat-title").textContent = server === "mac" ? "MacBook Air" : "MSI Workstation";
  fillModels(get("chat-model"), server);
  await refreshAI();
}
async function changeServer(server, start, fromEntry) {
  if (commandsPending.has(server)) return;
  if (server === "msi" && !start && !(await confirmMsiStop())) return;
  if (commandsPending.has(server)) return;
  const command = server === "mac" ? (start ? "mac-ai" : "mac-stop") : (start ? "msi-start" : "msi-stop");
  commandsPending.set(server, start ? "starting" : "stopping");
  const visit = navigation;
  if (fromEntry) autoOpen = start;
  renderAI();
  try {
    const result = await api("/api/control", { action: command, confirmStop: server === "msi" && !start,
      model: start ? selectedModels[server] : "" });
    if (server === "msi" && !start && result.state === "stopped") {
      // Ignore an outstanding health read from before Windows confirmed the stop.
      statusGeneration++;
      aiStates.msi = "stopped";
      if (visit === navigation) status("MSI AI stopped on Windows.");
      return;
    }
    // Wait for health to confirm the transition, rather than treating an accepted command as ready.
    for (let attempt = 0; attempt < 70; attempt++) {
      await refreshAI();
      if (aiStates[server] === (start ? "ready" : "stopped")) return;
      if (start && aiStates[server] === "stopped" && attempt > 2) throw Error("The server did not start. Check the device and try again.");
      await wait(1400);
    }
    throw Error("The server did not finish the request. Check the device and try again.");
  } catch (error) {
    if (visit === navigation) {
      autoOpen = false;
      status(error.message);
    }
  } finally {
    commandsPending.delete(server);
    renderAI();
    refreshAI();
  }
}
function confirmMsiStop() {
  const dialog = get("msi-stop-confirm");
  if (dialog.open) return Promise.resolve(false);
  dialog.returnValue = "cancel";
  return new Promise(resolve => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "stop"), { once: true });
    dialog.showModal();
  });
}
document.querySelectorAll("[data-home]").forEach(button => { button.onclick = () => view("home"); });
window.meshBack = () => {
  if (!get("files").hidden && currentPath) get("up").click();
  else view("home");
  return true;
};
api("/api/session").then(() => {
  get("workspace").hidden = false;
  startStatusPolling();
  openRequestedView();
})
  .catch(error => { if (get("pair").hidden) status(error.message); });
