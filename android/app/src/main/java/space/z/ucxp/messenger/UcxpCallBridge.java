package space.z.ucxp.messenger;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;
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
    public static final int KEEPER_NOTIFICATION_ID = 4214;

    private final MainActivity activity;

    /** Process-wide handle used by the notification Answer/Decline actions. */
    private static java.lang.ref.WeakReference<UcxpCallBridge> ACTIVE =
            new java.lang.ref.WeakReference<>(null);

    /** Hard 60 s ceiling on the native ring loop: if the WebView is frozen
     *  or killed while a call rings, the MediaPlayer + vibrator MUST stop by
     *  themselves instead of looping until the battery dies. */
    private final Handler ringHandler = new Handler(Looper.getMainLooper());
    private final Runnable ringWatchdog = this::stopRing;

    /** LOOPING native ring — a channel sound plays ONCE; a real phone call
     *  rings until answered. Owned here, stopped by callStarted/callEnded. */
    private MediaPlayer ringPlayer;
    /** Repeating ring vibration — same lifecycle as the ring loop. */
    private Vibrator ringVibrator;
    /** Call audio focus — makes a UCXP call behave like a native call:
     *  other apps' music pauses, the mic switches to the voice-call path
     *  (MODE_IN_COMMUNICATION) and volume keys control call volume. */
    private AudioManager audioManager;
    private Object audioFocusRequest; // AudioFocusRequest on API 26+, null legacy path

    // ── call audio focus (voice-communication path) ─────────────

    @SuppressWarnings("deprecation")
    private void requestCallAudioFocus() {
        try {
            if (audioManager == null) {
                audioManager = (AudioManager) activity.getSystemService(Context.AUDIO_SERVICE);
            }
            if (audioManager == null) return;
            // MODE_IN_COMMUNICATION: routes the mic through the voice-call
            // hardware path — the same mode WhatsApp/Duo use for calls.
            audioManager.setMode(AudioManager.MODE_IN_COMMUNICATION);
            audioManager.setSpeakerphoneOn(false);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                AudioFocusRequest req = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                        .setAudioAttributes(new AudioAttributes.Builder()
                                .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                                .build())
                        .setOnAudioFocusChangeListener(focusChange -> { /* best-effort: the WebView keeps playing regardless */ })
                        .build();
                audioFocusRequest = req;
                audioManager.requestAudioFocus(req);
            } else {
                audioManager.requestAudioFocus(null, AudioManager.STREAM_VOICE_CALL, AudioManager.AUDIOFOCUS_GAIN);
            }
        } catch (Exception ignore) {
            // never break the web call flow
        }
    }

    @SuppressWarnings("deprecation")
    private void abandonCallAudioFocus() {
        try {
            if (audioManager == null) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && audioFocusRequest instanceof AudioFocusRequest) {
                audioManager.abandonAudioFocusRequest((AudioFocusRequest) audioFocusRequest);
            } else {
                audioManager.abandonAudioFocus(null);
            }
            audioManager.setMode(AudioManager.MODE_NORMAL);
            audioFocusRequest = null;
        } catch (Exception ignore) {
            // never break the web call flow
        }
    }

    public UcxpCallBridge(MainActivity activity) {
        this.activity = activity;
        ACTIVE = new java.lang.ref.WeakReference<>(this);
    }

    // ── native ring loop (the REAL call sound) ────────────────

    private synchronized void startRing() {
        stopRing();
        try {
            MediaPlayer mp = new MediaPlayer();
            try (android.content.res.AssetFileDescriptor afd =
                         activity.getResources().openRawResourceFd(R.raw.ucxp_ring)) {
                mp.setDataSource(afd.getFileDescriptor(), afd.getStartOffset(), afd.getLength());
            }
            mp.setAudioAttributes(new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build());
            mp.setLooping(true);
            mp.prepare();
            mp.start();
            ringPlayer = mp;
        } catch (Exception e) {
            // looped ring is best-effort — the channel sound already fired
            ringPlayer = null;
        }
        try {
            Vibrator v = (Vibrator) activity.getSystemService(Context.VIBRATOR_SERVICE);
            if (v != null) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    v.vibrate(VibrationEffect.createWaveform(
                            new long[]{0, 420, 180, 420, 180, 420, 900}, 0));
                } else {
                    v.vibrate(new long[]{0, 420, 180, 420, 180, 420, 900}, 0);
                }
                ringVibrator = v;
            }
        } catch (Exception e) {
            ringVibrator = null;
        }
        // WATCHDOG: never let a zombie ring outlive the call by more than 60 s.
        ringHandler.removeCallbacks(ringWatchdog);
        ringHandler.postDelayed(ringWatchdog, 60_000L);
    }

    private synchronized void stopRing() {
        ringHandler.removeCallbacks(ringWatchdog);
        try {
            if (ringPlayer != null) {
                if (ringPlayer.isPlaying()) ringPlayer.stop();
                ringPlayer.release();
            }
        } catch (Exception ignore) {
            // already stopped
        }
        ringPlayer = null;
        try {
            if (ringVibrator != null) ringVibrator.cancel();
        } catch (Exception ignore) {
            // ignore
        }
        ringVibrator = null;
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
                // Android 14+: the full-screen grant is requested in-app
                // during onboarding, never launched from a backgrounded app
                // (background-activity-start is blocked and it interrupted
                // the live ring). The heads-up notification still fires.
            }

            // LOCK-SCREEN CALL UI — only while a call actually rings. The
            // launcher activity no longer sets showWhenLocked permanently, so
            // the E2EE messenger itself is never readable over the keyguard.
            activity.runOnUiThread(() -> activity.lockScreenCallUi(true));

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

            // ANSWER / DECLINE — real notification actions. Decline must stop
            // the native ring even when the WebView is frozen; answer opens the
            // call stage. Both are immutable broadcast PendingIntents.
            b.addAction(0, "ANSWER", CallActionReceiver.pending(activity, true));
            b.addAction(0, "DECLINE", CallActionReceiver.pending(activity, false));

            NotificationManagerCompat.from(activity).notify(CALL_NOTIFICATION_ID, b.build());
            // LOOP the real ring until the call is answered or ends — the
            // channel sound alone plays once, which is not a phone call.
            startRing();
        } catch (Exception e) {
            // never break the web call flow
        }
    }

    // ── window.UcxpNative.callStarted() ─────────────────────────

    @android.webkit.JavascriptInterface
    public void callStarted() {
        try {
            stopRing(); // answered — silence the incoming ring
            requestCallAudioFocus(); // native call audio path (music pauses, voice mic)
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
            stopRing(); // declined / missed / caller gave up
            abandonCallAudioFocus(); // release the voice path back to the system
            activity.runOnUiThread(() -> {
                activity.keepScreenAwake(false);
                // No live call any more — the messenger must not stay visible
                // over the lock screen.
                activity.lockScreenCallUi(false);
            });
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

    // ── window.UcxpNative.connectKeeper() ──────────────────────
    // Background connector for calling: keeps the app process
    // foreground-important while the user is signed in so Android
    // never freezes the WebView — the socket stays connected and an
    // incoming call rings through incomingCall() even with the app in
    // the background and the screen off.

    @android.webkit.JavascriptInterface
    public void connectKeeper() {
        try {
            ConnectionKeeperService.setSignedIn(activity, true);
            Intent svc = new Intent(activity, ConnectionKeeperService.class);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                activity.startForegroundService(svc);
            } else {
                activity.startService(svc);
            }
        } catch (Exception e) {
            // never break the web flow
        }
    }

    // ── window.UcxpNative.disconnectKeeper() ───────────────────
    // Sign-out: stop the background connector (no rings while signed out).

    @android.webkit.JavascriptInterface
    public void disconnectKeeper() {
        try {
            ConnectionKeeperService.setSignedIn(activity, false);
            // stopService is safe from a backgrounded app; startService with a
            // stop action throws IllegalStateException on API 26+ and left the
            // keeper running forever.
            activity.stopService(new Intent(activity, ConnectionKeeperService.class));
        } catch (Exception e) {
            // never break the web flow
        }
    }

    // ── notification Answer / Decline (CallActionReceiver) ──────

    /** Called from the broadcast receiver: silence the ring, clear the
     *  notification, and tell the web layer what the user chose. */
    public static void handleCallAction(final android.content.Context ctx, final boolean answer) {
        final UcxpCallBridge bridge = ACTIVE.get();
        if (bridge != null) {
            bridge.ringHandler.post(() -> {
                bridge.stopRing();
                bridge.activity.lockScreenCallUi(false);
                MainActivity.emitCallAction(answer ? "answer" : "decline");
            });
        }
        try {
            NotificationManagerCompat.from(ctx).cancel(CALL_NOTIFICATION_ID);
        } catch (Exception ignore) {
            // notifications unavailable
        }
        if (answer) {
            try {
                Intent open = new Intent(ctx, MainActivity.class);
                open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                open.putExtra("ucxpIncomingCall", true);
                ctx.startActivity(open);
            } catch (Exception ignore) {
                // background start restricted — the user opens the app
            }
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
