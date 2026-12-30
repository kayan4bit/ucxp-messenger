package dev.bloodnative.tour;

import android.app.Activity;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.os.Build;
import android.os.CancellationSignal;
import java.util.function.Consumer;
import org.json.JSONArray;

final class Biometrics implements AutoCloseable {
    enum Result {
        OK("ok"), UNAVAILABLE("unavailable"), NOT_ENROLLED("notEnrolled"), LOCKED("locked"),
        CANCELLED("cancelled"), FAILED("failed");

        final String reason;
        Result(String reason) { this.reason = reason; }
    }

    interface Hardware {
        Result status();
        void authenticate(String title, CancellationSignal signal, Consumer<Result> done);
    }

    private static final class SystemHardware implements Hardware {
        private final Activity activity;

        SystemHardware(Activity activity) { this.activity = activity; }

        public Result status() {
            if (Build.VERSION.SDK_INT < 29) return Result.UNAVAILABLE;
            BiometricManager manager = activity.getSystemService(BiometricManager.class);
            if (manager == null) return Result.UNAVAILABLE;
            int code = Build.VERSION.SDK_INT >= 30
                ? manager.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG)
                : manager.canAuthenticate();
            if (code == BiometricManager.BIOMETRIC_SUCCESS) return Result.OK;
            if (code == BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED) return Result.NOT_ENROLLED;
            return Result.UNAVAILABLE;
        }

        public void authenticate(String title, CancellationSignal signal, Consumer<Result> done) {
            BiometricPrompt.Builder builder = new BiometricPrompt.Builder(activity)
                .setTitle(title)
                .setNegativeButton(activity.getString(android.R.string.cancel), activity.getMainExecutor(),
                    (dialog, button) -> done.accept(Result.CANCELLED));
            if (Build.VERSION.SDK_INT >= 30)
                builder.setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG);
            builder.build().authenticate(signal, activity.getMainExecutor(), new BiometricPrompt.AuthenticationCallback() {
                @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                    done.accept(Build.VERSION.SDK_INT >= 30 &&
                        result.getAuthenticationType() != BiometricPrompt.AUTHENTICATION_RESULT_TYPE_BIOMETRIC
                        ? Result.FAILED : Result.OK);
                }

                @Override public void onAuthenticationError(int code, CharSequence message) {
                    done.accept(error(code));
                }
            });
        }
    }

    static Result error(int code) {
        switch (code) {
            case BiometricPrompt.BIOMETRIC_ERROR_LOCKOUT:
            case BiometricPrompt.BIOMETRIC_ERROR_LOCKOUT_PERMANENT: return Result.LOCKED;
            case BiometricPrompt.BIOMETRIC_ERROR_CANCELED:
            case BiometricPrompt.BIOMETRIC_ERROR_USER_CANCELED: return Result.CANCELLED;
            case BiometricPrompt.BIOMETRIC_ERROR_NO_BIOMETRICS: return Result.NOT_ENROLLED;
            case BiometricPrompt.BIOMETRIC_ERROR_HW_UNAVAILABLE:
            case BiometricPrompt.BIOMETRIC_ERROR_HW_NOT_PRESENT:
            case BiometricPrompt.BIOMETRIC_ERROR_SECURITY_UPDATE_REQUIRED:
            case BiometricPrompt.BIOMETRIC_ERROR_NOT_ENABLED_FOR_APPS: return Result.UNAVAILABLE;
            default: return Result.FAILED;
        }
    }

    private final Engine engine;
    private final Hardware hardware;
    private CancellationSignal pending;
    private int token;
    private boolean foreground, closed;

    Biometrics(Activity activity, Engine engine) { this(new SystemHardware(activity), engine); }

    Biometrics(Hardware hardware, Engine engine) {
        this.engine = engine;
        this.hardware = hardware;
    }

    private void reply(int id, boolean status, Result result) {
        String key = status ? "available" : "authenticated";
        engine.reply(id, true, 200, "{\"" + key + "\":" + (result == Result.OK) +
            ",\"reason\":\"" + result.reason + "\"}");
    }

    void cancel(int id) {
        if (pending == null || token != id) return;
        CancellationSignal signal = pending;
        pending = null;
        signal.cancel();
    }

    void foreground(boolean active) {
        foreground = active;
        if (!active && pending != null) {
            int id = token;
            cancel(id);
            reply(id, false, Result.CANCELLED);
        }
    }

    @Override public void close() {
        closed = true;
        cancel(token);
    }

    boolean call(int id, String module, String method, JSONArray args) {
        if (closed || !"biometrics".equals(module)) return false;
        boolean status = "status".equals(method);
        if (!status && !"authenticate".equals(method)) return false;
        String title = args.opt(0) instanceof String ? args.optString(0).trim() : "";
        if (status ? args.length() != 0 : args.length() != 1 ||
            title.codePoints().allMatch(c -> Character.isWhitespace(c) || Character.isSpaceChar(c))) {
            engine.reply(id, false, 400, "Expected no status arguments or one authentication reason");
            return true;
        }
        if (!status && (pending != null || !foreground)) {
            engine.reply(id, false, 409, "Cannot authenticate now");
            return true;
        }
        Result available;
        try { available = hardware.status(); }
        catch (RuntimeException error) { available = Result.UNAVAILABLE; }
        if (status || available != Result.OK) {
            reply(id, status, available);
            return true;
        }
        CancellationSignal signal = new CancellationSignal();
        pending = signal;
        token = id;
        try {
            hardware.authenticate(title, signal, result -> {
                if (pending != signal) return;
                pending = null;
                reply(id, false, result);
            });
        } catch (RuntimeException error) {
            if (pending == signal) {
                cancel(id);
                reply(id, false, Result.UNAVAILABLE);
            }
        }
        return true;
    }
}
