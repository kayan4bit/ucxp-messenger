package dev.bloodnative.tour;

import android.os.Debug;
import android.util.Log;
import android.view.Choreographer;
import java.util.Locale;

final class RenderSample implements Choreographer.FrameCallback {
    private final Choreographer clock = Choreographer.getInstance();
    private long start, cost;
    private int commits, previous, frames;

    void measure(Runnable render) {
        long before = System.nanoTime();
        render.run();
        cost += System.nanoTime() - before;
        if (commits++ == 0) {
            start = before;
            clock.postFrameCallback(this);
        }
    }

    void stop() {
        clock.removeFrameCallback(this);
        commits = previous = frames = 0;
        cost = 0;
    }

    @Override public void doFrame(long timestamp) {
        if (commits == 0) return;
        if (commits != previous) frames++;
        previous = commits;
        double elapsed = (System.nanoTime() - start) / 1e9;
        if (elapsed < 1) {
            clock.postFrameCallback(this);
            return;
        }
        Log.d("Plasma", String.format(Locale.ROOT,
            "commits=%d updatedFPS=%.1f meanRenderMs=%.3f pssKiB=%d",
            commits, frames / elapsed, cost / 1e6 / commits, Debug.getPss()));
        stop();
    }
}
