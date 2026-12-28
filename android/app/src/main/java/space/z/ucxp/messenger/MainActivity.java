package space.z.ucxp.messenger;

import android.Manifest;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.WindowManager;

import androidx.activity.EdgeToEdge;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationManagerCompat;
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

        // 5. Android 14+: the full-screen-intent grant is off by default for
        //    non-dialer apps. Ask once at start — NOT when a call arrives
        //    (opening Settings then would hide the incoming call screen).
        ensureFullScreenCallPermission();
    }

    private void ensureFullScreenCallPermission() {
        try {
            if (Build.VERSION.SDK_INT >= 34
                    && !NotificationManagerCompat.from(this).canUseFullScreenIntent()) {
                SharedPreferences prefs = getSharedPreferences("ucxp_prefs", MODE_PRIVATE);
                if (!prefs.getBoolean("fsi_asked", false)) {
                    prefs.edit().putBoolean("fsi_asked", true).apply();
                    startActivity(new Intent(
                            Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT,
                            Uri.parse("package:" + getPackageName())));
                }
            }
        } catch (Exception ignore) {
            // ROM without the settings page — heads-up notification still works
        }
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
