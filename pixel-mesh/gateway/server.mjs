import http from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, mkdir, open, readFile, readdir, realpath, statfs, unlink } from "node:fs/promises";
import { homedir, networkInterfaces } from "node:os";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable, Transform } from "node:stream";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);
const tailnet = Object.entries(networkInterfaces()).find(([name]) => /tailscale/i.test(name))?.[1] || [];
const detectedTailscale = tailnet.find(address => address.family === "IPv4" && address.address.startsWith("100."))?.address;
const host = process.env.MESH_BIND || detectedTailscale || "100.101.38.17";
const pixel = process.env.MESH_PIXEL || "100.126.111.82";
const port = 8791;
const pairingCode = process.env.MESH_PAIRING_CODE;
if (!/^[a-f0-9]{32,64}$/i.test(pairingCode || "")) throw Error("Start via Start-Pixel-Gateway.ps1.");
if (host !== "127.0.0.1" && host !== "0.0.0.0" && !tailnet.some(address => address.address === host)) {
  throw Error("The configured Windows Tailscale IP is not active.");
}
const authority = `${host}:${port}`;
const share = path.resolve(process.env.MESH_SHARE || path.join(homedir(), "MeshShare"));
await mkdir(share, { recursive: true });
const root = await realpath(share);
const windowsRoots = new Map();
const configuredFolders = JSON.parse(process.env.MESH_WINDOWS_FOLDERS || "{}");
for (const name of ["Desktop", "Documents", "Downloads", "Pictures", "Videos", "Music"]) {
  const location = configuredFolders[name];
  if (typeof location !== "string" || !path.isAbsolute(location)) continue;
  try {
    const resolved = await realpath(location);
    if ((await lstat(resolved)).isDirectory()) windowsRoots.set(name, resolved);
  } catch (error) {
    console.warn(`Windows folder ${name} unavailable (${error.code || "unknown"}).`);
  }
}
if (process.env.MESH_WINDOWS_FOLDERS) windowsRoots.set("MeshShare", root);
const [page, css, script] = await Promise.all(["index.html", "app.css", "app.js"].map(name => readFile(new URL(name, import.meta.url))));
const session = randomBytes(32).toString("hex");
const maxUpload = 512 * 1024 * 1024;
let nextPairAttempt = 0;
let switching = false;
let macStartingUntil = 0;
const stopping = new Set();

function json(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}
function fail(status, message) { throw Object.assign(new Error(message), { status }); }

