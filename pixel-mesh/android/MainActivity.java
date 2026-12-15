package com.aryan.pixelmesh;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.ClipData;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.webkit.CookieManager;
import android.webkit.HttpAuthHandler;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

public final class MainActivity extends Activity {
    private static final String DASHBOARD_ORIGIN = "https://mesh.local/";
    private static final String PREFS = "pixel_mesh_prefs";
    private static final String DEFAULT_MAC = "100.126.122.104";
    private static final String DEFAULT_SAMSUNG = "100.94.14.87";
    private static final String DEFAULT_WINDOWS = "100.116.73.47";
    private static final int REQ_CAMERA_PERM = 99;
    private static final int REQ_QR_PHOTO = 43;
    private static final int REQ_QR_PICK = 44;

    private volatile String macIp = DEFAULT_MAC;
    private volatile String samsungIp = DEFAULT_SAMSUNG;
    private volatile String winIp = DEFAULT_WINDOWS;
    private volatile String vaultAuth = "";
    private volatile String pairCode = "";
    private volatile boolean paired = false;

    private WebView browser;
    private TextView title;
    private ValueCallback<Uri[]> pendingFiles;
    private PermissionRequest pendingCameraRequest;
    private String pendingUploadCb;
    private String pendingUploadUrl;
    private String pendingUploadAuth;
    private String pendingUploadMode;
    private String pendingUploadDir;
    private String cachedDashboardHtml;
    private ServerSocket proxySocket;
    private volatile int proxyPort = 0;
    private final ExecutorService executor = Executors.newCachedThreadPool();

