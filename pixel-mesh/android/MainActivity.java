package com.aryan.pixelmesh;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.Bundle;
import android.os.Environment;
import android.util.Base64;
import android.webkit.CookieManager;
import android.webkit.HttpAuthHandler;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import java.nio.charset.StandardCharsets;

public final class MainActivity extends Activity {
    private static final String HOME = "http://100.101.38.17:8791/";
    private static final String VAULT = HOME + "?view=mac";
    private static final String MAC = "100.126.122.104";
    private WebView browser;
    private LinearLayout connectionPanel;
    private TextView connectionTitle;
    private TextView connectionNote;
    private TextView title;
    private Button switchAi;
    private ValueCallback<Uri[]> pendingFiles;
    private String vaultAuth;
    private Uri currentPage;
    private final Handler reconnectHandler = new Handler(Looper.getMainLooper());
    private boolean pageFailed;
    private boolean pageLoading;
    private final Runnable readyCheck = new Runnable() {
        @Override public void run() {
            if (browser != null && connectionPanel.getVisibility() == android.view.View.VISIBLE && !pageFailed) {
                String url = browser.getUrl();
                if (url != null && (HOME.equals(url) || url.startsWith(HOME + "?"))) {
                    browser.evaluateJavascript("Boolean(document.getElementById('pair') && (!document.getElementById('pair').hidden || !document.getElementById('workspace').hidden))", result -> {
                        if ("true".equals(result) && !pageFailed) connectionPanel.setVisibility(android.view.View.GONE);
                    });
                }
            }
            reconnectHandler.postDelayed(this, 450);
        }
    };
    private final Runnable reconnectTask = new Runnable() {
        @Override public void run() {
            if (connectionPanel != null && connectionPanel.getVisibility() == android.view.View.VISIBLE && browser != null && !pageLoading) {
                browser.loadUrl(HOME);
            }
            reconnectHandler.postDelayed(this, 10000);
        }
    };

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private void styleToolbarButton(Button button) {
        android.graphics.drawable.GradientDrawable shape = new android.graphics.drawable.GradientDrawable();
        shape.setColor(Color.rgb(38, 40, 41));
        shape.setCornerRadius(dp(9));
        shape.setStroke(dp(1), Color.rgb(56, 58, 59));
        button.setBackground(new android.graphics.drawable.RippleDrawable(
            android.content.res.ColorStateList.valueOf(0x38FFFFFF), shape, null));
        button.setPadding(dp(10), 0, dp(10), 0);
        button.setMinWidth(0);
        button.setMinimumWidth(0);
        button.setAllCaps(false);
        button.setTextSize(13);
        button.setTextColor(Color.WHITE);
    }

