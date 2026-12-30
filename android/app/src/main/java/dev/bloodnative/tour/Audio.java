package dev.bloodnative.tour;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.pm.PackageManager;
import android.media.MediaPlayer;
import android.media.MediaRecorder;
import android.os.Build;
import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import org.json.JSONArray;

final class Audio implements AutoCloseable {
    private static final int REQUEST = 403;
    private static final String MIC = Manifest.permission.RECORD_AUDIO;
    private final Activity activity;
    private final Engine engine;
    private final Hardware hardware;
    private final File clip, draft;
    private boolean foreground, closed, recording, playing, asking;
    private int permissionToken;

    static class Hardware {
        private MediaRecorder recorder;
        private MediaPlayer player;

        boolean granted(Activity activity) {
            return activity.checkSelfPermission(MIC) == PackageManager.PERMISSION_GRANTED;
        }

        void record(Activity activity, File output, Runnable failed) throws IOException {
            recorder = Build.VERSION.SDK_INT >= 31 ? new MediaRecorder(activity) : new MediaRecorder();
            recorder.setOnErrorListener((source, what, extra) -> {
                if (source == recorder) failed.run();
            });
            recorder.setAudioSource(MediaRecorder.AudioSource.MIC);
            recorder.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4);
            recorder.setAudioEncoder(MediaRecorder.AudioEncoder.AAC);
            recorder.setOutputFile(output);
            recorder.prepare();
            recorder.start();
        }

        void finish() {
            recorder.stop();
        }

        void play(File input, Runnable done) throws IOException {
            player = new MediaPlayer();
            player.setOnCompletionListener(source -> {
                if (source == player) done.run();
            });
            player.setOnErrorListener((source, what, extra) -> {
                if (source == player) done.run();
                return true;
            });
            player.setDataSource(input.getAbsolutePath());
            player.prepare();
            player.start();
        }

        void release() {
            if (recorder != null) recorder.release();
            if (player != null) player.release();
            recorder = null;
            player = null;
        }
    }

    Audio(Activity activity, Engine engine) {
        this(activity, engine, new Hardware());
    }

    Audio(Activity activity, Engine engine, Hardware hardware) {
        this.activity = activity;
        this.engine = engine;
        this.hardware = hardware;
        clip = new File(activity.getCacheDir(), "blood-native-clip.m4a");
        draft = new File(activity.getCacheDir(), "blood-native-draft.m4a");
        draft.delete();
    }

    private void reply(int token, int status, String value) {
        engine.reply(token, status == 200, status, value);
    }

    private void permission(int token, boolean request) {
        boolean granted = hardware.granted(activity);
        boolean ask = !granted && (!activity.getSharedPreferences("audio", Context.MODE_PRIVATE)
            .getBoolean("asked", false) || activity.shouldShowRequestPermissionRationale(MIC));
        if (request && ask) {
            if (!foreground || asking) {
                reply(token, 409, "Cannot request microphone access now");
                return;
            }
            asking = true;
            permissionToken = token;
            try {
                activity.requestPermissions(new String[]{MIC}, REQUEST);
            } catch (RuntimeException error) {
                asking = false;
                permissionToken = 0;
                reply(token, 503, "Microphone permission unavailable");
            }
        } else {
            reply(token, 200, "{\"granted\":" + granted + ",\"canAskAgain\":" + ask + "}");
        }
    }

    void permissionResult(int code, int[] results) {
        if (closed || !asking || code != REQUEST) return;
        int token = permissionToken;
        permissionToken = 0;
        asking = false;
        if (results.length > 0) activity.getSharedPreferences("audio", Context.MODE_PRIVATE)
            .edit().putBoolean("asked", true).apply();
        if (token != 0) permission(token, false);
    }

    void cancel(int token) {
        if (token == permissionToken) permissionToken = 0;
    }

    void foreground(boolean active) {
        foreground = active;
        if (!active) stop();
    }

    private void stop() {
        hardware.release();
        recording = playing = false;
        draft.delete();
    }

    @Override public void close() {
        closed = true;
        stop();
    }

    boolean call(int token, String module, String method, JSONArray args) {
        if (closed || !"audio".equals(module)) return false;
        if (args.length() != 0) {
            reply(token, 400, "Expected no arguments");
            return true;
        }
        try {
            switch (method) {
                case "permission": case "requestPermission":
                    permission(token, method.equals("requestPermission"));
                    return true;
                case "status":
                    reply(token, 200, "{\"recording\":" + recording + ",\"playing\":" + playing +
                        ",\"hasClip\":" + clip.isFile() + "}");
                    return true;
                case "record": case "play":
                    if (!foreground || recording || playing) {
                        reply(token, 409, "Audio unavailable while busy or in background");
                        return true;
                    }
                    if ("record".equals(method)) {
                        if (!hardware.granted(activity)) {
                            reply(token, 403, "Microphone permission required");
                            return true;
                        }
                        hardware.record(activity, draft, this::stop);
                        recording = true;
                    } else {
                        if (!clip.isFile()) {
                            reply(token, 404, "No recording");
                            return true;
                        }
                        hardware.play(clip, this::stop);
                        playing = true;
                    }
                    break;
                case "finish":
                    if (!recording) {
                        reply(token, 409, "No recording in progress");
                        return true;
                    }
                    hardware.finish();
                    hardware.release();
                    recording = false;
                    if (draft.length() == 0) throw new IOException();
                    Files.move(draft.toPath(), clip.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
                    break;
                case "stop": stop(); break;
                case "clear":
                    stop();
                    Files.deleteIfExists(clip.toPath());
                    break;
                default: return false;
            }
            reply(token, 200, "");
        } catch (SecurityException denied) {
            stop();
            reply(token, 403, "Audio access denied");
        } catch (IOException | RuntimeException unavailable) {
            stop();
            reply(token, 503, "Audio unavailable");
        }
        return true;
    }
}
