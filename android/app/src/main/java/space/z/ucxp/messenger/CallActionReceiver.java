package space.z.ucxp.messenger;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * UCXP — notification ANSWER / DECLINE actions.
 *
 * A BroadcastReceiver (never an Activity) so DECLINE can silence the native
 * ring loop even when the app is backgrounded or the WebView is frozen.
 * Both PendingIntents are immutable; the receiver is not exported.
 */
public class CallActionReceiver extends BroadcastReceiver {

    static final String ACTION = "space.z.ucxp.messenger.CALL_ACTION";
    static final String EXTRA_ANSWER = "answer";

    public static PendingIntent pending(Context ctx, boolean answer) {
        Intent i = new Intent(ctx, CallActionReceiver.class);
        i.setAction(ACTION);
        i.putExtra(EXTRA_ANSWER, answer);
        return PendingIntent.getBroadcast(
                ctx,
                answer ? 4301 : 4302,
                i,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !ACTION.equals(intent.getAction())) return;
        boolean answer = intent.getBooleanExtra(EXTRA_ANSWER, false);
        UcxpCallBridge.handleCallAction(context.getApplicationContext(), answer);
    }
}