    private void loadPrefs() {
        SharedPreferences p = getSharedPreferences(PREFS, MODE_PRIVATE);
        macIp = p.getString("macIp", DEFAULT_MAC);
        samsungIp = p.getString("samsungIp", DEFAULT_SAMSUNG);
        winIp = p.getString("winIp", DEFAULT_WINDOWS);
        vaultAuth = p.getString("vaultAuth", "");
        pairCode = p.getString("pairCode", "");
        paired = p.getBoolean("paired", false);
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private void styleToolbarButton(Button button) {
        GradientDrawable background = new GradientDrawable();
        background.setColor(Color.rgb(38, 41, 46));
        background.setCornerRadius(dp(12));
        background.setStroke(dp(1), Color.rgb(66, 70, 77));
        button.setBackground(background);
        button.setTextColor(Color.WHITE);
        button.setAllCaps(false);
        button.setTextSize(14);
        button.setPadding(dp(14), 0, dp(14), 0);
        button.setMinimumHeight(dp(40));
    }

    private boolean allowed(Uri uri) {
        if (uri == null) return false;
        String scheme = uri.getScheme();
        if (!"http".equals(scheme) && !"https".equals(scheme)) return false;
        String host = uri.getHost();
        if (host == null) return false;
        if ("mesh.local".equals(host) || "127.0.0.1".equals(host) || "localhost".equals(host)) return true;
        if (uri.getUserInfo() != null) return false;
        return host.startsWith("100.")
            || host.startsWith("192.168.")
            || host.startsWith("10.")
            || winIp.equals(host)
            || macIp.equals(host)
            || samsungIp.equals(host);
    }

    private String readRawText(String name) {
        int resId = getResources().getIdentifier(name, "raw", getPackageName());
        if (resId == 0) return "";
        try (InputStream in = getResources().openRawResource(resId);
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        } catch (Exception e) {
            return "";
        }
    }

    private String readDashboardHtml() {
        if (cachedDashboardHtml != null) return cachedDashboardHtml;
        String html = readRawText("dashboard");
        if (html.isEmpty()) {
            return "<html><body style='background:#111;color:#fff;font-family:sans-serif;padding:24px'><h2>Pixel Mesh</h2><p>Dashboard resource missing.</p></body></html>";
        }
        String jsqr = readRawText("jsqr");
        if (!jsqr.isEmpty()) {
            html = html.replace("<!--JSQR_INLINE-->", "<script>\n" + jsqr + "\n</script>");
        }
        cachedDashboardHtml = html;
        return cachedDashboardHtml;
    }

    private void loadDashboard() {
        title.setText("Pixel Mesh");
        browser.loadDataWithBaseURL(DASHBOARD_ORIGIN, readDashboardHtml(), "text/html", "UTF-8", null);
    }

    @Override
    public void onCreate(Bundle state) {
        super.onCreate(state);
        loadPrefs();
        getWindow().setStatusBarColor(Color.rgb(17, 18, 19));
        getWindow().setNavigationBarColor(Color.rgb(17, 18, 19));

        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        layout.setBackgroundColor(Color.rgb(17, 18, 19));

        FrameLayout bar = new FrameLayout(this);
        title = new TextView(this);
        title.setTextColor(Color.WHITE);
        title.setTextSize(16);
        title.setGravity(android.view.Gravity.CENTER);
        title.setTypeface(android.graphics.Typeface.DEFAULT, android.graphics.Typeface.BOLD);
        title.setText("Pixel Mesh");

        Button home = new Button(this);
        home.setText("Devices");
        home.setOnClickListener(view -> loadDashboard());

        Button reload = new Button(this);
        reload.setText("Reload");
        reload.setOnClickListener(view -> {
            ensureMediaProxy();
            loadDashboard();
        });

        bar.addView(title, new FrameLayout.LayoutParams(-1, -1, android.view.Gravity.CENTER));
        for (Button button : new Button[] {home, reload}) {
            styleToolbarButton(button);
            FrameLayout.LayoutParams actions = new FrameLayout.LayoutParams(-2, dp(40),
                android.view.Gravity.CENTER_VERTICAL | (button == home ? android.view.Gravity.LEFT : android.view.Gravity.RIGHT));
            actions.setMargins(dp(10), 0, dp(10), 0);
            bar.addView(button, actions);
        }
        layout.addView(bar, new LinearLayout.LayoutParams(-1, dp(54)));

        browser = new WebView(this);
        browser.setBackgroundColor(Color.rgb(15, 16, 18));
        layout.addView(browser, new LinearLayout.LayoutParams(-1, 0, 1));
        setContentView(layout);

        WebSettings settings = browser.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        CookieManager.getInstance().setAcceptCookie(true);
        browser.addJavascriptInterface(new MeshBridge(), "MeshBridge");

        browser.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (allowed(uri)) return false;
                startActivity(new Intent(Intent.ACTION_VIEW, uri));
                return true;
            }

            @Override
            public void onReceivedHttpAuthRequest(WebView view, HttpAuthHandler handler, String host, String realm) {
                if (vaultAuth != null && vaultAuth.startsWith("Basic ")) {
                    try {
                        String decoded = new String(Base64.decode(vaultAuth.substring(6), Base64.DEFAULT), StandardCharsets.UTF_8);
                        int colon = decoded.indexOf(':');
                        if (colon >= 0) {
                            handler.proceed(decoded.substring(0, colon), decoded.substring(colon + 1));
                            return;
                        }
                    } catch (Exception ignored) {}
                }
                LinearLayout fields = new LinearLayout(MainActivity.this);
                fields.setOrientation(LinearLayout.VERTICAL);
                fields.setPadding(36, 0, 36, 0);
                EditText user = new EditText(MainActivity.this);
                user.setHint("Username");
                EditText password = new EditText(MainActivity.this);
                password.setHint("Password");
                password.setInputType(129);
                fields.addView(user);
                fields.addView(password);
                new AlertDialog.Builder(MainActivity.this).setTitle("MacBook Cloud login").setView(fields)
                    .setPositiveButton("Sign in", (dialog, which) -> {
                        String name = user.getText().toString();
                        String secret = password.getText().toString();
                        vaultAuth = "Basic " + Base64.encodeToString((name + ":" + secret).getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP);
                        getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString("vaultAuth", vaultAuth).apply();
                        handler.proceed(name, secret);
                    })
                    .setNegativeButton("Cancel", (dialog, which) -> handler.cancel())
                    .setOnCancelListener(dialog -> handler.cancel()).show();
            }
        });

        browser.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> result, FileChooserParams parameters) {
                if (pendingFiles != null) pendingFiles.onReceiveValue(null);
                pendingFiles = result;
                try {
                    startActivityForResult(parameters.createIntent(), 41);
                } catch (Exception error) {
                    pendingFiles.onReceiveValue(null);
                    pendingFiles = null;
                }
                return true;
            }

            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(() -> {
                    boolean wantsVideo = false;
                    for (String r : request.getResources()) {
                        if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r)) {
                            wantsVideo = true;
                            break;
                        }
                    }
                    if (!wantsVideo) {
                        request.deny();
                        return;
                    }
                    if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                        request.grant(new String[] { PermissionRequest.RESOURCE_VIDEO_CAPTURE });
                    } else {
                        pendingCameraRequest = request;
                        requestPermissions(new String[] { Manifest.permission.CAMERA }, REQ_CAMERA_PERM);
                    }
                });
            }
        });

        browser.setDownloadListener((url, userAgent, disposition, mime, length) -> {
            String filename = URLUtil.guessFileName(url, disposition, mime).replaceAll("[/\\\\]", "_");
            enqueueDownload(url, filename, null);
        });

        ensureMediaProxy();
        loadDashboard();
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_CAMERA_PERM && pendingCameraRequest != null) {
            PermissionRequest req = pendingCameraRequest;
            pendingCameraRequest = null;
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                req.grant(new String[] { PermissionRequest.RESOURCE_VIDEO_CAPTURE });
            } else {
                req.deny();
            }
        }
    }

    private void applyWinHeaders(HttpURLConnection conn, String urlStr) {
        if (urlStr != null && urlStr.contains(winIp + ":8791")) {
            conn.setRequestProperty("X-Mesh-Client", "pixel-mesh");
            if (pairCode != null && !pairCode.isEmpty()) {
                conn.setRequestProperty("X-Mesh-Pair", pairCode);
            }
        }
    }

    private void enqueueDownload(String url, String filename, String auth) {
        Uri uri = Uri.parse(url);
        if (!allowed(uri)) return;
        try {
            DownloadManager.Request request = new DownloadManager.Request(uri);
            String cleanName = (filename == null || filename.trim().isEmpty())
                ? URLUtil.guessFileName(url, null, null).replaceAll("[/\\\\]", "_")
                : filename.replaceAll("[/\\\\]", "_");
            String effectiveAuth = (auth != null && !auth.isEmpty()) ? auth
                : ((macIp.equals(uri.getHost()) && uri.getPort() == 8005) ? vaultAuth : null);
            if (effectiveAuth != null && !effectiveAuth.isEmpty()) {
                request.addRequestHeader("Authorization", effectiveAuth);
            }
            if (winIp.equals(uri.getHost()) && uri.getPort() == 8791) {
                request.addRequestHeader("X-Mesh-Client", "pixel-mesh");
                if (pairCode != null && !pairCode.isEmpty()) request.addRequestHeader("X-Mesh-Pair", pairCode);
                String cookie = CookieManager.getInstance().getCookie(url);
                if (cookie != null && !cookie.isEmpty()) request.addRequestHeader("Cookie", cookie);
            }
            request.setTitle(cleanName)
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, cleanName);
            getSystemService(DownloadManager.class).enqueue(request);
            runOnUiThread(() -> Toast.makeText(this, "Downloading " + cleanName, Toast.LENGTH_SHORT).show());
        } catch (RuntimeException ex) {
            runOnUiThread(() -> Toast.makeText(this, "Could not start download", Toast.LENGTH_LONG).show());
        }
    }

    private void dispatchJsCallback(String cbId, JSONObject payload) {
        final String js = "window.__meshCb && window.__meshCb(" + JSONObject.quote(cbId) + "," + payload.toString() + ");";
        runOnUiThread(() -> browser.evaluateJavascript(js, null));
    }

    private void dispatchUploadProgress(String name, long done, long total) {
        final String js = "window.__meshUploadProgress && window.__meshUploadProgress(" + JSONObject.quote(name) + "," + done + "," + total + ");";
        runOnUiThread(() -> browser.evaluateJavascript(js, null));
    }

    private String getDisplayName(Uri uri) {
        try (Cursor cursor = getContentResolver().query(uri, null, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) return cursor.getString(idx);
            }
        } catch (Exception ignored) {}
        String last = uri.getLastPathSegment();
        return (last != null && !last.isEmpty()) ? last : "upload.bin";
    }

    private long getFileSize(Uri uri) {
        try (Cursor cursor = getContentResolver().query(uri, null, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int idx = cursor.getColumnIndex(OpenableColumns.SIZE);
                if (idx >= 0) return cursor.getLong(idx);
            }
        } catch (Exception ignored) {}
        return -1L;
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == REQ_QR_PHOTO) {
            if (result == RESULT_OK && data != null && data.getExtras() != null) {
                Object extra = data.getExtras().get("data");
                if (extra instanceof Bitmap) {
                    sendBitmapToQr((Bitmap) extra);
                }
            }
            return;
        }
        if (request == REQ_QR_PICK) {
            if (result == RESULT_OK && data != null && data.getData() != null) {
                final Uri imgUri = data.getData();
                executor.execute(() -> {
                    try (InputStream in = getContentResolver().openInputStream(imgUri)) {
                        Bitmap bmp = BitmapFactory.decodeStream(in);
                        if (bmp != null) sendBitmapToQr(bmp);
                    } catch (Exception ignored) {}
                });
            }
            return;
        }
        if (request == 41 && pendingFiles != null) {
            pendingFiles.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data));
            pendingFiles = null;
            return;
        }
        if (request == 42 && pendingUploadCb != null) {
            final String cb = pendingUploadCb;
            final String uploadUrl = pendingUploadUrl;
            final String auth = pendingUploadAuth;
            final String mode = pendingUploadMode != null ? pendingUploadMode : "multipart";
            final String targetDir = pendingUploadDir != null ? pendingUploadDir : "";
            pendingUploadCb = null;
            pendingUploadUrl = null;
            pendingUploadAuth = null;
            pendingUploadMode = null;
            pendingUploadDir = null;

            List<Uri> uris = new ArrayList<>();
            if (result == RESULT_OK && data != null) {
                ClipData clip = data.getClipData();
                if (clip != null) {
                    for (int i = 0; i < clip.getItemCount(); i++) {
                        Uri u = clip.getItemAt(i).getUri();
                        if (u != null) uris.add(u);
                    }
                } else if (data.getData() != null) {
                    uris.add(data.getData());
                }
            }

            if (uris.isEmpty()) {
                try {
                    JSONObject err = new JSONObject();
                    err.put("ok", false);
                    err.put("error", "cancelled");
                    dispatchJsCallback(cb, err);
                } catch (Exception ignored) {}
                return;
            }

            executor.execute(() -> {
                JSONObject res = new JSONObject();
                int uploaded = 0;
                String lastErr = null;
                int lastCode = 0;
                for (Uri fileUri : uris) {
                    HttpURLConnection conn = null;
                    try {
                        String name = getDisplayName(fileUri).replace("\"", "_");
                        long fileSize = getFileSize(fileUri);
                        if ("raw".equals(mode)) {
                            String rel = targetDir.isEmpty() ? name : (targetDir + "/" + name);
                            String destUrl = uploadUrl + URLEncoder.encode(rel, "UTF-8");
                            conn = (HttpURLConnection) new URL(destUrl).openConnection();
                            conn.setConnectTimeout(6000);
                            conn.setReadTimeout(120000);
                            conn.setDoOutput(true);
                            conn.setRequestMethod("POST");
                            conn.setRequestProperty("Content-Type", "application/octet-stream");
                            applyWinHeaders(conn, destUrl);
                            String cookie = CookieManager.getInstance().getCookie(destUrl);
                            if (cookie != null && !cookie.isEmpty()) conn.setRequestProperty("Cookie", cookie);
                            if (fileSize >= 0) conn.setFixedLengthStreamingMode(fileSize);
                            else conn.setChunkedStreamingMode(65536);

                            try (OutputStream out = conn.getOutputStream();
                                 InputStream in = getContentResolver().openInputStream(fileUri)) {
                                byte[] buf = new byte[65536];
                                int n;
                                long sent = 0;
                                long lastTick = 0;
                                while (in != null && (n = in.read(buf)) != -1) {
                                    out.write(buf, 0, n);
                                    sent += n;
                                    long now = System.currentTimeMillis();
                                    if (now - lastTick >= 150) {
                                        lastTick = now;
                                        dispatchUploadProgress(name, sent, fileSize);
                                    }
                                }
                                out.flush();
                                dispatchUploadProgress(name, sent, fileSize);
                            }
                        } else {
                            String boundary = "----PixelMesh" + System.currentTimeMillis();
                            conn = (HttpURLConnection) new URL(uploadUrl).openConnection();
                            conn.setConnectTimeout(6000);
                            conn.setReadTimeout(120000);
                            conn.setInstanceFollowRedirects(false);
                            conn.setDoOutput(true);
                            conn.setRequestMethod("POST");
                            conn.setRequestProperty("Content-Type", "multipart/form-data; boundary=" + boundary);
                            if (auth != null && !auth.isEmpty()) conn.setRequestProperty("Authorization", auth);

                            byte[] headBytes = (
                                "--" + boundary + "\r\n" +
                                "Content-Disposition: form-data; name=\"target_dir\"\r\n\r\n" +
                                targetDir + "\r\n" +
                                "--" + boundary + "\r\n" +
                                "Content-Disposition: form-data; name=\"f\"; filename=\"" + name + "\"\r\n" +
                                "Content-Type: application/octet-stream\r\n\r\n"
                            ).getBytes(StandardCharsets.UTF_8);
                            byte[] tailBytes = ("\r\n--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8);

                            if (fileSize >= 0) {
                                conn.setFixedLengthStreamingMode(headBytes.length + fileSize + tailBytes.length);
                            } else {
                                conn.setChunkedStreamingMode(65536);
                            }

                            try (OutputStream out = conn.getOutputStream();
                                 InputStream in = getContentResolver().openInputStream(fileUri)) {
                                out.write(headBytes);
                                byte[] buf = new byte[65536];
                                int n;
                                long sent = 0;
                                long lastTick = 0;
                                while (in != null && (n = in.read(buf)) != -1) {
                                    out.write(buf, 0, n);
                                    sent += n;
                                    long now = System.currentTimeMillis();
                                    if (now - lastTick >= 150) {
                                        lastTick = now;
                                        dispatchUploadProgress(name, sent, fileSize);
                                    }
                                }
                                out.write(tailBytes);
                                out.flush();
                                dispatchUploadProgress(name, sent, fileSize);
                            }
                        }
                        lastCode = conn.getResponseCode();
                        if (lastCode >= 200 && lastCode < 400) {
                            uploaded++;
                        } else {
                            lastErr = "HTTP " + lastCode;
                        }
                    } catch (Exception e) {
                        lastErr = e.getMessage();
                    } finally {
                        if (conn != null) conn.disconnect();
                    }
                }
                try {
                    res.put("ok", uploaded > 0 && uploaded == uris.size());
                    res.put("count", uploaded);
                    res.put("total", uris.size());
                    res.put("code", lastCode);
                    if (lastErr != null) res.put("error", lastErr);
                } catch (Exception ignored) {}
                dispatchJsCallback(cb, res);
            });
        }
    }

    private void sendBitmapToQr(Bitmap bmp) {
        int maxDim = 900;
        int w = bmp.getWidth();
        int h = bmp.getHeight();
        if (w > maxDim || h > maxDim) {
            float scale = Math.min((float) maxDim / w, (float) maxDim / h);
            bmp = Bitmap.createScaledBitmap(bmp, Math.round(w * scale), Math.round(h * scale), true);
        }
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        bmp.compress(Bitmap.CompressFormat.PNG, 100, baos);
        String b64 = Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP);
        final String js = "window.__meshOnQrPhoto && window.__meshOnQrPhoto(" + JSONObject.quote("data:image/png;base64," + b64) + ");";
        runOnUiThread(() -> browser.evaluateJavascript(js, null));
    }

    @Override
    protected void onDestroy() {
        try { if (proxySocket != null) proxySocket.close(); } catch (Exception ignored) {}
        executor.shutdownNow();
        super.onDestroy();
    }

    private synchronized void ensureMediaProxy() {
        if (proxySocket != null && !proxySocket.isClosed() && proxyPort > 0) return;
        executor.execute(() -> {
            try {
                proxySocket = new ServerSocket(0, 32, InetAddress.getByName("127.0.0.1"));
                proxyPort = proxySocket.getLocalPort();
                while (!proxySocket.isClosed()) {
                    final Socket client = proxySocket.accept();
                    executor.execute(() -> handleProxyClient(client));
                }
            } catch (Exception ignored) {}
        });
    }

    private static String guessMediaMime(String path) {
        String p = path == null ? "" : path.toLowerCase(Locale.US);
        int q = p.indexOf('?');
        if (q >= 0) p = p.substring(0, q);
        if (p.endsWith(".mp4") || p.endsWith(".m4v")) return "video/mp4";
        if (p.endsWith(".webm")) return "video/webm";
        if (p.endsWith(".mkv")) return "video/x-matroska";
        if (p.endsWith(".mov")) return "video/quicktime";
        if (p.endsWith(".avi")) return "video/x-msvideo";
        if (p.endsWith(".mp3")) return "audio/mpeg";
        if (p.endsWith(".m4a")) return "audio/mp4";
        if (p.endsWith(".wav")) return "audio/wav";
        if (p.endsWith(".ogg") || p.endsWith(".opus")) return "audio/ogg";
        if (p.endsWith(".flac")) return "audio/flac";
        if (p.endsWith(".aac")) return "audio/aac";
        if (p.endsWith(".jpg") || p.endsWith(".jpeg")) return "image/jpeg";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".webp")) return "image/webp";
        if (p.endsWith(".gif")) return "image/gif";
        if (p.endsWith(".bmp")) return "image/bmp";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".pdf")) return "application/pdf";
        return "application/octet-stream";
    }

    private void handleProxyClient(Socket client) {
        HttpURLConnection conn = null;
        try (Socket s = client) {
            BufferedReader reader = new BufferedReader(new InputStreamReader(s.getInputStream(), StandardCharsets.US_ASCII));
            String reqLine = reader.readLine();
            if (reqLine == null || !reqLine.startsWith("GET ")) return;
            String rangeHeader = null;
            String line;
            while ((line = reader.readLine()) != null && !line.isEmpty()) {
                if (line.toLowerCase(Locale.US).startsWith("range:")) {
                    rangeHeader = line.substring(6).trim();
                }
            }
            int sp = reqLine.indexOf(' ', 4);
            String reqPath = sp > 4 ? reqLine.substring(4, sp) : "";
            int uIdx = reqPath.indexOf("?u=");
            if (uIdx < 0) return;
            String targetUrl = URLDecoder.decode(reqPath.substring(uIdx + 3), "UTF-8");
            Uri targetUri = Uri.parse(targetUrl);
            if (!allowed(targetUri)) return;

            conn = (HttpURLConnection) new URL(targetUrl).openConnection();
            conn.setConnectTimeout(5000);
            conn.setReadTimeout(45000);
            if (rangeHeader != null) conn.setRequestProperty("Range", rangeHeader);
            if (macIp.equals(targetUri.getHost()) && targetUri.getPort() == 8005 && vaultAuth != null && !vaultAuth.isEmpty()) {
                conn.setRequestProperty("Authorization", vaultAuth);
            }
            String cookie = CookieManager.getInstance().getCookie(targetUrl);
            if (cookie != null && !cookie.isEmpty()) conn.setRequestProperty("Cookie", cookie);
            applyWinHeaders(conn, targetUrl);

            int code = conn.getResponseCode();
            String rawMime = conn.getContentType();
            String mime = (rawMime == null || rawMime.startsWith("application/octet-stream"))
                ? guessMediaMime(targetUrl) : rawMime;
            String contentRange = conn.getHeaderField("Content-Range");
            long contentLength = conn.getContentLengthLong();

            OutputStream out = s.getOutputStream();
            StringBuilder hdr = new StringBuilder();
            hdr.append("HTTP/1.1 ").append(code == 206 ? "206 Partial Content" : "200 OK").append("\r\n");
            hdr.append("Content-Type: ").append(mime).append("\r\n");
            hdr.append("Content-Disposition: inline\r\n");
            hdr.append("Accept-Ranges: bytes\r\n");
            if (contentRange != null) hdr.append("Content-Range: ").append(contentRange).append("\r\n");
            if (contentLength >= 0) hdr.append("Content-Length: ").append(contentLength).append("\r\n");
            hdr.append("Connection: close\r\n\r\n");
            out.write(hdr.toString().getBytes(StandardCharsets.US_ASCII));

            InputStream in = (code >= 200 && code < 400) ? conn.getInputStream() : conn.getErrorStream();
            if (in != null) {
                byte[] buf = new byte[65536];
                int n;
                while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
                in.close();
            }
            out.flush();
        } catch (Exception ignored) {
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    @Override
    public void onBackPressed() {
        String url = browser.getUrl();
        if (url != null && url.startsWith(DASHBOARD_ORIGIN)) {
            browser.evaluateJavascript("typeof window.meshBack === 'function' && window.meshBack()", result -> {
                if (!"true".equals(result)) finish();
            });
        } else if (browser.canGoBack()) {
            browser.goBack();
        } else {
            ensureMediaProxy();
            loadDashboard();
        }
    }

    public final class MeshBridge {
        @JavascriptInterface
        public String getConfig() {
            JSONObject cfg = new JSONObject();
            try {
                cfg.put("winIp", winIp);
                cfg.put("macIp", macIp);
                cfg.put("samsungIp", samsungIp);
                cfg.put("vaultAuth", vaultAuth);
                cfg.put("pairCode", pairCode);
                cfg.put("paired", paired);
            } catch (Exception ignored) {}
            return cfg.toString();
        }

        @JavascriptInterface
        public void saveConfig(String jsonStr) {
            try {
                JSONObject cfg = new JSONObject(jsonStr);
                String w = cfg.optString("winIp", winIp).trim();
                String m = cfg.optString("macIp", macIp).trim();
                String s = cfg.optString("samsungIp", samsungIp).trim();
                if (!w.isEmpty()) winIp = w;
                if (!m.isEmpty()) macIp = m;
                if (!s.isEmpty()) samsungIp = s;
                SharedPreferences.Editor ed = getSharedPreferences(PREFS, MODE_PRIVATE).edit();
                ed.putString("winIp", winIp);
                ed.putString("macIp", macIp);
                ed.putString("samsungIp", samsungIp);
                if (cfg.has("vaultAuth")) {
                    vaultAuth = cfg.optString("vaultAuth", "");
                    ed.putString("vaultAuth", vaultAuth);
                }
                if (cfg.has("pairCode")) {
                    pairCode = cfg.optString("pairCode", "");
                    ed.putString("pairCode", pairCode);
                }
                if (cfg.has("paired")) {
                    paired = cfg.optBoolean("paired", paired);
                    ed.putBoolean("paired", paired);
                }
                ed.apply();
            } catch (Exception ignored) {}
        }

        @JavascriptInterface
        public void probeNodes() {
            executor.execute(() -> {
                final AtomicBoolean sam = new AtomicBoolean(false);
                final AtomicBoolean macC = new AtomicBoolean(false);
                final AtomicBoolean winG = new AtomicBoolean(false);
                final CountDownLatch latch = new CountDownLatch(3);
                final String sIp = samsungIp;
                final String mIp = macIp;
                final String wIp = winIp;
                executor.execute(() -> { try { sam.set(tcpOpen(sIp, 8005)); } finally { latch.countDown(); } });
                executor.execute(() -> { try { macC.set(tcpOpen(mIp, 8005)); } finally { latch.countDown(); } });
                executor.execute(() -> { try { winG.set(tcpOpen(wIp, 8791)); } finally { latch.countDown(); } });
                try { latch.await(1500, TimeUnit.MILLISECONDS); } catch (InterruptedException ignored) {}
                JSONObject map = new JSONObject();
                try {
                    map.put("samsung", sam.get());
                    map.put("macCloud", macC.get());
                    map.put("msi", winG.get());
                } catch (Exception ignored) {}
                final String js = "window.__onProbe && window.__onProbe(" + map.toString() + ");";
                runOnUiThread(() -> browser.evaluateJavascript(js, null));
            });
        }

        private boolean tcpOpen(String host, int port) {
            try (Socket s = new Socket()) {
                s.connect(new InetSocketAddress(host, port), 1100);
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public void httpRequest(String cbId, String method, String urlStr, String auth, String body, String contentType) {
            executor.execute(() -> {
                JSONObject res = new JSONObject();
                HttpURLConnection conn = null;
                try {
                    conn = (HttpURLConnection) new URL(urlStr).openConnection();
                    conn.setConnectTimeout(4000);
                    conn.setReadTimeout(15000);
                    conn.setInstanceFollowRedirects(false);
                    conn.setRequestMethod(method != null && !method.isEmpty() ? method : "GET");
                    if (auth != null && !auth.isEmpty()) conn.setRequestProperty("Authorization", auth);
                    String reqCookie = CookieManager.getInstance().getCookie(urlStr);
                    if (reqCookie != null && !reqCookie.isEmpty()) conn.setRequestProperty("Cookie", reqCookie);
                    applyWinHeaders(conn, urlStr);
                    if (body != null && !body.isEmpty()) {
                        conn.setDoOutput(true);
                        if (contentType != null && !contentType.isEmpty()) {
                            conn.setRequestProperty("Content-Type", contentType);
                        }
                        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
                        conn.getOutputStream().write(bytes);
                    }
                    int code = conn.getResponseCode();
                    List<String> setCookies = conn.getHeaderFields().get("Set-Cookie");
                    if (setCookies != null) {
                        for (String c : setCookies) CookieManager.getInstance().setCookie(urlStr, c);
                        CookieManager.getInstance().flush();
                    }
                    InputStream stream = (code >= 200 && code < 400) ? conn.getInputStream() : conn.getErrorStream();
                    String respBody = "";
                    if (stream != null) {
                        ByteArrayOutputStream out = new ByteArrayOutputStream();
                        byte[] buf = new byte[16384];
                        int n;
                        while ((n = stream.read(buf)) != -1) out.write(buf, 0, n);
                        respBody = new String(out.toByteArray(), StandardCharsets.UTF_8);
                    }
                    res.put("ok", code >= 200 && code < 400);
                    res.put("code", code);
                    res.put("body", respBody);
                } catch (Exception e) {
                    try {
                        res.put("ok", false);
                        res.put("code", 0);
                        res.put("error", e.getMessage());
                    } catch (Exception ignored) {}
                } finally {
                    if (conn != null) conn.disconnect();
                }
                dispatchJsCallback(cbId, res);
            });
        }

        @JavascriptInterface
        public void pickAndUpload(String cbId, String uploadUrl, String auth) {
            pickAndUploadMode(cbId, uploadUrl, auth, "multipart", "");
        }

        @JavascriptInterface
        public void pickAndUploadMode(String cbId, String uploadUrl, String auth, String mode, String targetDir) {
            runOnUiThread(() -> {
                pendingUploadCb = cbId;
                pendingUploadUrl = uploadUrl;
                pendingUploadAuth = auth;
                pendingUploadMode = mode;
                pendingUploadDir = targetDir;
                Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                intent.setType("*/*");
                intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                try {
                    startActivityForResult(Intent.createChooser(intent, "Select file(s)"), 42);
                } catch (Exception e) {
                    pendingUploadCb = null;
                    try {
                        JSONObject err = new JSONObject();
                        err.put("ok", false);
                        err.put("error", e.getMessage());
                        dispatchJsCallback(cbId, err);
                    } catch (Exception ignored) {}
                }
            });
        }

        @JavascriptInterface
        public void downloadFile(String url, String filename, String auth) {
            enqueueDownload(url, filename, auth);
        }

        @JavascriptInterface
        public void openDownloads() {
            runOnUiThread(() -> {
                try {
                    startActivity(new Intent(DownloadManager.ACTION_VIEW_DOWNLOADS));
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this, "Open Files app -> Downloads", Toast.LENGTH_SHORT).show();
                }
            });
        }

        @JavascriptInterface
        public void setVaultAuth(String auth) {
            vaultAuth = auth != null ? auth : "";
            getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString("vaultAuth", vaultAuth).apply();
        }

        @JavascriptInterface
        public void openExternal(String url) {
            runOnUiThread(() -> browser.loadUrl(url));
        }

        @JavascriptInterface
        public String mediaUrl(String remoteUrl) {
            if (proxyPort <= 0 || remoteUrl == null) return remoteUrl;
            try {
                return "http://127.0.0.1:" + proxyPort + "/stream?u=" + URLEncoder.encode(remoteUrl, "UTF-8");
            } catch (Exception e) {
                return remoteUrl;
            }
        }

        @JavascriptInterface
        public void captureQrPhoto() {
            runOnUiThread(() -> {
                try {
                    Intent intent = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
                    startActivityForResult(intent, REQ_QR_PHOTO);
                } catch (Exception e) {
                    pickQrImage();
                }
            });
        }

        @JavascriptInterface
        public void pickQrImage() {
            runOnUiThread(() -> {
                Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                intent.setType("image/*");
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                try {
                    startActivityForResult(Intent.createChooser(intent, "Select QR Image"), REQ_QR_PICK);
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this, "No gallery app available", Toast.LENGTH_SHORT).show();
                }
            });
        }

        @JavascriptInterface
        public void goDashboard() {
            runOnUiThread(() -> loadDashboard());
        }
    }
}
