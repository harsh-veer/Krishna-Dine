package com.krishnadine.staff

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONObject

/** Small saved settings for the app. */
object Prefs {
    private const val SEEN_FOR_MS = 60L * 60 * 1000

    private fun p(c: Context): SharedPreferences =
        c.applicationContext.getSharedPreferences("kd_staff", Context.MODE_PRIVATE)

    fun firebaseConfig(c: Context): String? = p(c).getString("fb_config", null)
    fun setFirebaseConfig(c: Context, v: String) = p(c).edit().putString("fb_config", v).apply()

    fun token(c: Context): String? = p(c).getString("fcm_token", null)
    fun setToken(c: Context, v: String) = p(c).edit().putString("fcm_token", v).apply()

    fun apiBase(c: Context): String? = p(c).getString("api_base", null)
    fun setApiBase(c: Context, v: String) = p(c).edit().putString("api_base", v.trimEnd('/')).apply()

    fun setupShown(c: Context): Boolean = p(c).getBoolean("setup_shown", false)
    fun setSetupShown(c: Context) = p(c).edit().putBoolean("setup_shown", true).apply()

    /** Orders this phone already rang for (or that were accepted), so repeats do not ring again. */
    @Synchronized
    fun wasSeen(c: Context, orderId: String): Boolean {
        val o = seen(c)
        val at = o.optLong(orderId, 0L)
        return at > 0 && System.currentTimeMillis() - at < SEEN_FOR_MS
    }

    @Synchronized
    fun markSeen(c: Context, orderId: String) {
        val o = seen(c)
        val now = System.currentTimeMillis()
        val old = mutableListOf<String>()
        o.keys().forEach { k -> if (now - o.optLong(k, 0L) > SEEN_FOR_MS) old.add(k) }
        old.forEach { o.remove(it) }
        o.put(orderId, now)
        p(c).edit().putString("seen", o.toString()).apply()
    }

    private fun seen(c: Context): JSONObject =
        runCatching { JSONObject(p(c).getString("seen", "{}") ?: "{}") }.getOrElse { JSONObject() }
}
