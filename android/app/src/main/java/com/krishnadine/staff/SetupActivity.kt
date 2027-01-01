package com.krishnadine.staff

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.widget.LinearLayout
import android.widget.ScrollView
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

/** Checklist of the phone settings the alarm needs, with a button for each. English + Hindi. */
class SetupActivity : ComponentActivity() {

    private lateinit var list: LinearLayout
    private val askNotifications = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        // Refused before, Android no longer shows the question: send the user to the setting.
        if (!granted) openNotificationSettings()
        render()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        list = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(18), dp(18), dp(28))
        }
        val scroll = ScrollView(this).apply { setBackgroundColor(0xFFFFF8EC.toInt()); addView(list) }
        ViewCompat.setOnApplyWindowInsetsListener(scroll) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }
        setContentView(scroll)
    }

    override fun onResume() {
        super.onResume()
        render()
    }

    private fun render() {
        list.removeAllViews()
        val dark = 0xFF3B1A0B.toInt()
        list.addView(text("Order alarm setup", 26f, dark, bold = true))
        list.addView(text("अलार्म सेटिंग — हर लाइन हरी ✅ होनी चाहिए", 16f, dark))

        val notif = Alarms.notificationsOk(this)
        row(notif, "Allow notifications", "नोटिफ़िकेशन Allow करें",
            "Needed for the alarm and the New order screen.", "Allow") {
            if (Build.VERSION.SDK_INT >= 33 && !permissionGranted()) askNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
            else openNotificationSettings()
        }

        if (Build.VERSION.SDK_INT >= 34) {
            row(Alarms.fullScreenOk(this), "Show alarm over the lock screen", "लॉक स्क्रीन पर अलार्म दिखाने की अनुमति",
                "Turn on \"Allow full screen notifications\" for KD Staff.", "Open setting") {
                open(Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:$packageName")))
            }
        }

        row(Alarms.batteryOk(this), "Battery: Unrestricted", "बैटरी: Unrestricted / No restrictions",
            "So the phone never stops the app from ringing while it sleeps.", "Allow") { askBattery() }

        val am = getSystemService(AudioManager::class.java)
        val vol = am.getStreamVolume(AudioManager.STREAM_ALARM) * 100 / am.getStreamMaxVolume(AudioManager.STREAM_ALARM).coerceAtLeast(1)
        val ringer = Ringer.now(this)
        val ringerNote = when (ringer) {
            Ringer.SILENT -> " The phone is on Silent / Do Not Disturb now, so orders will show but not ring or vibrate."
            Ringer.VIBRATE -> " The phone is on Vibrate now, so orders will vibrate but not ring."
            Ringer.RING -> ""
        }
        row(vol >= 50 && ringer == Ringer.RING, "Alarm volume: $vol%", "अलार्म वॉल्यूम ऊपर रखें · साइलेंट पर आवाज़ नहीं आएगी",
            "The order alarm uses the ALARM volume; while it rings the app raises it to 90%. It follows the phone's sound setting: Silent = no sound, Vibrate = vibration only.$ringerNote", "Test alarm now") {
            AlarmService.ring(this, Alert("local-test-${System.currentTimeMillis()}", "Test alarm", "This is how a new order will ring. Tap Stop.", "/login", true))
        }

        val brand = (Build.MANUFACTURER ?: "").lowercase()
        val extra = when {
            brand.contains("xiaomi") || brand.contains("redmi") || brand.contains("poco") ->
                "Xiaomi / Redmi / POCO: App info → Autostart ON, Battery saver → No restrictions, Other permissions → Show on Lock screen + Display pop-up windows ON."
            brand.contains("vivo") || brand.contains("iqoo") ->
                "Vivo: Settings → Battery → Background power consumption → KD Staff: Allow. App info → Autostart ON."
            brand.contains("oppo") || brand.contains("realme") || brand.contains("oneplus") ->
                "Oppo / Realme / OnePlus: App info → Battery usage → Allow background activity + Allow auto launch ON."
            brand.contains("samsung") ->
                "Samsung: Settings → Battery → Background usage limits → make sure KD Staff is NOT in Sleeping / Deep sleeping apps."
            else -> "If the phone has an Autostart or Background activity setting, turn it ON for KD Staff."
        }
        row(null, "Phone brand settings (${Build.MANUFACTURER})", "ऑटोस्टार्ट चालू करें और ऐप को Recent apps में लॉक करें",
            "$extra Also lock KD Staff in Recent apps (long-press its card → Lock).", "Open app info") {
            open(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))
        }

        list.addView(text("After this, sign in, then in the staff panel tap the bell → \"Send a test alert\" and lock the phone. It should ring like an alarm clock.\n" +
            "साइन इन करें, फिर घंटी वाले बटन में \"Send a test alert\" दबाएँ और फ़ोन लॉक करें।", 15f, dark).apply { setPadding(0, dp(18), 0, 0) })
        list.addView(bigButton("Done · हो गया", 0xFF5C2A12.toInt(), Color.WHITE) { finish() })
    }

    private fun permissionGranted(): Boolean = Build.VERSION.SDK_INT < 33 ||
        checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == android.content.pm.PackageManager.PERMISSION_GRANTED

    private fun openNotificationSettings() {
        open(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName))
    }

    @SuppressLint("BatteryLife")
    private fun askBattery() {
        val direct = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName"))
        if (!open(direct)) open(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
    }

    private fun open(i: Intent): Boolean = try {
        startActivity(i)
        true
    } catch (_: Exception) {
        try {
            startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))
        } catch (_: Exception) {
        }
        false
    }

    /** ok = true (green), false (needs action), null (information only). */
    private fun row(ok: Boolean?, title: String, hindi: String, detail: String, action: String, onAction: () -> Unit) {
        val dark = 0xFF3B1A0B.toInt()
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(14), dp(16), dp(14))
            background = GradientDrawable().apply {
                setColor(Color.WHITE)
                cornerRadius = dp(16).toFloat()
                setStroke(dp(2), when (ok) { true -> 0xFF2E7D32.toInt(); false -> 0xFFE65100.toInt(); null -> 0xFFE0D6C8.toInt() })
            }
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT)
                .apply { topMargin = dp(14) }
        }
        val mark = when (ok) { true -> "✅ "; false -> "⚠️ "; null -> "ℹ️ " }
        card.addView(text(mark + title, 18f, dark, bold = true))
        card.addView(text(hindi, 15f, dark))
        card.addView(text(detail, 14f, 0xFF6D4C41.toInt()).apply { setPadding(0, dp(4), 0, 0) })
        if (ok != true || title.startsWith("Alarm volume")) card.addView(smallButton(action, onAction))
        list.addView(card)
    }
}
