package space.z.ucxp.messenger;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowManager;
import android.webkit.WebSettings;
import android.webkit.WebView;

import androidx.activity.EdgeToEdge;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;

/**
 * UCXP MESSENGER — Android shell.
 *
 * Native responsibilities layered on the Capacitor bridge:
 *
 * 1. LOCK-SCREEN CALL UI — showWhenLocked + turnScreenOn: when a full-screen
 *    intent fires while the phone is locked (or the screen is off), the
 *    app's call screen is drawn OVER the keyguard and the display wakes.
 *    This is the "call screen works even when the phone is off" behavior.
 * 2. CAMERA + MICROPHONE for WebRTC — runtime permissions are requested up
 *    front so Capacitor's WebChromeClient can grant getUserMedia without a
 *    second in-page prompt.
 * 3. NOTIFICATIONS — POST_NOTIFICATIONS (API 33+) + notification channels
 *    with the real UCXP sounds (res/raw).
 * 4. window.UcxpNative — the JS bridge the web app uses to fire the native
 *    call alert, start/stop the keep-alive service (see UcxpCallBridge).
 */
public class MainActivity extends BridgeActivity {

    private static final int RC_UCXP_PERMS = 4201;
    private UcxpCallBridge callBridge;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);

        // 1. Lock-screen call UI. Manifest attrs cover API 27+; these code
        //    paths make it explicit and cover API 26 via legacy window flags.
        lockScreenCallUi(true);

        // 2. WebRTC-capable + fast WebView settings. super.onCreate() → load()
        //    → bridge.create() already ran, so the bridge + webview are live.
        try {
            if (this.bridge != null && this.bridge.getWebView() != null) {
                applyWebViewPerformance(this.bridge.getWebView());
            }
        } catch (Exception ignore) {
            // defensive: never block app start on the bridge
        }

        // 3. Channels + JS bridge.
        UcxpCallBridge.ensureChannels(getApplicationContext());
        callBridge = new UcxpCallBridge(this);
        try {
            if (this.bridge != null && this.bridge.getWebView() != null) {
                this.bridge.getWebView().addJavascriptInterface(callBridge, "UcxpNative");
            }
        } catch (Exception ignore) {
            // defensive: never block app start on the bridge
        }

        // 4. Runtime permissions. Camera and microphone are requested by
        //    Capacitor's WebChromeClient at the moment the page first calls
        //    getUserMedia, so app start only asks for notifications.
        requestUcxpPermissions();
    }

    /**
     * WebView tuning for fast, stable mobile rendering.
     *
     * - LOAD_DEFAULT keeps the HTTP cache active across launches.
     * - Zoom controls are off (the app ships its own responsive layout).
     * - IMPORTANT renderer priority keeps the UI process from being
     *   throttled while the user interacts with the messenger.
     * - A hardware layer keeps scrolling and animations on the GPU.
     */
    private void applyWebViewPerformance(WebView webView) {
        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            webView.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        }
        webView.setLayerType(View.LAYER_TYPE_HARDWARE, null);
    }

    /** Draw the call screen over the keyguard and wake the display. */
    public void lockScreenCallUi(boolean on) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
                setShowWhenLocked(on);
                setTurnScreenOn(on);
            } else {
                if (on) {
                    getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                            | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
                } else {
                    getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                            | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
                }
            }
        } catch (Exception ignore) {
            // never block app start on window flags
        }
    }

    /** Keep the CPU + screen awake during a live call (driven by the JS bridge). */
    public void keepScreenAwake(boolean on) {
        try {
            if (on) {
                getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            } else {
                getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            }
        } catch (Exception ignore) {
            // best-effort
        }
    }

    private void requestUcxpPermissions() {
        if (Build.VERSION.SDK_INT < 33) return;
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED) return;
        try {
            ActivityCompat.requestPermissions(
                    this, new String[]{Manifest.permission.POST_NOTIFICATIONS}, RC_UCXP_PERMS);
        } catch (Exception ignore) {
            // best-effort
        }
    }
}
