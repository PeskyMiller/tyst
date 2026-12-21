package io.github.peskymiller.tyst.testreceiver;

import android.app.Activity;
import android.net.Uri;
import android.os.Bundle;
import android.os.ParcelFileDescriptor;
import android.util.Log;

/** Opens the shared file, keeps it open without reading it, and closes the screen. Test code only. */
public class Receive extends Activity {
    static ParcelFileDescriptor held;
    static long size = -1;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        try {
            Uri uri = getIntent().getParcelableExtra("android.intent.extra.STREAM", Uri.class);
            held = getContentResolver().openFileDescriptor(uri, "r");
            size = held.getStatSize();
            Log.i(ReadNow.TAG, "OPENED " + size + " bytes");
        } catch (Exception e) {
            Log.i(ReadNow.TAG, "OPEN FAILED " + e);
        }
        finish();
    }
}
