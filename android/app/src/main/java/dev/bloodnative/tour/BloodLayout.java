package dev.bloodnative.tour;

import android.view.View;
import static android.view.View.MeasureSpec.*;

final class BloodLayout {
    static native long create();
    static native void free(long root);
    static native void add(long parent,long child);
    static native void style(long node,String key,String value);
    static native boolean layout(long root,float width,float height,java.nio.ByteBuffer cache);
    static native boolean solvePixels(long root,float width,float height,java.nio.ByteBuffer cache,int[] out,int count,float density);
    static native boolean frames(long root,float[] out,int count);
    static native void measure(long node,View view);

    private static int spec(float value,int mode,float density) {
        return makeMeasureSpec(Math.max(0,Math.round(value*density)),
            mode == 1 ? EXACTLY : mode == 2 ? AT_MOST : UNSPECIFIED);
    }

    private static float[] size(View view,float w,int wm,float h,int hm) {
        float d = view.getResources().getDisplayMetrics().density;
        int left=view.getPaddingLeft(), top=view.getPaddingTop();
        int right=view.getPaddingRight(), bottom=view.getPaddingBottom();
        boolean clear = !(view instanceof android.widget.Switch) && (left|top|right|bottom)!=0;
        if (clear) view.setPadding(0,0,0,0);
        try {
            view.measure(spec(w,wm,d),spec(h,hm,d));
            return new float[]{view.getMeasuredWidth()/d,view.getMeasuredHeight()/d};
        } finally {
            if (clear) view.setPadding(left,top,right,bottom);
        }
    }
}
