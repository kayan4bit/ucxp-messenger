package space.z.ucxp.messenger;

import android.app.Notification;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

import androidx.core.app.NotificationCompat;

/**
 * UCXP ONLINE KEEP-ALIVE — lightweight foreground service started while a
 * user is signed in (window.UcxpNative.keepOnline(true)) and stopped on
 * logout / panic wipe.
 *
 * Why: Android freezes or kills backgrounded apps, which silently drops the
 * WebView's realtime socket. With this foreground service running the app
 * process stays alive when the screen is off, the phone is locked, or the
 * task is swiped away, so the existing web layer keeps receiving socket
 * events and can fire the native call screen / message notifications.
 *
 * Limits (honest): a force-stop by the user, "battery optimisation" killers
 * on some ROMs, or a reboot still end the service. Delivering calls and
 * messages to a fully stopped app needs FCM (Firebase) push, which this
 * build does not include.
 */
public class OnlineKeepService extends Service {

    @Override
    public void onCreate() {
        super.onCreate();
        UcxpCallBridge.ensureChannels(this);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        Notification ongoing = new NotificationCompat.Builder(this, UcxpCallBridge.CHANNEL_ONLINE)
                .setSmallIcon(R.drawable.ic_stat_ucxp)
                .setContentTitle("UCXP is online")
                .setContentText("Calls and messages can reach you")
                .setOngoing(true)
                .setSilent(true)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .build();

        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(UcxpCallBridge.ONLINE_NOTIFICATION_ID, ongoing,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        } else {
            startForeground(UcxpCallBridge.ONLINE_NOTIFICATION_ID, ongoing);
        }
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
