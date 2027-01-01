package dev.bloodnative.tour;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Context;
import android.content.ContextWrapper;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.webkit.CookieManager;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.util.ArrayList;
import java.util.function.Consumer;

/**
 * UCXP full messenger view, hosted inside the Blood Native app.
 *
 * The Blood screens own sign in, the conversation directory, scanning,
 * account and sessions. This panel opens the UCXP web messenger on the one
 * fixed HTTPS origin so end-to-end encrypted messages and WebRTC calls work
 * on the phone. It is deliberately narrow:
 *   - one hard-coded origin, no other host loads inside the panel;
 *   - no JavaScript bridge is exposed to pages and no script is injected;
 *   - file access, content access, popups and mixed content are off;
 *   - camera and microphone are granted only to that origin, after the
 *     normal Android permission prompt;
 *   - links to other sites open in the phone browser.
 */
final class WebPanel extends WebView {
    static final String ORIGIN = "https://ucxpmessenger-67kj.zai-ai.site";
    static final String HOST = "ucxpmessenger-67kj.zai-ai.site";
    private static final int REQUEST_MEDIA = 28;
    private static final int REQUEST_FILES = 29;

    static WebPanel current;

    Runnable onLoaded = () -> {};
    Consumer<String> onError = message -> {};

    private String wanted = "";
    private boolean failed;
    private PermissionRequest pendingPermission;
    private boolean pendingAudio, pendingVideo;
    private ValueCallback<Uri[]> pendingFiles;

    WebPanel(Context context) {
        super(context);
        current = this;
        setBackgroundColor(Color.BLACK);
        WebSettings settings = getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSafeBrowsingEnabled(true);
        if (Build.VERSION.SDK_INT >= 26) settings.setSafeBrowsingEnabled(true);
        setWebContentsDebuggingEnabled(false);
        setWebViewClient(new Client());
        setWebChromeClient(new Chrome());
    }

    private static boolean originAllowed(Uri uri) {
        if (uri == null) return false;
        if (!"https".equalsIgnoreCase(uri.getScheme())) return false;
        if (!HOST.equalsIgnoreCase(uri.getHost())) return false;
        int port = uri.getPort();
        return port == -1 || port == 443;
    }

    private static boolean pageAllowed(String url) {
        if (url == null) return false;
        String value = url.trim();
        if (!value.startsWith(ORIGIN)) return false;
        if (value.length() == ORIGIN.length()) return true;
        char next = value.charAt(ORIGIN.length());
        return next == '/' || next == '?' || next == '#';
    }

    void load(String url) {
        if (url == null) return;
        String value = url.trim();
        if (!pageAllowed(value)) {
            fail("The messenger address is not trusted.");
            return;
        }
        if (value.equals(wanted)) return;
        wanted = value;
        failed = false;
        loadUrl(value);
    }

    void reloadPage() {
        if (wanted.isEmpty()) return;
        failed = false;
        loadUrl(wanted);
    }

    private void fail(String message) {
        failed = true;
        onError.accept(message);
    }

    void close() {
        if (current == this) current = null;
        if (pendingPermission != null) {
            pendingPermission.deny();
            pendingPermission = null;
        }
        if (pendingFiles != null) {
            pendingFiles.onReceiveValue(null);
            pendingFiles = null;
        }
        stopLoading();
        try {
            loadUrl("about:blank");
        } catch (RuntimeException ignored) {
        }
        destroy();
    }

    static void reloadCurrent() {
        WebPanel panel = current;
        if (panel != null) panel.reloadPage();
    }

    static void clearAll(Context context) {
        try {
            CookieManager cookies = CookieManager.getInstance();
            cookies.removeAllCookies(null);
            cookies.flush();
        } catch (RuntimeException ignored) {
        }
        try {
            WebStorage.getInstance().deleteAllData();
        } catch (RuntimeException ignored) {
        }
        try {
            android.webkit.WebViewDatabase.getInstance(context).clearFormData();
        } catch (RuntimeException ignored) {
        }
        WebPanel panel = current;
        if (panel != null) {
            panel.wanted = "";
            panel.failed = false;
            panel.clearCache(true);
            panel.clearHistory();
            try {
                panel.loadUrl("about:blank");
            } catch (RuntimeException ignored) {
            }
        }
    }

    private Activity activity() {
        Context context = getContext();
        while (context instanceof ContextWrapper) {
            if (context instanceof Activity) return (Activity) context;
            context = ((ContextWrapper) context).getBaseContext();
        }
        return null;
    }

