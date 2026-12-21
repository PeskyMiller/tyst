package io.github.peskymiller.tyst.testreceiver;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.system.Os;
import android.util.Log;

/**
 * Reads the file Receive kept open, from the start, and logs how many of its bytes aren't zero and the
 * first few characters. Test code only: `adb shell am broadcast -n <this package>/.ReadNow`.
 */
public class ReadNow extends BroadcastReceiver {
    static final String TAG = "TystTestReceiver";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (Receive.held == null || Receive.size < 0) { Log.i(TAG, "NOTHING HELD"); return; }
        try {
            byte[] buf = new byte[(int) Receive.size];
            int off = 0;
            while (off < buf.length) {
                int n = Os.pread(Receive.held.getFileDescriptor(), buf, off, buf.length - off, off);
                if (n <= 0) break;
                off += n;
            }
            int nonzero = 0;
            for (int i = 0; i < off; i++) if (buf[i] != 0) nonzero++;
            String start = new String(buf, 0, Math.min(off, 40), "UTF-8").replaceAll("[^ -~]", ".");
            Log.i(TAG, "READ " + off + " bytes, " + nonzero + " not zero, starts [" + start + "]");
        } catch (Exception e) {
            Log.i(TAG, "READ FAILED " + e);
        }
    }
}
