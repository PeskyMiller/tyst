package io.github.peskymiller.tyst

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.BroadcastReceiver
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PersistableBundle
import android.util.Base64
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import android.webkit.JavascriptInterface
import android.webkit.MimeTypeMap
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.provider.OpenableColumns
import android.window.OnBackInvokedDispatcher
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream

/**
 * Tyst's one and only screen.
 *
 * The user interface and all encryption live in a single local web page (assets/index.html), built
 * from web/src with the official age library for JavaScript. This activity shows that page in Android's
 * built-in browser engine (WebView) and gives it the few phone features it needs:
 *
 *  - opening files with Android's file picker, receiving files other apps share to Tyst, and "Open with Tyst",
 *  - saving files with Android's "Save to" screen, and sharing them to other apps,
 *  - copying and pasting text, with secrets marked as sensitive so they stay hidden in clipboard previews,
 *  - Android's back gesture, which steps back through the page's screens,
 *  - opening Tyst's GitHub page in the browser (the only web address it knows).
 *
 * The page can't load anything from the internet: the app has no INTERNET permission, and every request
 * that isn't for the page itself is blocked below as well.
 *
 * Nothing outlives the session. Tyst wipes everything (results, keys, shared files, its own clipboard
 * entries) when the screen turns off, after a minute in the background, and when you back out of it.
 */
class MainActivity : Activity() {

