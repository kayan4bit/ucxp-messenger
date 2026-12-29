package space.z.ucxp.messenger;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

/**
 * UCXP — boot persistence for the background call connector.
 *
 * START_STICKY does not survive a reboot or a user "Force stop". When the
 * phone comes back up, re-arm the keeper if the user was signed in so an
 * incoming call can still ring before the app is opened by hand.
 */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())) return;
        if (!ConnectionKeeperService.isSignedIn(context)) return;
        try {
            Intent svc = new Intent(context, ConnectionKeeperService.class);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(svc);
            } else {
                context.startService(svc);
            }
        } catch (Exception ignore) {
            // OEM restriction — the keeper starts on the next app open
        }
    }
}
