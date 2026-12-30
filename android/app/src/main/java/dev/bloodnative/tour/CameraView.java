package dev.bloodnative.tour;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.graphics.SurfaceTexture;
import android.graphics.Matrix;
import android.hardware.camera2.*;
import android.os.Handler;
import android.os.Looper;
import android.view.*;
import java.util.Collections;

final class CameraView extends TextureView implements TextureView.SurfaceTextureListener {
    private final Handler handler = new Handler(Looper.getMainLooper());
    static final class Permission {
        boolean pending;
        private int token;

        static boolean canAsk(boolean granted, boolean asked, boolean rationale) {
            return !granted && (!asked || rationale);
        }

        boolean begin(int id) {
            if (pending) return false;
            token = id;
            pending = true;
            return true;
        }

        void cancel(int id) {
            if (token == id) token = 0;
        }

        int complete() {
            pending = false;
            int id = token;
            token = 0;
            return id;
        }
    }

    private int generation;
    private int sensorDegrees, bufferWidth, bufferHeight, rotation = -1;
    private CameraDevice device;
    private Surface surface;
    private boolean front;
    private boolean scanning, busy;
    private long nextFrame;
    private int scanId;
    java.util.function.Consumer<String> onCode;
    Runnable failure = () -> {};

    CameraView(Context context) {
        super(context);
        setSurfaceTextureListener(this);
    }

    void configure(String facing, boolean enabled) {
        if (scanning != enabled) scanId++;
        scanning = enabled;
        if (front != "front".equals(facing)) {
            front = !front;
            if (isAvailable()) start(getSurfaceTexture());
        }
    }

    void close() {
        setSurfaceTextureListener(null);
        scanning = false;
        stop();
    }

    private void stop() {
        generation++;
        if (device != null) device.close();
        if (surface != null) surface.release();
        surface = null;
        device = null;
    }

    private void fail(int version) {
        if (version != generation) return;
        stop();
        handler.post(failure);
    }

    private void start(SurfaceTexture texture) {
        stop();
        int version = generation;
        CameraManager manager = getContext().getSystemService(CameraManager.class);
        if (getContext().checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            fail(version);
            return;
        }
        int side = front ? CameraCharacteristics.LENS_FACING_FRONT : CameraCharacteristics.LENS_FACING_BACK;
        try {
            for (String id : manager.getCameraIdList()) {
                CameraCharacteristics info = manager.getCameraCharacteristics(id);
                if (!Integer.valueOf(side).equals(info.get(CameraCharacteristics.LENS_FACING))) continue;
                android.util.Size[] sizes = info.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP).getOutputSizes(SurfaceTexture.class);
                android.util.Size size = sizes[0];
                for (android.util.Size s : sizes) if (s.getWidth() <= 1280 && s.getWidth() >= 640) { size = s; break; }
                sensorDegrees = info.get(CameraCharacteristics.SENSOR_ORIENTATION);
                bufferWidth = size.getWidth();
                bufferHeight = size.getHeight();
                texture.setDefaultBufferSize(bufferWidth,bufferHeight);
                transformPreview();
                surface = new Surface(texture);
                manager.openCamera(id,new CameraDevice.StateCallback() {
                    public void onDisconnected(CameraDevice d) { d.close(); fail(version); }
                    public void onError(CameraDevice d,int error) { d.close(); fail(version); }
                    public void onOpened(CameraDevice d) {
                        if (version != generation) { d.close(); return; }
                        device = d;
                        try {
                            CaptureRequest.Builder builder = d.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW);
                            builder.addTarget(surface);
                            d.createCaptureSession(Collections.singletonList(surface),new CameraCaptureSession.StateCallback() {
                                public void onConfigureFailed(CameraCaptureSession session) { fail(version); }
                                public void onConfigured(CameraCaptureSession session) {
                                    if (version != generation) { session.close(); return; }
                                    try { session.setRepeatingRequest(builder.build(),null,handler); }
                                    catch (CameraAccessException | RuntimeException e) { fail(version); }
                                }
                            },handler);
                        } catch (CameraAccessException | RuntimeException e) { fail(version); }
                    }
                },handler);
                return;
            }
        } catch (CameraAccessException | RuntimeException e) { fail(version); return; }
        fail(version);
    }

    static Matrix preview(int width, int height, int bufferWidth, int bufferHeight, int sensorDegrees, int rotation) {
        float w = sensorDegrees % 180 == 0 ? bufferWidth : bufferHeight;
        float h = sensorDegrees % 180 == 0 ? bufferHeight : bufferWidth;
        float scale = rotation % 2 == 0 ? Math.max(width / w, height / h) : Math.max(width / h, height / w);
        Matrix matrix = new Matrix();
        matrix.setScale(w * scale / width, h * scale / height, width / 2f, height / 2f);
        matrix.postRotate(-90f * rotation, width / 2f, height / 2f);
        return matrix;
    }

    private void transformPreview() {
        Display display = getDisplay();
        if (display == null || getWidth() == 0 || getHeight() == 0 || bufferWidth == 0) return;
        rotation = display.getRotation();
        setTransform(preview(getWidth(), getHeight(), bufferWidth, bufferHeight, sensorDegrees, rotation));
    }

    public void onSurfaceTextureAvailable(SurfaceTexture texture,int w,int h) { start(texture); }
    public void onSurfaceTextureSizeChanged(SurfaceTexture texture,int w,int h) { transformPreview(); }
    public boolean onSurfaceTextureDestroyed(SurfaceTexture texture) { stop(); return true; }
    public void onSurfaceTextureUpdated(SurfaceTexture texture) {
        if (getDisplay() != null && rotation != getDisplay().getRotation()) transformPreview();
        long now = android.os.SystemClock.elapsedRealtime();
        if (!scanning || busy || now < nextFrame || getWidth()==0 || getHeight()==0) return;
        nextFrame = now + 250;
        float scale = Math.min(1f, 800f / Math.max(getWidth(),getHeight()));
        android.graphics.Bitmap bitmap = getBitmap(Math.max(1,Math.round(getWidth()*scale)),Math.max(1,Math.round(getHeight()*scale)));
        if (bitmap == null) return;
        busy = true;
        int version = generation, scan = scanId;
        java.util.concurrent.ForkJoinPool.commonPool().execute(() -> {
            String code = QR.decode(bitmap);
            bitmap.recycle();
            handler.post(() -> {
                busy = false;
                if (version == generation && scan == scanId && scanning && code != null && onCode != null)
                    onCode.accept(code);
            });
        });
    }
}