    private static boolean allowed(Uri uri) {
        if (uri == null || !"http".equals(uri.getScheme()) || uri.getUserInfo() != null) return false;
        String host = uri.getHost();
        int port = uri.getPort();
        return ("100.101.38.17".equals(host) && port == 8791)
            || (MAC.equals(host) && (port == 8080 || port == 8005))
            || ("100.94.14.87".equals(host) && port == 8005);
    }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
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
        home.setOnClickListener(view -> {
            String[] devices = {"Mesh dashboard", "Samsung Storage", "MacBook Cloud", "MSI AI", "MacBook AI"};
            String[] urls = {HOME, HOME + "?view=samsung", VAULT, HOME + "?view=msi-ai", HOME + "?view=mac-ai"};
            new AlertDialog.Builder(this).setTitle("Devices").setItems(devices,
                (dialog, selection) -> {
                    currentPage = Uri.parse(urls[selection]);
                    browser.loadUrl(urls[selection]);
                }).show();
        });
        Button reload = new Button(this);
        reload.setText("Reload");
        reload.setOnClickListener(view -> {
            if (allowed(Uri.parse(browser.getUrl() == null ? "" : browser.getUrl()))) browser.reload();
            else browser.loadUrl(HOME);
        });
        switchAi = new Button(this);
        switchAi.setText("Switch AI");
        switchAi.setVisibility(android.view.View.GONE);
        switchAi.setOnClickListener(view -> {
            Uri current = Uri.parse(browser.getUrl() == null ? "" : browser.getUrl());
            boolean mac = isMacChat(current);
            String[] devices = {"MSI Workstation · Qwen3.5", "MacBook Air · Llama Chat"};
            new AlertDialog.Builder(this).setTitle("Chat server")
                .setSingleChoiceItems(devices, mac ? 1 : 0, (dialog, selection) -> {
                    dialog.dismiss();
                    if (selection == (mac ? 1 : 0)) return;
                    if (selection == 1) {
                        new AlertDialog.Builder(this).setTitle("Switch to MacBook Air")
                            .setMessage("MacBook Cloud pauses while MacBook AI is running.")
                            .setPositiveButton("Switch", (confirm, which) -> browser.loadUrl(HOME + "?view=mac-ai"))
                            .setNegativeButton("Cancel", null).show();
                    } else browser.loadUrl(HOME + "?view=msi-ai");
                }).show();
        });
        bar.addView(title, new FrameLayout.LayoutParams(-1, -1, android.view.Gravity.CENTER));
        for (Button button : new Button[] {home, reload, switchAi}) {
            styleToolbarButton(button);
            FrameLayout.LayoutParams actions = new FrameLayout.LayoutParams(-2, dp(44),
                android.view.Gravity.CENTER_VERTICAL | (button == home ? android.view.Gravity.LEFT : android.view.Gravity.RIGHT));
            actions.setMargins(dp(10), 0, dp(10), 0);
            bar.addView(button, actions);
        }
        layout.addView(bar, new LinearLayout.LayoutParams(-1, dp(57)));
        FrameLayout content = new FrameLayout(this);
        layout.addView(content, new LinearLayout.LayoutParams(-1, 0, 1));
        browser = new WebView(this);
        browser.setBackgroundColor(Color.rgb(16, 16, 16));
        content.addView(browser, new FrameLayout.LayoutParams(-1, -1));
        connectionPanel = new LinearLayout(this);
        connectionPanel.setOrientation(LinearLayout.VERTICAL);
        connectionPanel.setGravity(android.view.Gravity.CENTER);
        connectionPanel.setPadding(dp(28), dp(24), dp(28), dp(24));
        connectionPanel.setBackgroundColor(Color.rgb(17, 18, 19));
        connectionTitle = new TextView(this);
        connectionTitle.setText("Connecting to your mesh");
        connectionTitle.setTextColor(Color.WHITE);
        connectionTitle.setTextSize(22);
        connectionTitle.setTypeface(android.graphics.Typeface.DEFAULT, android.graphics.Typeface.BOLD);
        connectionTitle.setGravity(android.view.Gravity.CENTER);
        connectionPanel.addView(connectionTitle);
        connectionNote = new TextView(this);
        connectionNote.setText("Keep Tailscale connected. If Windows is offline, start Pixel Gateway. This screen reconnects automatically.");
        connectionNote.setTextColor(0xFFBFC0BC);
        connectionNote.setGravity(android.view.Gravity.CENTER);
        connectionNote.setPadding(0, dp(10), 0, dp(14));
        connectionPanel.addView(connectionNote);
        Button reconnect = new Button(this);
        reconnect.setText("Reconnect");
        styleToolbarButton(reconnect);
        reconnect.setOnClickListener(view -> browser.loadUrl(HOME));
        connectionPanel.addView(reconnect);
        connectionPanel.setVisibility(android.view.View.VISIBLE);
        content.addView(connectionPanel, new FrameLayout.LayoutParams(-1, -1));
        setContentView(layout);

