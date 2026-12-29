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
 * UCXP CALL KEEP-ALIVE — foreground service started when a call goes live
 * (window.UcxpNative.callStarted()) and stopped on callEnded().
 *
 * Why: with the screen off, Android can freeze the WebView and drop the
 * WebRTC audio/camera tracks mid-call. Holding a foreground service of type
 * camera|microphone plus a partial wake lock keeps the call engine alive —
 * the same contract WhatsApp/Duo use — so an UCXP call keeps running even
 * when the phone is locked or the display is turned off.
 *
 * START_NOT_STICKY: a sticky restart used to re-arm a 4 h wake lock and
 * re-post a fake "CALL IN PROGRESS" notification with no call.
 */
public class CallKeepService extends Service {

    private static PowerManager.WakeLock wakeLock;

    @Override
    public void onCreate() {
        super.onCreate();
        UcxpCallBridge.ensureChannels(this);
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

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            int type = ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA
                    | ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
            startForeground(UcxpCallBridge.ONGOING_NOTIFICATION_ID, ongoing, type);
        } else {
            startForeground(UcxpCallBridge.ONGOING_NOTIFICATION_ID, ongoing);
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
        return START_NOT_STICKY;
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
