package dev.bloodnative.tour;

import android.animation.ValueAnimator;
import android.content.res.Configuration;
import android.graphics.Insets;
import android.graphics.RectF;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.view.Choreographer;
import android.view.View;
import android.view.WindowInsets;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;
import java.util.WeakHashMap;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.json.JSONTokener;

final class Engine implements AutoCloseable, Choreographer.FrameCallback {
    static { System.loadLibrary("bloodnative"); }

    private native long open(ByteBuffer out);
    private native long step(long lo, long hi, ByteBuffer input, int length, ByteBuffer output);
    private native long rest(long lo, long hi, ByteBuffer output);
    private native long close(long lo, long hi);
    private native String trap();

    static final class Node {
        final int id;
        final String kind;
        final Map<String, Object> props = new HashMap<>();
        final List<Node> children = new ArrayList<>();
        private final Map<String, Integer> events;

        Node(int id, String kind, boolean foreign) {
            this.id = id;
            this.kind = kind;
            events = foreign ? new HashMap<>() : null;
        }
    }

    interface Call { void call(int token, String module, String method, JSONArray args); }
    interface Cancel { void cancel(int token); }
    interface Command { void command(int id, String method, JSONArray args); }
    interface Measure { RectF measure(int id); }

    Runnable onChange = () -> {};
    Call onCall = (token, module, method, args) -> reply(token, false, 404, "");
    Cancel onCancel = token -> {};
    Command onCommand = (id, method, args) -> {};
    Measure onMeasure = id -> null;
    List<Node> roots = Collections.emptyList();
    float animationMs;
    int animationFlags;

    private static final class InvalidWire extends RuntimeException {
        InvalidWire(String message) { super(message); }
    }

    private static final class Listener {
        final int name;
        final List<String[]> fields = new ArrayList<>();

        Listener(int name, String paths) {
            this.name = name;
            if (!paths.isEmpty()) {
                for (String path : paths.split(" ")) fields.add(path.split("\\."));
            }
        }
    }

    private final Map<Integer, String> names = new HashMap<>();
    private final Map<Integer, Node> nodes = new HashMap<>();
    private final Map<String, Listener> listeners = new HashMap<>();
    private final Set<Integer> calls = new HashSet<>();
    private final Map<Integer, Runnable> timers = new HashMap<>();
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Choreographer clock = Choreographer.getInstance();
    private static final int HEADER = 12;
    private static final int MAX_OUTPUT_BYTES = 64 * 1024 * 1024;
    private ByteBuffer input = buffer(4096);
    private ByteBuffer output = buffer(131072);
    private static final Set<Engine> live = Collections.newSetFromMap(new WeakHashMap<>());
    private static boolean relaunch;
    static boolean requiresRelaunch() { return relaunch; }
    private final long lo, hi;
    private final Runnable onTrap;
    private boolean closed, running, scheduled, canGoBack;
    private boolean framesActive = true;
    private int[] environment;
    private long lastFrame;

    Engine(Runnable onTrap) {
        this.onTrap = onTrap;
        if (relaunch) {
            lo = hi = 0;
            closed = true;
            releaseBuffers();
            onTrap.run();
            return;
        }
        if (open(output) == 0) {
            lo = hi = 0;
            closed = true;
            reportTrap("open");
            releaseBuffers();
            onTrap.run();
            return;
        }
        lo = output.getInt() & 0xffffffffL;
        hi = output.getInt() & 0xffffffffL;
        live.add(this);
        input.position(HEADER);
    }

    @Override public void close() {
        halt();
        roots = Collections.emptyList();
    }

    private void halt() {
        if (closed) return;
        closed = true;
        live.remove(this);
        clock.removeFrameCallback(this);
        handler.removeCallbacksAndMessages(null);
        timers.clear();
        if (close(lo, hi) == 0) {
            reportTrap("close");
        }
        for (int token : calls) onCancel.cancel(token);
        calls.clear();
        nodes.clear();
        names.clear();
        listeners.clear();
        if (!running) releaseBuffers();
    }

    private void releaseBuffers() {
        input = null;
        output = null;
    }

    private void reportTrap(String operation) {
        if (!relaunch) {
            relaunch = true;
            for (Engine engine : live) {
                if (engine != this) engine.handler.post(engine::stopAfterFailure);
            }
        }
        android.util.Log.e("Plasma", "Blood trapped during " + operation + ": " + trap());
    }

    private void fail(String operation) {
        reportTrap(operation);
        stopAfterFailure();
    }

