package space.z.ucxp.messenger;

import android.Manifest;
import android.app.Notification;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

/**
 * UCXP CALL KEEP-ALIVE — foreground service started when a call goes live
 * (window.UcxpNative.callStarted()) and stopped on callEnded().
 *
 * Why: with the screen off, Android can freeze the WebView and drop the
 * WebRTC audio/camera tracks mid-call. Holding a foreground service of type
 * microphone (and camera only when the camera permission is actually held)
 * plus a partial wake lock keeps the call engine alive — the same contract
 * WhatsApp/Duo use — so an UCXP call keeps running even when the phone is
 * locked or the display is turned off.
 *
 * Android 14+ crash fix: passing FOREGROUND_SERVICE_TYPE_CAMERA when the
 * CAMERA runtime permission was never granted throws SecurityException on
 * startForeground and kills the call keep-alive (audio-only calls never ask
 * for the camera). The service now adds each type only when its runtime
 * permission is granted, and never crashes the call if the OS refuses.
 */
public class CallKeepService extends Service {

    private static PowerManager.WakeLock wakeLock;

    @Override
    public void onCreate() {
        super.onCreate();
        UcxpCallBridge.ensureChannels(this);
    }

    private static boolean granted(Context ctx, String permission) {
        return ContextCompat.checkSelfPermission(ctx, permission) == PackageManager.PERMISSION_GRANTED;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        Notification ongoing = new NotificationCompat.Builder(this, UcxpCallBridge.CHANNEL_ONGOING)
                .setSmallIcon(R.drawable.ic_stat_ucxp)
                .setContentTitle("UCXP CALL IN PROGRESS")
                .setContentText("Microphone and camera stay live — screen can turn off")
                .setOngoing(true)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .build();

        boolean started = false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            int type = 0;
            if (granted(this, Manifest.permission.RECORD_AUDIO)) {
                type |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
            }
            if (granted(this, Manifest.permission.CAMERA)) {
                type |= ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA;
            }
            if (type != 0) {
                try {
                    startForeground(UcxpCallBridge.ONGOING_NOTIFICATION_ID, ongoing, type);
                    started = true;
                } catch (Exception e) {
                    // Android 14+ can refuse a type when the app is not in a
                    // state that allows it; fall through and try without type.
                    started = false;
                }
            }
        }
        if (!started) {
            try {
                startForeground(UcxpCallBridge.ONGOING_NOTIFICATION_ID, ongoing);
                started = true;
            } catch (Exception e) {
                // Never crash the call: stop quietly if the OS refuses the FGS.
                stopSelf();
                return START_NOT_STICKY;
            }
        }

        // Partial wake lock (CPU alive with screen off). 4 h ceiling — a
        // runaway lock from a crashed call self-heals instead of draining.
        if ((wakeLock == null || !wakeLock.isHeld())) {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ucxp:call");
                wakeLock.setReferenceCounted(false);
                wakeLock.acquire(4 * 60 * 60 * 1000L);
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
