package space.z.ucxp.messenger;

import android.app.Notification;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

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
 * call alert takes over (screen wakes over the lock screen + looping
 * ring + vibration). Without this service Android freezes the WebView
 * within seconds of the app being backgrounded, the socket dies and the
 * phone never rings — exactly the gap WhatsApp covers with its own
 * persistent service.
 *
 * Battery contract: an IMPORTANCE_MIN silent notification, a partial
 * wake lock with a 12 h self-healing ceiling, and NO looping work — the
 * service only keeps the process alive; the socket does its own
 * heartbeat.
 */
public class ConnectionKeeperService extends Service {

    private static PowerManager.WakeLock wakeLock;
    static final String ACTION_STOP = "space.z.ucxp.messenger.KEEPER_STOP";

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
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            } else {
                startForeground(UcxpCallBridge.KEEPER_NOTIFICATION_ID, connected);
            }
        } catch (Exception e) {
            // Foreground service type dataSync needs the typed permission on
            // API 34+ — declared in the manifest. If a ROM still refuses,
            // fall back to the untyped start (the process still gains
            // foreground importance).
            try {
                startForeground(UcxpCallBridge.KEEPER_NOTIFICATION_ID, connected);
            } catch (Exception ignore) {
                // never crash the app over the keeper
            }
        }

        if (wakeLock == null || !wakeLock.isHeld()) {
            try {
                PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                if (pm != null) {
                    wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ucxp:keeper");
                    wakeLock.setReferenceCounted(false);
                    // 12 h ceiling — self-heals a leak from a crashed run;
                    // the web app re-arms it on every boot/sign-in anyway.
                    wakeLock.acquire(12 * 60 * 60 * 1000L);
                }
            } catch (Exception ignore) {
                // best-effort
            }
        }
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        try {
            if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        } catch (Exception ignore) {
            // already released
        }
        wakeLock = null;
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
