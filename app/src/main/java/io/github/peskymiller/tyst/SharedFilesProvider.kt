package io.github.peskymiller.tyst

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.Build
import android.os.ParcelFileDescriptor
import android.provider.OpenableColumns
import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import java.io.FileNotFoundException
import java.io.IOException
import java.security.SecureRandom
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

/**
 * Hands a file Tyst is sharing to the app the user picked in Android's share sheet.
 *
 * The file never touches storage: it's kept in memory under a random id, and the receiving app
 * gets temporary read-only access to that one entry. Everything is forgotten when Tyst wipes: new
 * reads fail at once, and the bytes are overwritten as soon as any read still in progress is done.
 */
class SharedFilesProvider : ContentProvider() {

    private class Shared(val name: String, val bytes: ByteArray) {
        private val readers = AtomicInteger(0)
        @Volatile private var forgotten = false

        fun startReading(): Boolean { readers.incrementAndGet(); if (forgotten) { doneReading(); return false }; return true }
        fun doneReading() { if (readers.decrementAndGet() == 0 && forgotten) bytes.fill(0) }
        fun forget() { forgotten = true; if (readers.get() == 0) bytes.fill(0) }
    }

    override fun onCreate(): Boolean = true

    private fun entryFor(uri: Uri): Shared? {
        val segments = uri.pathSegments
        if (segments.size != 2) return null
        val entry = shared[segments[0]] ?: return null
        return if (entry.name == segments[1]) entry else null
    }

    override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
        if (mode != "r") throw SecurityException("Shared files are read-only")
        val entry = entryFor(uri) ?: throw FileNotFoundException(uri.toString())
        if (!entry.startReading()) throw FileNotFoundException(uri.toString())
        try {
            return if (Build.VERSION.SDK_INT >= 30) memoryFile(entry) else pipe(entry)
        } catch (e: ErrnoException) {
            entry.doneReading()
            throw FileNotFoundException("Couldn't share the file: ${e.message}")
        } catch (e: IOException) {
            entry.doneReading()
            throw FileNotFoundException("Couldn't share the file: ${e.message}")
        }
    }

    // Android 11+: an anonymous file that lives only in memory, so receiving apps can seek in it.
    private fun memoryFile(entry: Shared): ParcelFileDescriptor {
        val fd = Os.memfd_create("tyst-share", MFD_CLOEXEC)
        try {
            var off = 0
            while (off < entry.bytes.size) off += Os.write(fd, entry.bytes, off, entry.bytes.size - off)
            Os.lseek(fd, 0L, OsConstants.SEEK_SET)
            return ParcelFileDescriptor.dup(fd)
        } finally {
            Os.close(fd)
            entry.doneReading()
        }
    }

    // Older Android: stream the bytes through a pipe.
    private fun pipe(entry: Shared): ParcelFileDescriptor {
        val (read, write) = ParcelFileDescriptor.createReliablePipe()
        Thread {
            try {
                ParcelFileDescriptor.AutoCloseOutputStream(write).use { it.write(entry.bytes) }
            } catch (e: IOException) {
                // the receiving app stopped reading
            } finally {
                entry.doneReading()
            }
        }.start()
        return read
    }

    override fun getType(uri: Uri): String? = entryFor(uri)?.let { MainActivity.mimeTypeFor(it.name) }

    // Lets the receiving app show the file's name and size.
    override fun query(
        uri: Uri, projection: Array<out String>?, selection: String?,
        selectionArgs: Array<out String>?, sortOrder: String?,
    ): Cursor? {
        val entry = entryFor(uri) ?: return null
        val columns = projection ?: arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)
        val cursor = MatrixCursor(columns)
        val row: Array<Any?> = columns.map<String, Any?> {
            when (it) {
                OpenableColumns.DISPLAY_NAME -> entry.name
                OpenableColumns.SIZE -> entry.bytes.size.toLong()
                else -> null
            }
        }.toTypedArray()
        cursor.addRow(row)
        return cursor
    }

    override fun insert(uri: Uri, values: ContentValues?): Uri? = null
    override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<out String>?) = 0
    override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?) = 0

    companion object {
        const val AUTHORITY = "io.github.peskymiller.tyst.files"
        private val shared = ConcurrentHashMap<String, Shared>()
        private val random = SecureRandom()

        /** Keeps [bytes] in memory and returns the address the receiving app reads them from. */
        fun add(name: String, bytes: ByteArray): Uri {
            val id = ByteArray(16).also { random.nextBytes(it) }.joinToString("") { "%02x".format(it) }
            shared[id] = Shared(name, bytes)
            return Uri.Builder().scheme("content").authority(AUTHORITY).appendPath(id).appendPath(name).build()
        }

        private const val MFD_CLOEXEC = 1   // linux/memfd.h; not in OsConstants

        /** Forgets every shared file: it can't be opened any more, and its bytes are overwritten. */
        fun clear() {
            for (key in shared.keys.toList()) shared.remove(key)?.forget()
        }
    }
}
