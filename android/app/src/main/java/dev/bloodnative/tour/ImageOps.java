package dev.bloodnative.tour;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.ImageDecoder;
import android.graphics.Matrix;
import android.graphics.Rect;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.HashMap;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

final class ImageOps implements AutoCloseable {
    static final class Failure extends RuntimeException {
        final int code;
        Failure(int code) { this.code = code; }
    }

    private final File cache;
    private final Engine engine;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService queue = Executors.newSingleThreadExecutor();
    private final HashMap<Integer, Job> pending = new HashMap<>();

    ImageOps(Context context, Engine engine) {
        cache = context.getCacheDir();
        this.engine = engine;
    }

    private static int integer(Object value, int limit) {
        if (!(value instanceof Number)) throw new Failure(400);
        double n = ((Number)value).doubleValue();
        if (n != (int)n || n < 0 || n > limit) throw new Failure(400);
        return (int)n;
    }

    static File transform(JSONArray args, File cache) throws IOException {
        return transform(args, cache, false);
    }

    static File transform(JSONArray args, File cache, boolean crop) throws IOException {
        if (args.length() != 5 || !(args.opt(0) instanceof String)) throw new Failure(400);
        int width = integer(args.opt(crop ? 3 : 1),8192), height = integer(args.opt(crop ? 4 : 2),8192);
        int degrees = crop ? 0 : integer(args.opt(3),270);
        int x = crop ? integer(args.opt(1),32768) : 0, y = crop ? integer(args.opt(2),32768) : 0;
        if (crop ? width == 0 || height == 0 : !(args.opt(4) instanceof Boolean) ||
            (width == 0) != (height == 0) || degrees % 90 != 0) throw new Failure(400);
        Uri uri = Uri.parse(args.optString(0));
        if (!"file".equals(uri.getScheme()) || uri.getPath() == null || uri.getQuery() != null ||
            uri.getFragment() != null || (uri.getAuthority() != null && !uri.getAuthority().isEmpty())) throw new Failure(400);
        File input = new File(uri.getPath()).getCanonicalFile();
        File parent = input.getParentFile();
        if (parent == null || !new File(cache.getCanonicalFile(), "Picks").equals(parent.getParentFile()) ||
            !parent.getName().matches("(?i)[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}") || !input.isFile())
            throw new Failure(400);
        if (input.length() > 32L * 1024 * 1024 || width * height > 8000000) throw new Failure(413);
        Bitmap image;
        try {
            image = ImageDecoder.decodeBitmap(ImageDecoder.createSource(input), (decoder, info, source) -> {
                int w = info.getSize().getWidth(), h = info.getSize().getHeight();
                if (w > 32768 || h > 32768 || (long)w * h > 64000000 ||
                    (width == 0 && (w * h > 8000000 || Math.max(w,h) > 8192))) throw new Failure(413);
                decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
                if (crop) {
                    if (x + width > w || y + height > h) throw new Failure(400);
                    decoder.setCrop(new Rect(x,y,x + width,y + height));
                } else if (width > 0) decoder.setTargetSize(width, height);
            });
        } catch (IOException badImage) { throw new Failure(422); }
        Bitmap result = null;
        File file = new File(parent, UUID.randomUUID() + ".png");
        boolean written = false;
        try {
            Matrix matrix = new Matrix();
            if (!crop && args.optBoolean(4)) matrix.setScale(-1, 1);
            matrix.postRotate(degrees);
            result = Bitmap.createBitmap(image, 0, 0, image.getWidth(), image.getHeight(), matrix, false);
            try (FileOutputStream out = new FileOutputStream(file)) {
                if (!result.compress(Bitmap.CompressFormat.PNG, 100, out)) throw new IOException();
            }
            written = true;
            return file;
        } finally {
            if (!written) file.delete();
            if (result != null && result != image) result.recycle();
            image.recycle();
        }
    }

    private final class Job implements Runnable {
        final int token;
        final JSONArray args;
        final boolean crop;
        volatile boolean cancelled;
        File output;
        int code = 200;
        String body = "Cannot transform image";

        Job(int token, JSONArray args, boolean crop) { this.token = token; this.args = args; this.crop = crop; }

        public void run() {
            if (cancelled) return;
            try {
                output = transform(args, cache, crop);
                android.graphics.BitmapFactory.Options info = new android.graphics.BitmapFactory.Options();
                info.inJustDecodeBounds = true;
                android.graphics.BitmapFactory.decodeFile(output.getPath(), info);
                body = new JSONObject().put("uri", Uri.fromFile(output).toString())
                    .put("width", info.outWidth).put("height", info.outHeight).toString();
            } catch (Failure error) { code = error.code; }
            catch (Exception error) { code = 503; }
            main.post(() -> {
                if ((cancelled || code != 200) && output != null) output.delete();
                if (pending.get(token) != this) return;
                pending.remove(token);
                engine.reply(token, code == 200, code, body);
            });
        }
    }

    boolean call(int token, String module, String method, JSONArray args) {
        if (!"image".equals(module) || !("transform".equals(method) || "crop".equals(method))) return false;
        if (token == 0 || queue.isShutdown()) return true;
        cancel(token);
        Job job = new Job(token, args, "crop".equals(method));
        pending.put(token, job);
        queue.execute(job);
        return true;
    }

    void cancel(int token) {
        Job job = pending.remove(token);
        if (job != null) job.cancelled = true;
    }

    @Override public void close() {
        for (Job job : pending.values()) job.cancelled = true;
        pending.clear();
        queue.shutdownNow();
    }
}