    static void onPermissionResult(int request, String[] names, int[] results) {
        WebPanel panel = current;
        if (panel == null || request != REQUEST_MEDIA || panel.pendingPermission == null) return;
        PermissionRequest pending = panel.pendingPermission;
        boolean audio = panel.pendingAudio;
        boolean video = panel.pendingVideo;
        panel.pendingPermission = null;
        panel.pendingAudio = false;
        panel.pendingVideo = false;
        Activity activity = panel.activity();
        ArrayList<String> grant = new ArrayList<>();
        if (audio && activity != null && activity.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
            grant.add(PermissionRequest.RESOURCE_AUDIO_CAPTURE);
        }
        if (video && activity != null && activity.checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            grant.add(PermissionRequest.RESOURCE_VIDEO_CAPTURE);
        }
        if (grant.isEmpty()) pending.deny();
        else pending.grant(grant.toArray(new String[0]));
    }

    static void onFileResult(int request, int result, Intent data) {
        WebPanel panel = current;
        if (panel == null || request != REQUEST_FILES) return;
        ValueCallback<Uri[]> callback = panel.pendingFiles;
        panel.pendingFiles = null;
        if (callback == null) return;
        if (result != Activity.RESULT_OK || data == null) {
            callback.onReceiveValue(null);
            return;
        }
        ArrayList<Uri> picked = new ArrayList<>();
        ClipData clip = data.getClipData();
        if (clip != null) {
            for (int i = 0; i < clip.getItemCount(); i++) {
                Uri uri = clip.getItemAt(i).getUri();
                if (uri != null) picked.add(uri);
            }
        } else if (data.getData() != null) {
            picked.add(data.getData());
        }
        callback.onReceiveValue(picked.isEmpty() ? null : picked.toArray(new Uri[0]));
    }

    private final class Client extends WebViewClient {
        @Override public void onPageFinished(WebView view, String url) {
            if (failed) return;
            if (url != null && pageAllowed(url)) onLoaded.run();
        }

        @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request != null && request.isForMainFrame()) {
                fail("No connection. Check your network and try again.");
            }
        }

        @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri uri = request == null ? null : request.getUrl();
            if (uri == null) return true;
            if (originAllowed(uri)) return false;
            String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase();
            if (scheme.equals("https") || scheme.equals("http") || scheme.equals("mailto") || scheme.equals("tel")) {
                Activity activity = activity();
                if (activity != null) {
                    try {
                        activity.startActivity(new Intent(Intent.ACTION_VIEW, uri));
                    } catch (ActivityNotFoundException | SecurityException ignored) {
                    }
                }
            }
            return true;
        }
    }

    private final class Chrome extends WebChromeClient {
        @Override public void onPermissionRequest(PermissionRequest request) {
            Uri origin = request == null ? null : request.getOrigin();
            if (!originAllowed(origin)) {
                if (request != null) request.deny();
                return;
            }
            String[] resources = request.getResources();
            boolean audio = false, video = false;
            for (String resource : resources) {
                if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource)) audio = true;
                if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource)) video = true;
            }
            if (!audio && !video) {
                request.deny();
                return;
            }
            Activity activity = activity();
            if (activity == null) {
                request.deny();
                return;
            }
            ArrayList<String> missing = new ArrayList<>();
            if (audio && activity.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                missing.add(Manifest.permission.RECORD_AUDIO);
            }
            if (video && activity.checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                missing.add(Manifest.permission.CAMERA);
            }
            if (pendingPermission != null) {
                pendingPermission.deny();
                pendingPermission = null;
            }
            if (!missing.isEmpty()) {
                pendingPermission = request;
                pendingAudio = audio;
                pendingVideo = video;
                try {
                    activity.requestPermissions(missing.toArray(new String[0]), REQUEST_MEDIA);
                } catch (RuntimeException error) {
                    pendingPermission = null;
                    request.deny();
                }
                return;
            }
            request.grant(resources);
        }

        @Override public void onPermissionRequestCanceled(PermissionRequest request) {
            if (pendingPermission == request) {
                pendingPermission = null;
                pendingAudio = false;
                pendingVideo = false;
            }
        }

        @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (pendingFiles != null) {
                pendingFiles.onReceiveValue(null);
                pendingFiles = null;
            }
            pendingFiles = callback;
            Activity activity = activity();
            if (activity == null) {
                pendingFiles = null;
                callback.onReceiveValue(null);
                return true;
            }
            try {
                Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
                if (params != null && params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) {
                    intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                }
                activity.startActivityForResult(Intent.createChooser(intent, "Choose a file"), REQUEST_FILES);
            } catch (RuntimeException error) {
                pendingFiles = null;
                callback.onReceiveValue(null);
            }
            return true;
        }

        @Override public boolean onConsoleMessage(android.webkit.ConsoleMessage message) {
            return true;
        }

        @Override public boolean onCreateWindow(WebView view, boolean dialog, boolean userGesture, android.os.Message resultMsg) {
            return false;
        }
    }
}
