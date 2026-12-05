package com.krishnadine.staff

import android.content.Context
import android.util.Log
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.messaging.FirebaseMessaging
import org.json.JSONObject

/**
 * Firebase is started by hand with settings the Krishna Dine server hands out
 * (GET /api/push/fcm/config, taken from the owner's google-services.json). So the APK does not
 * contain any Firebase file and does not need rebuilding when Firebase is set up.
 */
object FirebaseSetup {
    private const val TAG = "KdFirebase"

    fun isReady(c: Context): Boolean = FirebaseApp.getApps(c).isNotEmpty()

    fun initFromCache(c: Context) {
        val raw = Prefs.firebaseConfig(c) ?: return
        runCatching { initWith(c, JSONObject(raw)) }.onFailure { Log.w(TAG, "init from saved settings failed", it) }
    }

    private fun options(cfg: JSONObject): FirebaseOptions = FirebaseOptions.Builder()
        .setApiKey(cfg.getString("apiKey"))
        .setApplicationId(cfg.getString("appId"))
        .setProjectId(cfg.getString("projectId"))
        .setGcmSenderId(cfg.getString("senderId"))
        .build()

    /** Returns null when Firebase is running with these settings, otherwise a message for staff. */
    fun initWith(c: Context, cfg: JSONObject): String? {
        val opts = try {
            options(cfg)
        } catch (e: Exception) {
            return "The server sent incomplete Firebase settings (${e.message})."
        }
        if (FirebaseApp.getApps(c).isEmpty()) {
            FirebaseApp.initializeApp(c.applicationContext, opts)
            return null
        }
        val cur = FirebaseApp.getInstance().options
        return if (cur.applicationId == opts.applicationId && cur.projectId == opts.projectId) null
        else "The Firebase settings on the server changed. Close the app fully (swipe it away) and open it again."
    }

    fun fetchToken(c: Context, done: (token: String?, error: String?) -> Unit) {
        try {
            FirebaseMessaging.getInstance().token.addOnCompleteListener { t ->
                val token = if (t.isSuccessful) t.result else null
                if (!token.isNullOrEmpty()) {
                    Prefs.setToken(c, token)
                    done(token, null)
                } else {
                    done(null, "Could not get an alarm token from Google: ${t.exception?.message ?: "unknown error"}. " +
                        "Check the internet and that Google Play services is up to date.")
                }
            }
        } catch (e: Exception) {
            done(null, "Firebase is not running: ${e.message}")
        }
    }
}
