package io.github.peskymiller.tyst

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PersistableBundle
import android.util.Base64
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.MimeTypeMap
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import org.json.JSONObject
import java.io.ByteArrayInputStream

/**
 * Tyst's one and only screen.
 *
 * The user interface and all encryption live in a single local web page (assets/index.html), built
 * from web/src with the official age library for JavaScript. This activity shows that page in Android's
 * built-in browser engine (WebView) and gives it the few phone features it needs:
 *
 *  - opening files with Android's file picker,
 *  - saving files with Android's "Save to" screen,
 *  - copying text, with secrets marked as sensitive so they stay hidden in clipboard previews.
 *
 * The page can't load anything from the internet: the app has no INTERNET permission, and every request
 * that isn't for the page itself is blocked below as well.
 */
class MainActivity : Activity() {

    private lateinit var web: WebView
    private var filePickerCallback: ValueCallback<Array<Uri>>? = null
    private var pendingSave: PendingSave? = null

    private class PendingSave(val id: String, val bytes: ByteArray)

    @SuppressLint("SetJavaScriptEnabled")
    @Suppress("DEPRECATION")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Keep secrets out of screenshots, screen recordings and the recent-apps overview.
        window.setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE)

        // Draw edge to edge on every Android version, then pad the content away from the status bar,
        // navigation bar and keyboard ourselves (below), so it behaves the same everywhere.
        if (Build.VERSION.SDK_INT >= 30) {
            window.setDecorFitsSystemWindows(false)
        } else {
            window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_LAYOUT_STABLE or
                View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
        }

        val background = Color.rgb(1, 4, 2)
        web = WebView(this)
        web.setBackgroundColor(background)
        val root = FrameLayout(this)
        root.setBackgroundColor(background)
        root.addView(web, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        root.setOnApplyWindowInsetsListener { view, insets ->
            if (Build.VERSION.SDK_INT >= 30) {
                val types = WindowInsets.Type.systemBars() or WindowInsets.Type.ime() or WindowInsets.Type.displayCutout()
                val bars = insets.getInsets(types)
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            } else {
                view.setPadding(insets.systemWindowInsetLeft, insets.systemWindowInsetTop,
                    insets.systemWindowInsetRight, insets.systemWindowInsetBottom)
            }
            insets
        }
        setContentView(root)

        web.settings.apply {
            javaScriptEnabled = true          // the page is a JavaScript program
            domStorageEnabled = false         // nothing is stored between sessions
            allowFileAccess = false           // no access to the phone's files (the page's own assets still load)
            cacheMode = WebSettings.LOAD_NO_CACHE
            setSupportZoom(false)
            setSupportMultipleWindows(false)
            javaScriptCanOpenWindowsAutomatically = false
            mediaPlaybackRequiresUserGesture = true
            setGeolocationEnabled(false)
            safeBrowsingEnabled = false       // would otherwise contact Google
        }

        web.webViewClient = object : WebViewClient() {
            // The page never navigates anywhere: stay on it.
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean = true

            // Block every request that isn't for the page itself (belt and braces: there is no internet permission anyway).
            override fun shouldInterceptRequest(view: WebView?, request: WebResourceRequest?): WebResourceResponse? {
                val url = request?.url?.toString() ?: return blocked()
                return if (url == PAGE_URL || url.startsWith("data:") || url.startsWith("blob:")) null else blocked()
            }
        }

        web.webChromeClient = object : WebChromeClient() {
            // The page asked to choose files: open Android's file picker.
            override fun onShowFileChooser(
                webView: WebView?,
                callback: ValueCallback<Array<Uri>>?,
                params: FileChooserParams?,
            ): Boolean {
                filePickerCallback?.onReceiveValue(null)
                filePickerCallback = callback
                val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "*/*"
                    putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params?.mode == FileChooserParams.MODE_OPEN_MULTIPLE)
                }
                return try {
                    startActivityForResult(intent, REQUEST_OPEN)
                    true
                } catch (e: ActivityNotFoundException) {
                    filePickerCallback = null
                    false
                }
            }
        }

        web.addJavascriptInterface(Bridge(), "TystNative")
        web.loadUrl(PAGE_URL)
    }

    /** The functions the page can call, as window.TystNative.* */
    inner class Bridge {
        @JavascriptInterface
        fun version(): String = BuildConfig.VERSION_NAME

        @JavascriptInterface
        fun copy(text: String, sensitive: Boolean): Boolean {
            runOnUiThread {
                val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                val clip = ClipData.newPlainText("Tyst", text)
                if (sensitive) {
                    // Android 13+ then hides the content in the "Copied" preview and keyboard suggestions.
                    clip.description.extras = PersistableBundle().apply { putBoolean(EXTRA_IS_SENSITIVE, true) }
                }
                clipboard.setPrimaryClip(clip)
            }
            return true
        }

        @JavascriptInterface
        fun save(id: String, filename: String, base64: String) {
            val bytes = try {
                Base64.decode(base64, Base64.DEFAULT)
            } catch (e: IllegalArgumentException) {
                notifySaved(id, false)
                return
            }
            runOnUiThread { startSave(id, cleanName(filename), bytes) }
        }
    }

    private fun startSave(id: String, name: String, bytes: ByteArray) {
        pendingSave?.let { notifySaved(it.id, false) }
        pendingSave = PendingSave(id, bytes)
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = mimeTypeFor(name)
            putExtra(Intent.EXTRA_TITLE, name)
        }
        try {
            startActivityForResult(intent, REQUEST_SAVE)
        } catch (e: ActivityNotFoundException) {
            pendingSave = null
            notifySaved(id, false)
        }
    }

    // Android calls this when the file picker or the "Save to" screen closes.
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        when (requestCode) {
            REQUEST_OPEN -> {
                val callback = filePickerCallback ?: return
                filePickerCallback = null
                val uris = mutableListOf<Uri>()
                if (resultCode == RESULT_OK && data != null) {
                    val clips = data.clipData
                    if (clips != null) for (i in 0 until clips.itemCount) uris.add(clips.getItemAt(i).uri)
                    if (uris.isEmpty()) data.data?.let { uris.add(it) }
                }
                callback.onReceiveValue(if (uris.isEmpty()) null else uris.toTypedArray())
            }
            REQUEST_SAVE -> {
                val save = pendingSave ?: return
                pendingSave = null
                val uri = data?.data
                if (resultCode != RESULT_OK || uri == null) {
                    notifySaved(save.id, false)
                    return
                }
                // Write on a background thread so big files don't freeze the screen.
                Thread {
                    val ok = writeTo(uri, save.bytes)
                    runOnUiThread { notifySaved(save.id, ok) }
                }.start()
            }
        }
    }

    private fun writeTo(uri: Uri, bytes: ByteArray): Boolean {
        for (mode in listOf("wt", "w")) {
            try {
                contentResolver.openOutputStream(uri, mode)?.use { it.write(bytes) } ?: continue
                return true
            } catch (e: Exception) {
                // try the next mode; some storage providers don't support "wt" (write + truncate)
            }
        }
        return false
    }

    private fun notifySaved(id: String, ok: Boolean) {
        runOnUiThread {
            web.evaluateJavascript("window.tystSaveDone && window.tystSaveDone(${JSONObject.quote(id)}, $ok)", null)
        }
    }

    override fun onDestroy() {
        filePickerCallback?.onReceiveValue(null)
        filePickerCallback = null
        web.destroy()
        super.onDestroy()
    }

    private fun blocked() =
        WebResourceResponse("text/plain", "utf-8", 403, "Blocked", emptyMap(), ByteArrayInputStream(ByteArray(0)))

    companion object {
        private const val PAGE_URL = "file:///android_asset/index.html"
        private const val REQUEST_OPEN = 1
        private const val REQUEST_SAVE = 2
        private const val EXTRA_IS_SENSITIVE = "android.content.extra.IS_SENSITIVE"

        /** A file name without folder parts or odd characters, never empty. */
        fun cleanName(name: String): String {
            val base = name.substringAfterLast('/').substringAfterLast('\\')
                .replace(Regex("[\\u0000-\\u001f\"*:<>?|]"), "_").trim().take(200)
            return base.ifEmpty { "tyst-file" }
        }

        fun mimeTypeFor(name: String): String {
            val ext = name.substringAfterLast('.', "").lowercase()
            return when (ext) {
                "age" -> "application/octet-stream"
                "txt" -> "text/plain"
                else -> MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: "application/octet-stream"
            }
        }
    }
}