        WebSettings settings = browser.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        CookieManager.getInstance().setAcceptThirdPartyCookies(browser, false);
        browser.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (request.isForMainFrame() && allowed(request.getUrl())) currentPage = request.getUrl();
                return !allowed(request.getUrl());
            }
            @Override public void onPageStarted(WebView view, String url, Bitmap icon) {
                currentPage = Uri.parse(url);
                pageFailed = false;
                pageLoading = true;
                connectionTitle.setText("Connecting to your mesh");
                connectionNote.setText("Checking the Windows gateway over Tailscale…");
            }
            @Override public void onPageFinished(WebView view, String url) {
                pageLoading = false;
                Uri uri = Uri.parse(url);
                boolean chat = isMacChat(uri)
                    || (uri.getPath() != null && uri.getPath().startsWith("/llama/"));
                switchAi.setVisibility(chat ? android.view.View.VISIBLE : android.view.View.GONE);
                reload.setVisibility(chat ? android.view.View.GONE : android.view.View.VISIBLE);
                CookieManager.getInstance().flush();
                if (pageFailed) return;
                if (HOME.equals(url) || url.startsWith(HOME + "?")) {
                    view.evaluateJavascript("Boolean(document.getElementById('pair') && (!document.getElementById('pair').hidden || !document.getElementById('workspace').hidden))", result -> {
                        if ("true".equals(result) && !pageFailed) connectionPanel.setVisibility(android.view.View.GONE);
                    });
                } else connectionPanel.setVisibility(android.view.View.GONE);
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (!request.isForMainFrame()) return;
                pageFailed = true;
                pageLoading = false;
                Uri failed = request.getUrl();
                if (MAC.equals(failed.getHost()) && failed.getPort() == 8080) {
                    view.post(() -> browser.loadUrl(HOME + "?view=mac-ai&relay=1"));
                    return;
                }
                boolean gateway = "100.101.38.17".equals(failed.getHost());
                if (gateway) {
                    connectionTitle.setText("Cannot reach Windows");
                    connectionNote.setText("Tailscale is connected, but the Windows gateway may be blocked. Open AI Mesh Controller on the PC and install its Pixel firewall rule for port 8791. Retrying automatically.");
                    connectionPanel.setVisibility(android.view.View.VISIBLE);
                    return;
                }
                boolean vault = MAC.equals(failed.getHost()) && failed.getPort() == 8005;
                new AlertDialog.Builder(MainActivity.this).setTitle("Device unavailable")
                    .setMessage(gateway ? "This page needs the Pixel Gateway on Windows. Check Tailscale and start the gateway." :
                        vault ? "MacBook Cloud uses port 8005 and requires Vault mode. Open MacBook Cloud through the Mesh dashboard, or switch the MacBook to Vault mode." :
                        "Check Tailscale and make sure this service is running.")
                    .setPositiveButton("Retry", (dialog, which) -> browser.loadUrl(request.getUrl().toString()))
                    .setNegativeButton("Close", null).show();
            }
            @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
                if (!request.isForMainFrame() || !"100.101.38.17".equals(request.getUrl().getHost())) return;
                pageFailed = true;
                pageLoading = false;
                connectionTitle.setText("Windows rejected the connection");
                connectionNote.setText("Gateway returned HTTP " + response.getStatusCode() + ". Check that this Pixel is on the same Tailscale network and reconnect.");
                connectionPanel.setVisibility(android.view.View.VISIBLE);
            }
            @Override public void onReceivedHttpAuthRequest(WebView view, HttpAuthHandler handler, String host, String realm) {
                if (!(MAC.equals(host) || (MAC + ":8005").equals(host)) || !allowed(currentPage)
                    || currentPage.getPort() != 8005 || !MAC.equals(currentPage.getHost())) { handler.cancel(); return; }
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
                new AlertDialog.Builder(MainActivity.this).setTitle("MacBook Vault login").setView(fields)
                    .setPositiveButton("Sign in", (dialog, which) -> {
                        String name = user.getText().toString();
                        String secret = password.getText().toString();
                        vaultAuth = "Basic " + Base64.encodeToString((name + ":" + secret).getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP);
                        handler.proceed(name, secret);
                    }).setNegativeButton("Cancel", (dialog, which) -> handler.cancel())
                    .setOnCancelListener(dialog -> handler.cancel()).show();
            }
        });
        browser.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> result, FileChooserParams parameters) {
                if (pendingFiles != null) pendingFiles.onReceiveValue(null);
                pendingFiles = result;
                try { startActivityForResult(parameters.createIntent(), 41); }
                catch (Exception error) { pendingFiles.onReceiveValue(null); pendingFiles = null; }
                return true;
            }
            @Override public boolean onJsPrompt(WebView view, String url, String message, String defaultValue, android.webkit.JsPromptResult result) {
                if (!url.startsWith(HOME)) return super.onJsPrompt(view, url, message, defaultValue, result);
                EditText field = new EditText(MainActivity.this);
                field.setSingleLine(true);
                field.setText(defaultValue);
                new AlertDialog.Builder(MainActivity.this).setTitle(message).setView(field)
                    .setPositiveButton("OK", (dialog, which) -> result.confirm(field.getText().toString()))
                    .setNegativeButton("Cancel", (dialog, which) -> result.cancel())
                    .setOnCancelListener(dialog -> result.cancel()).show();
                return true;
            }
        });
        browser.setDownloadListener((url, userAgent, disposition, mime, length) -> {
            Uri uri = Uri.parse(url);
            if (!allowed(uri)) return;
            try {
                DownloadManager.Request request = new DownloadManager.Request(uri);
                String filename = URLUtil.guessFileName(url, disposition, mime).replaceAll("[/\\\\]", "_");
                if ("100.101.38.17".equals(uri.getHost()) && ("/api/download".equals(uri.getPath()) || "/api/vault/download".equals(uri.getPath()) || "/api/samsung/download".equals(uri.getPath()))) {
                    String relative = uri.getQueryParameter("path");
                    if (relative != null && !relative.isEmpty()) {
                        filename = relative.substring(relative.lastIndexOf('/') + 1).replaceAll("[/\\\\]", "_");
                    }
                }
                String cookie = CookieManager.getInstance().getCookie(url);
                if (cookie != null) request.addRequestHeader("Cookie", cookie);
                if (MAC.equals(uri.getHost()) && uri.getPort() == 8005 && vaultAuth != null) request.addRequestHeader("Authorization", vaultAuth);
                request.setTitle(filename).setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, filename);
                getSystemService(DownloadManager.class).enqueue(request);
                Toast.makeText(this, "Saving to Downloads", Toast.LENGTH_SHORT).show();
            } catch (RuntimeException ex) {
                Toast.makeText(this, "Could not start download", Toast.LENGTH_LONG).show();
            }
        });
        browser.loadUrl(HOME);
        reconnectHandler.postDelayed(readyCheck, 450);
        reconnectHandler.postDelayed(reconnectTask, 5000);
    }

    private static boolean isMacChat(Uri uri) {
        return (MAC.equals(uri.getHost()) && uri.getPort() == 8080)
            || ("100.101.38.17".equals(uri.getHost()) && uri.getPath() != null && uri.getPath().startsWith("/mac-llama/"));
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == 41 && pendingFiles != null) {
            pendingFiles.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data));
            pendingFiles = null;
        }
    }
    @Override protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
    }
    @Override protected void onResume() {
        super.onResume();
        if (browser != null && connectionPanel.getVisibility() == android.view.View.VISIBLE) browser.loadUrl(HOME);
    }
    @Override protected void onDestroy() {
        reconnectHandler.removeCallbacks(reconnectTask);
        reconnectHandler.removeCallbacks(readyCheck);
        super.onDestroy();
    }
    @Override public void onBackPressed() {
        String url = browser.getUrl();
        if (url != null && url.startsWith(HOME) && "/".equals(Uri.parse(url).getPath())) {
            browser.evaluateJavascript("typeof window.meshBack === 'function' && window.meshBack()", result -> {
                if (!"true".equals(result)) browser.loadUrl(HOME);
            });
        } else {
            browser.loadUrl(HOME);
        }
    }
}
