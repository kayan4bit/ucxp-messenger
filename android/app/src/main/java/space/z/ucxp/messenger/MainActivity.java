package space.z.ucxp.messenger;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowManager;

import androidx.activity.EdgeToEdge;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;

import java.lang.ref.WeakReference;

/**
 * UCXP MESSENGER — Android shell.
 *
 * Native responsibilities layered on the Capacitor bridge:
 *
 * 1. LOCK-SCREEN CALL UI — showWhenLocked + turnScreenOn are enabled ONLY
 *    while an incoming call is ringing (UcxpCallBridge.incomingCall) and
 *    disabled again when the call ends. The messenger itself is never
 *    readable over the keyguard.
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
    private static WeakReference<MainActivity> INSTANCE = new WeakReference<>(null);
    private UcxpCallBridge callBridge;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        INSTANCE = new WeakReference<>(this);

        // 1. Secure default: the E2EE messenger must NOT render over the
        //    lock screen. The bridge flips this on only while a call rings.
        lockScreenCallUi(false);

        // 2. WebRTC-capable WebView settings. super.onCreate() → load() →
        //    bridge.create() already ran, so the bridge + webview are live.
        try {
            if (this.bridge != null && this.bridge.getWebView() != null) {
                this.bridge.getWebView().getSettings().setMediaPlaybackRequiresUserGesture(false);
                this.bridge.getWebView().getSettings().setDomStorageEnabled(true);
                this.bridge.getWebView().getSettings().setDatabaseEnabled(true);
                this.bridge.getWebView().getSettings().setJavaScriptCanOpenWindowsAutomatically(true);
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

        // 4. Runtime permissions (camera, mic, notifications).
        requestUcxpPermissions();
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

    /** Deliver a notification Answer/Decline to the web call layer. */
    public static void emitCallAction(final String action) {
        final MainActivity a = INSTANCE.get();
        if (a == null || a.bridge == null || a.bridge.getWebView() == null) return;
        a.runOnUiThread(() -> {
            try {
                a.bridge.getWebView().evaluateJavascript(
                        "window.dispatchEvent(new CustomEvent('ucxp:call-action',{detail:'"
                                + action + "'}));", null);
            } catch (Exception ignore) {
                // WebView torn down — nothing to notify
            }
        });
    }

    private void requestUcxpPermissions() {
        String[] wanted = new String[]{
                Manifest.permission.CAMERA,
                Manifest.permission.RECORD_AUDIO,
        };
        if (Build.VERSION.SDK_INT >= 33) {
            wanted = new String[]{
                    Manifest.permission.CAMERA,
                    Manifest.permission.RECORD_AUDIO,
                    Manifest.permission.POST_NOTIFICATIONS,
            };
        }
        boolean need = false;
        for (String p : wanted) {
            if (ContextCompat.checkSelfPermission(this, p) != PackageManager.PERMISSION_GRANTED) {
                need = true;
                break;
            }
        }
        if (need) {
            try {
                ActivityCompat.requestPermissions(this, wanted, RC_UCXP_PERMS);
            } catch (Exception ignore) {
                // best-effort
            }
        }
    }
}
