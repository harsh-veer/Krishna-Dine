package com.krishnadine.staff

import android.app.Activity
import android.content.ContentValues
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.widget.Toast
import androidx.core.content.FileProvider
import java.io.File

/** Saves reports (PDF, CSV) that the website hands over, then offers to open them. */
object Downloads {
    fun save(activity: Activity, rawName: String, mime: String, base64: String) {
        val name = rawName.replace(Regex("[\\\\/:*?\"<>|]"), "_").ifBlank { "krishna-dine-file" }
        val result: Pair<Uri, String>? = try {
            val bytes = Base64.decode(base64, Base64.DEFAULT)
            if (Build.VERSION.SDK_INT >= 29) {
                val values = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, name)
                    put(MediaStore.Downloads.MIME_TYPE, mime)
                    put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Krishna Dine")
                }
                val r = activity.contentResolver
                val uri = r.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: error("no download folder")
                r.openOutputStream(uri)?.use { it.write(bytes) } ?: error("cannot write")
                uri to "Saved in Downloads/Krishna Dine: $name"
            } else {
                val dir = File(activity.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "").apply { mkdirs() }
                val f = File(dir, name)
                f.writeBytes(bytes)
                FileProvider.getUriForFile(activity, "${activity.packageName}.files", f) to "Saved: $name"
            }
        } catch (e: Exception) {
            activity.runOnUiThread { Toast.makeText(activity, "Could not save the file: ${e.message}", Toast.LENGTH_LONG).show() }
            null
        }
        result ?: return
        activity.runOnUiThread {
            Toast.makeText(activity, result.second, Toast.LENGTH_LONG).show()
            try {
                activity.startActivity(
                    Intent(Intent.ACTION_VIEW).setDataAndType(result.first, mime)
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
                )
            } catch (_: Exception) {
                // No viewer for this file type; it is still saved.
            }
        }
    }
}
