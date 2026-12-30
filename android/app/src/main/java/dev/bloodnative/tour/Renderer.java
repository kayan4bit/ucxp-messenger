package dev.bloodnative.tour;

import android.content.Context;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.media.MediaPlayer;
import android.net.Uri;
import android.text.*;
import android.util.TypedValue;
import android.view.*;
import android.view.inputmethod.*;
import android.widget.*;
import java.util.*;
import org.json.*;
import dev.bloodnative.tour.Engine.Node;

final class Renderer {
    private final FrameLayout root;
    private final Engine engine;
    private final float density;
    private final Typeface anton;
    private final Map<Integer,View> views = new HashMap<>();
    private final Map<Integer,Node> live = new HashMap<>();
    private final Set<Integer> mounted = new HashSet<>();
    private final ArrayList<Node> layoutListeners = new ArrayList<>();
    private final ArrayList<View> orderedViews = new ArrayList<>();
    private final java.nio.ByteBuffer layoutCache = java.nio.ByteBuffer.allocateDirect(192*1024);
    private FrameLayout.LayoutParams[] params = new FrameLayout.LayoutParams[32];
    private View[] targets = new View[16];
    private int[] ends = new int[16];
    private int groups;
    private boolean needsDetails;
    private int[] pixels = new int[0];
    private float[] geometry = new float[0];
    private final Map<Integer,RectF> frames = new HashMap<>();
    private int provenance;
    private boolean rendering;

    Renderer(FrameLayout root, Engine engine) {
        this.root = root;
        this.engine = engine;
        density = root.getResources().getDisplayMetrics().density;
        Typeface title;
        try { title = Typeface.createFromAsset(root.getContext().getAssets(), "Anton.ttf"); }
        catch (RuntimeException missing) { title = Typeface.DEFAULT_BOLD; }
        anton = title;
        engine.onMeasure = id -> {
            View view = views.get(id);
            if (view == null) return null;
            int[] at = new int[2], origin = new int[2];
            view.getLocationInWindow(at);
            root.getLocationInWindow(origin);
            float x = (at[0]-origin[0])/density, y = (at[1]-origin[1])/density;
            return new RectF(x, y, x + view.getWidth()/density, y + view.getHeight()/density);
        };
        engine.onCommand = this::command;
    }

    private boolean foreground = true;

    void foreground(boolean active) {
        foreground = active;
        for (View view : views.values()) if (view instanceof Film) ((Film)view).updatePlayback();
    }

    void stopMedia() {
        for (View view : views.values()) {
            if (view instanceof CameraView) ((CameraView) view).close();
            if (view instanceof Film) {
                Film film = (Film) view;
                film.setSurfaceTextureListener(null);
                film.release();
            }
        }
    }

    boolean back() { return engine.back(); }
    private int px(float dp) { return Math.round(dp * density); }
    private static int num(Node n, String k, int fallback) {
        Object val = n.props.get(k);
        return val instanceof Number ? ((Number)val).intValue() : fallback;
    }

    private static String str(Node n, String k) {
        Object val = n.props.get(k);
        return val instanceof String ? (String) val : "";
    }

    private static float dp(Node n, String k, float fallback) {
        Object val = n.props.get(k);
        return val instanceof Number ? ((Number)val).floatValue() : fallback;
    }

    private static Map<String,Object> data(Object... values) {
        Map<String,Object> map = new HashMap<>();
        for (int i=0; i<values.length; i+=2) map.put((String)values[i], values[i+1]);
        return map;
    }

    private void send(Node node, String name, Object... args) {
        if (live.get(node.id) == node && !rendering) engine.step(name, node.id, data(args));
    }

    private boolean touch(Node node, MotionEvent ev) {
        String event;
        switch (ev.getActionMasked()) {
            case MotionEvent.ACTION_DOWN: event = "topTouchStart"; break;
            case MotionEvent.ACTION_MOVE: event = "topTouchMove"; break;
            case MotionEvent.ACTION_UP: event = "topTouchEnd"; break;
            case MotionEvent.ACTION_CANCEL: event = "topTouchCancel"; break;
            default: return true;
        }
        int[] at = new int[2];
        root.getLocationOnScreen(at);
        List<?> touches = Collections.singletonList(data("identifier",1,"pageX",(ev.getRawX()-at[0])/density,"pageY",(ev.getRawY()-at[1])/density));
        send(node,event,"changedTouches",touches,"touches", ev.getActionMasked() <= 2 && ev.getActionMasked() != MotionEvent.ACTION_UP ? touches : Collections.emptyList());
        return true;
    }

