package dev.bloodnative.tour;

import android.Manifest;
import android.app.Activity;
import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONObject;
import static java.nio.charset.StandardCharsets.UTF_8;

public final class DeviceServices implements AutoCloseable {
    private static final int LOCATION = 401;
    private static final int NOTIFICATIONS = 402;
    private static final String CHANNEL = "blood.local";
    private static final String COARSE = Manifest.permission.ACCESS_COARSE_LOCATION;
    private static final String FINE = Manifest.permission.ACCESS_FINE_LOCATION;
    private static final String POST = Manifest.permission.POST_NOTIFICATIONS;
    private final Activity activity;
    private final Engine engine;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Map<Integer, Runnable> pending = new HashMap<>();
    private final SharedPreferences permissions;
    private int requesting;
    private int requestToken;
    private boolean closed;

    DeviceServices(Activity activity, Engine engine) {
        this.activity = activity;
        this.engine = engine;
        permissions = activity.getSharedPreferences("blood.permissions", Context.MODE_PRIVATE);
    }

    private void reply(int token, int status, String value) {
        if (!closed && token != 0) engine.reply(token, status == 200, status, value);
    }

    void cancel(int token) {
        if (requestToken == token) requestToken = 0;
        Runnable stop = pending.remove(token);
        if (stop != null) stop.run();
    }

    @Override public void close() {
        closed = true;
        requestToken = 0;
        for (Runnable stop : pending.values()) stop.run();
        pending.clear();
        main.removeCallbacksAndMessages(null);
    }

    private boolean granted(String name) {
        return activity.checkSelfPermission(name) == PackageManager.PERMISSION_GRANTED;
    }

    private boolean allowed(int kind) {
        if (kind == LOCATION) return granted(COARSE) || granted(FINE);
        return (Build.VERSION.SDK_INT < 33 || granted(POST))
            && activity.getSystemService(NotificationManager.class).areNotificationsEnabled();
    }

    private boolean canAsk(int kind) {
        if (kind == NOTIFICATIONS && Build.VERSION.SDK_INT < 33) return false;
        String name = kind == LOCATION ? COARSE : POST;
        return !granted(name) && (!permissions.getBoolean(name, false)
            || activity.shouldShowRequestPermissionRationale(name));
    }

    private void permission(int token, int kind, boolean request) {
        boolean granted = allowed(kind);
        boolean ask = !granted && canAsk(kind);
        if (ask && request) {
            if (requesting != 0) { reply(token, 409, "Permission request pending"); return; }
            requesting = kind;
            requestToken = token;
            try {
                String[] names = kind == LOCATION ? new String[]{FINE, COARSE} : new String[]{POST};
                activity.requestPermissions(names, kind);
            } catch (RuntimeException error) {
                requesting = requestToken = 0;
                throw error;
            }
            return;
        }
        boolean first = ask && !permissions.getBoolean(kind == LOCATION ? COARSE : POST, false);
        Map<String, Object> result = new HashMap<>();
        result.put("status", granted ? "granted" : first ? "undetermined" : "denied");
        result.put("granted", granted);
        result.put("canAskAgain", ask);
        reply(token, 200, new JSONObject(result).toString());
    }

    void onRequestPermissionsResult(int code, String[] names, int[] results) {
        if (closed || requesting == 0 || code != requesting) return;
        int token = requestToken;
        requestToken = requesting = 0;
        if (results.length > 0) permissions.edit().putBoolean(code == LOCATION ? COARSE : POST, true).apply();
        if (token != 0) permission(token, code, false);
    }

    private void current(int token) {
        if (!allowed(LOCATION)) { reply(token, 403, "Location permission required"); return; }
        LocationManager manager = activity.getSystemService(LocationManager.class);
        if (manager == null || !manager.isLocationEnabled()) { reply(token, 503, "Location disabled"); return; }
        List<String> providers = manager.getProviders(true);
        String provider = null;
        if (Build.VERSION.SDK_INT >= 31 && providers.contains(LocationManager.FUSED_PROVIDER)) provider = LocationManager.FUSED_PROVIDER;
        else if (providers.contains(LocationManager.NETWORK_PROVIDER)) provider = LocationManager.NETWORK_PROVIDER;
        else if (granted(FINE) && providers.contains(LocationManager.GPS_PROVIDER)) provider = LocationManager.GPS_PROVIDER;
        if (provider == null) { reply(token, 503, "No location provider"); return; }
        class Fix implements LocationListener, Runnable {
            void finish(int code, String body) {
                if (pending.containsKey(token)) { cancel(token); reply(token, code, body); }
            }
            void stop() {
                main.removeCallbacks(this);
                manager.removeUpdates(this);
            }
            @Override public void onLocationChanged(Location fix) {
                Map<String, Object> result = new HashMap<>();
                result.put("latitude", fix.getLatitude());
                result.put("longitude", fix.getLongitude());
                result.put("accuracy", fix.hasAccuracy() ? fix.getAccuracy() : -1);
                result.put("timestamp", fix.getTime());
                finish(200, new JSONObject(result).toString());
            }
            @Override public void onProviderDisabled(String name) { finish(503, "Location disabled"); }
            @Override public void onProviderEnabled(String name) {}
            @Override public void onStatusChanged(String name, int status, Bundle extras) {}
            @Override public void run() { finish(504, "Location timeout"); }
        }
        Fix listener = new Fix();
        manager.requestLocationUpdates(provider, 0, 0, listener, Looper.getMainLooper());
        pending.put(token, listener::stop);
        main.postDelayed(listener, 15000);
    }

