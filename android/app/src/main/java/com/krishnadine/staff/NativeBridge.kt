package com.krishnadine.staff

import android.content.Intent
import android.media.AudioManager
import android.webkit.JavascriptInterface
import org.json.JSONObject

/**
 * `window.KrishnaDineApp` for the website. Only answers pages from our own site.
 * Called on a background thread by the WebView.
 */
class NativeBridge(private val activity: MainActivity) {

    private fun trusted(): Boolean = activity.isOurSite(activity.currentHost)

    @JavascriptInterface
    fun status(): String {
        if (!trusted()) return "{}"
        val c = activity.applicationContext
        val am = c.getSystemService(AudioManager::class.java)
        val max = am.getStreamMaxVolume(AudioManager.STREAM_ALARM).coerceAtLeast(1)
        val token = Prefs.token(c)
        return JSONObject()
            .put("version", BuildConfig.VERSION_NAME)
            .put("notifications", Alarms.notificationsOk(c))
            .put("fullScreen", Alarms.fullScreenOk(c))
            .put("battery", Alarms.batteryOk(c))
            .put("alarmVolume", am.getStreamVolume(AudioManager.STREAM_ALARM) * 100 / max)
            .put("ringer", Ringer.label(Ringer.now(c)))
            .put("firebase", FirebaseSetup.isReady(c))
            .put("token", token ?: "")
            .put("ready", FirebaseSetup.isReady(c) && !token.isNullOrEmpty())
            .toString()
    }

    /**
     * The panel passes the Firebase settings it got from our server, and the API address. We start
     * Firebase and answer with this phone's token (event kind "token"); the panel then registers the
     * token with the server under the signed-in staff member's role.
     */
    @JavascriptInterface
    fun init(configJson: String, apiBase: String) {
        if (!trusted()) return
        val c = activity.applicationContext
        activity.runOnUiThread {
            val cfg = try {
                JSONObject(configJson)
            } catch (e: Exception) {
                reply(null, "Bad Firebase settings from the server")
                return@runOnUiThread
            }
            if (apiBase.startsWith("https://")) Prefs.setApiBase(c, apiBase)
            val problem = try {
                FirebaseSetup.initWith(c, cfg)
            } catch (e: Exception) {
                "Firebase could not start: ${e.message}"
            }
            if (problem != null) {
                reply(null, problem)
                return@runOnUiThread
            }
            Prefs.setFirebaseConfig(c, cfg.toString())
            FirebaseSetup.fetchToken(c) { token, error -> reply(token, error) }
        }
    }

    private fun reply(token: String?, error: String?) {
        activity.dispatchToPage(JSONObject().put("kind", "token").put("token", token ?: "").put("error", error ?: ""))
    }

    @JavascriptInterface
    fun openSetup() {
        if (!trusted()) return
        activity.runOnUiThread { activity.startActivity(Intent(activity, SetupActivity::class.java)) }
    }

    /** Rings this phone right away, without the server (checks sound and lock screen). */
    @JavascriptInterface
    fun testAlarm() {
        if (!trusted()) return
        activity.runOnUiThread {
            AlarmService.ring(activity, Alert("local-test-${System.currentTimeMillis()}", "Test alarm", "This is how a new order will ring.", "/login", true))
        }
    }

    @JavascriptInterface
    fun signedOut() {
        if (!trusted()) return
        AlarmService.stopAll(activity.applicationContext)
    }

    @JavascriptInterface
    fun saveFile(name: String, mime: String, base64: String) {
        if (!trusted()) return
        Downloads.save(activity, name, mime, base64)
    }
}