    private void command(int id, String name, JSONArray args) {
        View v = views.get(id);
        if (v == null) return;
        InputMethodManager ime = root.getContext().getSystemService(InputMethodManager.class);
        switch (name) {
            case "focus": v.requestFocus(); ime.showSoftInput(v,0); break;
            case "blur": v.clearFocus(); ime.hideSoftInputFromWindow(v.getWindowToken(),0); break;
            case "setTextAndSelection":
                if (v instanceof Field) ((Field)v).set(args.optString(1,""),args.optInt(2,-1),args.optInt(3,-1));
                break;
            case "setValue": case "setNativeValue":
                if (v instanceof Switch) ((Switch)v).setChecked(args.optBoolean(0));
                break;
            case "scrollTo": case "scrollToEnd":
                int x = px((float)args.optDouble(0,0)), y = px((float)args.optDouble(1,0));
                boolean end = name.equals("scrollToEnd"), animate = args.optBoolean(end ? 0 : 2);
                if (v instanceof ScrollView) {
                    if (end) y = ((ScrollView)v).getChildAt(0).getHeight();
                    if (animate) ((ScrollView)v).smoothScrollTo(x,y); else v.scrollTo(x,y);
                } else if (v instanceof HorizontalScrollView) {
                    if (end) x = ((HorizontalScrollView)v).getChildAt(0).getWidth();
                    if (animate) ((HorizontalScrollView)v).smoothScrollTo(x,y); else v.scrollTo(x,y);
                }
                break;
            default: if (v instanceof Film) ((Film)v).command(name,args);
        }
    }

    private final class Field extends EditText {
        int edits;
        final int plainInput;
        boolean internal;
        Field(Node n) {
            super(root.getContext());
            setSingleLine(true);
            plainInput = getInputType();
            setImeOptions(EditorInfo.IME_ACTION_DONE);
            set(n.props.get("text") instanceof String ? str(n,"text") : "",-1,-1);
            setOnFocusChangeListener((v,f) -> send(n,f ? "topFocus" : "topBlur"));
            setOnEditorActionListener((v,a,e) -> { send(n,"topSubmitEditing"); return false; });
            addTextChangedListener(new TextWatcher(){
                public void beforeTextChanged(CharSequence s,int start,int count,int after) {}
                public void onTextChanged(CharSequence s,int start,int before,int count) {}
                public void afterTextChanged(Editable s) {
                    if (!internal) send(n,"topChange","eventCount",++edits,"text",s.toString());
                }
            });
        }
        void set(String text,int start,int end) {
            internal = true;
            if (!text.contentEquals(getText())) setText(text);
            if (start >= 0 && end >= 0) setSelection(Math.min(start,length()),Math.min(end,length()));
            internal = false;
        }
    }

    private final class DragStart {
        final Node node;
        final int slop = ViewConfiguration.get(root.getContext()).getScaledTouchSlop();
        float initial;
        boolean dragging;

        DragStart(Node node) { this.node = node; }

        void track(MotionEvent event, float position, boolean intercepted) {
            int action = event.getActionMasked();
            if (action == MotionEvent.ACTION_DOWN) {
                initial = position;
                dragging = false;
            } else if (action == MotionEvent.ACTION_MOVE && !dragging &&
                       (intercepted || Math.abs(position - initial) > slop)) {
                dragging = true;
                send(node,"topScrollBeginDrag");
            }
        }
    }

    // Android measures scroll content with an unbounded spec in the scroll
    // direction. That drops empty space after the last child, including the
    // system bar inset and spacers reserved for offscreen list items.
    private static boolean measureContent(View child) {
        ViewGroup.LayoutParams p = child.getLayoutParams();
        if (p.width < 0 || p.height < 0) return false;
        child.measure(View.MeasureSpec.makeMeasureSpec(p.width,View.MeasureSpec.EXACTLY),
                      View.MeasureSpec.makeMeasureSpec(p.height,View.MeasureSpec.EXACTLY));
        return true;
    }

    private FrameLayout scrollView(Context context,Node n) {
        DragStart drag = new DragStart(n);
        if (n.kind.equals("ScrollView")) return new ScrollView(context) {
            @Override protected void measureChildWithMargins(View child,int w,int usedW,int h,int usedH) {
                if (!measureContent(child)) super.measureChildWithMargins(child,w,usedW,h,usedH);
            }
            @Override public boolean onInterceptTouchEvent(MotionEvent e) {
                boolean handled = super.onInterceptTouchEvent(e);
                if (handled || e.getActionMasked() == MotionEvent.ACTION_DOWN) drag.track(e,e.getY(),true);
                return handled;
            }
            @Override public boolean onTouchEvent(MotionEvent e) {
                drag.track(e,e.getY(),false);
                return super.onTouchEvent(e);
            }
        };
        return new HorizontalScrollView(context) {
            @Override protected void measureChildWithMargins(View child,int w,int usedW,int h,int usedH) {
                if (!measureContent(child)) super.measureChildWithMargins(child,w,usedW,h,usedH);
            }
            @Override public boolean onInterceptTouchEvent(MotionEvent e) {
                boolean handled = super.onInterceptTouchEvent(e);
                if (handled || e.getActionMasked() == MotionEvent.ACTION_DOWN) drag.track(e,e.getX(),true);
                return handled;
            }
            @Override public boolean onTouchEvent(MotionEvent e) {
                drag.track(e,e.getX(),false);
                return super.onTouchEvent(e);
            }
        };
    }

