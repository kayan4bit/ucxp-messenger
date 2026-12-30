package dev.bloodnative.tour;

import android.app.Activity;
import android.graphics.Canvas;
import android.graphics.Rect;
import android.graphics.pdf.PdfDocument;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.ParcelFileDescriptor;
import android.print.PageRange;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintDocumentInfo;
import android.print.PrintManager;
import android.print.pdf.PrintedPdfDocument;
import android.text.StaticLayout;
import android.text.TextPaint;
import java.io.IOException;
import java.util.ArrayList;
import android.content.Intent;
import android.net.Uri;
import android.provider.CalendarContract;
import java.net.URI;
import org.json.JSONArray;

final class Compose {
    private final Activity activity;
    private final Engine engine;

    Compose(Activity activity, Engine engine) {
        this.activity = activity;
        this.engine = engine;
    }

    private static String text(JSONArray args, int index, int limit, boolean multiline) {
        Object raw = args.opt(index);
        if (!(raw instanceof String)) throw new IllegalArgumentException();
        String value = (String) raw;
        if (value.length() > limit || value.indexOf(0) >= 0 ||
            (!multiline && value.codePoints().anyMatch(c -> (c >= 10 && c <= 13) || c == 133 || c == 8232 || c == 8233)))
            throw new IllegalArgumentException();
        return value;
    }

    private static long date(Object raw) {
        if (!(raw instanceof Number)) throw new IllegalArgumentException();
        double ms = ((Number) raw).doubleValue();
        if (!(ms >= 0 && ms <= 253402300799999L && ms == (long) ms)) throw new IllegalArgumentException();
        return (long) ms;
    }

