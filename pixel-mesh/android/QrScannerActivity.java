package com.aryan.pixelmesh;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.hardware.Camera;
import android.os.Bundle;
import android.view.Gravity;
import android.view.Surface;
import android.view.SurfaceHolder;
import android.view.SurfaceView;
import android.view.View;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.TextView;
import android.widget.Toast;

import com.google.zxing.BarcodeFormat;
import com.google.zxing.BinaryBitmap;
import com.google.zxing.DecodeHintType;
import com.google.zxing.PlanarYUVLuminanceSource;
import com.google.zxing.Result;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;

import java.util.Collections;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

@SuppressWarnings("deprecation")
public final class QrScannerActivity extends Activity implements SurfaceHolder.Callback, Camera.PreviewCallback {
    private static final int REQ_CAM = 101;
    private SurfaceView surfaceView;
    private Camera camera;
    private final AtomicBoolean busy = new AtomicBoolean(false);
    private final AtomicBoolean finished = new AtomicBoolean(false);
    private final ExecutorService decoderExec = Executors.newSingleThreadExecutor();
    private final QRCodeReader reader = new QRCodeReader();
    private final Map<DecodeHintType, Object> hints = new EnumMap<>(DecodeHintType.class);
    private int frameCounter = 0;
    private volatile int previewW = 0;
    private volatile int previewH = 0;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        hints.put(DecodeHintType.POSSIBLE_FORMATS, Collections.singletonList(BarcodeFormat.QR_CODE));
        hints.put(DecodeHintType.TRY_HARDER, Boolean.TRUE);

