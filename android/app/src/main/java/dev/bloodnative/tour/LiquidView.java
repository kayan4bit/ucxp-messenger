package dev.bloodnative.tour;

import android.content.Context;
import android.graphics.*;
import android.view.*;

final class LiquidView extends View {
    private static native boolean wave(float[] field, float x, float pull);
    private final float[] field = new float[240];
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Path path = new Path();
    private float x = -1, pull;
    private long last;
    private boolean moving = true;

    LiquidView(Context context) {
        super(context);
        setContentDescription("Touch and drag the surface");
        if (android.animation.ValueAnimator.areAnimatorsEnabled()) {
            for (int i=0;i<120;i++) field[i] = (float)(120*Math.cos(Math.PI*i/119));
        }
    }

    protected void onSizeChanged(int w,int h,int oldW,int oldH) {
        if (h>0) paint.setShader(new LinearGradient(0,h*.4f,0,h, new int[]{0xffff2940,0xff920014,0xff140005},null,Shader.TileMode.CLAMP));
    }

    private boolean active;

    private void updateFrames(boolean visible) {
        active = visible;
        if (!active) x = -1;
        else if (moving) postInvalidateOnAnimation();
    }

    @Override public void onVisibilityAggregated(boolean visible) {
        super.onVisibilityAggregated(visible);
        updateFrames(visible && hasWindowFocus());
    }

    @Override public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        updateFrames(focused && isShown() && getWindowVisibility() == VISIBLE);
    }

    protected void onDraw(Canvas canvas) {
        int w=getWidth(), h=getHeight();
        long now = getDrawingTime();
        if (active && moving && (last==0 || now-last>=15)) {
            moving = wave(field,x,pull);
            last=now;
        }
        path.rewind();
        path.moveTo(0,h);
        for (int i=0;i<120;i++) path.lineTo(w*i/119f,h*.5f+field[i]);
        path.lineTo(w,h);
        canvas.drawPath(path,paint);
        if (active && moving) postInvalidateOnAnimation();
    }

    public boolean onTouchEvent(MotionEvent e) {
        x = e.getX()*119/Math.max(1,getWidth());
        pull = e.getY()-getHeight()*.5f;
        switch(e.getActionMasked()) {
            case MotionEvent.ACTION_DOWN: field[120+Math.max(0,Math.min(119,(int)x))]+=200; break;
            case MotionEvent.ACTION_UP:
            case MotionEvent.ACTION_CANCEL: x=-1; break;
        }
        moving = true;
        postInvalidateOnAnimation();
        return true;
    }
}
