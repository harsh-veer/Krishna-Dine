package com.krishnadine.staff

import android.util.Log
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URI

object Http {
    /** Small blocking JSON POST. Call from a background thread. Returns the HTTP status or -1. */
    fun postJson(url: String, body: JSONObject): Int = try {
        val conn = URI(url).toURL().openConnection() as HttpURLConnection
        conn.requestMethod = "POST"
        conn.connectTimeout = 15000
        conn.readTimeout = 20000
        conn.doOutput = true
        conn.setRequestProperty("Content-Type", "application/json")
        conn.outputStream.use { it.write(body.toString().toByteArray()) }
        val code = conn.responseCode
        conn.disconnect()
        code
    } catch (e: Exception) {
        Log.w("KdHttp", "POST $url failed", e)
        -1
    }
}