    private void stopAfterFailure() {
        if (closed) return;
        halt();
        onTrap.run();
    }

    private static ByteBuffer buffer(int bytes) {
        return ByteBuffer.allocateDirect(bytes).order(ByteOrder.LITTLE_ENDIAN);
    }

    private void reserve(int bytes) {
        if (input.remaining() >= bytes) return;
        ByteBuffer expanded = buffer(Math.max(input.capacity() * 2, input.position() + bytes));
        input.flip();
        expanded.put(input);
        input = expanded;
    }

    private void write(int... words) {
        reserve(words.length * 4);
        for (int word : words) input.putInt(word);
    }

    private void writeString(String value) {
        byte[] bytes = value.getBytes(StandardCharsets.UTF_8);
        reserve(bytes.length + 7);
        input.putInt(bytes.length).put(bytes);
        while ((input.position() & 3) != 0) input.put((byte) 0);
    }

    private static int bits(float value) { return Float.floatToRawIntBits(value); }

    @SuppressWarnings("deprecation")
    void update(View root) {
        if (closed || root.getWidth() == 0 || root.getHeight() == 0) return;
        Configuration config = root.getResources().getConfiguration();
        float scale = root.getResources().getDisplayMetrics().density;
        int top = 0, right = 0, bottom = 0, left = 0, ime = 0;
        WindowInsets insets = root.getRootWindowInsets();
        if (insets != null && Build.VERSION.SDK_INT >= 30) {
            Insets safe = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            top = safe.top;
            right = safe.right;
            bottom = safe.bottom;
            left = safe.left;
            ime = insets.getInsets(WindowInsets.Type.ime()).bottom;
        } else if (insets != null) {
            top = insets.getSystemWindowInsetTop();
            right = insets.getSystemWindowInsetRight();
            left = insets.getSystemWindowInsetLeft();
            bottom = insets.getStableInsetBottom();
            if (insets.getSystemWindowInsetBottom() > bottom) ime = insets.getSystemWindowInsetBottom();
        }
        int[] values = {
            1, bits(root.getWidth() / scale), bits(root.getHeight() / scale), bits(scale), bits(config.fontScale),
            (config.uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES ? 1 : 0,
            bits(top / scale), bits(right / scale), bits(bottom / scale), bits(left / scale), bits(ime / scale),
            ValueAnimator.areAnimatorsEnabled() ? 0 : 1, Build.VERSION.SDK_INT,
            root.getLayoutDirection() == View.LAYOUT_DIRECTION_RTL ? 1 : 0
        };
        if (Arrays.equals(values, environment)) return;
        write(environment == null ? 1 : 2);
        environment = values;
        write(values);
        flush();
    }

    boolean back() {
        if (closed || !canGoBack) return false;
        write(9);
        flush();
        return true;
    }

    private static Object field(Object value, String[] path) {
        for (String key : path) {
            if (value instanceof Map) value = ((Map<?, ?>) value).get(key);
            else if (value instanceof JSONObject) value = ((JSONObject) value).opt(key);
            else if (value instanceof List || value instanceof JSONArray) {
                List<?> list = value instanceof List ? (List<?>) value : null;
                int size = list == null ? ((JSONArray) value).length() : list.size();
                if ("length".equals(key)) value = size;
                else {
                    int index = Integer.parseInt(key);
                    if (index < 0 || index >= size) return null;
                    value = list == null ? ((JSONArray) value).opt(index) : list.get(index);
                }
            } else return null;
        }
        return value;
    }

    void step(String event, int id, Map<String, ?> payload) {
        Node node = nodes.get(id);
        if (closed || node == null) return;
        if (node.events != null) {
            Integer name = node.events.get(event);
            if (name != null) {
                write(11, name, id);
                writeString(new JSONObject(payload).toString());
            }
            if (!event.startsWith("topTouch")) { flush(); return; }
        }
        Listener listener = listeners.get(event);
        if (listener != null) {
            write(3, listener.name, id, listener.fields.size());
            for (String[] path : listener.fields) {
                Object value = field(payload, path);
                if (value instanceof Boolean) write(1, bits((Boolean) value ? 1 : 0));
                else if (value instanceof Number) write(1, bits(((Number) value).floatValue()));
                else if (value instanceof String) {
                    write(2);
                    writeString((String) value);
                } else write(0);
            }
        }
        flush();
    }

    boolean active(int token) { return !closed && (token == 0 || calls.contains(token)); }

    void reply(int token, boolean ok, int status, String body) {
        reply(token, ok, status, body, false);
    }

    void reply(int token, boolean ok, int status, String body, boolean more) {
        if (Looper.myLooper() != handler.getLooper()) {
            handler.post(() -> reply(token, ok, status, body, more));
            return;
        }
        if (closed || !calls.contains(token)) return;
        if (!more) calls.remove(token);
        write(7, token, ok ? 1 : 0, status);
        writeString(body == null ? "" : body);
        flush();
    }

    private void flush() {
        if (running || closed) return;
        running = true;
        try {
            while (!closed && input.position() > HEADER) {
                if (relaunch) {
                    stopAfterFailure();
                    return;
                }
                long now = System.currentTimeMillis();
                input.putLong(0, now);
                input.putInt(8, TimeZone.getDefault().getOffset(now) / 60000);
                output.clear();
                long result = step(lo, hi, input, input.position(), output);
                input.position(HEADER);
                if (result == 0) {
                    fail("step");
                    return;
                }
                if ((result & 3) != 1 || result < 1 || result > MAX_OUTPUT_BYTES + 1L)
                    throw new InvalidWire("Invalid step result " + result);
                int size = (int) result - 1;
                if (size > output.capacity()) {
                    output = buffer(size);
                    long retry = rest(lo, hi, output);
                    if (retry == 0) {
                        fail("rest");
                        return;
                    }
                    if (retry != result) throw new InvalidWire("Output size changed during rest");
                }
                output.limit(size);
                run();
            }
        } catch (InvalidWire error) {
            android.util.Log.e("Plasma", "Invalid Blood output at byte " + output.position(), error);
            stopAfterFailure();
        } finally {
            running = false;
            if (closed) releaseBuffers();
        }
    }

    private void clearTimer(int token) {
        Runnable action = timers.remove(token);
        if (action != null) handler.removeCallbacks(action);
    }

    private void schedule(int token, float ms) {
        clearTimer(token);
        Runnable action = () -> {
            timers.remove(token);
            write(4, token);
            flush();
        };
        timers.put(token, action);
        handler.postDelayed(action, Math.max(0, Math.round(ms)));
    }

    private void frame() {
        if (scheduled) return;
        scheduled = true;
        if (framesActive) scheduleFrame();
    }

    void setFramesActive(boolean active) {
        if (closed || active == framesActive) return;
        framesActive = active;
        lastFrame = 0;
        if (!scheduled) return;
        if (active) scheduleFrame();
        else clock.removeFrameCallback(this);
    }

    private void scheduleFrame() {
        long now = System.nanoTime();
        if (now - lastFrame > 64000000L) lastFrame = now;
        clock.postFrameCallback(this);
    }

    @Override public void doFrame(long timestamp) {
        if (closed || !framesActive || !scheduled) return;
        scheduled = false;
        float elapsed = Math.max(0, Math.min(64, (timestamp - lastFrame) / 1000000f));
        lastFrame = timestamp;
        write(5, bits(elapsed));
        flush();
    }

    private int word() {
        if (output.remaining() < 4) throw new InvalidWire("Truncated operation");
        return output.getInt();
    }

    private float number() { return Float.intBitsToFloat(word()); }

    private int count() {
        int count = word();
        if (count < 0 || count > output.remaining() / 4)
            throw new InvalidWire("Invalid count " + count);
        return count;
    }

    private String string() {
        int length = word();
        if (length < 0 || length > output.remaining()) throw new InvalidWire("Invalid Blood string");
        byte[] bytes = new byte[length];
        output.get(bytes);
        output.position((output.position() + 3) & ~3);
        return new String(bytes, StandardCharsets.UTF_8);
    }

    private String name() { return name(word()); }

    private String name(int id) {
        String value = names.get(id);
        if (value == null) throw new InvalidWire("Unknown Blood name " + id);
        return value;
    }

    private Object json() {
        String text = string();
        try { return new JSONTokener(text).nextValue(); }
        catch (JSONException ex) { return text; }
    }

    private JSONArray arguments() {
        Object value = json();
        return value instanceof JSONArray ? (JSONArray) value : new JSONArray();
    }

    private Object value(int type) {
        switch (type) {
            case 0: return null;
            case 1: return number();
            case 2: return true;
            case 3: return false;
            case 4: case 14: case 20: case 21: return string();
            case 5: case 18: return word();
            case 6: return json();
            case 7: return name();
            case 8: return number() + "%";
            case 9: return "auto";
            case 10: return new float[]{number(), number(), number(), number()};
            case 11: {
                Map<String, Object> shadow = new HashMap<>();
                shadow.put("offsetY", number());
                shadow.put("blurRadius", number());
                shadow.put("color", word());
                return shadow;
            }
            case 12: {
                Map<String, Object> gradient = new HashMap<>();
                gradient.put("from", word());
                gradient.put("to", word());
                gradient.put("angle", number());
                return gradient;
            }
            case 13: {
                List<String> keys = new ArrayList<>();
                for (int i = count(); i > 0; i--) keys.add(name());
                return keys;
            }
            case 15: return Collections.singletonList(word());
            case 16: return 0;
            case 17: return "currentColor";
            default: throw new InvalidWire("Unknown Blood value " + type);
        }
    }

    List<Node> paintChanges;
    Set<Node> updates;

    private boolean props(Node node) {
        boolean paint = true;
        for (int i = count(); i > 0; i--) {
            int head = word();
            int id = head & 65535;
            String key = name(id);
            Object item = value(head >>> 16);
            if (!key.equals("backgroundColor") && !key.equals("opacity") && !key.equals("transform")) paint = false;
            if (item == null || item == JSONObject.NULL) node.props.remove(key);
            else node.props.put(key, item);
            if (node.events != null && key.startsWith("on")) {
                String type = "top" + key.substring(2);
                if (Boolean.TRUE.equals(item)) node.events.put(type, id);
                else node.events.remove(type);
            }
        }
        return paint;
    }

    private Node readNode() {
        int id = word();
        Node node = nodes.get(id);
        if (node == null) throw new InvalidWire("Unknown Blood node " + id);
        return node;
    }

    private boolean children(Node node) {
        int count = count();
        boolean changed = count != node.children.size();
        for (int i = 0; i < count; i++) {
            Node next = readNode();
            if (i == node.children.size()) node.children.add(next);
            else if (node.children.set(i, next) != next) changed = true;
        }
        if (node.children.size() > count) node.children.subList(count, node.children.size()).clear();
        return changed;
    }

    private void run() {
        List<Node> paint = new ArrayList<>();
        Set<Node> dirty = new HashSet<>();
        while (!closed && output.hasRemaining()) {
            int op = word() & 255;
            switch (op) {
                case 1: {
                    int id = word();
                    for (String name : string().split("\n", -1)) names.put(id++, name);
                    break;
                }
                case 2: case 19: {
                    paint = null;
                    Node node = new Node(word(), name(), op == 19);
                    dirty.add(node);
                    props(node);
                    children(node);
                    nodes.put(node.id, node);
                    break;
                }
                case 3: case 4: case 5: {
                    Node node = readNode();
                    if (op != 4 || node.kind.equals("Paragraph")) dirty.add(node);
                    if (op != 4) {
                        if (!props(node)) paint = null;
                        else if (paint != null) paint.add(node);
                    }
                    if (op != 3 && children(node)) paint = null;
                    break;
                }
                case 6:
                    Node root = readNode();
                    paintChanges = roots.size() == 1 && roots.get(0) == root ? paint : null;
                    roots = Collections.singletonList(root);
                    updates = dirty;
                    try { onChange.run(); }
                    finally { paintChanges = null; updates = null; }
                    dirty.clear();
                    paint = new ArrayList<>();
                    animationMs = 0;
                    animationFlags = 0;
                    break;
                case 7: nodes.remove(word()); break;
                case 8: {
                    int id = word();
                    listeners.put(name(id), new Listener(id, string()));
                    break;
                }
                case 9: case 20: {
                    int id = word();
                    String method = op == 9 ? name() : string();
                    onCommand.command(id, method, arguments());
                    break;
                }
                case 10: schedule(word(), number()); break;
                case 11: clearTimer(word()); break;
                case 12: frame(); break;
                case 13:
                    animationMs = number();
                    animationFlags = word();
                    break;
                case 14: case 23: {
                    int token = word();
                    String module = string(), method = string();
                    JSONArray args = arguments();
                    if (token != 0) calls.add(token);
                    onCall.call(token, module, method, args);
                    break;
                }
                case 15: {
                    int token = word();
                    calls.remove(token);
                    onCancel.cancel(token);
                    break;
                }
                case 16: {
                    int id = word();
                    RectF bounds = onMeasure.measure(id);
                    if (bounds != null) write(6, id, bits(bounds.left), bits(bounds.top), bits(bounds.width()), bits(bounds.height()));
                    break;
                }
                case 17: canGoBack = word() != 0; break;
                default: throw new InvalidWire("Unknown Blood operation " + op);
            }
        }
    }
}