const msiOrigin = "http://127.0.0.1:8080";
async function msiReady() {
  return (await fetch(msiOrigin + "/health", { signal: AbortSignal.timeout(1800) }).catch(() => null))?.ok === true;
}
async function macReady() {
  return (await fetch("http://100.126.122.104:8080/health", { signal: AbortSignal.timeout(1800) }).catch(() => null))?.ok === true;
}
const msiController = fileURLToPath(new URL("../../msi-control.ps1", import.meta.url));
async function msiControl(action, model = "") {
  const args = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", msiController, "-Action", action];
  if (model) args.push("-Model", model);
  const result = await run("powershell.exe", [
    ...args,
  ], { windowsHide: true, timeout: ["status", "models"].includes(action) ? 5500 : 12000 })
    .catch(() => fail(503, "Windows did not respond to the MSI command in time."));
  const state = JSON.parse(result.stdout.trim());
  if (!state.ok) fail(409, state.message);
  return state;
}
async function serverState(server) {
  if (stopping.has(server)) return "stopping";
  if (server === "msi") return (await msiControl("status").catch(() => ({ state: "unavailable" }))).state;
  const origin = "http://100.126.122.104:8080";
  const health = await fetch(origin + "/health", { signal: AbortSignal.timeout(1800) }).catch(() => null);
  if (health?.ok) {
    macStartingUntil = 0;
    return "ready";
  }
  return health?.status === 503 || Date.now() < macStartingUntil ? "starting" : "stopped";
}
function llamaRoute(route, method, referer) {
  const macPrefix = route.startsWith("/mac-llama/");
  const localPrefix = route.startsWith("/llama/");
  const nativePath = macPrefix ? route.slice("/mac-llama".length) : localPrefix ? route.slice("/llama".length) : route;
  let origin = macPrefix ? "http://100.126.122.104:8080" : msiOrigin;
  if (!localPrefix && !macPrefix && referer?.startsWith(`http://${authority}/mac-llama/`)) origin = "http://100.126.122.104:8080";
  const target = { nativePath, origin };
  if (method === "GET" && /^\/(?:_app\/immutable\/[\w./-]+|favicon\.(?:ico|svg)|apple-touch-icon-180x180\.png|manifest\.webmanifest)$/.test(nativePath)) return target;
  if (method === "GET" && ["/health", "/props", "/v1/models", "/models"].includes(nativePath)) return target;
  if (method === "POST" && ["/v1/chat/completions", "/tokenize", "/detokenize", "/apply-template"].includes(nativePath)) return target;
  if (method === "GET" && (localPrefix || macPrefix) && (nativePath === "/" || /^\/chat\/[\w-]+\/?$/.test(nativePath))) return { nativePath: "/", origin };
  return null;
}
async function serveLlama(req, res, url, { nativePath, origin }) {
  const post = req.method === "POST";
  if (post && req.headers.origin !== `http://${authority}`) fail(403, "Invalid chat origin.");
  const headers = {};
  if (post) {
    const length = Number(req.headers["content-length"]);
    if (!Number.isSafeInteger(length) || length < 0 || length > 24 * 1024 * 1024) fail(413, "Chat request is too large.");
    headers["Content-Type"] = req.headers["content-type"] || "application/json";
    headers["Content-Length"] = String(length);
  }
  const abort = new AbortController();
  res.once("close", () => { if (!res.writableEnded) abort.abort(); });
  const upstream = await fetch(origin + nativePath + url.search, {
    method: req.method, headers, body: post ? req : undefined, duplex: post ? "half" : undefined,
    redirect: "manual", signal: AbortSignal.any([abort.signal, AbortSignal.timeout(600000)]),
  }).catch(() => fail(503, "The AI server is still starting or is offline. Return to Devices and try again."));
  const type = upstream.headers.get("content-type") || "application/octet-stream";
  if (type.startsWith("text/html")) {
    res.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self' 'unsafe-inline' blob:; style-src 'self' 'unsafe-inline'; connect-src 'self'; worker-src 'self' blob:; img-src 'self' data: blob:; font-src 'self' data:; object-src 'none'; frame-ancestors 'none'");
  }
  res.writeHead(upstream.status, { "Content-Type": type });
  if (upstream.body) await pipeline(Readable.fromWeb(upstream.body), res);
  else res.end();
}

async function vaultRequest(route, options = {}) {
  const settings = JSON.parse(await readFile(process.env.MESH_NODES_CONFIG || new URL("../../nodes.json", import.meta.url), "utf8"));
  const target = settings.storage_targets?.find(item => item.id === "macbook-vault");
  if (!target?.username || !target?.password) fail(503, "Save the MacBook Vault login in the Windows app first.");
  const auth = `Basic ${Buffer.from(`${target.username}:${target.password}`).toString("base64")}`;
  return fetch("http://100.126.122.104:8005" + route, {
    ...options, headers: { ...options.headers, Authorization: auth }, redirect: "manual",
    signal: AbortSignal.timeout(options.method === "POST" ? 180000 : 6000),
  });
}
function remotePath(relative, prefix) {
  if (relative && relative.split("/").some(item => !item || item === "." || item === ".." || /[\\\u0000-\u001f]/.test(item))) fail(400, "Invalid folder or file path.");
  return prefix + relative.split("/").map(encodeURIComponent).join("/");
}
let vaultStarting;
async function openVault() {
  let response = await vaultRequest("/vault/").catch(() => null);
  if (response?.ok) return;
  if (response?.status === 401) fail(401, "MacBook Vault rejected the saved login.");
  vaultStarting ||= control("mac-vault").finally(() => { vaultStarting = null; });
  await vaultStarting;
  for (let attempt = 0; attempt < 8; attempt++) {
    response = await vaultRequest("/vault/").catch(() => null);
    if (response?.ok) return;
    if (response?.status === 401) fail(401, "MacBook Vault rejected the saved login.");
    await new Promise(resolve => setTimeout(resolve, 600));
  }
  fail(503, "MacBook Vault is starting. Try opening MacBook Cloud again shortly.");
}
function samsungStats(html) {
  const text = html.split("</style>").at(-1).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
  const number = "(\\d+(?:\\.\\d+)?)";
  const ram = new RegExp(`\\bRAM ${number} / ${number} GB\\b`).exec(text);
  const disk = new RegExp(`\\bSTORAGE ${number} GB FREE.*?\\bUSED ${number} GB.*?\\bCAP ${number} GB\\b`).exec(text);
  return { ram: ram ? { used: Number(ram[1]), total: Number(ram[2]) } : null,
    disk: disk ? { free: Number(disk[1]), used: Number(disk[2]), total: Number(disk[3]) } : null };
}