    private void sample(int token, int type) {
        SensorManager manager = activity.getSystemService(SensorManager.class);
        Sensor sensor = manager == null ? null : manager.getDefaultSensor(type);
        class Sample implements SensorEventListener, Runnable {
            void stop() {
                main.removeCallbacks(this);
                manager.unregisterListener(this);
            }
            @Override public void onSensorChanged(SensorEvent event) {
                if (!pending.containsKey(token)) return;
                cancel(token);
                Map<String, Float> values = new HashMap<>();
                float[] v = event.values;
                if (type == Sensor.TYPE_ROTATION_VECTOR) {
                    float[] matrix = new float[9];
                    SensorManager.getRotationMatrixFromVector(matrix, v);
                    float[] angles = SensorManager.getOrientation(matrix, new float[3]);
                    values.put("roll", angles[2]);
                    values.put("pitch", angles[1]);
                    values.put("yaw", angles[0]);
                } else if (type == Sensor.TYPE_PRESSURE) values.put("pressure", v[0]);
                else if (type == Sensor.TYPE_LIGHT) values.put("illuminance", v[0]);
                else {
                    values.put("x", v[0]);
                    values.put("y", v[1]);
                    values.put("z", v[2]);
                }
                reply(token, 200, new JSONObject(values).toString());
            }
            @Override public void onAccuracyChanged(Sensor sensor, int accuracy) {}
            @Override public void run() {
                cancel(token);
                reply(token, 504, "Sensor timeout");
            }
        }
        Sample listener = new Sample();
        if (sensor == null || !manager.registerListener(listener, sensor, SensorManager.SENSOR_DELAY_UI)) {
            reply(token, 503, "No sensor");
            return;
        }
        pending.put(token, listener::stop);
        main.postDelayed(listener, 3000);
    }

    private static SharedPreferences alarms(Context context) {
        return context.getSharedPreferences("blood.alarms", Context.MODE_PRIVATE);
    }

