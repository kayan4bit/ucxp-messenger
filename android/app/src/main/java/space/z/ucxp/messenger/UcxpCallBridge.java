package space.z.ucxp.messenger;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

/**
 * UCXP NATIVE CALL BRIDGE — injected into the WebView as `window.UcxpNative`.
 *
 * The web app (src/lib/native-bridge.ts) calls:
 *
 *   incomingCall(name, kind) — full-screen-intent call alert with the REAL
 *     ring sound: wakes the display and shows the call UI over the lock
 *     screen even when the phone is locked or the screen is off.
 *   callStarted()            — foreground call service + keep-screen-on so
 *     mic/camera/audio survive the screen turning off mid-call.
 *   callEnded()              — stops the service, clears call alerts.
 *   notification(title,body) — generic message alert (real ping sound).
 *
 * Every method is defensive: a notification failure must never break the
 * web call flow running inside the WebView.
 */
public class UcxpCallBridge {

    public static final String CHANNEL_CALLS = "ucxp_calls";
    public static final String CHANNEL_ONGOING = "ucxp_ongoing";
    public static final String CHANNEL_MESSAGES = "ucxp_messages";

    public static final int CALL_NOTIFICATION_ID = 4211;
    public static final int ONGOING_NOTIFICATION_ID = 4212;

    private final MainActivity activity;

    public UcxpCallBridge(MainActivity activity) {
        this.activity = activity;
    }

    // ── Channels (create once; sound choice is baked in at creation) ──

    public static void ensureChannels(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = ctx.getSystemService(NotificationManager.class);
        if (nm == null) return;

        NotificationChannel calls = new NotificationChannel(
                CHANNEL_CALLS, "UCXP calls", NotificationManager.IMPORTANCE_HIGH);
        calls.setDescription("Incoming UCXP calls — full-screen ring with sound");
        calls.setSound(uri(ctx, R.raw.ucxp_ring), ringtoneAttrs());
        calls.enableVibration(true);
        calls.setVibrationPattern(new long[]{0, 420, 180, 420, 180, 420});
        calls.setBypassDnd(false);
        nm.createNotificationChannel(calls);

        NotificationChannel ongoing = new NotificationChannel(
                CHANNEL_ONGOING, "UCXP call in progress", NotificationManager.IMPORTANCE_LOW);
        ongoing.setDescription("Ongoing UCXP call — keeps the call alive with the screen off");
        ongoing.setSound(null, null);
        ongoing.enableVibration(false);
        nm.createNotificationChannel(ongoing);

        NotificationChannel messages = new NotificationChannel(
                CHANNEL_MESSAGES, "UCXP messages", NotificationManager.IMPORTANCE_DEFAULT);
        messages.setDescription("New UCXP messages — real ping sound");
        messages.setSound(uri(ctx, R.raw.ucxp_ping), messageAttrs());
        messages.enableVibration(true);
        messages.setVibrationPattern(new long[]{0, 60});
        nm.createNotificationChannel(messages);
    }

    private static Uri uri(Context ctx, int res) {
        return Uri.parse("android.resource://" + ctx.getPackageName() + "/" + res);
    }

    private static AudioAttributes ringtoneAttrs() {
        return new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build();
    }

    private static AudioAttributes messageAttrs() {
        return new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build();
    }

    // ── window.UcxpNative.incomingCall(name, kind) ──────────────

    @android.webkit.JavascriptInterface
    public void incomingCall(String displayName, String kind) {
        try {
            ensureChannels(activity);
            if (Build.VERSION.SDK_INT >= 34 && !NotificationManagerCompat.from(activity)
                    .canUseFullScreenIntent()) {
                // Android 14+: full-screen intent needs the special grant —
                // send the user to the settings page once. The heads-up
                // notification (with the real ring sound) still fires meanwhile.
                try {
                    activity.startActivity(new Intent(
                            Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT,
                            Uri.parse("package:" + activity.getPackageName())));
                } catch (Exception ignore) {
                    // no settings activity on this ROM — headsup still works
                }
            }

            Intent open = new Intent(activity, MainActivity.class);
            open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP
                    | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            open.putExtra("ucxpIncomingCall", true);
            PendingIntent fullScreen = PendingIntent.getActivity(
                    activity, 4211, open,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

            String title = displayName == null || displayName.trim().isEmpty()
                    ? "UCXP CALL" : displayName.toUpperCase();
            String body = "video".equalsIgnoreCase(kind) ? "INCOMING VIDEO CALL"
                    : "INCOMING CALL";

            NotificationCompat.Builder b = new NotificationCompat.Builder(activity, CHANNEL_CALLS)
                    .setSmallIcon(R.drawable.ic_stat_ucxp)
                    .setContentTitle(title)
                    .setContentText(body)
                    .setPriority(NotificationCompat.PRIORITY_MAX)
                    .setCategory(NotificationCompat.CATEGORY_CALL)
                    .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                    .setOngoing(true)
                    .setAutoCancel(true)
                    .setDefaults(NotificationCompat.DEFAULT_VIBRATE)
                    .setFullScreenIntent(fullScreen, true)
                    .setContentIntent(fullScreen);

            NotificationManagerCompat.from(activity).notify(CALL_NOTIFICATION_ID, b.build());
        } catch (Exception e) {
            // never break the web call flow
        }
    }

    // ── window.UcxpNative.callStarted() ─────────────────────────

    @android.webkit.JavascriptInterface
    public void callStarted() {
        try {
            activity.runOnUiThread(() -> activity.keepScreenAwake(true));
            ensureChannels(activity);
            Intent svc = new Intent(activity, CallKeepService.class);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                activity.startForegroundService(svc);
            } else {
                activity.startService(svc);
            }
        } catch (Exception e) {
            // never break the web call flow
        }
    }

    // ── window.UcxpNative.callEnded() ───────────────────────────

    @android.webkit.JavascriptInterface
    public void callEnded() {
        try {
            activity.runOnUiThread(() -> activity.keepScreenAwake(false));
            NotificationManagerCompat.from(activity).cancel(CALL_NOTIFICATION_ID);
            try {
                activity.stopService(new Intent(activity, CallKeepService.class));
            } catch (Exception ignore) {
                // service may not be running
            }
        } catch (Exception e) {
            // never break the web call flow
        }
    }

    // ── window.UcxpNative.notification(title, body) ─────────────

    @android.webkit.JavascriptInterface
    public void notification(String title, String body) {
        try {
            ensureChannels(activity);
            NotificationCompat.Builder b = new NotificationCompat.Builder(activity, CHANNEL_MESSAGES)
                    .setSmallIcon(R.drawable.ic_stat_ucxp)
                    .setContentTitle(title == null ? "UCXP" : title)
                    .setContentText(body == null ? "" : body)
                    .setPriority(NotificationCompat.PRIORITY_DEFAULT)
                    .setAutoCancel(true);
            Intent open = new Intent(activity, MainActivity.class);
            open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            b.setContentIntent(PendingIntent.getActivity(activity, 4213, open,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
            NotificationManagerCompat.from(activity).notify(4213, b.build());
        } catch (Exception e) {
            // never break the web flow
        }
    }
}
