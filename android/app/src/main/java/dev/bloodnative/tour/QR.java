package dev.bloodnative.tour;

import android.graphics.Bitmap;
import com.google.zxing.BinaryBitmap;
import com.google.zxing.RGBLuminanceSource;
import com.google.zxing.ReaderException;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;

final class QR {
    static String decode(Bitmap frame) {
        int w = frame.getWidth(), h = frame.getHeight();
        int[] pixels = new int[w*h];
        frame.getPixels(pixels,0,w,0,0,w,h);
        try {
            RGBLuminanceSource src = new RGBLuminanceSource(w,h,pixels);
            return new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(src))).getText();
        } catch (ReaderException noCode) {
            return null;
        }
    }
}