    static Intent draft(String operation, JSONArray args) {
        switch (operation) {
            case "mail.compose": {
                String address = text(args, 0, 254, false);
                if (args.length() != 3 || !address.matches("[A-Za-z0-9_+-]+(?:[.][A-Za-z0-9_+-]+)*@[A-Za-z0-9-]+(?:[.][A-Za-z0-9-]+)+"))
                    throw new IllegalArgumentException();
                return new Intent(Intent.ACTION_SENDTO, Uri.fromParts("mailto", address, null))
                    .putExtra(Intent.EXTRA_EMAIL, new String[]{address})
                    .putExtra(Intent.EXTRA_SUBJECT, text(args, 1, 256, false))
                    .putExtra(Intent.EXTRA_TEXT, text(args, 2, 16384, true));
            }
            case "sms.compose": {
                String number = text(args, 0, 16, false);
                if (args.length() != 2 || !number.matches("[+]?[0-9]{3,15}")) throw new IllegalArgumentException();
                return new Intent(Intent.ACTION_SENDTO, Uri.fromParts("smsto", number, null))
                    .putExtra("sms_body", text(args, 1, 4096, true));
            }
            case "calendar.compose": {
                String title = text(args, 0, 256, false);
                long start = date(args.opt(1)), end = date(args.opt(2));
                if (args.length() != 5 || start >= end ||
                    title.codePoints().allMatch(c -> Character.isWhitespace(c) || Character.isSpaceChar(c)))
                    throw new IllegalArgumentException();
                return new Intent(Intent.ACTION_INSERT, CalendarContract.Events.CONTENT_URI)
                    .putExtra(CalendarContract.Events.TITLE, title)
                    .putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, start)
                    .putExtra(CalendarContract.EXTRA_EVENT_END_TIME, end)
                    .putExtra(CalendarContract.Events.EVENT_LOCATION, text(args, 3, 512, false))
                    .putExtra(CalendarContract.Events.DESCRIPTION, text(args, 4, 16384, true));
            }
            case "browser.open": {
                String raw = text(args, 0, 4096, false);
                URI uri = URI.create(raw);
                if (args.length() != 1 || !raw.startsWith("https://") || uri.getHost() == null ||
                    uri.getRawUserInfo() != null || uri.getPort() == 0 || uri.getPort() > 65535)
                    throw new IllegalArgumentException();
                return new Intent(Intent.ACTION_VIEW, Uri.parse(raw)).addCategory(Intent.CATEGORY_BROWSABLE);
            }
            default: return null;
        }
    }

    static final class Document extends PrintDocumentAdapter {
        final String title, body;
        private final Activity activity;
        private PrintAttributes attrs;
        private StaticLayout layout;
        private final ArrayList<Integer> offsets = new ArrayList<>();

        Document(Activity activity, JSONArray args) {
            this.activity = activity;
            title = text(args, 0, 128, false);
            body = text(args, 1, 16384, true);
            if (args.length() != 2 || blank(title) || blank(body)) throw new IllegalArgumentException();
        }

        private static boolean blank(String value) {
            return value.codePoints().allMatch(c -> Character.isWhitespace(c) || Character.isSpaceChar(c) || c == 133);
        }

        int paginate(int width, int height) {
            if (width < 36 || height < 36) throw new IllegalArgumentException();
            TextPaint font = new TextPaint(TextPaint.ANTI_ALIAS_FLAG);
            font.setTextSize(12);
            layout = StaticLayout.Builder.obtain(body, 0, body.length(), font, width).build();
            offsets.clear();
            offsets.add(0);
            int start = 0;
            for (int line = 0; line < layout.getLineCount(); line++) {
                int top = layout.getLineTop(line);
                int bottom = layout.getLineBottom(line);
                if (bottom - top > height) throw new IllegalArgumentException();
                if (bottom - start > height) {
                    offsets.add(top);
                    start = top;
                }
            }
            if (offsets.size() > 256) throw new IllegalArgumentException();
            return offsets.size();
        }

        private static final class Pages extends PrintedPdfDocument implements AutoCloseable {
            Pages(Activity activity, PrintAttributes attributes) { super(activity, attributes); }
        }

        @Override public void onLayout(PrintAttributes old, PrintAttributes next, CancellationSignal signal,
                                      LayoutResultCallback callback, Bundle extras) {
            attrs = null;
            if (signal.isCanceled()) { callback.onLayoutCancelled(); return; }
            try (Pages pdf = new Pages(activity, next)) {
                Rect area = pdf.getPageContentRect();
                int count = paginate(area.width() - 48, area.height() - 48);
                PrintDocumentInfo info = new PrintDocumentInfo.Builder("Document.pdf")
                    .setContentType(PrintDocumentInfo.CONTENT_TYPE_DOCUMENT).setPageCount(count).build();
                attrs = next;
                callback.onLayoutFinished(info, !next.equals(old));
            } catch (RuntimeException error) {
                callback.onLayoutFailed("Cannot lay out this document");
            }
        }

        @Override public void onWrite(PageRange[] ranges, ParcelFileDescriptor destination,
                                     CancellationSignal signal, WriteResultCallback callback) {
            ArrayList<PageRange> written = new ArrayList<>();
            try (ParcelFileDescriptor.AutoCloseOutputStream stream = new ParcelFileDescriptor.AutoCloseOutputStream(destination);
                 Pages pdf = new Pages(activity, attrs)) {
                for (int index = 0; index < offsets.size(); index++) {
                    if (signal.isCanceled()) break;
                    boolean selected = false;
                    for (PageRange range : ranges) {
                        if (index >= range.getStart() && index <= range.getEnd()) selected = true;
                    }
                    if (!selected) continue;
                    PdfDocument.Page page = pdf.startPage(index);
                    try {
                        Canvas canvas = page.getCanvas();
                        int top = offsets.get(index);
                        int bottom = index + 1 < offsets.size() ? offsets.get(index + 1) : layout.getHeight();
                        canvas.translate(24, 24 - top);
                        canvas.clipRect(0, top, layout.getWidth(), bottom);
                        layout.draw(canvas);
                    } finally {
                        pdf.finishPage(page);
                    }
                    written.add(new PageRange(index, index));
                }
                if (!signal.isCanceled() && !written.isEmpty()) pdf.writeTo(stream);
            } catch (IOException | RuntimeException error) {
                if (signal.isCanceled()) callback.onWriteCancelled();
                else callback.onWriteFailed("Cannot render this document");
                return;
            }
            if (signal.isCanceled()) callback.onWriteCancelled();
            else if (written.isEmpty()) callback.onWriteFailed("No pages selected");
            else callback.onWriteFinished(written.toArray(new PageRange[0]));
        }
    }

    boolean call(int token, String module, String method, JSONArray args) {
        Intent intent;
        Document document;
        try {
            document = "print".equals(module) && "text".equals(method) ? new Document(activity, args) : null;
            intent = draft(module + "." + method, args);
        } catch (IllegalArgumentException invalid) {
            engine.reply(token, false, 400, "Invalid draft");
            return true;
        }
        if (intent == null && document == null) return false;
        if (activity.isFinishing() || activity.isDestroyed() || !activity.hasWindowFocus()) {
            engine.reply(token, false, 409, "Cannot present now");
            return true;
        }
        try {
            if (document != null) {
                PrintManager manager = activity.getSystemService(PrintManager.class);
                if (manager == null || manager.print(document.title, document, null) == null) {
                    engine.reply(token, false, 503, "Printing unavailable");
                    return true;
                }
            } else {
                activity.startActivity(intent);
            }
            engine.reply(token, true, 200, "");
        } catch (RuntimeException unavailable) {
            engine.reply(token, false, 503, "No handler available");
        }
        return true;
    }
}