    private static PendingIntent alarm(Context context, String key, String generation, Intent extras) {
        Intent intent = new Intent(context, Alarm.class);
        intent.setData(new Uri.Builder().scheme("blood-alarm").authority("local")
            .appendPath(key).appendPath(generation).build());
        if (extras != null) intent.putExtras(extras);
        return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_IMMUTABLE |
            (extras == null ? PendingIntent.FLAG_NO_CREATE : PendingIntent.FLAG_UPDATE_CURRENT));
    }

    private static boolean channelEnabled(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        NotificationChannel channel = manager.getNotificationChannel(CHANNEL);
        return manager.areNotificationsEnabled() && (channel == null || channel.getImportance() != NotificationManager.IMPORTANCE_NONE);
    }

    public static final class Alarm extends BroadcastReceiver {
        @Override public void onReceive(Context context, Intent intent) {
            Uri data = intent.getData();
            if (data == null || data.getPathSegments().size() != 2) return;
            String key = data.getPathSegments().get(0);
            String generation = data.getPathSegments().get(1);
            if (!generation.equals(alarms(context).getString(key, null))) return;
            alarms(context).edit().remove(key).apply();
            if (!channelEnabled(context) || (Build.VERSION.SDK_INT >= 33 && context.checkSelfPermission(POST) != PackageManager.PERMISSION_GRANTED)) return;
            Notification.Builder builder = new Notification.Builder(context, CHANNEL)
                .setContentTitle(intent.getStringExtra("title"))
                .setContentText(intent.getStringExtra("body"))
                .setSmallIcon(android.R.drawable.ic_dialog_info)
                .setAutoCancel(true);
            Intent launch = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
            if (launch != null) builder.setContentIntent(PendingIntent.getActivity(context, 0, launch, PendingIntent.FLAG_IMMUTABLE));
            context.getSystemService(NotificationManager.class).notify(key, 1, builder.build());
        }
    }

    private void remove(String key) {
        SharedPreferences store = alarms(activity);
        String generation = store.getString(key, null);
        if (generation == null) return;
        store.edit().remove(key).apply();
        PendingIntent pending = alarm(activity, key, generation, null);
        if (pending != null) {
            activity.getSystemService(AlarmManager.class).cancel(pending);
            pending.cancel();
        }
    }

    private List<String> scheduled() {
        SharedPreferences store = alarms(activity);
        List<String> keys = new ArrayList<>();
        for (String key : store.getAll().keySet()) {
            if (alarm(activity, key, store.getString(key, null), null) != null) keys.add(key);
            else store.edit().remove(key).apply();
        }
        Collections.sort(keys);
        return keys;
    }

    private static String id(JSONArray args) {
        if (!(args.opt(0) instanceof String)) throw new IllegalArgumentException();
        String key = args.optString(0);
        if (key.isEmpty() || key.getBytes(UTF_8).length > 128 || key.indexOf(0) >= 0) throw new IllegalArgumentException();
        return key;
    }

    private void schedule(int token, JSONArray args) {
        String key = id(args);
        if (!(args.opt(1) instanceof String) || !(args.opt(2) instanceof String) || !(args.opt(3) instanceof Number))
            throw new IllegalArgumentException();
        String title = args.optString(1), body = args.optString(2);
        double seconds = args.optDouble(3);
        if (seconds < 1 || seconds > 31536000 || seconds != Math.floor(seconds)
            || title.length() > 5120 || body.length() > 5120) throw new IllegalArgumentException();
        if (!allowed(NOTIFICATIONS) || !channelEnabled(activity)) { reply(token, 403, "Notification permission required"); return; }
        NotificationManager manager = activity.getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL, "Local reminders", NotificationManager.IMPORTANCE_DEFAULT));
        String generation = UUID.randomUUID().toString();
        Intent extras = new Intent().putExtra("title", title).putExtra("body", body);
        PendingIntent operation = alarm(activity, key, generation, extras);
        try {
            activity.getSystemService(AlarmManager.class).setAndAllowWhileIdle(
                AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + (long) seconds * 1000, operation);
        } catch (RuntimeException error) {
            operation.cancel();
            throw error;
        }
        remove(key);
        alarms(activity).edit().putString(key, generation).apply();
        reply(token, 200, key);
    }

    boolean call(int token, String module, String method, JSONArray args) {
        if (closed) return false;
        String operation = module + "." + method;
        int count = operation.equals("notifications.schedule") ? 4 : operation.equals("notifications.cancel") ? 1 : 0;
        try {
            switch (operation) {
                case "location.permission": case "location.request": case "location.current":
                case "notifications.permission": case "notifications.request":
                case "notifications.schedule": case "notifications.cancel": case "notifications.cancelAll": case "notifications.list":
                case "sensors.gyroscope": case "sensors.magnetometer": case "sensors.motion":
                case "sensors.barometer": case "sensors.light":
                    if (args.length() != count) throw new IllegalArgumentException();
                    break;
                default: return false;
            }
            switch (operation) {
                case "location.permission": permission(token, LOCATION, false); break;
                case "location.request": permission(token, LOCATION, true); break;
                case "location.current": current(token); break;
                case "notifications.permission": permission(token, NOTIFICATIONS, false); break;
                case "notifications.request": permission(token, NOTIFICATIONS, true); break;
                case "notifications.schedule": schedule(token, args); break;
                case "notifications.cancel": remove(id(args)); reply(token, 200, ""); break;
                case "notifications.cancelAll":
                    for (String key : scheduled()) remove(key);
                    reply(token, 200, "");
                    break;
                case "notifications.list": reply(token, 200, new JSONArray(scheduled()).toString()); break;
                case "sensors.gyroscope": sample(token, Sensor.TYPE_GYROSCOPE); break;
                case "sensors.magnetometer": sample(token, Sensor.TYPE_MAGNETIC_FIELD); break;
                case "sensors.motion": sample(token, Sensor.TYPE_ROTATION_VECTOR); break;
                case "sensors.barometer": sample(token, Sensor.TYPE_PRESSURE); break;
                case "sensors.light": sample(token, Sensor.TYPE_LIGHT); break;
            }
        } catch (IllegalArgumentException error) {
            reply(token, 400, "Invalid arguments");
        } catch (SecurityException error) {
            reply(token, 403, "Permission denied");
        } catch (RuntimeException error) {
            reply(token, 500, "Device service failed");
        }
        return true;
    }
}