function mediaMime(name) {
  const ext = path.extname(String(name || "")).toLowerCase();
  return ({
    ".mp4": "video/mp4", ".m4v": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime",
    ".mkv": "video/x-matroska", ".avi": "video/x-msvideo",
    ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg", ".m4a": "audio/mp4",
    ".flac": "audio/flac", ".aac": "audio/aac", ".opus": "audio/opus",
    ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp",
    ".gif": "image/gif", ".bmp": "image/bmp", ".svg": "image/svg+xml",
    ".pdf": "application/pdf", ".txt": "text/plain; charset=utf-8",
  })[ext] || "application/octet-stream";
}

async function remoteStorageApi(req, res, url, relative, samsung = false) {
  const prefix = samsung ? "/" : "/vault/";
  const remote = remotePath(relative, prefix);
  const route = url.pathname.split("/").at(-1);
  const device = samsung ? "Samsung Storage" : "MacBook Vault";
  const request = samsung ? (route, options = {}) =>
    fetch("http://100.94.14.87:8005" + route, {
      ...options, redirect: "manual", signal: AbortSignal.timeout(options.method === "POST" ? 180000 : 6000),
    }).catch(() => fail(503, "Samsung Storage is offline. Check Tailscale and the storage service on your phone.")) : vaultRequest;
  if (!samsung && req.method === "POST" && route === "open") {
    await openVault();
    return json(res, 200, {});
  }
  if (req.method === "GET" && route === "files") {
    const upstream = await request(remote);
    if (!upstream.ok) fail(upstream.status, `${device} could not open this folder.`);
    if (!(upstream.headers.get("content-type") || "").startsWith("text/html")) fail(400, "Choose a folder.");
    const html = await upstream.text();
    const entries = [];
    for (const match of html.matchAll(/<a class="lnk" href="(\/[^"]+)">([\s\S]*?)<\/a>/g)) {
      try {
        if (!match[1].startsWith(prefix) || match[1].startsWith("//")) continue;
        const child = decodeURIComponent(match[1].slice(prefix.length).replaceAll("&amp;", "&"));
        const parent = relative ? relative + "/" : "";
        if (!child.startsWith(parent)) continue;
        const name = child.slice(parent.length);
        if (!name || name.includes("/") || name === "." || name === "..") continue;
        entries.push({ name, folder: match[2].includes(">DIR<"), size: /<span class="sz mono">([^<]*)/.exec(match[2])?.[1] });
      } catch { /* The upstream link was not a usable path. */ }
    }
    entries.sort((a, b) => Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name));
    return json(res, 200, { entries, ...(samsung ? { stats: samsungStats(html) } : {}) });
  }
  if (req.method === "GET" && (route === "download" || route === "preview") && relative) {
    const isPreview = route === "preview";
    const upstreamHeaders = {};
    if (isPreview && req.headers.range) upstreamHeaders.Range = req.headers.range;
    const upstream = await request(remote, { headers: upstreamHeaders });
    if (!upstream.ok || !upstream.body) fail(upstream.status, `${device} could not ${isPreview ? "preview" : "download"} this file.`);
    const headersOut = {
      "Content-Type": isPreview ? mediaMime(relative) : "application/octet-stream",
      "Accept-Ranges": "bytes",
      "Content-Disposition": `${isPreview ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(relative.split("/").at(-1)).replaceAll("'", "%27")}`,
    };
    if (!upstream.headers.get("content-encoding") && Number(upstream.headers.get("content-length")) > 0) {
      headersOut["Content-Length"] = upstream.headers.get("content-length");
    }
    if (isPreview && upstream.headers.get("content-range")) {
      headersOut["Content-Range"] = upstream.headers.get("content-range");
    }
    res.writeHead(upstream.status === 206 ? 206 : 200, headersOut);
    return await pipeline(Readable.fromWeb(upstream.body), res);
  }
  if (req.method === "POST" && route === "folder" && relative) {
    const pieces = relative.split("/");
    const folder = pieces.pop();
    const dir = pieces.join("/");
    const upstream = await request("/mkdir?d=" + encodeURIComponent(dir), {
      method: "POST", body: new URLSearchParams({ folder }),
    });
    if (!upstream.ok && upstream.status !== 303 && upstream.status !== 302) fail(upstream.status, "Could not create the folder.");
    return json(res, 201, {});
  }
  if (req.method === "POST" && route === "upload") {
    const length = Number(req.headers["content-length"]);
    const type = req.headers["content-type"] || "";
    if (!Number.isSafeInteger(length) || length < 0 || length > maxUpload || !type.startsWith("multipart/form-data;")) fail(413, "Invalid upload. The file limit is 512 MiB.");
    const upstream = await request(samsung ? "/up" : "/up?d=" + encodeURIComponent(relative), {
      method: "POST", body: req, duplex: "half", headers: { "Content-Type": type, "Content-Length": String(length) },
    });
    if (!upstream.ok && upstream.status !== 303 && upstream.status !== 302) fail(upstream.status, "Upload failed.");
    return json(res, 201, {});
  }
  fail(404, "Vault action unavailable.");
}

