package dev.bloodnative.tour;

import android.animation.ValueAnimator;
import android.speech.tts.TextToSpeech;
import java.util.function.Consumer;
import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Handler;
import android.os.LocaleList;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.Settings;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.view.View;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityManager;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.ByteBuffer;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.TimeZone;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.stream.Stream;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONArray;
import org.json.JSONObject;
import static java.nio.charset.StandardCharsets.UTF_8;

final class Services implements AutoCloseable {
    private final Activity activity;
    private final Engine engine;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService disk = Executors.newSingleThreadExecutor();
    private final ExecutorService requests = Executors.newFixedThreadPool(4);
    private final Map<Integer, Runnable> cancellations = new HashMap<>();
    private boolean closed;

    interface Voice {
        boolean queue(String text);
        void release();
    }

    interface Factory {
        Voice create(Consumer<Boolean> ready);
    }

    private final Factory voices;
    private Voice voice;
    private boolean ready;
    private int generation;
    private final List<Runnable> waiting = new ArrayList<>();
    private final Runnable timeout = () -> initialized(false);

    Services(Activity activity, Engine engine) {
        this(activity, engine, callback -> new Voice() {
            final TextToSpeech tts = new TextToSpeech(activity.getApplicationContext(),
                status -> callback.accept(status == TextToSpeech.SUCCESS));
            public boolean queue(String text) {
                return tts.speak(text, TextToSpeech.QUEUE_ADD, null, null) == TextToSpeech.SUCCESS;
            }
            public void release() {
                tts.stop();
                tts.shutdown();
            }
        });
    }

    private void initialized(boolean success) {
        main.removeCallbacks(timeout);
        ready = success;
        if (!success) {
            generation++;
            if (voice != null) voice.release();
            voice = null;
        }
        List<Runnable> jobs = new ArrayList<>(waiting);
        waiting.clear();
        for (Runnable job : jobs) job.run();
    }

    private void speak(int token, String message) {
        Runnable job = () -> {
            boolean accepted = ready && voice.queue(message);
            finish(token, accepted ? 200 : 503, accepted ? "" : "Speech unavailable");
        };
        if (ready) {
            job.run();
            return;
        }
        if (voice == null) {
            int current = ++generation;
            voice = voices.create(success -> main.post(() -> {
                if (!closed && current == generation) initialized(success);
            }));
            main.postDelayed(timeout, 10000);
        }
        waiting.add(job);
        if (token != 0) cancellations.put(token, () -> waiting.remove(job));
    }

    Services(Activity activity, Engine engine, Factory voices) {
        this.voices = voices;
        this.activity = activity;
        this.engine = engine;
    }

    private void finish(int token, int code, String body) {
        if (token == 0) return;
        Runnable reply = () -> {
            if (closed) return;
            cancellations.remove(token);
            engine.reply(token, code >= 200 && code < 300, code, body);
        };
        if (Looper.myLooper() == Looper.getMainLooper()) reply.run();
        else main.post(reply);
    }

    void cancel(int token) {
        Runnable action = cancellations.remove(token);
        if (action != null) action.run();
    }

    @Override public void close() {
        closed = true;
        waiting.clear();
        initialized(false);
        for (Runnable cancel : cancellations.values()) cancel.run();
        cancellations.clear();
        main.removeCallbacksAndMessages(null);
        requests.shutdownNow();
        disk.shutdown();
    }

    private static String text(JSONArray args, int index) {
        Object value = args.opt(index);
        if (!(value instanceof String)) throw new IllegalArgumentException();
        return (String) value;
    }

    private static void count(JSONArray args, int expected) {
        if (args.length() != expected) throw new IllegalArgumentException();
    }