    private View create(Node n) {
        Context context = root.getContext();
        View view;
        switch(n.kind) {
            case "RNSVGSvgViewAndroid": view = new Vector(context,n); break;
            case "Paragraph": view = new TextView(context); break;
            case "AndroidTextInput": return new Field(n);
            case "AndroidSwitch":
                Switch control = new Switch(context);
                control.setOnCheckedChangeListener((v,on) -> send(n,"topChange","value",on));
                return control;
            case "AndroidProgressBar": return new ProgressBar(context);
            case "ExpoVideo": return new Film(n);
            case "ExpoCamera": return new CameraView(context);
            case "RNCWebView": return new LiquidView(context);
            case "ScrollView": case "AndroidHorizontalScrollView":
                FrameLayout scroll = scrollView(context,n);
                scroll.setOnScrollChangeListener((v,x,y,oldX,oldY) -> {
                    View content = scroll.getChildAt(0);
                    if (content == null) return;
                    send(n,"topScroll","contentOffset",data("x",x/density,"y",y/density),
                         "layoutMeasurement",data("width",v.getWidth()/density,"height",v.getHeight()/density),
                         "contentSize",data("width",content.getWidth()/density,"height",content.getHeight()/density));
                });
                return scroll;
            default: view = new FrameLayout(context);
        }
        view.setOnTouchListener((v,e) -> touch(n,e));
        return view;
    }

    private static String contents(Node n) {
        if (n.kind.equals("RawText")) return str(n,"text");
        if (n.children.size()==1) return contents(n.children.get(0));
        StringBuilder text = new StringBuilder();
        for(Node child:n.children) text.append(contents(child));
        return text.toString();
    }

    private void appearance(Node n, View v) {
        v.setAlpha(dp(n,"opacity",1));
        v.setTranslationZ(px(dp(n,"zIndex",0)));
        float[] t = (float[])n.props.get("transform");
        v.setTranslationX(t == null ? 0 : px(t[0]));
        v.setTranslationY(t == null ? 0 : px(t[1]));
        v.setScaleX(t == null ? 1 : t[2]);
        v.setScaleY(t == null ? 1 : t[2]);
        v.setRotation(t == null ? 0 : t[3]);
    }

