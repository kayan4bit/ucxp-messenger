package dev.bloodnative.tour;

import android.app.Activity;
import android.content.*;
import android.database.Cursor;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.*;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.webkit.MimeTypeMap;
import java.io.*;
import java.util.*;
import java.util.concurrent.*;
import org.json.*;

final class Pickers {
    private final Activity activity;
    private final Engine engine;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private Request active;
    private int code = 43000;

    Pickers(Activity activity, Engine engine) {
        this.activity = activity;
        this.engine = engine;
    }

    private static final class TooLarge extends IOException {}

    private static final class Request {
        final int token, code, limit;
        final boolean images;
        final File folder;
        final String[] types;
        volatile boolean cancelled;
        int remaining = 32 * 1024 * 1024;

        Request(int token, int code, File root, boolean images, JSONArray args) throws JSONException {
            this.token = token;
            this.code = code;
            this.images = images;
            folder = new File(root, "Picks/" + UUID.randomUUID());
            if (args.length() > 1) throw new JSONException("Invalid arguments");
            JSONObject options = args.length() == 0 ? new JSONObject() : args.getJSONObject(0);
            Object multi = options.has("multiple") ? options.get("multiple") : options.opt("allowsMultipleSelection");
            Object count = options.opt("selectionLimit");
            if ((multi != null && !(multi instanceof Boolean)) || (count != null && !(count instanceof Integer))
                || !options.optBoolean("copyToCacheDirectory",true)) throw new JSONException("Invalid options");
            int n = options.optInt("selectionLimit",0);
            if (n < 0 || n > 10) throw new JSONException("Invalid limit");
            limit = Boolean.TRUE.equals(multi) ? (n == 0 ? 10 : n) : 1;
            Object raw = images ? "image/*" : options.has("type") ? options.get("type") : "*/*";
            JSONArray list = raw instanceof JSONArray ? (JSONArray)raw : new JSONArray().put(raw);
            if (list.length() == 0) throw new JSONException("Empty types");
            types = new String[list.length()];
            for (int i=0;i<types.length;i++) {
                String type = list.getString(i);
                if (!type.matches("[A-Za-z0-9][A-Za-z0-9._+-]*/[A-Za-z0-9][A-Za-z0-9._+-]*|([*]|image|audio|video|text)/[*]"))
                    throw new JSONException("Invalid MIME type");
                types[i] = type;
            }
        }

        Intent intent() {
            if (images && Build.VERSION.SDK_INT >= 33) {
                Intent intent = new Intent(MediaStore.ACTION_PICK_IMAGES).setType("image/*");
                if (limit > 1) intent.putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX,limit);
                return intent;
            }
            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType(types.length == 1 ? types[0] : "*/*");
            if (types.length > 1) intent.putExtra(Intent.EXTRA_MIME_TYPES,types);
            intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE,limit > 1);
            return intent;
        }

        JSONObject copy(ContentResolver resolver, Uri uri) throws IOException, JSONException {
            if (uri == null || !"content".equals(uri.getScheme())) throw new IOException();
            String name = null;
            try (Cursor c = resolver.query(uri,new String[]{OpenableColumns.DISPLAY_NAME},null,null,null)) {
                if (c != null && c.moveToFirst()) name = c.getString(0);
            }
            String type = resolver.getType(uri);
            String ext = type == null ? null : MimeTypeMap.getSingleton().getExtensionFromMimeType(type);
            if (ext == null || !ext.matches("[A-Za-z0-9]+")) ext = "bin";
            if (!folder.isDirectory() && !folder.mkdirs()) throw new IOException();
            File file = File.createTempFile("pick-", "."+ext, folder);
            int size = 0;
            try (InputStream input = resolver.openInputStream(uri); OutputStream output = new FileOutputStream(file)) {
                if (input == null) throw new IOException();
                byte[] buffer = new byte[65536];
                int length;
                while ((length = input.read(buffer)) != -1) {
                    if (cancelled) throw new IOException();
                    if (length > remaining) throw new TooLarge();
                    output.write(buffer,0,length);
                    remaining -= length;
                    size += length;
                }
            }
            if (name == null || name.isEmpty()) name = file.getName();
            JSONObject asset = new JSONObject().put("name",name).put("uri",Uri.fromFile(file).toString())
                .put("size",size).put("mimeType",type == null ? "application/octet-stream" : type);
            if (images) {
                BitmapFactory.Options options = new BitmapFactory.Options();
                options.inJustDecodeBounds = true;
                BitmapFactory.decodeFile(file.getPath(),options);
                if (options.outWidth <= 0 || options.outHeight <= 0) throw new IOException();
                asset.put("width",options.outWidth).put("height",options.outHeight).put("type","image")
                    .put("fileName",name).put("fileSize",size);
            }
            return asset;
        }

        void remove() {
            File[] files = folder.listFiles();
            if (files != null) for (File f : files) f.delete();
            folder.delete();
        }
    }

    boolean call(int token, String name, String method, JSONArray args) {
        boolean images = (name.equals("imagePicker") && method.equals("pick")) ||
            (name.equals("ExponentImagePicker") && method.equals("launchImageLibraryAsync"));
        if (!images && !(name.equals("documentPicker") && method.equals("pick"))
            && !(name.equals("ExpoDocumentPicker") && method.equals("getDocumentAsync"))) return false;
        if (active != null) {
            engine.reply(token,false,409,"Picker busy");
            return true;
        }
        try {
            if (code >= 44000) code = 43000;
            active = new Request(token,code++,activity.getCacheDir(),images,args);
            activity.startActivityForResult(active.intent(),active.code);
        } catch (JSONException ex) {
            active = null;
            engine.reply(token,false,400,"Invalid picker options");
        } catch (ActivityNotFoundException | SecurityException ex) {
            active = null;
            engine.reply(token,false,503,"No picker available");
        }
        return true;
    }

    void cancel(int token) {
        if (active == null || active.token != token) return;
        active.cancelled = true;
        active = null;
    }

    void close() {
        if (active != null) cancel(active.token);
        worker.shutdownNow();
    }

    void onActivityResult(int requestCode, int result, Intent intent) {
        Request request = active;
        if (request == null || requestCode != request.code) return;
        if (result != Activity.RESULT_OK || intent == null) {
            active = null;
            engine.reply(request.token,true,200,"{\"canceled\":true,\"assets\":null}");
            return;
        }
        ClipData clip = intent.getClipData();
        List<Uri> urls = new ArrayList<>();
        if (clip == null) urls.add(intent.getData());
        else if (clip.getItemCount() > request.limit) {
            active = null;
            engine.reply(request.token,false,413,"Too many items");
            return;
        } else for(int i=0;i<clip.getItemCount();i++) urls.add(clip.getItemAt(i).getUri());
        worker.execute(() -> {
            try {
                if (urls.isEmpty()) throw new IOException();
                JSONArray assets = new JSONArray();
                for (Uri url:urls) {
                    if (request.cancelled) throw new IOException();
                    assets.put(request.copy(activity.getContentResolver(),url));
                }
                String body = new JSONObject().put("canceled",false).put("assets",assets).toString();
                complete(request,200,body);
            } catch (Exception error) {
                request.remove();
                complete(request,error instanceof TooLarge ? 413 : 422,"Could not import selection");
            }
        });
    }

    private void complete(Request request, int status, String body) {
        main.post(() -> {
            if (active != request) {
                request.remove();
                return;
            }
            active = null;
            engine.reply(request.token,status == 200,status,body);
        });
    }
}