    boolean call(int token, String module, String method, JSONArray args) {
        if (closed) return false;
        try {
            String result;
            switch (module + "." + method) {
                case "speech.speak": {
                    count(args, 1);
                    String message = text(args, 0);
                    if (message.trim().isEmpty() || message.length() > TextToSpeech.getMaxSpeechInputLength())
                        throw new IllegalArgumentException();
                    speak(token, message);
                    return true;
                }
                case "speech.stop":
                    count(args, 0);
                    initialized(false);
                    result = "";
                    break;
                case "crypto.randomUUID":
                    count(args, 0);
                    result = UUID.randomUUID().toString();
                    break;
                case "crypto.digest": {
                    count(args, 2);
                    String algorithm = text(args, 0);
                    if (!algorithm.matches("SHA-?(256|384|512)")) throw new IllegalArgumentException();
                    String name = "SHA-" + algorithm.substring(algorithm.length() - 3);
                    byte[] bytes = MessageDigest.getInstance(name).digest(text(args, 1).getBytes(UTF_8));
                    StringBuilder hex = new StringBuilder(bytes.length * 2);
                    for (byte b : bytes) hex.append(Character.forDigit((b & 255) >>> 4, 16)).append(Character.forDigit(b & 15, 16));
                    result = hex.toString();
                    break;
                }
                case "app.info": {
                    PackageInfo info = activity.getPackageManager().getPackageInfo(activity.getPackageName(), 0);
                    result = new JSONObject().put("identifier", info.packageName)
                        .put("name", activity.getApplicationInfo().loadLabel(activity.getPackageManager()).toString())
                        .put("version", info.versionName == null ? "" : info.versionName)
                        .put("build", Long.toString(info.getLongVersionCode())).toString();
                    break;
                }
                case "device.info":
                    result = new JSONObject().put("model", Build.MODEL).put("system", "Android")
                        .put("version", Build.VERSION.RELEASE)
                        .put("lowPower", activity.getSystemService(PowerManager.class).isPowerSaveMode()).toString();
                    break;
                case "battery.state": {
                    BatteryManager battery = activity.getSystemService(BatteryManager.class);
                    int level = battery.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY);
                    if (level < 0 || level > 100) { finish(token, 503, "No battery information"); return true; }
                    result = new JSONObject().put("level", level / 100.0).put("charging", battery.isCharging()).toString();
                    break;
                }
                case "network.state": {
                    ConnectivityManager manager = activity.getSystemService(ConnectivityManager.class);
                    NetworkCapabilities caps = manager.getNetworkCapabilities(manager.getActiveNetwork());
                    result = new JSONObject().put("connected", caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET))
                        .put("expensive", manager.isActiveNetworkMetered())
                        .put("wifi", caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI))
                        .put("cellular", caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)).toString();
                    break;
                }
                case "locale.current": {
                    LocaleList languages = activity.getResources().getConfiguration().getLocales();
                    result = new JSONObject().put("locale", languages.get(0).toLanguageTag())
                        .put("languages", new JSONArray(Arrays.asList(languages.toLanguageTags().split(","))))
                        .put("timeZone", TimeZone.getDefault().getID()).toString();
                    break;
                }
                case "accessibility.state":
                    result = new JSONObject().put("voiceOver", activity.getSystemService(AccessibilityManager.class).isTouchExplorationEnabled())
                        .put("reduceMotion", !ValueAnimator.areAnimatorsEnabled())
                        .put("boldText", Build.VERSION.SDK_INT >= 31 && boldText()).toString();
                    break;
                case "screen.info": {
                    View root = activity.getWindow().getDecorView();
                    float scale = activity.getResources().getDisplayMetrics().density;
                    result = new JSONObject().put("width", root.getWidth() / scale)
                        .put("height", root.getHeight() / scale).put("scale", scale).toString();
                    break;
                }
                case "screen.keepAwake": {
                    count(args, 1);
                    if (!(args.opt(0) instanceof Boolean)) throw new IllegalArgumentException();
                    if (args.getBoolean(0)) activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    else activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    result = "";
                    break;
                }
                case "screen.brightness":
                    result = Float.toString(Settings.System.getInt(activity.getContentResolver(), Settings.System.SCREEN_BRIGHTNESS) / 255f);
                    break;
                case "clipboard.copy":
                    count(args, 1);
                    activity.getSystemService(ClipboardManager.class).setPrimaryClip(ClipData.newPlainText("Text", text(args, 0)));
                    result = "";
                    break;
                case "clipboard.read": {
                    count(args, 0);
                    ClipData clip = activity.getSystemService(ClipboardManager.class).getPrimaryClip();
                    if (clip == null || clip.getItemCount() == 0 || clip.getItemAt(0).getText() == null) {
                        finish(token, 404, "");
                        return true;
                    }
                    result = clip.getItemAt(0).getText().toString();
                    break;
                }
                case "storage.set": case "storage.load": case "storage.remove": case "storage.get":
                case "secure.set": case "secure.get": case "secure.remove":
                case "files.write": case "files.list": case "files.read": case "files.remove":
                    Future<?> job = disk.submit(() -> storage(token, module, method, args));
                    if (token != 0) cancellations.put(token, () -> job.cancel(false));
                    return true;
                case "sensors.acceleration":
                    acceleration(token);
                    return true;
                case "http.fetch":
                    fetch(token, args);
                    return true;
                default: return false;
            }
            finish(token, 200, result);
        } catch (IllegalArgumentException e) {
            finish(token, 400, "");
        } catch (SecurityException e) {
            finish(token, 403, "");
        } catch (Exception e) {
            finish(token, 500, "");
        }
        return true;
    }

    private boolean boldText() {
        int adjustment = activity.getResources().getConfiguration().fontWeightAdjustment;
        return adjustment != Integer.MAX_VALUE && adjustment > 0;
    }

    private void storage(int token, String module, String method, JSONArray args) {
        try {
            boolean set = method.equals("set") || method.equals("write");
            count(args, set ? 2 : method.equals("list") ? 0 : 1);
            String key = args.length() == 0 ? null : text(args, 0);
            String value = set ? text(args, 1) : null;
            if ("".equals(key)) throw new IllegalArgumentException();
            String result = module.equals("files") ? file(method, key, value)
                : preference(module.equals("secure"), method, key, value);
            finish(token, result == null ? 404 : 200, result == null ? "" : result);
        } catch (IllegalArgumentException e) {
            finish(token, 400, "");
        } catch (Exception e) {
            finish(token, 500, "");
        }
    }

    private String file(String method, String name, String value) throws IOException {
        Path folder = activity.getFilesDir().toPath().resolve("BloodFiles");
        if (Files.isSymbolicLink(folder)) throw new IllegalArgumentException();
        Files.createDirectories(folder);
        if (method.equals("list")) {
            List<String> names = new ArrayList<>();
            try (Stream<Path> entries = Files.list(folder)) {
                entries.filter(p -> Files.isRegularFile(p, LinkOption.NOFOLLOW_LINKS))
                    .map(p -> p.getFileName().toString()).filter(s -> !s.startsWith(".")).forEach(names::add);
            }
            Collections.sort(names);
            return new JSONArray(names).toString();
        }
        if (name.startsWith(".") || name.contains("/") || name.contains("\\") || name.indexOf(0) >= 0
                || name.getBytes(UTF_8).length > 255) throw new IllegalArgumentException();
        Path path = folder.resolve(name);
        if (Files.exists(path, LinkOption.NOFOLLOW_LINKS) && !Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS))
            throw new IllegalArgumentException();
        if (method.equals("remove")) Files.deleteIfExists(path);
        else if (method.equals("write")) {
            Path temp = Files.createTempFile(folder, ".write", ".tmp");
            try {
                Files.write(temp, value.getBytes(UTF_8));
                Files.move(temp, path, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
            } finally {
                Files.deleteIfExists(temp);
            }
        } else {
            return Files.exists(path) ? new String(Files.readAllBytes(path), UTF_8) : null;
        }
        return "";
    }

    private String preference(boolean secure, String method, String key, String value) throws Exception {
        SharedPreferences prefs = activity.getSharedPreferences(secure ? "blood.secure" : "blood.storage", Context.MODE_PRIVATE);
        if (method.equals("remove")) {
            if (!prefs.edit().remove(key).commit()) throw new IOException();
            return "";
        }
        if (method.equals("set")) {
            String data = secure ? encrypt(key, value) : value;
            if (!prefs.edit().putString(key, data).commit()) throw new IOException();
            return "";
        }
        String data = prefs.getString(key, null);
        return secure && data != null ? decrypt(key, data) : data;
    }

    private SecretKey key(boolean create) throws Exception {
        String alias = activity.getPackageName() + ".secure";
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        SecretKey key = (SecretKey) store.getKey(alias, null);
        if (key != null || !create) return key;
        KeyGenerator gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        gen.init(new KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256).build());
        return gen.generateKey();
    }

    private String encrypt(String account, String value) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key(true));
        cipher.updateAAD(account.getBytes(UTF_8));
        byte[] iv = cipher.getIV();
        if (iv.length != 12) throw new IOException();
        byte[] data = cipher.doFinal(value.getBytes(UTF_8));
        return Base64.encodeToString(ByteBuffer.allocate(iv.length + data.length).put(iv).put(data).array(), Base64.NO_WRAP);
    }

    private String decrypt(String account, String value) throws Exception {
        byte[] data = Base64.decode(value, Base64.NO_WRAP);
        if (data.length < 28) throw new IOException();
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key(false), new GCMParameterSpec(128, data, 0, 12));
        cipher.updateAAD(account.getBytes(UTF_8));
        return new String(cipher.doFinal(data, 12, data.length - 12), UTF_8);
    }

    private void acceleration(int token) {
        SensorManager manager = activity.getSystemService(SensorManager.class);
        Sensor sensor = manager.getDefaultSensor(Sensor.TYPE_ACCELEROMETER);
        class Sample implements SensorEventListener, Runnable {
            void stop() {
                manager.unregisterListener(this);
                main.removeCallbacks(this);
            }
            @Override public void onSensorChanged(SensorEvent event) {
                stop();
                Map<String, Float> data = new HashMap<>();
                data.put("x", -event.values[0] / SensorManager.GRAVITY_EARTH);
                data.put("y", -event.values[1] / SensorManager.GRAVITY_EARTH);
                data.put("z", -event.values[2] / SensorManager.GRAVITY_EARTH);
                finish(token, 200, new JSONObject(data).toString());
            }
            @Override public void onAccuracyChanged(Sensor sensor, int accuracy) {}
            @Override public void run() {
                stop();
                finish(token, 504, "Accelerometer timeout");
            }
        }
        Sample sample = new Sample();
        if (sensor == null || !manager.registerListener(sample, sensor, SensorManager.SENSOR_DELAY_NORMAL)) {
            finish(token, 503, "No accelerometer");
            return;
        }
        cancellations.put(token, sample::stop);
        main.postDelayed(sample, 2000);
    }

    private static int port(URL url) {
        return url.getPort() < 0 ? url.getDefaultPort() : url.getPort();
    }

    private static boolean sameOrigin(URL a, URL b) {
        return a.getProtocol().equalsIgnoreCase(b.getProtocol()) &&
            a.getHost().equalsIgnoreCase(b.getHost()) && port(a) == port(b);
    }

    private final class Fetch implements Runnable {
        final int token;
        final JSONArray args;
        volatile boolean cancelled;
        volatile HttpURLConnection active;
        Future<?> task;

        Fetch(int token, JSONArray args) {
            this.token = token;
            this.args = args;
        }

        void cancel() {
            cancelled = true;
            task.cancel(true);
            HttpURLConnection connection = active;
            if (connection != null) java.util.concurrent.ForkJoinPool.commonPool().execute(connection::disconnect);
        }

        private void respond(int code, String body) {
            main.post(() -> {
                if (!cancelled) finish(token, code, body);
            });
        }

        @Override public void run() {
            try {
                URL url = new URL(text(args, 0));
                JSONObject options = args.optJSONObject(1);
                String method = options == null ? "GET" : options.optString("method", "GET");
                JSONObject headers = options == null ? null : options.optJSONObject("headers");
                byte[] data = options != null && options.has("body") ? options.getString("body").getBytes(UTF_8) : null;
                if (data != null && "GET".equals(method)) method = "POST";
                for (int hop = 0; hop <= 10 && !cancelled; hop++) {
                    if (url.getHost().isEmpty() || url.getUserInfo() != null ||
                        !("https".equals(url.getProtocol()) || "http".equals(url.getProtocol()))) {
                        respond(0, "Expected HTTP or HTTPS URL");
                        return;
                    }
                    HttpURLConnection connection = (HttpURLConnection) url.openConnection();
                    active = connection;
                    try {
                        if (cancelled) return;
                        connection.setInstanceFollowRedirects(false);
                        connection.setConnectTimeout(15000);
                        connection.setReadTimeout(30000);
                        connection.setRequestMethod(method);
                        if (headers != null) {
                            Iterator<String> names = headers.keys();
                            while (names.hasNext()) {
                                String name = names.next();
                                connection.setRequestProperty(name, headers.getString(name));
                            }
                        }
                        if (cancelled) return;
                        if (data != null) {
                            connection.setDoOutput(true);
                            try (OutputStream stream = connection.getOutputStream()) { stream.write(data); }
                        }
                        int status = connection.getResponseCode();
                        String location = connection.getHeaderField("Location");
                        if (location != null && (status == 301 || status == 302 || status == 303 || status == 307 || status == 308)) {
                            URL next = new URL(url, location);
                            if ((status == 303 && !"HEAD".equals(method)) ||
                                ((status == 301 || status == 302) && "POST".equals(method))) {
                                method = "GET";
                                data = null;
                            }
                            if (!sameOrigin(url, next)) {
                                if (data != null || ("https".equals(url.getProtocol()) && !"https".equals(next.getProtocol())))
                                    throw new IOException("Unsafe redirect");
                                headers = null;
                            }
                            url = next;
                            continue;
                        }
                        InputStream source = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
                        ByteArrayOutputStream body = new ByteArrayOutputStream();
                        if (source != null) {
                            try (InputStream stream = source) {
                                byte[] buffer = new byte[8192];
                                for (int n; (n = stream.read(buffer)) != -1;) {
                                    if (cancelled) return;
                                    if (body.size() + n > 8388608) throw new IOException("Response too large");
                                    body.write(buffer, 0, n);
                                }
                            }
                        }
                        respond(status, body.toString("UTF-8"));
                        return;
                    } finally {
                        active = null;
                        connection.disconnect();
                    }
                }
                if (!cancelled) respond(0, "Too many redirects");
            } catch (Exception e) {
                if (!cancelled) respond(0, "HTTP request failed");
            }
        }
    }

    private void fetch(int token, JSONArray args) {
        Fetch job = new Fetch(token, args);
        job.task = requests.submit(job);
        if (token != 0) cancellations.put(token, job::cancel);
    }
}