async function filePath(relative, allowNew = false) {
  const parts = relative ? relative.split("/") : [];
  const folder = windowsRoots.size ? windowsRoots.get(parts.shift()) : root;
  if (!folder) fail(404, "Choose one of the shared Windows folders.");
  if (allowNew && !parts.length) fail(400, "Open a shared folder before creating or uploading items.");
  let current = folder;
  for (const [index, part] of parts.entries()) {
    if (!part || part === "." || part === ".." || /[<>:"\\|?*\x00-\x1f]|[. ]$/.test(part) ||
        /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)) fail(400, "Invalid file name.");
    current = path.join(current, part);
    try {
      const info = await lstat(current);
      if (info.isSymbolicLink()) fail(403, "Linked files are outside the share.");
      const resolved = await realpath(current);
      if (!resolved.toLowerCase().startsWith(folder.toLowerCase() + path.sep)) fail(403, "Outside the share.");
    } catch (error) {
      if (error.code === "ENOENT" && allowNew && index === parts.length - 1) return current;
      throw error;
    }
  }
  return current;
}
async function body(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 256 * 1024) fail(413, "Request too large.");
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString()); } catch { fail(400, "Invalid request."); }
}
async function macModels() {
  const { stdout } = await run("ssh.exe", ["-o", "BatchMode=yes", "-o", "ConnectTimeout=6", "aryan@100.126.122.104", "~/MeshNode/bin/mesh ai list"], { windowsHide: true, timeout: 10000 });
  const models = [];
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const cleaned = trimmed.replace(/^\[\*ACTIVE\*\]\s*/i, "").replace(/^\[\s*\]\s*/, "").split("->")[0].trim();
    const name = cleaned.split("(")[0].trim();
    if (name && /^[A-Za-z0-9._:/-]+$/.test(name)) models.push(name);
  }
  return models;
}
async function control(action, model = "") {
  const commands = {
    "mac-ai": "~/MeshNode/bin/mesh mode ai-only",
    "mac-vault": "~/MeshNode/bin/mesh mode vault-only",
    "mac-stop": "~/MeshNode/bin/mesh mode off",
  };
  if (!Object.hasOwn(commands, action) && !["msi-start", "msi-stop"].includes(action)) fail(400, "Unknown action.");
  if (switching) fail(409, "Another server command is running.");
  switching = true;
  const stopTarget = action === "mac-stop" || action === "mac-vault" ? "mac" : action === "msi-stop" ? "msi" : null;
  if (stopTarget) stopping.add(stopTarget);
  try {
    if (Object.hasOwn(commands, action)) {
      if (action === "mac-ai" && model) {
        const available = await macModels();
        if (!available.includes(model)) fail(400, "Choose an installed MacBook model.");
        commands["mac-ai"] = `~/MeshNode/bin/mesh ai start ${model}`;
      }
      if (action === "mac-ai" && await macReady()) return;
      if (action === "mac-ai" && Date.now() < macStartingUntil) return;
      if (action === "mac-ai") macStartingUntil = Date.now() + 100_000;
      try {
        await run("ssh.exe", ["-o", "BatchMode=yes", "-o", "ConnectTimeout=6", "aryan@100.126.122.104", commands[action]], { windowsHide: true, timeout: 35000 });
      } catch (error) {
        if (action === "mac-ai") macStartingUntil = 0;
        throw error;
      }
      if (stopTarget === "mac") macStartingUntil = 0;
    } else {
      return await msiControl(action === "msi-start" ? "start" : "stop", model);
    }
  } finally {
    if (stopTarget) stopping.delete(stopTarget);
    switching = false;
  }
}

