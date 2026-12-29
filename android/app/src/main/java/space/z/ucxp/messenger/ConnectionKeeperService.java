package space.z.ucxp.messenger;

import android.app.Notification;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

import androidx.core.app.NotificationCompat;

/**
 * UCXP CONNECTION KEEPER — the background connector for calling.
 *
 * Started by the web app (window.UcxpNative.connectKeeper()) as soon as
 * the user is signed in, stopped on sign-out. While it runs, the app
 * process is foreground-important, which means Android will NOT:
 *
 *   - freeze the WebView (JS + socket.io keep running), or
 *   - drop the WebRTC / socket connection in the background.
 *
 * That is what makes an INCOMING CALL ring when the app is backgrounded
 * or the screen is off: the socket delivers the ring event, the web app
 * fires window.UcxpNative.incomingCall(), and the native full-screen
 * call alert takes over.
 *
 * Battery contract (audit 2026-12-30): an IMPORTANCE_MIN silent
 * notification and NO wake lock at all — a foreground service alone keeps
 * the process alive, while the old 12 h PARTIAL wake lock burned battery
 * on every signed-in device and violated the owner requirement ("only
 * while a call is live"). The service is typed SPECIAL_USE because
 * Android 15 caps dataSync foreground services at ~6 h/24 h, after which
 * the keeper silently died and calls stopped ringing.
 */
public class ConnectionKeeperService extends Service {

    static final String ACTION_STOP = "space.z.ucxp.messenger.KEEPER_STOP";
    private static final String PREFS = "ucxp_native";
    private static final String KEY_SIGNED_IN = "signed_in";

    public static void setSignedIn(Context ctx, boolean signedIn) {
        try {
            SharedPreferences p = ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            p.edit().putBoolean(KEY_SIGNED_IN, signedIn).apply();
        } catch (Exception ignore) {
            // private mode / device reset — the in-memory service state still holds
        }
    }

    public static boolean isSignedIn(Context ctx) {
        try {
            return ctx.getApplicationContext()
                    .getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                    .getBoolean(KEY_SIGNED_IN, false);
        } catch (Exception ignore) {
            return false;
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        UcxpCallBridge.ensureChannels(this);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        // Explicit stop action (sign-out) — cheap idempotent shutdown.
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            stopSelf();
            return START_NOT_STICKY;
        }
        // START_STICKY restart after a process kill: never resurrect the
        // connector for a signed-out account.
        if (!isSignedIn(this)) {
            stopSelf();
            return START_NOT_STICKY;
        }

        Notification connected = new NotificationCompat.Builder(this, UcxpCallBridge.CHANNEL_ONGOING)
                .setSmallIcon(R.drawable.ic_stat_ucxp)
                .setContentTitle("UCXP connected")
                .setContentText("Calls and messages stay live — the phone rings even when UCXP is in the background.")
                .setOngoing(true)
                .setPriority(NotificationCompat.PRIORITY_MIN)
                .setCategory(NotificationCompat.CATEGORY_SERVICE)
                .setShowWhen(false)
                .build();

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(UcxpCallBridge.KEEPER_NOTIFICATION_ID, connected,
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
            } else {
                startForeground(UcxpCallBridge.KEEPER_NOTIFICATION_ID, connected);
            }
        } catch (Exception e) {
            // Some ROMs refuse the typed start — fall back to the untyped
            // start; the process still gains foreground importance.
            try {
                startForeground(UcxpCallBridge.KEEPER_NOTIFICATION_ID, connected);
            } catch (Exception ignore) {
                // never crash the app over the keeper
            }
        }
        return START_STICKY;
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
