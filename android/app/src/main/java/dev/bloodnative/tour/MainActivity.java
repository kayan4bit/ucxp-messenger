package dev.bloodnative.tour;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.*;
import android.provider.Settings;
import android.view.*;
import android.widget.FrameLayout;
import java.util.HashMap;
import java.util.Map;
import org.json.*;

public final class MainActivity extends Activity {
    private Engine engine;
    private java.util.Set<String> disabled = java.util.Collections.emptySet();

    private void configureModules() {
        try {
            Bundle metadata = getPackageManager().getApplicationInfo(getPackageName(), PackageManager.GET_META_DATA).metaData;
            if (metadata == null || !metadata.containsKey("plasma.modules")) return;
            shortcuts = java.util.Arrays.asList(metadata.getString("plasma.shortcuts","").split(","));
            disabled = new java.util.HashSet<>(java.util.Arrays.asList("audio","biometrics","ExpoCamera","location","notifications","sensors"));
            disabled.removeAll(java.util.Arrays.asList(metadata.getString("plasma.modules","").split(",")));
        } catch (PackageManager.NameNotFoundException error) {
            throw new IllegalStateException(error);
        }
    }
    private RenderSample profile;
    private Renderer renderer;
    private Services services;
    private Database database;
    private DeviceServices devices;
    private Pickers pickers;
    private Audio audio;
    private ImageOps imageOps;
    private Compose compose;
    private Biometrics biometrics;
    private FrameLayout root;
    private int state, links, heart;
    private final CameraView.Permission camera = new CameraView.Permission();
    private boolean stopped;
    private AlertDialog failure;
    private final Map<Integer, AlertDialog> alerts = new HashMap<>();
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable beat = new Runnable() {
        int count;
        public void run() {
            if (heart == 0) { count = 0; return; }
            engine.reply(heart,true,200,Integer.toString(++count),true);
            handler.postDelayed(this,800);
        }
    };

    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        if (Build.VERSION.SDK_INT >= 30) getWindow().setDecorFitsSystemWindows(false);
        else getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE |
            View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        configureModules();
        engine = new Engine(() -> handler.post(this::showFailure));
        engine.setFramesActive(false);
        root = new FrameLayout(this) {
            @Override public void onVisibilityAggregated(boolean visible) {
                super.onVisibilityAggregated(visible);
                engine.setFramesActive(visible && hasWindowFocus());
            }
            @Override public void onWindowFocusChanged(boolean focused) {
                super.onWindowFocusChanged(focused);
                if (!focused && profile != null) profile.stop();
                engine.setFramesActive(focused && isShown() && getWindowVisibility() == VISIBLE);
            }
        };
        root.setBackgroundColor(0xff000000);
        services = new Services(this,engine);
        database = new Database(this,engine);
        devices = new DeviceServices(this,engine);
        pickers = new Pickers(this,engine);
        audio = new Audio(this,engine);
        imageOps = new ImageOps(this,engine);
        compose = new Compose(this,engine);
        biometrics = new Biometrics(this,engine);
        renderer = new Renderer(root,engine);
        if (android.util.Log.isLoggable("Plasma", android.util.Log.DEBUG)) profile = new RenderSample();
        Runnable render = renderer::render;
        engine.onChange = () -> {
            if (profile != null && root.hasWindowFocus()) profile.measure(render);
            else render.run();
        };
        engine.onCall = (token,name,method,args) -> {
            // Register immediately. Queue all deliveries in order behind the launch URL.
            if ("linking".equals(name) && "url".equals(method)) links = token;
            handler.post(() -> call(token,name,method,args));
        };
        engine.onCancel = token -> {
            AlertDialog alert = alerts.remove(token);
            if (alert != null) alert.dismiss();
            services.cancel(token);
            devices.cancel(token);
            pickers.cancel(token);
            audio.cancel(token);
            imageOps.cancel(token);
            biometrics.cancel(token);
            if (token == state) state = 0;
            if (token == links) links = 0;
            camera.cancel(token);
            if (token == heart) {
                heart = 0;
                handler.removeCallbacks(beat);
            }
        };
        root.addOnLayoutChangeListener((v,l,t,r,b,pl,pt,pr,pb) -> engine.update(v));
        root.setOnApplyWindowInsetsListener((v,insets) -> {
            handler.post(() -> engine.update(root));
            return insets;
        });
        setContentView(root);
    }

    @Override public void onConfigurationChanged(android.content.res.Configuration configuration) {
        super.onConfigurationChanged(configuration);
        engine.update(root);
    }

    public void onBackPressed() {
        if (!engine.back()) super.onBackPressed();
    }

    protected void onStart() {
        super.onStart();
        if (stopped && state != 0) engine.reply(state,true,200,"active",true);
        stopped = false;
        renderer.foreground(true);
        audio.foreground(true);
        biometrics.foreground(true);
    }

    protected void onStop() {
        stopped = true;
        renderer.foreground(false);
        audio.foreground(false);
        biometrics.foreground(false);
        if (state != 0) engine.reply(state,true,200,"background",true);
        super.onStop();
    }

    private void showFailure() {
        if (isFinishing() || isDestroyed() || failure != null) return;
        audio.foreground(false);
        renderer.stopMedia();
        if (Engine.requiresRelaunch()) {
            failure = new AlertDialog.Builder(this)
                .setTitle("The app stopped responding")
                .setMessage("Force stop this app in Settings and reopen it. Unsaved changes may be lost.")
                .setCancelable(false)
                .setPositiveButton("Settings", (dialog, which) -> {
                    Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName()));
                    try { startActivity(intent); }
                    catch (ActivityNotFoundException ignored) {}
                    finishAndRemoveTask();
                })
                .setNegativeButton("Close", (dialog, which) -> finishAndRemoveTask())
                .show();
            return;
        }
        failure = new AlertDialog.Builder(this)
            .setTitle("The app stopped responding")
            .setMessage("Restart to continue. Unsaved changes may be lost.")
            .setCancelable(false)
            .setPositiveButton("Restart", (dialog, which) -> {
                getIntent().setData(null);
                recreate();
            })
            .setNegativeButton("Close", (dialog, which) -> finish())
            .show();
    }

    protected void onDestroy() {
        if (failure != null) failure.dismiss();
        if (profile != null) profile.stop();
        handler.removeCallbacksAndMessages(null);
        services.close();
        database.close();
        devices.close();
        pickers.close();
        renderer.stopMedia();
        audio.close();
        imageOps.close();
        biometrics.close();
        engine.close();
        super.onDestroy();
    }

    private java.util.List<String> shortcuts = java.util.Collections.emptyList();

    @Override public boolean onKeyShortcut(int code, android.view.KeyEvent event) {
        int token = links;
        if (token != 0 && event.hasModifiers(android.view.KeyEvent.META_CTRL_ON) &&
                code >= android.view.KeyEvent.KEYCODE_A && code <= android.view.KeyEvent.KEYCODE_Z) {
            String key = Character.toString((char) ('a' + code - android.view.KeyEvent.KEYCODE_A));
            if (shortcuts.contains(key)) {
                handler.post(() -> {
                    if (links == token) engine.reply(token, true, 200, "plasma-key://" + key, true);
                });
                return true;
            }
        }
        return super.onKeyShortcut(code, event);
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        Uri url = intent.getData();
        if (url == null || !linkScheme().equals(url.getScheme())) return;
        int token = links;
        if (token != 0) handler.post(() -> {
            if (links == token) engine.reply(token, true, 200, url.toString(), true);
        });
    }

    protected void onActivityResult(int request,int result,Intent data) {
        super.onActivityResult(request,result,data);
        pickers.onActivityResult(request,result,data);
    }

    private String linkScheme() {
        String name = getPackageName();
        if (name.startsWith("dev.bloodnative.local.app")) return "plasmalocal-" + name.substring("dev.bloodnative.local.app".length());
        if (name.startsWith("dev.bloodnative.recorder.debug")) return "plasmarecorder" + name.substring("dev.bloodnative.recorder.debug".length());
        return name.startsWith("dev.bloodnative.plasma.") ? "plasma" + name.substring(name.lastIndexOf('.') + 1) : "bloodtour";
    }

    private void permission(int token) {
        boolean granted = checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
        boolean ask = CameraView.Permission.canAsk(granted,
            getSharedPreferences("camera", MODE_PRIVATE).getBoolean("asked", false),
            shouldShowRequestPermissionRationale(Manifest.permission.CAMERA));
        engine.reply(token,true,200,"{\"granted\":"+granted+",\"canAskAgain\":"+ask+"}");
    }

    public void onRequestPermissionsResult(int request,String[] names,int[] results) {
        super.onRequestPermissionsResult(request,names,results);
        devices.onRequestPermissionsResult(request,names,results);
        audio.permissionResult(request,results);
        if (request == 21 && camera.pending) {
            int token = camera.complete();
            if (results.length > 0) getSharedPreferences("camera", MODE_PRIVATE).edit().putBoolean("asked", true).apply();
            if (token != 0) permission(token);
        }
    }

    private void call(int token,String name,String method,JSONArray args) {
        if (!engine.active(token)) return;
        boolean cancelsReminder = "notifications".equals(name) && ("cancel".equals(method) || "cancelAll".equals(method));
        if (disabled.contains(name) && !cancelsReminder) {
            engine.reply(token,false,403,"Module disabled in plasma.json");
            return;
        }
        String text = args.optString(0,"");
        try {
            switch(name+"."+method) {
                case "fonts.load": engine.reply(token,true,200,"false"); return;
                case "liquid.load": engine.reply(token,true,200,"{}"); return;
                case "intro.load":
                    String asset = "drip".equals(text) ? "drip" : "intro";
                    if (getResources().getIdentifier(asset, "raw", getPackageName()) == 0) {
                        engine.reply(token,false,404,"");
                        return;
                    }
                    engine.reply(token,true,200,"[{\"uri\":\"android.resource://"+getPackageName()+"/raw/"+asset+"\"},false]");
                    return;
                case "linking.url":
                    if (links != token) return;
                    Uri url = getIntent().getData();
                    getIntent().setData(null);
                    if (url != null && linkScheme().equals(url.getScheme()) && args.optBoolean(0))
                        engine.reply(token,true,200,url.toString(),true);
                    return;
                case "app.state": state = token; return;
                case "heart.beat":
                    heart = token;
                    handler.removeCallbacks(beat);
                    handler.postDelayed(beat,800);
                    return;
                case "ExpoCamera.requestCameraPermissionsAsync":
                    if (!getPackageManager().hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) {
                        engine.reply(token,false,503,"No camera"); return;
                    }
                    if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                        if (!camera.begin(token)) {
                            engine.reply(token,false,409,"Camera permission in progress");
                            return;
                        }
                        try {
                            requestPermissions(new String[]{Manifest.permission.CAMERA},21);
                        } catch (RuntimeException error) {
                            camera.complete();
                            engine.reply(token,false,503,"Camera permission unavailable");
                        }
                        return;
                    }
                case "ExpoCamera.getCameraPermissionsAsync": permission(token); return;
                case "cameraSettings.open":
                    startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,Uri.parse("package:"+getPackageName())));
                    break;
                case "linking.openURL":
                    startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(text)));
                    break;
                case "haptics.play":
                    int effect = HapticFeedbackConstants.KEYBOARD_TAP;
                    if ("heavy".equals(text)) effect = HapticFeedbackConstants.LONG_PRESS;
                    if ("select".equals(text) || "light".equals(text)) effect = HapticFeedbackConstants.CLOCK_TICK;
                    if (Build.VERSION.SDK_INT >= 30) {
                        if ("success".equals(text)) effect = HapticFeedbackConstants.CONFIRM;
                        if ("error".equals(text) || "warning".equals(text)) effect = HapticFeedbackConstants.REJECT;
                    }
                    root.performHapticFeedback(effect);
                    break;
                case "share.text":
                    startActivity(Intent.createChooser(new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT,text),null));
                    break;
                case "alert.ask":
                    JSONArray choices = args.optJSONArray(2);
                    AlertDialog.Builder builder = new AlertDialog.Builder(this).setTitle(text).setMessage(args.optString(1));
                    int[] buttons = {DialogInterface.BUTTON_POSITIVE,DialogInterface.BUTTON_NEGATIVE,DialogInterface.BUTTON_NEUTRAL};
                    AlertDialog dialog = builder.create();
                    for (int i=0;i<Math.min(3,choices.length());i++) {
                        final int index = i;
                        String label = choices.optJSONArray(i).optString(0);
                        dialog.setButton(buttons[i],label,(d,which)->engine.reply(token,true,index,label));
                    }
                    dialog.setOnCancelListener(d->engine.reply(token,false,0,""));
                    dialog.setOnDismissListener(d -> alerts.remove(token));
                    dialog.show();
                    alerts.put(token, dialog);
                    return;
                case "blood-native:screen-reader.announce": root.announceForAccessibility(text); break;
                default:
                    if (compose.call(token,name,method,args)) return;
                    if (imageOps.call(token,name,method,args)) return;
                    if (audio.call(token,name,method,args)) return;
                    if (biometrics.call(token,name,method,args)) return;
                    if (devices.call(token,name,method,args) || pickers.call(token,name,method,args)) return;
                    if (database.call(token,name,method,args)) return;
                    if (!services.call(token,name,method,args)) engine.reply(token,false,404,"");
                    return;
            }
            engine.reply(token,true,200,"");
        } catch (ActivityNotFoundException | SecurityException e) {
            engine.reply(token,false,500,e.toString());
        }
    }
}
