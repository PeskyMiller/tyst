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
import android.os.PowerManager
import android.os.SystemClock
import java.io.IOException
import android.provider.DocumentsContract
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
import java.io.File
import java.io.InputStream
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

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
 * that isn't for the page itself is blocked below as well. The one exception is files shared to Tyst, which
 * the app itself serves to the page at one-time addresses (see serveIncoming); they never leave the phone.
 *
 * Nothing outlives the session. Tyst wipes everything (results, keys, shared files, its own clipboard
 * entries) when the screen turns off, after a minute in the background, and when you back out of it.
 * Android 14+ freezes apps in the background, so timers and broadcasts may not run while Tyst is away:
 * the page is hidden as Tyst leaves, and on return Tyst checks how long it was gone and wipes before
 * showing anything.
 */
class MainActivity : Activity() {

    private lateinit var web: WebView
    private var filePickerCallback: ValueCallback<Array<Uri>>? = null
    private var pendingSave: PendingSave? = null
    private var pageReady = false
    private val pendingIncoming = mutableListOf<String>()
    private var canGoBack = false
    private val handler = Handler(Looper.getMainLooper())
    // Tyst opened Android's Save or Choose files screen and is waiting for it. Finding the right folder
    // can take a while, so Tyst allows WIPE_IN_PICKER_MS instead of a minute. Locking still wipes at once.
    private var inPicker = false
    private val wipeLater = Runnable { wipe(if (inPicker) "picker" else "away") }
    private fun awayLimit() = if (inPicker) WIPE_IN_PICKER_MS else WIPE_AFTER_MS
    private var stoppedAt = 0L          // SystemClock.elapsedRealtime() when Tyst left the screen, 0 while in front
    private var stoppedUptime = 0L      // SystemClock.uptimeMillis() then: it stops while the phone sleeps
    private var screenWentOff = false   // the screen turned off since Tyst left
    private var lockedAt = 0L           // elapsedRealtime when the screen first turned off, 0 if it hasn't
    // Coming back, the page is shown a moment late: Android holds back messages to a frozen app, and a
    // held-back "screen turned off" must get the chance to wipe before anything is shown.
    private var showPending = false
    private val showPage = Runnable { showPending = false; web.visibility = View.VISIBLE }
    private val screenOff = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val returning = showPending
            handler.removeCallbacks(showPage)
            showPending = false
            if (returning) {
                // Held back while Tyst was frozen: the phone locked some time while Tyst was away.
                wipe("slept") { web.visibility = View.VISIBLE }
                return
            }
            if (stoppedAt != 0L) {
                screenWentOff = true
                if (lockedAt == 0L) lockedAt = SystemClock.elapsedRealtime()
            }
            wipe("locked", if (lockedAt != 0L) lockedAt else SystemClock.elapsedRealtime())
        }
    }
    private var restartReason: String? = null   // why Android started Tyst again: "background" or "crashed"
    private var crashed = false
    private var webGone = false
    private var wipes = 0                        // goes up with every wipe, so late results from before are dropped
    private val incomingWorker = Executors.newSingleThreadExecutor()

    // Files shared to Tyst, waiting for the page to fetch them: each under a random, one-time address.
    private class Incoming(val uri: Uri, val size: Long, val budget: java.util.concurrent.atomic.AtomicLong)
    private val incoming = ConcurrentHashMap<String, Incoming>()
    private val openTransfers = java.util.Collections.newSetFromMap(ConcurrentHashMap<AtMost, Boolean>())

    // The last secret Tyst copied (as a hash), so it can take it off the clipboard again, and only that.
    private var secretClipHash: ByteArray? = null
    private var secretClipAt = 0L
    // A secret key pasted into Tyst from another app (say, a password manager): the clipboard entry's
    // own timestamp, so Tyst can later clear that entry, and only that one, without reading it again.
    private var pastedSecretStamp = -1L
    // Tyst was ended by Android while one of its own secret copies may still be on the clipboard.
    private var ownSecretLeft = false
    private val clearClipLater = Runnable { clearSecretClip(onlyIfExpired = false) }

    /** Remembers a pasted secret key's clipboard entry by its timestamp, to clear it after a minute or on a wipe. */
    private fun trackPastedSecret(stamp: Long) {
        if (stamp <= 0) return   // Android didn't record one: then there's nothing to match later
        runOnUiThread {
            pastedSecretStamp = stamp
            secretClipAt = SystemClock.elapsedRealtime()
            handler.removeCallbacks(clearClipLater)
            handler.postDelayed(clearClipLater, CLEAR_CLIP_AFTER_MS)
        }
    }

    private class PendingSave(val id: String, val bytes: ByteArray)

    @SuppressLint("SetJavaScriptEnabled")
    @Suppress("DEPRECATION")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        restartReason = savedInstanceState?.getString(STATE_REASON)
        ownSecretLeft = savedInstanceState?.getBoolean(STATE_SECRET_CLIP) ?: false
        pastedSecretStamp = savedInstanceState?.getLong(STATE_PASTED_STAMP, -1L) ?: -1L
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
                restartReason?.let { web.evaluateJavascript("window.tystNotice && window.tystNotice(${JSONObject.quote(it)})", null) }
                restartReason = null
                pendingIncoming.forEach { deliverIncoming(it) }
                pendingIncoming.clear()
            }

            // If the page's process crashes (usually out of memory), start fresh instead of closing Tyst.
            override fun onRenderProcessGone(view: WebView?, detail: RenderProcessGoneDetail?): Boolean {
                pageReady = false   // the page is gone; there's nothing to call in it
                crashed = true
                wipe("crashed")
                // Android requires the dead WebView to be taken out and destroyed before anything else.
                (web.parent as? ViewGroup)?.removeView(web)
                web.destroy()
                webGone = true
                recreate()
                return true
            }

            // The page never navigates anywhere: stay on it. (The GitHub link goes through Bridge.openRepo.)
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean = true

            // Block every request that isn't for the page itself or a shared file Tyst is handing it
            // (belt and braces: there is no internet permission anyway).
            override fun shouldInterceptRequest(view: WebView?, request: WebResourceRequest?): WebResourceResponse? {
                val url = request?.url?.toString() ?: return blocked()
                if (url.startsWith(INCOMING_URL)) return serveIncoming(url.removePrefix(INCOMING_URL))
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
                    inPicker = true
                    startActivityForResult(intent, REQUEST_OPEN)
                    true
                } catch (e: ActivityNotFoundException) {
                    inPicker = false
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

        // A share or "Open with" only on a fresh start. When Android recreates Tyst it hands over the
        // original intent again, which would bring back a file from before the restart.
        if (savedInstanceState == null) handleIncoming(intent)
    }

    override fun onStart() {
        super.onStart()
        handler.removeCallbacks(wipeLater)
        val now = SystemClock.elapsedRealtime()
        val awayRanOut = if (stoppedAt == 0L) 0L else stoppedAt + awayLimit()   // when the time away ran out
        val awayReason = if (inPicker) "picker" else "away"
        val wasLocked = screenWentOff
        val locked = lockedAt
        // The uptime clock stops while the phone sleeps, which it only does with the screen off. A gap
        // between the two clocks means the screen was off while Tyst was away, even if Android held
        // back the message saying so.
        val slept = stoppedAt != 0L && (now - stoppedAt) - (SystemClock.uptimeMillis() - stoppedUptime) > SLEPT_MS
        val wasAway = stoppedAt != 0L
        stoppedAt = 0L
        screenWentOff = false
        lockedAt = 0L
        // Android may have frozen Tyst before the timer or the screen-off message could run: wipe now,
        // and show the page again only once that's done. The note names whichever came first, with
        // the time it really happened, not the time Tyst was opened again.
        val show = Runnable { web.visibility = View.VISIBLE }
        when {
            wasLocked && locked != 0L && (awayRanOut == 0L || awayRanOut > now || locked <= awayRanOut) -> wipe("locked", locked) { show.run() }
            awayRanOut != 0L && awayRanOut <= now -> wipe(awayReason, awayRanOut) { show.run() }
            wasLocked -> wipe("locked") { show.run() }
            slept -> wipe("slept") { show.run() }
            wasAway -> { showPending = true; handler.postDelayed(showPage, SHOW_DELAY_MS) }
            else -> show.run()
        }
    }

    override fun onStop() {
        super.onStop()
        if (isChangingConfigurations) return
        stoppedAt = SystemClock.elapsedRealtime()
        stoppedUptime = SystemClock.uptimeMillis()
        handler.removeCallbacks(showPage)
        showPending = false
        web.visibility = View.INVISIBLE   // nothing to glimpse if Tyst comes back before it has wiped
        val power = getSystemService(Context.POWER_SERVICE) as PowerManager
        if (!power.isInteractive) {
            screenWentOff = true
            if (lockedAt == 0L) lockedAt = stoppedAt
            wipe("locked", lockedAt)
        } else {
            handler.postDelayed(wipeLater, awayLimit())
        }
    }

    // Android only lets an app look at the clipboard while it has focus, so a secret that should have
    // been cleared while Tyst was in the background is cleared as soon as Tyst is back.
    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) clearSecretClip(onlyIfExpired = true)
    }

    // Marks that Tyst was running, and why it may start again, so a restart can be told apart from a
    // fresh start. Nothing else is saved.
    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putString(STATE_REASON, if (crashed) "crashed" else "background")
        // If Android ends Tyst before a secret is cleared from the clipboard, the next Tyst clears it.
        // Only whether there was one, and the pasted entry's timestamp: never the secret itself.
        outState.putBoolean(STATE_SECRET_CLIP, secretClipHash != null || ownSecretLeft)
        outState.putLong(STATE_PASTED_STAMP, pastedSecretStamp)
    }

    /**
     * Forgets everything from this session, in the page and here. [reason] picks the page's message and
     * [at] (elapsedRealtime) is when it happened; [then] runs once the page has wiped (or straight away if there's no page).
     */
    private fun wipe(reason: String, at: Long = SystemClock.elapsedRealtime(), then: (() -> Unit)? = null) {
        wipes++
        handler.removeCallbacks(wipeLater)
        SharedFilesProvider.clear()
        pendingIncoming.clear()
        incoming.clear()
        openTransfers.toList().forEach { it.stop() }   // transfers still under way fail now
        pendingSave?.let { it.bytes.fill(0); notifySaved(it.id, false) }
        pendingSave = null
        filePickerCallback?.onReceiveValue(null)
        filePickerCallback = null
        val secretCopied = secretClipHash != null || pastedSecretStamp > 0
        clearSecretClip(onlyIfExpired = false)
        // [at] is on the phone's uptime clock; the page needs the time of day it happened.
        val wallAt = System.currentTimeMillis() - (SystemClock.elapsedRealtime() - at)
        if (pageReady) web.evaluateJavascript("window.tystWipe && window.tystWipe(${JSONObject.quote(reason)}, $wallAt, $secretCopied)") { then?.invoke() }
        else then?.invoke()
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
                val clip = ClipData.newPlainText(if (sensitive) SECRET_LABEL else CLIP_LABEL, text)
                if (sensitive) {
                    // Android 13+ then hides the content in the "Copied" preview and keyboard suggestions.
                    clip.description.extras = PersistableBundle().apply { putBoolean(EXTRA_IS_SENSITIVE, true) }
                }
                clipboard.setPrimaryClip(clip)
                handler.removeCallbacks(clearClipLater)
                if (sensitive) {
                    // Remember which clip is ours (by its hash), then take it off the clipboard after a minute.
                    secretClipHash = sha256(text)
                    secretClipAt = SystemClock.elapsedRealtime()
                    handler.postDelayed(clearClipLater, CLEAR_CLIP_AFTER_MS)
                } else {
                    secretClipHash = null
                }
            }
            return true
        }

        /** Takes [text] off the clipboard if the clipboard still holds exactly that (used when a key is removed). */
        @JavascriptInterface
        fun forgetCopied(text: String) {
            runOnUiThread {
                val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                // Only look inside a clip that Tyst made, so other apps' clipboard content is never read.
                val label = ownClipLabel(clipboard) ?: return@runOnUiThread
                val clip = try { clipboard.primaryClip } catch (e: SecurityException) { null } ?: return@runOnUiThread
                if (clip.itemCount == 0 || clip.getItemAt(0).text?.toString() != text) return@runOnUiThread
                emptyClipboard(clipboard)
                if (label == SECRET_LABEL) secretClipHash = null
                handler.removeCallbacks(clearClipLater)
            }
        }

        /**
         * A pasted secret key has been used (a key added, a file decrypted): take it off the clipboard
         * now, while Tyst is in front and Android lets it, if the clipboard still holds that entry.
         */
        @JavascriptInterface
        fun forgetPastedSecret() {
            runOnUiThread {
                if (pastedSecretStamp <= 0) return@runOnUiThread
                val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                val description = try { clipboard.primaryClipDescription } catch (e: SecurityException) { null } ?: return@runOnUiThread
                if (description.timestamp == pastedSecretStamp) emptyClipboard(clipboard)
                pastedSecretStamp = -1L
            }
        }

        @JavascriptInterface
        fun paste(): String {
            val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            val clip = clipboard.primaryClip ?: return ""
            if (clip.itemCount == 0) return ""
            val text = clip.getItemAt(0).coerceToText(this@MainActivity)?.toString() ?: ""
            // A secret key shouldn't sit on the clipboard: clear it like Tyst's own secret copies,
            // after a minute or when Tyst wipes, if that same entry is still there.
            if (text.contains("AGE-SECRET-KEY-", ignoreCase = true)) trackPastedSecret(clip.description.timestamp)
            return text
        }

        /**
         * A secret key arrived in a secret-key field some other way than Tyst's Paste button: Android's own
         * Paste, or the keyboard's clipboard suggestions. If the clipboard holds that same key, it's
         * tracked and cleared just like a key pasted with the button. Clipboard content that isn't one of
         * these keys is never cleared. [text] is what's in the field now.
         */
        @JavascriptInterface
        fun notePastedSecret(text: String) {
            val keys = SECRET_KEY.findAll(text).map { it.value.uppercase() }.toSet()
            if (keys.isEmpty()) return
            val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            val clip = try { clipboard.primaryClip } catch (e: SecurityException) { null } ?: return
            if (clip.itemCount == 0) return
            val onClip = clip.getItemAt(0).coerceToText(this@MainActivity)?.toString()?.uppercase() ?: return
            if (keys.any { onClip.contains(it) }) trackPastedSecret(clip.description.timestamp)
        }

        @JavascriptInterface
        fun share(filename: String, base64: String): Boolean {
            if (base64.length > MAX_OUT_BASE64) return false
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
            if (base64.length > MAX_OUT_BASE64) { notifySaved(id, false); return }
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
        val hash = secretClipHash
        if (hash == null && pastedSecretStamp <= 0 && !ownSecretLeft) return
        if (onlyIfExpired && SystemClock.elapsedRealtime() - secretClipAt < CLEAR_CLIP_AFTER_MS) return
        val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        // Null while Tyst is in the background (Android 10+): try again when it's back.
        val description = try { clipboard.primaryClipDescription } catch (e: SecurityException) { null } ?: return
        if (pastedSecretStamp > 0 && description.timestamp == pastedSecretStamp) {
            // The very entry a secret key was pasted from, still there: cleared without reading it.
            emptyClipboard(clipboard)
        } else if (ownSecretLeft && description.label == SECRET_LABEL) {
            // From before Android ended Tyst: any "Tyst secret" entry is one of its own copies.
            emptyClipboard(clipboard)
        } else if (hash != null && description.label == SECRET_LABEL) {
            val clip = try { clipboard.primaryClip } catch (e: SecurityException) { null } ?: return
            val text = if (clip.itemCount > 0) clip.getItemAt(0).text?.toString() else null
            if (text != null && sha256(text).contentEquals(hash)) emptyClipboard(clipboard)
        }
        secretClipHash = null   // cleared, or the user has copied something else since
        pastedSecretStamp = -1L
        ownSecretLeft = false
        handler.removeCallbacks(clearClipLater)
    }

    /** The label of the clipboard's clip if Tyst made it, read without looking at its content. */
    private fun ownClipLabel(clipboard: ClipboardManager): String? {
        val label = try { clipboard.primaryClipDescription?.label?.toString() } catch (e: SecurityException) { null }
        return if (label == CLIP_LABEL || label == SECRET_LABEL) label else null
    }

    private fun emptyClipboard(clipboard: ClipboardManager) {
        if (Build.VERSION.SDK_INT >= 28) clipboard.clearPrimaryClip()
        else clipboard.setPrimaryClip(ClipData.newPlainText("", ""))
    }

    private fun sha256(text: String): ByteArray = MessageDigest.getInstance("SHA-256").digest(text.toByteArray())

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
        // read its own private files on another app's behalf. A user prefix ("0@…") in the address
        // would hide the provider's name, so addresses with one are refused too.
        uris.retainAll {
            it.scheme == ContentResolver.SCHEME_CONTENT && it.encodedAuthority?.contains('@') == false &&
                it.host != SharedFilesProvider.AUTHORITY
        }
        if (uris.isEmpty() && text.isNullOrEmpty()) return
        setIntent(Intent())   // handled; don't handle it twice
        val wipesAtStart = wipes
        incomingWorker.execute {   // one share at a time
            // The page fetches each file as raw bytes from a one-time address (see serveIncoming), which is
            // far lighter than pushing it through as text: the file is never copied here.
            val items = JSONArray()
            val tokens = mutableListOf<String>()
            val budget = java.util.concurrent.atomic.AtomicLong(MAX_INCOMING_BYTES)   // shared by all files of this share
            var total = 0L
            for (uri in uris.take(MAX_INCOMING_FILES)) {
                val name = cleanName(displayName(uri) ?: "shared-file")
                val size = sizeOf(uri)
                when {
                    // Without a size, Tyst couldn't tell a complete file from one cut short, so it doesn't take it.
                    size == null -> items.put(JSONObject().put("name", name).put("error", "no size"))
                    size > MAX_INCOMING_BYTES - total -> items.put(JSONObject().put("name", name).put("error", "too large"))
                    else -> {
                        val token = newToken()
                        incoming[token] = Incoming(uri, size, budget)
                        tokens += token
                        total += size
                        items.put(JSONObject().put("name", name).put("url", INCOMING_URL + token).put("size", size))
                    }
                }
            }
            if (uris.isEmpty() && text != null) {
                if (text.length > MAX_INCOMING_TEXT) items.put(JSONObject().put("name", "shared text").put("error", "text too large"))
                else items.put(JSONObject().put("text", text))
            }
            val json = items.toString()
            runOnUiThread {
                if (wipes != wipesAtStart) { tokens.forEach { incoming.remove(it) }; return@runOnUiThread }   // Tyst wiped meanwhile: drop it
                if (pageReady) deliverIncoming(json) else pendingIncoming.add(json)
            }
        }
    }

    /** The file's size in bytes, from the sharing app or from the file itself; null if neither says. */
    private fun sizeOf(uri: Uri): Long? {
        val reported = try {
            contentResolver.query(uri, arrayOf(OpenableColumns.SIZE), null, null, null)?.use {
                if (it.moveToFirst() && !it.isNull(0)) it.getLong(0) else null
            }
        } catch (e: Exception) { null }
        if (reported != null && reported >= 0) return reported
        return try {
            contentResolver.openAssetFileDescriptor(uri, "r")?.use { afd ->
                afd.length.takeIf { it >= 0 } ?: afd.parcelFileDescriptor.statSize.takeIf { it >= 0 }
            }
        } catch (e: Exception) { null }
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

    private fun newToken(): String {
        val bytes = ByteArray(16).also { SecureRandom().nextBytes(it) }
        return bytes.joinToString("") { "%02x".format(it) }
    }

    /**
     * Hands one shared file to the page, streamed straight from the app that shared it. Each address works
     * once. Nothing outside Tyst can reach it: the page's own requests are the only ones that get here.
     */
    private fun serveIncoming(token: String): WebResourceResponse {
        val item = incoming.remove(token) ?: return blocked()
        val input = try { contentResolver.openInputStream(item.uri) } catch (e: Exception) { null } ?: return blocked()
        // The page only accepts what it can read, and it's the only page there is, so "*" opens nothing.
        val headers = mapOf("Access-Control-Allow-Origin" to "*", "Cache-Control" to "no-store")
        val stream = AtMost(input, item.size, item.budget) { openTransfers.remove(it) }
        openTransfers += stream
        return WebResourceResponse("application/octet-stream", null, 200, "OK", headers, stream)
    }

    /**
     * Streams exactly [expected] bytes. Any difference (cut short, or longer), going over the share's [budget],
     * or a wipe ([stop]) fails the read, and WebView then fails the page's fetch, so a partial file is never used.
     * Everything is reported as an IOException: WebView turns anything else into a crash of the whole app.
     * available() stays 0 on purpose: WebView would take it as the file's length.
     */
    private class AtMost(
        private val input: InputStream,
        private val expected: Long,
        private val budget: java.util.concurrent.atomic.AtomicLong,
        private val onClose: (AtMost) -> Unit,
    ) : InputStream() {
        private var count = 0L
        @Volatile private var stopped = false

        fun stop() { stopped = true; try { input.close() } catch (e: Exception) { } }

        private fun checked(read: () -> Int, isSingleByte: Boolean): Int {
            if (stopped) throw IOException("wiped")
            val n = try { read() } catch (e: IOException) { throw e } catch (e: RuntimeException) { throw IOException(e) }
            if (n < 0) {
                if (count != expected) throw IOException("cut short")
                return n
            }
            val got = if (isSingleByte) 1L else n.toLong()
            count += got
            if (count > expected || budget.addAndGet(-got) < 0) throw IOException("too large")
            return n
        }
        override fun read(): Int = checked({ input.read() }, true)
        override fun read(b: ByteArray, off: Int, len: Int): Int = checked({ input.read(b, off, len) }, false)
        override fun close() { try { input.close() } finally { onClose(this) } }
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
            inPicker = true
            startActivityForResult(intent, REQUEST_SAVE)
        } catch (e: ActivityNotFoundException) {
            inPicker = false
            pendingSave = null
            notifySaved(id, false)
        }
    }

    // Android calls this when the file picker or the "Save to" screen closes.
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == REQUEST_OPEN || requestCode == REQUEST_SAVE) inPicker = false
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
                val uri = data?.data
                val save = pendingSave
                if (save == null) {
                    // Tyst wiped while the Save screen was open. That screen has already made an empty
                    // file, named after what was being saved: remove it.
                    if (resultCode == RESULT_OK && uri != null) {
                        try { DocumentsContract.deleteDocument(contentResolver, uri) } catch (e: Exception) { }
                    }
                    return
                }
                pendingSave = null
                if (resultCode != RESULT_OK || uri == null) {
                    save.bytes.fill(0)
                    notifySaved(save.id, false)
                    return
                }
                // Write on a background thread so big files don't freeze the screen.
                Thread {
                    val ok = writeTo(uri, save.bytes)
                    save.bytes.fill(0)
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
            if (pageReady) web.evaluateJavascript("window.tystSaveDone && window.tystSaveDone(${JSONObject.quote(id)}, $ok)", null)
        }
    }

    override fun onDestroy() {
        filePickerCallback?.onReceiveValue(null)
        filePickerCallback = null
        clearSecretClip(onlyIfExpired = false)
        handler.removeCallbacksAndMessages(null)
        unregisterReceiver(screenOff)
        incomingWorker.shutdownNow()
        incoming.clear()
        openTransfers.toList().forEach { it.stop() }
        SharedFilesProvider.clear()
        if (!webGone) web.destroy()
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
        private const val MAX_INCOMING_BYTES = 100L * 1024 * 1024   // 100 MB in total per share, the most Tyst can save again
        private const val MAX_INCOMING_TEXT = 1024 * 1024
        // Google reserves this address for apps' own local content: it never reaches the internet.
        private const val INCOMING_URL = "https://appassets.androidplatform.net/tyst-shared/"
        private const val MAX_OUT_BASE64 = 140 * 1024 * 1024          // about 100 MB of file, as base64 from the page
        private const val WIPE_AFTER_MS = 60_000L
        private const val WIPE_IN_PICKER_MS = 5 * 60_000L
        private const val SLEPT_MS = 3_000L          // more than this of sleep while away counts as a lock
        private const val SHOW_DELAY_MS = 350L       // time for a held-back screen-off message to arrive
        private const val CLEAR_CLIP_AFTER_MS = 60_000L
        private val SECRET_KEY = Regex("AGE-SECRET-KEY-(?:PQ-)?1[0-9A-Z]+", RegexOption.IGNORE_CASE)
        private const val STATE_REASON = "tyst.restart"
        private const val STATE_SECRET_CLIP = "tyst.secretClip"
        private const val STATE_PASTED_STAMP = "tyst.pastedStamp"
        private const val CLIP_LABEL = "Tyst"
        private const val SECRET_LABEL = "Tyst secret"

        /**
         * A file name without folder parts, odd characters or a leading dot, never empty. Direction controls
         * (like right-to-left override) are removed, because they can disguise a file's real extension.
         */
        fun cleanName(name: String): String {
            val base = name.substringAfterLast('/').substringAfterLast('\\')
                .replace(Regex("[\\u200e\\u200f\\u202a-\\u202e\\u2066-\\u2069]"), "")
                .replace(Regex("[\\u0000-\\u001f\\u007f-\\u009f\"*:<>?|]"), "_").trim().trimStart('.').take(200)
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