        getWindow().setStatusBarColor(Color.BLACK);
        getWindow().setNavigationBarColor(Color.BLACK);

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);

        surfaceView = new SurfaceView(this);
        surfaceView.setOnClickListener(v -> triggerFocus());
        root.addView(surfaceView, new FrameLayout.LayoutParams(-1, -1));

        // Center targeting box
        int boxPx = Math.round(250 * getResources().getDisplayMetrics().density);
        View reticle = new View(this);
        GradientDrawable gd = new GradientDrawable();
        gd.setColor(Color.TRANSPARENT);
        gd.setCornerRadius(Math.round(16 * getResources().getDisplayMetrics().density));
        gd.setStroke(Math.round(3 * getResources().getDisplayMetrics().density), Color.rgb(34, 197, 94));
        reticle.setBackground(gd);
        root.addView(reticle, new FrameLayout.LayoutParams(boxPx, boxPx, Gravity.CENTER));

        TextView hint = new TextView(this);
        hint.setText("Point at the QR code on your Windows app\n(Tap screen to focus)");
        hint.setTextColor(Color.WHITE);
        hint.setTextSize(15);
        hint.setGravity(Gravity.CENTER);
        hint.setPadding(32, 48, 32, 24);
        hint.setBackgroundColor(Color.argb(140, 0, 0, 0));
        root.addView(hint, new FrameLayout.LayoutParams(-1, -2, Gravity.TOP));

        Button cancel = new Button(this);
        cancel.setText("Cancel");
        cancel.setTextColor(Color.WHITE);
        cancel.setAllCaps(false);
        GradientDrawable btnBg = new GradientDrawable();
        btnBg.setColor(Color.argb(200, 38, 41, 46));
        btnBg.setCornerRadius(Math.round(12 * getResources().getDisplayMetrics().density));
        btnBg.setStroke(2, Color.rgb(90, 94, 102));
        cancel.setBackground(btnBg);
        cancel.setOnClickListener(v -> {
            setResult(RESULT_CANCELED);
            finish();
        });
        FrameLayout.LayoutParams cancelLp = new FrameLayout.LayoutParams(-2, Math.round(46 * getResources().getDisplayMetrics().density), Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
        cancelLp.bottomMargin = Math.round(36 * getResources().getDisplayMetrics().density);
        cancel.setPadding(64, 0, 64, 0);
        root.addView(cancel, cancelLp);

        setContentView(root);

        if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[] { Manifest.permission.CAMERA }, REQ_CAM);
        } else {
            surfaceView.getHolder().addCallback(this);
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_CAM) {
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                surfaceView.getHolder().addCallback(this);
                openCameraIfReady();
            } else {
                Toast.makeText(this, "Camera permission is required to scan QR", Toast.LENGTH_LONG).show();
                setResult(RESULT_CANCELED);
                finish();
            }
        }
    }

    private void triggerFocus() {
        if (camera == null) return;
        try {
            camera.autoFocus((success, cam) -> {});
        } catch (Exception ignored) {}
    }

    private void openCameraIfReady() {
        if (camera != null || surfaceView.getHolder().getSurface() == null || !surfaceView.getHolder().getSurface().isValid()) return;
        if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) return;
        try {
            int camId = 0;
            Camera.CameraInfo info = new Camera.CameraInfo();
            for (int i = 0; i < Camera.getNumberOfCameras(); i++) {
                Camera.getCameraInfo(i, info);
                if (info.facing == Camera.CameraInfo.CAMERA_FACING_BACK) {
                    camId = i;
                    break;
                }
            }
            camera = Camera.open(camId);
            Camera.getCameraInfo(camId, info);
            int rot = getWindowManager().getDefaultDisplay().getRotation();
            int deg = 0;
            if (rot == Surface.ROTATION_90) deg = 90;
            else if (rot == Surface.ROTATION_180) deg = 180;
            else if (rot == Surface.ROTATION_270) deg = 270;
            int displayDeg = (info.orientation - deg + 360) % 360;
            camera.setDisplayOrientation(displayDeg);

            Camera.Parameters params = camera.getParameters();
            List<String> focusModes = params.getSupportedFocusModes();
            if (focusModes != null) {
                if (focusModes.contains(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE)) {
                    params.setFocusMode(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE);
                } else if (focusModes.contains(Camera.Parameters.FOCUS_MODE_AUTO)) {
                    params.setFocusMode(Camera.Parameters.FOCUS_MODE_AUTO);
                }
            }
            List<Camera.Size> sizes = params.getSupportedPreviewSizes();
            if (sizes != null && !sizes.isEmpty()) {
                Camera.Size best = sizes.get(0);
                int bestDiff = Integer.MAX_VALUE;
                for (Camera.Size s : sizes) {
                    int diff = Math.abs(s.width - 1280) + Math.abs(s.height - 720);
                    if (s.width >= 640 && s.height >= 480 && diff < bestDiff) {
                        best = s;
                        bestDiff = diff;
                    }
                }
                params.setPreviewSize(best.width, best.height);
            }
            camera.setParameters(params);
            Camera.Size actual = camera.getParameters().getPreviewSize();
            previewW = actual.width;
            previewH = actual.height;
            camera.setPreviewDisplay(surfaceView.getHolder());
            camera.setPreviewCallback(this);
            camera.startPreview();
        } catch (Exception e) {
            Toast.makeText(this, "Could not open camera: " + e.getMessage(), Toast.LENGTH_LONG).show();
            setResult(RESULT_CANCELED);
            finish();
        }
    }

    private void releaseCamera() {
        if (camera != null) {
            try { camera.setPreviewCallback(null); } catch (Exception ignored) {}
            try { camera.stopPreview(); } catch (Exception ignored) {}
            try { camera.release(); } catch (Exception ignored) {}
            camera = null;
        }
    }

    @Override
    public void surfaceCreated(SurfaceHolder holder) {
        openCameraIfReady();
    }

    @Override
    public void surfaceChanged(SurfaceHolder holder, int format, int width, int height) {
        if (camera != null) {
            try {
                camera.stopPreview();
                camera.setPreviewDisplay(holder);
                camera.setPreviewCallback(this);
                camera.startPreview();
            } catch (Exception ignored) {}
        }
    }

    @Override
    public void surfaceDestroyed(SurfaceHolder holder) {
        releaseCamera();
    }

    @Override
    public void onPreviewFrame(byte[] data, Camera cam) {
        if (finished.get() || data == null || previewW <= 0 || previewH <= 0 || !busy.compareAndSet(false, true)) return;
        final int w = previewW;
        final int h = previewH;
        final int tick = frameCounter++;
        decoderExec.execute(() -> {
            try {
                if (finished.get()) return;
                int cw = (tick % 3 == 0) ? w : (int) (w * 0.72f);
                int ch = (tick % 3 == 0) ? h : (int) (h * 0.72f);
                int left = (w - cw) / 2;
                int top = (h - ch) / 2;
                PlanarYUVLuminanceSource src = new PlanarYUVLuminanceSource(data, w, h, left, top, cw, ch, false);
                com.google.zxing.Binarizer bin = (tick % 2 == 0)
                    ? new HybridBinarizer(src)
                    : new com.google.zxing.common.GlobalHistogramBinarizer(src);
                BinaryBitmap bmp = new BinaryBitmap(bin);
                reader.reset();
                Result res = reader.decode(bmp, hints);
                if (res != null && res.getText() != null && finished.compareAndSet(false, true)) {
                    final String text = res.getText();
                    runOnUiThread(() -> {
                        Intent out = new Intent();
                        out.putExtra("qr", text);
                        setResult(RESULT_OK, out);
                        finish();
                    });
                }
            } catch (Exception ignored) {
            } finally {
                busy.set(false);
            }
        });
    }

    @Override
    protected void onPause() {
        releaseCamera();
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (surfaceView != null && surfaceView.getHolder().getSurface() != null && surfaceView.getHolder().getSurface().isValid()) {
            openCameraIfReady();
        }
    }

    @Override
    protected void onDestroy() {
        releaseCamera();
        decoderExec.shutdownNow();
        super.onDestroy();
    }
}