    private lateinit var web: WebView
    private var filePickerCallback: ValueCallback<Array<Uri>>? = null
    private var pendingSave: PendingSave? = null
    private var pageReady = false
    private val pendingIncoming = mutableListOf<String>()
    private var canGoBack = false
    private val handler = Handler(Looper.getMainLooper())
    private val wipeLater = Runnable { wipe("away") }
    private val screenOff = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) = wipe("locked")
    }
    private var restarted = false   // Android closed Tyst in the background and is starting it again

    // The last secret Tyst copied, so it can take it off the clipboard again (and only that).
    private var secretClipStamp: Long? = null
    private var secretClipAt = 0L
    private val clearClipLater = Runnable { clearSecretClip(onlyIfExpired = false) }

    private class PendingSave(val id: String, val bytes: ByteArray)

    @SuppressLint("SetJavaScriptEnabled")
    @Suppress("DEPRECATION")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        restarted = savedInstanceState?.getBoolean(STATE_STARTED) == true
        File(cacheDir, "shared").deleteRecursively()   // versions before 0.8 wrote shared files here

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
        web = PrivateWebView(this)
        web.setBackgroundColor(background)
        // Keep typed secrets away from autofill services and from Android's "content capture" features.
        web.importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
        if (Build.VERSION.SDK_INT >= 30) web.importantForContentCapture = View.IMPORTANT_FOR_CONTENT_CAPTURE_NO_EXCLUDE_DESCENDANTS
        // Ignore taps while another app draws over Tyst (tapjacking).
        web.filterTouchesWhenObscured = true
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
            allowContentAccess = false        // nor to other apps' content:// files
            cacheMode = WebSettings.LOAD_NO_CACHE
            setSupportZoom(false)
            setSupportMultipleWindows(false)
            javaScriptCanOpenWindowsAutomatically = false
            mediaPlaybackRequiresUserGesture = true
            setGeolocationEnabled(false)
            safeBrowsingEnabled = false       // would otherwise contact Google
        }

        web.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView?, url: String?) {
                pageReady = true
                if (restarted) {
                    restarted = false
                    web.evaluateJavascript("window.tystNotice && window.tystNotice('restarted')", null)
                }
                pendingIncoming.forEach { deliverIncoming(it) }
                pendingIncoming.clear()
            }

            // If the page's process crashes (usually out of memory), start fresh instead of closing Tyst.
            override fun onRenderProcessGone(view: WebView?, detail: RenderProcessGoneDetail?): Boolean {
                pageReady = false   // the page is gone; there's nothing to call in it
                wipe("restarted")
                recreate()
                return true
            }

            // The page never navigates anywhere: stay on it. (The GitHub link goes through Bridge.openRepo.)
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

        if (Build.VERSION.SDK_INT >= 33) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT) { onBack() }
        }
        val screenOffFilter = IntentFilter(Intent.ACTION_SCREEN_OFF)
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(screenOff, screenOffFilter, Context.RECEIVER_NOT_EXPORTED)
        else registerReceiver(screenOff, screenOffFilter)

        handleIncoming(intent)
    }

    override fun onStart() {
        super.onStart()
        handler.removeCallbacks(wipeLater)
    }

    override fun onStop() {
        super.onStop()
        if (!isChangingConfigurations) handler.postDelayed(wipeLater, WIPE_AFTER_MS)
    }

    // Android only lets an app look at the clipboard while it has focus, so a secret that should have
    // been cleared while Tyst was in the background is cleared as soon as Tyst is back.
    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) clearSecretClip(onlyIfExpired = true)
    }

    // Marks that Tyst was running, so a restart by Android can be told apart from a fresh start.
    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putBoolean(STATE_STARTED, true)
    }

    /** Forgets everything from this session, in the page and here. [reason] picks the page's message. */
    private fun wipe(reason: String) {
        handler.removeCallbacks(wipeLater)
        SharedFilesProvider.clear()
        pendingIncoming.clear()
        pendingSave?.let { it.bytes.fill(0); notifySaved(it.id, false) }
        pendingSave = null
        clearSecretClip(onlyIfExpired = false)
        if (pageReady) web.evaluateJavascript("window.tystWipe && window.tystWipe(${JSONObject.quote(reason)})", null)
    }

    // Tyst is already open and something new is shared to it.
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIncoming(intent)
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
                handler.removeCallbacks(clearClipLater)
                if (sensitive) {
                    // Remember which clip is ours, then take it off the clipboard after a minute.
                    secretClipStamp = clipboard.primaryClipDescription?.timestamp
                    secretClipAt = System.currentTimeMillis()
                    handler.postDelayed(clearClipLater, CLEAR_CLIP_AFTER_MS)
                } else {
                    secretClipStamp = null
                }
            }
            return true
        }

        /** Takes [text] off the clipboard if the clipboard still holds exactly that (used when a key is removed). */
        @JavascriptInterface
        fun forgetCopied(text: String) {
            runOnUiThread {
                val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                val clip = try { clipboard.primaryClip } catch (e: SecurityException) { null } ?: return@runOnUiThread
                if (clip.itemCount == 0 || clip.getItemAt(0).text?.toString() != text) return@runOnUiThread
                if (Build.VERSION.SDK_INT >= 28) clipboard.clearPrimaryClip()
                else clipboard.setPrimaryClip(ClipData.newPlainText("", ""))
                secretClipStamp = null
                handler.removeCallbacks(clearClipLater)
            }
        }

        @JavascriptInterface
        fun paste(): String {
            val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            val clip = clipboard.primaryClip ?: return ""
            if (clip.itemCount == 0) return ""
            return clip.getItemAt(0).coerceToText(this@MainActivity)?.toString() ?: ""
        }

        @JavascriptInterface
        fun share(filename: String, base64: String): Boolean {
            val bytes = try { Base64.decode(base64, Base64.DEFAULT) } catch (e: IllegalArgumentException) { return false }
            runOnUiThread { shareFile(cleanName(filename), bytes) }
            return true
        }

        @JavascriptInterface
        fun shareText(text: String): Boolean {
            runOnUiThread {
                val send = Intent(Intent.ACTION_SEND).apply {
                    type = "text/plain"
                    putExtra(Intent.EXTRA_TEXT, text)
                }
                startActivity(Intent.createChooser(send, null))
            }
            return true
        }

        /** The page says whether Android's back gesture should go back a screen inside it. */
        @JavascriptInterface
        fun setCanGoBack(value: Boolean) {
            runOnUiThread { canGoBack = value }
        }

        /** Opens Tyst's GitHub page in the browser. The address is fixed here, so the page can't open anything else. */
        @JavascriptInterface
        fun openRepo() {
            runOnUiThread {
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(REPO_URL)).addCategory(Intent.CATEGORY_BROWSABLE))
                } catch (e: ActivityNotFoundException) {
                    // no browser installed
                }
            }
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

    // ---- Sharing out: the file stays in memory (see SharedFilesProvider) and goes to Android's share sheet ----

    private fun shareFile(name: String, bytes: ByteArray) {
        val uri = SharedFilesProvider.add(name, bytes)
        val send = Intent(Intent.ACTION_SEND).apply {
            type = mimeTypeFor(name)
            putExtra(Intent.EXTRA_STREAM, uri)
            clipData = ClipData.newRawUri(name, uri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        startActivity(Intent.createChooser(send, null))
    }

    // ---- Clipboard ----

    private fun clearSecretClip(onlyIfExpired: Boolean) {
        val stamp = secretClipStamp ?: return
        if (onlyIfExpired && System.currentTimeMillis() - secretClipAt < CLEAR_CLIP_AFTER_MS) return
        val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        // Null while Tyst is in the background (Android 10+): try again when it's back.
        val now = try { clipboard.primaryClipDescription } catch (e: SecurityException) { null } ?: return
        if (now.timestamp == stamp) {
            if (Build.VERSION.SDK_INT >= 28) clipboard.clearPrimaryClip()
            else clipboard.setPrimaryClip(ClipData.newPlainText("", ""))
        }
        secretClipStamp = null   // cleared, or the user has copied something else since
        handler.removeCallbacks(clearClipLater)
    }

    // ---- Sharing in: files or text another app shared to Tyst ----

    private fun handleIncoming(intent: Intent?) {
        if (intent == null) return
        // Reopened from Recents after Android closed Tyst: that share was already handled.
        if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return
        val uris = mutableListOf<Uri>()
        var text: String? = null
        when (intent.action) {
            Intent.ACTION_SEND -> {
                streamExtra(intent)?.let { uris.add(it) }
                text = intent.getStringExtra(Intent.EXTRA_TEXT)
            }
            Intent.ACTION_SEND_MULTIPLE -> uris.addAll(streamListExtra(intent))
            Intent.ACTION_VIEW -> intent.data?.let { uris.add(it) }   // "Open with Tyst"
            else -> return
        }
        // Only other apps' content:// files. A file:// address or Tyst's own provider would make Tyst
        // read its own private files on another app's behalf.
        uris.retainAll { it.scheme == ContentResolver.SCHEME_CONTENT && it.authority != SharedFilesProvider.AUTHORITY }
        if (uris.isEmpty() && text.isNullOrEmpty()) return
        setIntent(Intent())   // handled; don't handle it twice
        Thread {
            val items = JSONArray()
            var total = 0L
            for (uri in uris.take(MAX_INCOMING_FILES)) {
                val name = cleanName(displayName(uri) ?: "shared-file")
                val bytes = try {
                    contentResolver.openInputStream(uri)?.use { readAtMost(it, MAX_INCOMING_BYTES - total) }
                } catch (e: Exception) { null }
                if (bytes == null) {
                    items.put(JSONObject().put("name", name).put("error", "too large or unreadable"))
                    continue
                }
                total += bytes.size
                items.put(JSONObject().put("name", name).put("data", Base64.encodeToString(bytes, Base64.NO_WRAP)))
            }
            if (uris.isEmpty() && text != null) items.put(JSONObject().put("text", text))
            val json = items.toString()
            runOnUiThread { if (pageReady) deliverIncoming(json) else pendingIncoming.add(json) }
        }.start()
    }

    private fun deliverIncoming(json: String) {
        web.evaluateJavascript("window.tystIncoming && window.tystIncoming($json)", null)
    }

    @Suppress("DEPRECATION")
    private fun streamExtra(intent: Intent): Uri? =
        if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
        else intent.getParcelableExtra(Intent.EXTRA_STREAM)

    @Suppress("DEPRECATION")
    private fun streamListExtra(intent: Intent): List<Uri> =
        (if (Build.VERSION.SDK_INT >= 33) intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java)
        else intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM)) ?: emptyList()

    private fun displayName(uri: Uri): String? = try {
        contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
            if (it.moveToFirst()) it.getString(0) else null
        }
    } catch (e: Exception) { null } ?: uri.lastPathSegment

    /** Reads the whole stream, or returns null if it's bigger than [limit] bytes. */
    private fun readAtMost(input: InputStream, limit: Long): ByteArray? {
        val out = ByteArrayOutputStream()
        val buffer = ByteArray(64 * 1024)
        var size = 0L
        while (true) {
            val n = input.read(buffer)
            if (n < 0) break
            size += n
            if (size > limit) return null
            out.write(buffer, 0, n)
        }
        return out.toByteArray()
    }

    // ---- Back gesture ----

    private fun goBackInPage() {
        web.evaluateJavascript("window.tystBack && window.tystBack()", null)
    }

    // Back steps through the page's screens. On the first screen it closes Tyst for real (wiping
    // everything and leaving Recents), instead of Android's default of keeping it in the background.
    private fun onBack() {
        if (canGoBack) goBackInPage() else {
            wipe("closed")
            finishAndRemoveTask()
        }
    }

    @Deprecated("Android 13+ uses OnBackInvokedCallback; this handles older versions")
    @Suppress("DEPRECATION")
    override fun onBackPressed() = onBack()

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
        handler.removeCallbacksAndMessages(null)
        unregisterReceiver(screenOff)
        SharedFilesProvider.clear()
        web.destroy()
        super.onDestroy()
    }

    private fun blocked() =
        WebResourceResponse("text/plain", "utf-8", 403, "Blocked", emptyMap(), ByteArrayInputStream(ByteArray(0)))

    companion object {
        private const val PAGE_URL = "file:///android_asset/index.html"
        private const val REPO_URL = "https://github.com/PeskyMiller/tyst"
        private const val REQUEST_OPEN = 1
        private const val REQUEST_SAVE = 2
        private const val EXTRA_IS_SENSITIVE = "android.content.extra.IS_SENSITIVE"
        private const val MAX_INCOMING_FILES = 20
        private const val MAX_INCOMING_BYTES = 100L * 1024 * 1024   // 100 MB in total per share
        private const val WIPE_AFTER_MS = 60_000L
        private const val CLEAR_CLIP_AFTER_MS = 60_000L
        private const val STATE_STARTED = "tyst.started"

        /**
         * A file name without folder parts, odd characters or a leading dot, never empty. Direction controls
         * (like right-to-left override) are removed, because they can disguise a file's real extension.
         */
        fun cleanName(name: String): String {
            val base = name.substringAfterLast('/').substringAfterLast('\\')
                .replace(Regex("[\\u200e\\u200f\\u202a-\\u202e\\u2066-\\u2069]"), "")
                .replace(Regex("[\\u0000-\\u001f\"*:<>?|]"), "_").trim().trimStart('.').take(200)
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

/**
 * A WebView that asks the keyboard not to learn from anything typed in it (Gboard and others call this
 * incognito mode), so passphrases and secret text don't turn up as suggestions elsewhere.
 */
private class PrivateWebView(context: Context) : WebView(context) {
    override fun onCreateInputConnection(outAttrs: EditorInfo): InputConnection? {
        val connection = super.onCreateInputConnection(outAttrs)
        outAttrs.imeOptions = outAttrs.imeOptions or EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING
        return connection
    }
}