    private void update(Node n, View v, long box, boolean retained) {
        Map<String,Object> props = n.props;
        for(Map.Entry<String,Object> prop:props.entrySet()) {
            Object val = prop.getValue();
            if (val instanceof Float || val instanceof String) BloodLayout.style(box,prop.getKey(),val.toString());
        }
        if (retained && engine.updates != null && !engine.updates.contains(n)) {
            if (v.getClass() == FrameLayout.class) return;
            if (v.getClass() == TextView.class) {
                TextView label = (TextView)v;
                String value = contents(n);
                if (!value.contentEquals(label.getText())) label.setText(value);
                BloodLayout.measure(box,v);
                return;
            }
        }
        v.setContentDescription((String)props.get("accessibilityLabel"));
        v.setVisibility("none".equals(props.get("display")) ? View.GONE : View.VISIBLE);
        appearance(n,v);
        if (v instanceof TextureView) {
            v.setClipToOutline(false);
        } else if (props.containsKey("backgroundColor") || props.containsKey("borderWidth") || props.containsKey("experimental_backgroundImage")) {
            GradientDrawable bg = new GradientDrawable();
            bg.setColor(num(n,"backgroundColor",Color.TRANSPARENT));
            bg.setStroke(px(dp(n,"borderWidth",0)),num(n,"borderColor",Color.TRANSPARENT));
            if (props.get("experimental_backgroundImage") instanceof Map) {
                Map<?,?> gr = (Map<?,?>)props.get("experimental_backgroundImage");
                bg.setColors(new int[] { (Integer)gr.get("from"), (Integer)gr.get("to") });
                bg.setOrientation(GradientDrawable.Orientation.TL_BR);
            }
            float[] radii = new float[8];
            int i = 0;
            for (String corner : new String[]{"TopLeft","TopRight","BottomRight","BottomLeft"}) {
                float r = px(dp(n,"border"+corner+"Radius",dp(n,"borderRadius",0)));
                radii[i++] = r;
                radii[i++] = r;
            }
            bg.setCornerRadii(radii);
            v.setBackground(bg);
        } else if (!(v instanceof Switch)) v.setBackground(null);
        if (v instanceof Vector) v.invalidate();
        if (v instanceof TextView && !(v instanceof Switch)) {
            TextView text = (TextView)v;
            text.setIncludeFontPadding(false);
            float size = dp(n,"fontSize",14);
            text.setTextSize(TypedValue.COMPLEX_UNIT_DIP,size);
            text.setTextColor(num(n,"color",Color.WHITE));
            String font = str(n,"fontFamily");
            Typeface face = font.contains("Anton") ? anton : font.contains("mono") ? Typeface.MONOSPACE : Typeface.DEFAULT;
            String weight = str(n,"fontWeight");
            if (weight.matches("[1-9]00") && face != anton) face = Typeface.create(face,Integer.parseInt(weight),false);
            if (text instanceof Field) {
                Field field = (Field)text;
                int type = Boolean.TRUE.equals(props.get("secureTextEntry"))
                    ? InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD : field.plainInput;
                if (field.getInputType() != type) field.setInputType(type);
            }
            text.setTypeface(face);
            text.setLetterSpacing(dp(n,"letterSpacing",0)/Math.max(1,size));
            int gravity = "center".equals(props.get("textAlign")) ? Gravity.CENTER_HORIZONTAL :
                          "right".equals(props.get("textAlign")) ? Gravity.END : Gravity.START;
            text.setGravity(gravity | Gravity.CENTER_VERTICAL);
            if (text instanceof Field) {
                Field field = (Field)text;
                field.setHint(str(n,"placeholder"));
                field.setHintTextColor(num(n,"placeholderTextColor",0xff888888));
                field.setEnabled(!Boolean.FALSE.equals(props.get("editable")));
                int limit = num(n,"maxLength",0);
                field.setFilters(limit > 0 ? new InputFilter[]{new InputFilter.LengthFilter(limit)} : new InputFilter[0]);
            } else {
                String label = contents(n);
                if(!label.contentEquals(text.getText())) text.setText(label);
                int lines = num(n,"numberOfLines",0);
                text.setMaxLines(lines == 0 ? Integer.MAX_VALUE : lines);
                int line = px(dp(n,"lineHeight",0));
                text.setLineSpacing(0,1);
                if (line > 0) text.setLineHeight(line);
                text.setMinHeight(line);
            }
            BloodLayout.measure(box,v);
        } else if (v instanceof Switch) {
            Switch toggle = (Switch)v;
            toggle.setChecked(Boolean.TRUE.equals(props.get("on")));
            toggle.setEnabled(!Boolean.FALSE.equals(props.get("enabled")));
            toggle.setTrackTintList(android.content.res.ColorStateList.valueOf(num(n,"trackTintColor",0xff777777)));
            toggle.setThumbTintList(android.content.res.ColorStateList.valueOf(num(n,"thumbTintColor",Color.WHITE)));
            BloodLayout.measure(box,v);
        } else if (v instanceof CameraView) {
            ((CameraView)v).failure = () -> send(n,"topMountError");
            ((CameraView)v).onCode = code -> send(n,"topBarcodeScanned","type","qr","data",code);
            ((CameraView)v).configure(str(n,"facing"),Boolean.TRUE.equals(props.get("barcodeScannerEnabled")));
        } else if (v instanceof Film) {
            ((Film)v).load(str(n,"player"));
        } else if (v instanceof ScrollView || v instanceof HorizontalScrollView) {
            v.setVerticalScrollBarEnabled(!Boolean.FALSE.equals(props.get("showsVerticalScrollIndicator")));
            v.setHorizontalScrollBarEnabled(!Boolean.FALSE.equals(props.get("showsHorizontalScrollIndicator")));
        }
        if (v instanceof FrameLayout && !(v instanceof ScrollView) && !(v instanceof HorizontalScrollView)) {
            ((FrameLayout)v).setClipChildren("hidden".equals(props.get("overflow")));
        }
    }

    private long build(Node n, ViewGroup parent, int index) {
        View view = views.get(n.id);
        boolean retained = live.get(n.id) == n;
        if (!retained) {
            if (view != null) discard(n.id);
            view = create(n);
            views.put(n.id,view);
            live.put(n.id,n);
        }
        if (view.getParent() != parent) {
            if (view.getParent() != null) ((ViewGroup)view.getParent()).removeView(view);
            if (parent instanceof ScrollView || parent instanceof HorizontalScrollView) parent.removeAllViews();
            parent.addView(view,index);
        }
        long box = BloodLayout.create();
        if (box == 0) throw new OutOfMemoryError("Layout node");
        try {
            return populate(n,view,box,retained);
        } catch (RuntimeException | Error failure) {
            BloodLayout.free(box);
            throw failure;
        }
    }