http.createServer(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'");
  try {
    const remoteIp = (req.socket.remoteAddress || "").replace(/^::ffff:/, "");
    const isTailscaleOrLocal = remoteIp === pixel || remoteIp.startsWith("100.") || remoteIp === "127.0.0.1" || remoteIp === "::1";
    const reqHost = (req.headers.host || "").split(":")[0];
    if (!isTailscaleOrLocal || (reqHost !== host && reqHost !== "127.0.0.1" && !reqHost.startsWith("100."))) fail(403, "This gateway is paired with the Pixel.");
    const url = new URL(req.url, `http://${authority}`);
    const route = url.pathname;
    if (req.method === "GET" && ["/", "/app.css", "/app.js"].includes(route)) {
      const assets = { "/": ["text/html", page], "/app.css": ["text/css", css], "/app.js": ["application/javascript", script] };
      res.setHeader("Content-Type", assets[route][0] + "; charset=utf-8");
      return res.end(assets[route][1]);
    }
    const macCloud = route === "/mac-cloud" || route.startsWith("/mac-cloud/");
    const nativeChat = llamaRoute(route, req.method, req.headers.referer);
    if (!macCloud && !nativeChat && req.method !== "GET" && req.headers["x-mesh-client"] !== "pixel-mesh") fail(403, "Invalid request origin.");
    if (req.method === "POST" && route === "/api/pair") {
      if (Date.now() < nextPairAttempt) fail(429, "Wait briefly before retrying.");
      nextPairAttempt = Date.now() + 1000;
      const { code } = await body(req);
      const supplied = Buffer.from(typeof code === "string" ? code.trim() : "");
      const expected = Buffer.from(pairingCode);
      if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) fail(401, "Incorrect pairing code.");
      res.setHeader("Set-Cookie", `mesh=${session}; Path=/; HttpOnly; SameSite=Strict; Max-Age=86400`);
      return json(res, 200, {});
    }
    const hasMeshClient = req.headers["x-mesh-client"] === "pixel-mesh";
    if (!hasMeshClient && !req.headers.cookie?.split(";").some(cookie => cookie.trim() === `mesh=${session}`)) {
      if ((macCloud || /^\/(?:mac-)?llama\//.test(route)) && req.method === "GET") { res.writeHead(303, { Location: "/" }); return res.end(); }
      fail(401, "Pair with Windows first.");
    }
    if (macCloud) { res.writeHead(303, { Location: "/?view=mac" }); return res.end(); }
    if (nativeChat) return await serveLlama(req, res, url, nativeChat);
    if (req.method === "GET" && route === "/api/session") return json(res, 200, {});
    const relative = url.searchParams.get("path") || "";
    if (route.startsWith("/api/vault/")) return await remoteStorageApi(req, res, url, relative);
    if (route.startsWith("/api/samsung/")) return await remoteStorageApi(req, res, url, relative, true);
    if (req.method === "GET" && route === "/api/msi/ready") return json(res, 200, { ready: await msiReady() });
    if (req.method === "GET" && route === "/api/mac-ai/ready") return json(res, 200, { ready: await macReady() });
    if (req.method === "GET" && route === "/api/ai/status") {
      const probe = (u) => fetch(u, { signal: AbortSignal.timeout(1500) }).then(r => r.ok || r.status === 401).catch(() => false);
      const [msi, mac, macCloud, samsung] = await Promise.all([
        serverState("msi"),
        serverState("mac"),
        probe("http://100.126.122.104:8005/vault/"),
        probe("http://100.94.14.87:8005/"),
      ]);
      return json(res, 200, { msi, mac, macCloud, samsung });
    }
    if (req.method === "GET" && route === "/api/ai/models") {
      const [msi, mac] = await Promise.all([
        msiControl("models").then(data => data.models || []).catch(() => []),
        macModels().catch(() => []),
      ]);
      return json(res, 200, { msi, mac });
    }
    if (["/api/files", "/api/download", "/api/preview", "/api/folder", "/api/upload"].includes(route) &&
        ["ready", "starting", "stopping"].includes(await serverState("msi"))) {
      fail(409, "Windows Files are paused while MSI AI is running. Stop MSI AI to open them.");
    }
    if (req.method === "GET" && route === "/api/files") {
      if (!relative && windowsRoots.size) return json(res, 200, {
        virtual: true, entries: [...windowsRoots.keys()].map(name => ({ name, folder: true })),
      });
      const directory = await filePath(relative);
      const entries = (await readdir(directory, { withFileTypes: true }))
        .filter(entry => !entry.isSymbolicLink() && (entry.isFile() || entry.isDirectory()))
        .map(entry => ({ name: entry.name, folder: entry.isDirectory() }))
        .sort((a, b) => Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name));
      const disk = await statfs(directory);
      return json(res, 200, { entries, free: disk.bavail * disk.bsize, total: disk.blocks * disk.bsize });
    }
    if (req.method === "GET" && (route === "/api/download" || route === "/api/preview")) {
      const isPreview = route === "/api/preview";
      const file = await filePath(relative);
      const info = await lstat(file);
      if (!info.isFile()) fail(400, "Choose a file.");
      const mime = isPreview ? mediaMime(file) : "application/octet-stream";
      const disp = `${isPreview ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(path.basename(file)).replaceAll("'", "%27")}`;
      if (isPreview && req.headers.range && info.size > 0) {
        const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
        if (m) {
          const start = m[1] ? Number(m[1]) : 0;
          const end = m[2] ? Math.min(Number(m[2]), info.size - 1) : info.size - 1;
          if (start <= end && end < info.size) {
            res.writeHead(206, {
              "Content-Type": mime,
              "Content-Range": `bytes ${start}-${end}/${info.size}`,
              "Accept-Ranges": "bytes",
              "Content-Length": end - start + 1,
              "Content-Disposition": disp,
            });
            return await pipeline(createReadStream(file, { start, end }), res);
          }
        }
      }
      res.writeHead(200, { "Content-Type": mime, "Accept-Ranges": "bytes", "Content-Length": info.size, "Content-Disposition": disp });
      return await pipeline(createReadStream(file), res);
    }
    if (req.method === "POST" && route === "/api/folder" && relative) {
      await mkdir(await filePath(relative, true));
      return json(res, 201, {});
    }
    if (req.method === "POST" && route === "/api/upload" && relative) {
      const length = Number(req.headers["content-length"]);
      if (!Number.isSafeInteger(length) || length < 0 || length > maxUpload) fail(413, "Upload limit is 512 MiB per file.");
      const file = await filePath(relative, true);
      const handle = await open(file, "wx");
      const writer = handle.createWriteStream();
      let bytes = 0;
      const limit = new Transform({ transform(chunk, _, callback) {
        bytes += chunk.length;
        callback(bytes > maxUpload ? new Error("Upload too large.") : null, chunk);
      } });
      try { await pipeline(req, limit, writer); }
      catch (error) { await unlink(file).catch(() => {}); throw error; }
      return json(res, 201, {});
    }
    if (req.method === "POST" && route === "/api/control") {
      const { action, confirmStop, model } = await body(req);
      if (action === "msi-stop" && confirmStop !== true) fail(400, "Confirm that stopping MSI AI will not interrupt important work on Windows.");
      const outcome = await control(action, typeof model === "string" ? model : "");
      return json(res, 200, outcome || {});
    }
    fail(404, "Page unavailable.");
  } catch (error) {
    if (res.headersSent || res.destroyed) return res.destroy();
    const status = error.status || ({ ENOENT: 404, EEXIST: 409, ENOTDIR: 400 })[error.code] || 502;
    const message = error.status ? error.message : ({
      404: "Item not found.", 409: "An item with that name already exists.", 400: "Choose a folder.",
    })[status] || "Windows could not complete this request. Check the device or server.";
    if ((req.url || "").startsWith("/mac-cloud")) {
      res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end(message + "\nUse Devices to return to the dashboard.");
    }
    json(res, status, { error: message });
  }
}).listen(port, host, () => console.log(`Pixel gateway: http://${authority}/\nShared folder: ${root}`));