    private long populate(Node n,View view,long box,boolean retained) {
        mounted.add(n.id);
        Node listener = Boolean.TRUE.equals(n.props.get("onLayout")) ? n : null;
        layoutListeners.add(listener);
        needsDetails |= listener != null || view instanceof TextView;
        boolean plainLeaf = view.getClass()==FrameLayout.class && n.children.isEmpty()
                && view.getParent().getClass()==FrameLayout.class;
        if (!needsDetails) group(view,plainLeaf ? (View)view.getParent() : view,orderedViews.size());
        orderedViews.add(view);
        update(n,view,box,retained);
        if (!(view instanceof FrameLayout)) return box;
        FrameLayout container = (FrameLayout)view;
        JSONObject nav = (JSONObject)n.props.get("navStateRequest");
        String selected = nav == null ? "" : nav.optString("selectedScreenKey");
        boolean sheet = "formSheet".equals(str(n,"stackPresentation"));
        Node visibleHeader = null;
        int next = 0;
        boolean reorder = false;
        Node foreground = null;
        if ("RNSScreenStack".equals(n.kind)) {
            for (Node screen : n.children) {
                if ("RNSScreen".equals(screen.kind) && dp(screen,"sheetLargestUndimmedDetent",-1) < 0) foreground = screen;
            }
        }
        for (Node child : n.children) {
            if (child.kind.equals("RNSScreenStackHeaderConfig")) {
                if (sheet || !Boolean.TRUE.equals(child.props.get("hidden"))) visibleHeader = child;
                continue;
            }
            boolean tab = child.kind.equals("RNSTabsScreenAndroid");
            if (tab && !str(child,"screenKey").equals(selected)) continue;
            long sub = build(child,container,next++);
            BloodLayout.add(box,sub);
            View part = views.get(child.id);
            if ("RNSScreen".equals(child.kind)) {
                if (child == foreground) foreground = null;
                part.setImportantForAccessibility(foreground == null ? View.IMPORTANT_FOR_ACCESSIBILITY_AUTO :
                    View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
            }
            if (container.getChildAt(next - 1) != part) reorder = true;
            if (reorder) part.bringToFront();
            if (tab) BloodLayout.style(sub,"bottom",Integer.toString(56 + bottomInset()));
        }
        if (visibleHeader != null) header(container,n,visibleHeader,box,sheet);
        else if (container.getTag() instanceof TextView) {
            container.removeView((TextView)container.getTag());
            container.setTag(null);
        }
        if (n.kind.equals("RNSTabsHostAndroid")) tabs(container,n,selected);
        return box;
    }

    private int topInset() {
        return root.getRootWindowInsets() == null ? 0 : root.getRootWindowInsets().getSystemWindowInsetTop();
    }

    private int bottomInset() {
        return root.getRootWindowInsets() == null ? 0 : Math.round(root.getRootWindowInsets().getSystemWindowInsetBottom()/density);
    }

    private void header(FrameLayout container,Node n,Node header,long box,boolean sheet) {
        int inset = sheet ? 0 : topInset();
        if (sheet) {
            JSONArray stops = (JSONArray)n.props.get("sheetAllowedDetents");
            double size = stops == null ? 1 : stops.optDouble(0,1);
            BloodLayout.style(box,"top",(100*(1-size))+"%");
            container.setBackgroundColor(0xff161619);
        }
        BloodLayout.style(box,"paddingTop",Float.toString(48+inset/density));
        if (container.getTag() == null) {
            TextView button = new TextView(root.getContext());
            button.setText(sheet ? "×" : "‹");
            button.setGravity(Gravity.CENTER);
            button.setTextSize(36);
            button.setTextColor(num(header,"color",0xffe8233f));
            button.setContentDescription(sheet ? "Close" : "Back");
            button.setOnClickListener(v -> back());
            container.addView(button);
            container.setTag(button);
        }
        TextView button = (TextView)container.getTag();
        FrameLayout.LayoutParams p = new FrameLayout.LayoutParams(px(48),px(48));
        p.topMargin = inset;
        button.setLayoutParams(p);
        button.bringToFront();
    }

    private void tabs(FrameLayout container,Node n,String selected) {
        LinearLayout bar = (LinearLayout)container.getTag();
        if (bar == null) {
            bar = new LinearLayout(root.getContext());
            bar.setBackgroundColor(0xff18171a);
            container.addView(bar);
            container.setTag(bar);
        }
        bar.removeAllViews();
        bar.setLayoutParams(new FrameLayout.LayoutParams(-1,px(56+bottomInset()),Gravity.BOTTOM));
        bar.setPadding(0,0,0,px(bottomInset()));
        for (Node child : n.children) {
            String key = str(child,"screenKey");
            TextView item = new TextView(root.getContext());
            item.setText(str(child,"title"));
            item.setGravity(Gravity.CENTER);
            item.setTextColor(key.equals(selected) ? 0xffe8233f : Color.WHITE);
            item.setOnClickListener(v -> send(n,"topTabSelected","selectedScreenKey",key,"provenance",++provenance,"actionOrigin","user"));
            bar.addView(item,new LinearLayout.LayoutParams(0,-1,1));
        }
        bar.bringToFront();
    }

    private boolean solve(long tree) {
        float w = root.getWidth()/density, h = root.getHeight()/density;
        if (needsDetails) return BloodLayout.layout(tree,w,h,layoutCache);
        int count = layoutListeners.size();
        if (pixels.length/4 < count) pixels = new int[Math.max(count*4,pixels.length*2)];
        return BloodLayout.solvePixels(tree,w,h,layoutCache,pixels,count,density);
    }

    private void place(long tree) {
        int count = layoutListeners.size();
        if (!needsDetails) {
            placePixels();
            return;
        }
        if (geometry.length/8 < count) geometry = new float[Math.max(count*8,geometry.length*2)];
        if (!BloodLayout.frames(tree,geometry,count)) throw new IllegalStateException("Layout tree mismatch");
        for (int i=0; i<count; i++) place(layoutListeners.get(i),orderedViews.get(i),geometry,i*8);
    }

    private void group(View view,View target,int index) {
        if (index == params.length) params = Arrays.copyOf(params,index*2);
        params[index] = (FrameLayout.LayoutParams)view.getLayoutParams();
        if (groups == 0 || targets[groups-1] != target) {
            if (groups == targets.length) {
                targets = Arrays.copyOf(targets,groups*2);
                ends = Arrays.copyOf(ends,groups*2);
            }
            targets[groups++] = target;
        }
        ends[groups-1] = index+1;
    }

    private void placePixels() {
        int[] f = pixels;
        FrameLayout.LayoutParams[] batch = params;
        int i = 0;
        for (int g=0; g<groups; g++) {
            int end = ends[g];
            boolean changed = false;
            for (; i<end; i++) {
                FrameLayout.LayoutParams p = batch[i];
                int offset = i*4;
                int left = f[offset], top = f[offset+1], width = f[offset+2], height = f[offset+3];
                if (p.width == width && p.height == height && p.leftMargin == left && p.topMargin == top) continue;
                p.width = width;
                p.height = height;
                p.leftMargin = left;
                p.topMargin = top;
                changed = true;
            }
            if (changed) targets[g].requestLayout();
        }
    }

    private void place(Node n,View v,float[] f,int offset) {
        FrameLayout.LayoutParams p = (FrameLayout.LayoutParams)v.getLayoutParams();
        int width = px(f[offset+2]), height = px(f[offset+3]), left = px(f[offset+0]), top = px(f[offset+1]);
        if (p.width != width || p.height != height || p.leftMargin != left || p.topMargin != top) {
            p.width = width;
            p.height = height;
            p.leftMargin = left;
            p.topMargin = top;
            v.requestLayout();
        }
        if (v instanceof TextView && !(v instanceof Switch)) {
            int l = px(f[offset+4]), t = px(f[offset+5]), r = px(f[offset+6]), b = px(f[offset+7]);
            if (v.getPaddingLeft()!=l || v.getPaddingTop()!=t || v.getPaddingRight()!=r || v.getPaddingBottom()!=b) {
                v.setPadding(l,t,r,b);
            }
        }
        if (n != null) {
            float x=f[offset+0], y=f[offset+1], w=f[offset+2], h=f[offset+3];
            RectF rect = new RectF(x,y,x+w,y+h);
            if (!rect.equals(frames.put(n.id,rect))) root.post(() -> {
                if (rect.equals(frames.get(n.id)))
                    send(n,"topLayout","layout",data("x",x,"y",y,"width",w,"height",h));
            });
        }
    }

    private void discard(int id) {
        View view = views.remove(id);
        if (view instanceof Film) ((Film)view).release();
        if (view.getParent() != null) ((ViewGroup)view.getParent()).removeView(view);
        live.remove(id);
        frames.remove(id);
    }

    private int renderedWidth = -1, renderedHeight = -1, renderedTop, renderedBottom;

    private boolean repaint(List<Node> changes) {
        if (changes == null || changes.isEmpty() || root.getWidth() != renderedWidth || root.getHeight() != renderedHeight ||
            topInset() != renderedTop || bottomInset() != renderedBottom) return false;
        for (Node n : changes) {
            if (live.get(n.id) != n || views.get(n.id).getClass() != FrameLayout.class ||
                "formSheet".equals(str(n,"stackPresentation")) || n.props.containsKey("experimental_backgroundImage")) return false;
            if ((n.props.containsKey("backgroundColor") || n.props.containsKey("borderWidth")) &&
                !(views.get(n.id).getBackground() instanceof GradientDrawable)) return false;
        }
        for (Node n : changes) {
            View view = views.get(n.id);
            appearance(n,view);
            if (!n.props.containsKey("backgroundColor") && !n.props.containsKey("borderWidth")) view.setBackground(null);
            else ((GradientDrawable)view.getBackground()).setColor(num(n,"backgroundColor",Color.TRANSPARENT));
        }
        return true;
    }

    void render() {
        if (repaint(engine.paintChanges)) return;
        renderedWidth = -1;
        rendering = true;
        try {
            mounted.clear();
            int next = 0;
            for (Node n:engine.roots) {
                long tree = 0;
                try {
                    tree = build(n,root,next++);
                    if (solve(tree)) {
                        place(tree);
                        renderedWidth = root.getWidth();
                        renderedHeight = root.getHeight();
                        renderedTop = topInset();
                        renderedBottom = bottomInset();
                    }
                    else android.util.Log.e("Plasma","Layout failed for root " + n.id);
                } finally {
                    needsDetails = false;
                    if (groups != 0) {
                        Arrays.fill(params,0,ends[groups-1],null);
                        Arrays.fill(targets,0,groups,null);
                        groups = 0;
                    }
                    layoutListeners.clear();
                    orderedViews.clear();
                    if (tree != 0) BloodLayout.free(tree);
                }
            }
            for (int id:new ArrayList<>(views.keySet())) if (!mounted.contains(id)) discard(id);
        } finally {
            rendering = false;
        }
    }

    interface Playback {
        void prepare(Context context, Uri uri, Surface surface, Runnable ready, Runnable failed, Runnable ended) throws Exception;
        void loop(boolean enabled);
        void play(boolean enabled);
        void release();
    }

    private static final class SystemPlayback implements Playback {
        private final MediaPlayer player = new MediaPlayer();

        public void prepare(Context context, Uri uri, Surface surface, Runnable ready, Runnable failed, Runnable ended) throws Exception {
            player.setSurface(surface);
            if ("android.resource".equals(uri.getScheme())) {
                int id = context.getResources().getIdentifier(uri.getLastPathSegment(),"raw",context.getPackageName());
                try (android.content.res.AssetFileDescriptor fd = context.getResources().openRawResourceFd(id)) {
                    player.setDataSource(fd.getFileDescriptor(),fd.getStartOffset(),fd.getLength());
                }
            } else player.setDataSource(context,uri);
            player.setOnPreparedListener(p -> {
                p.seekTo(0);
                ready.run();
            });
            player.setOnCompletionListener(p -> ended.run());
            player.setOnErrorListener((p,what,extra) -> {
                android.util.Log.w("BloodTour","Player failed: "+what+" "+extra);
                failed.run();
                return true;
            });
            player.prepareAsync();
        }

        public void loop(boolean enabled) { player.setLooping(enabled); }
        public void play(boolean enabled) {
            if (enabled) player.start();
            else if (player.isPlaying()) player.pause();
        }
        public void release() {
            player.setOnPreparedListener(null);
            player.setOnCompletionListener(null);
            player.setOnErrorListener(null);
            player.release();
        }
    }

    private static Playback playback() throws ReflectiveOperationException {
        try {
            return Class.forName("dev.bloodnative.tour.Media3Playback").asSubclass(Playback.class)
                .getDeclaredConstructor().newInstance();
        } catch (ClassNotFoundException absent) {
            return new SystemPlayback();
        }
    }

    final class Film extends TextureView implements TextureView.SurfaceTextureListener {
        final Node node;
        String source = "";
        Playback player;
        int generation;
        Surface surface;
        boolean looping, playing, prepared;

        Film(Node node) {
            super(root.getContext());
            this.node = node;
            setOpaque(false);
            setSurfaceTextureListener(this);
        }

        void load(String raw) {
            if (source.equals(raw)) return;
            source = raw;
            if (isAvailable()) start(getSurfaceTexture());
        }

        void release() {
            generation++;
            prepared = false;
            Playback old = player;
            player = null;
            if (old != null) old.release();
            if (surface != null) surface.release();
            surface = null;
        }

        void ended(int attempt) {
            if (generation == attempt) playing = false;
        }

        void failed(int attempt) {
            if (generation != attempt) return;
            prepared = false;
            new android.os.Handler(getContext().getMainLooper()).post(() -> {
                if (generation != attempt) return;
                release();
                send(node,"topMissing","retry",true);
            });
        }

        void start(SurfaceTexture texture) {
            release();
            int attempt = generation;
            if (source.isEmpty()) return;
            try {
                JSONArray spec = new JSONArray(source);
                Uri uri = Uri.parse(spec.getJSONArray(spec.length()-1).getJSONObject(0).getString("uri"));
                surface = new Surface(texture);
                player = playback();
                player.prepare(getContext(),uri,surface,() -> {
                    if (generation != attempt || prepared) return;
                    prepared = true;
                    player.loop(looping);
                    if (playing) updatePlayback();
                    send(node,"topFirstFrameRender");
                },() -> failed(attempt),() -> ended(attempt));
            } catch (Exception err) {
                android.util.Log.w("BloodTour","Could not play video",err);
                failed(attempt);
            }
        }

        void updatePlayback() {
            if (prepared) player.play(playing && foreground);
        }

        void command(String method,JSONArray args) {
            if (method.equals("player.loop")) {
                looping = args.optBoolean(0);
                if (prepared) player.loop(looping);
                return;
            }
            if (method.equals("player.play")) playing = true;
            else if (method.equals("player.pause")) playing = false;
            else return;
            updatePlayback();
        }

        public void onSurfaceTextureAvailable(SurfaceTexture texture,int w,int h) { start(texture); }
        public boolean onSurfaceTextureDestroyed(SurfaceTexture texture) { release(); return true; }
        public void onSurfaceTextureSizeChanged(SurfaceTexture t,int w,int h) {}
        public void onSurfaceTextureUpdated(SurfaceTexture t) {}
    }
    private static final class Vector extends View {
        final Node node;
        final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        Vector(Context context,Node node) { super(context); this.node = node; }
        @Override protected void onDraw(Canvas canvas) {
            float w = dp(node,"vbWidth",0), h = dp(node,"vbHeight",0);
            if (w <= 0 || h <= 0) return;
            float s = Math.min(getWidth()/w,getHeight()/h);
            canvas.save();
            canvas.translate((getWidth()-s*w)*.5f,(getHeight()-s*h)*.5f);
            canvas.scale(s,s);
            canvas.translate(-dp(node,"minX",0),-dp(node,"minY",0));
            for(Node child : node.children) {
                Path path = new Path();
                if(child.kind.equals("RNSVGRect")) {
                    float x=dp(child,"x",0), y=dp(child,"y",0);
                    path.addRoundRect(x,y,x+dp(child,"width",0),y+dp(child,"height",0),dp(child,"rx",0),dp(child,"ry",0),Path.Direction.CW);
                } else if(child.kind.equals("RNSVGPath")) {
                    if(!parse(str(child,"d"),path)) continue;
                } else continue;
                paint.setStyle(Paint.Style.FILL);
                paint.setColor(num(child,"fill",0));
                canvas.drawPath(path,paint);
                paint.setStyle(Paint.Style.STROKE);
                paint.setStrokeWidth(dp(child,"strokeWidth",1));
                paint.setStrokeCap(num(child,"strokeLinecap",0) == 1 ? Paint.Cap.ROUND : Paint.Cap.BUTT);
                paint.setStrokeJoin(num(child,"strokeLinejoin",0) == 1 ? Paint.Join.ROUND : Paint.Join.MITER);
                paint.setColor(num(child,"stroke",0));
                canvas.drawPath(path,paint);
            }
            canvas.restore();
        }

        private static boolean parse(String path,Path out) {
            java.util.regex.Matcher tokens = java.util.regex.Pattern.compile("[a-zA-Z]|[-+]?[0-9]+(?:[.][0-9]+)?").matcher(path);
            float x=0,y=0,cx=0,cy=0;
            char op=0;
            while(tokens.find()) {
                String token=tokens.group();
                if(Character.isLetter(token.charAt(0))) {
                    op=token.charAt(0);
                    if (op=='Z' || op=='z') { out.close(); continue; }
                    if(!tokens.find()) return false;
                    token=tokens.group();
                }
                char upper=Character.toUpperCase(op);
                boolean relative=upper!=op;
                float dx=relative ? x : 0, dy=relative ? y : 0;
                int count;
                switch(upper) {
                    case 'M': case 'L': count=2; break;
                    case 'V': case 'H': count=1; break;
                    case 'S': count=4; break;
                    case 'C': count=6; break;
                    case 'A': count=7; break;
                    default: return false;
                }
                float[] values=new float[count];
                for(int i=0;i<count;i++) {
                    if(i>0 && !tokens.find()) return false;
                    String v=i==0?token:tokens.group();
                    if(Character.isLetter(v.charAt(0))) return false;
                    values[i]=Float.parseFloat(v);
                }
                float endX=upper=='V'? x : dx+values[Math.max(0,count-2)];
                float endY=upper=='H'? y : dy+values[count-1];
                if(upper=='M') { out.moveTo(endX,endY); op=relative?'l':'L'; }
                else if (upper=='C'||upper=='S') {
                    float c1=upper=='S'?2*x-cx:dx+values[0], c2=upper=='S'?2*y-cy:dy+values[1];
                    cx=dx+values[count-4];
                    cy=dy+values[count-3];
                    out.cubicTo(c1,c2,cx,cy,endX,endY);
                } else if (upper=='A') {
                    float u=endX-x,v=endY-y;
                    float chord=(float)Math.hypot(u,v);
                    if(chord==0) continue;
                    float r=Math.max(Math.abs(values[0]),chord/2);
                    float offset=(float)Math.sqrt(Math.max(0,r*r-chord*chord/4))/chord*(values[3]==values[4]?-1:1);
                    float mx=(x+endX)/2-v*offset,my=(y+endY)/2+u*offset;
                    float start=(float)Math.toDegrees(Math.atan2(y-my,x-mx));
                    float sweep=(float)Math.toDegrees(Math.atan2(endY-my,endX-mx))-start;
                    if (values[4]!=0 && sweep<0) sweep+=360;
                    if (values[4]==0 && sweep>0) sweep-=360;
                    out.arcTo(mx-r,my-r,mx+r,my+r,start,sweep,false);
                } else out.lineTo(endX,endY);
                x=endX; y=endY;
                if(upper!='C' && upper!='S') { cx=x; cy=y; }
            }
            return true;
        }
    }
}
