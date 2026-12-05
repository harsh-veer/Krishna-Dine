package com.krishnadine.staff

import android.app.KeyguardManager
import android.content.Intent
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback

/** Big red "New order" screen, shown over the lock screen while the alarm rings. */
class AlarmActivity : ComponentActivity() {

    private lateinit var title: TextView
    private lateinit var body: TextView
    private lateinit var more: TextView
    private val refresh: () -> Unit = { render() }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        showOverLockScreen()
        handleBackupAlert(intent)

        val white = Color.WHITE
        val col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(dp(24), dp(48), dp(24), dp(32))
        }
        col.addView(text("🔔", 72f, white).apply { gravity = Gravity.CENTER })
        title = text("", 32f, white, bold = true).apply { gravity = Gravity.CENTER }
        body = text("", 20f, 0xFFFFE0E0.toInt()).apply { gravity = Gravity.CENTER; setPadding(0, dp(8), 0, 0) }
        more = text("", 18f, white, bold = true).apply { gravity = Gravity.CENTER; setPadding(0, dp(12), 0, 0) }
        col.addView(title)
        col.addView(body)
        col.addView(more)
        col.addView(bigButton("Open order · ऑर्डर खोलें", white, 0xFFC62828.toInt()) { openOrder() })
        col.addView(bigButton("Stop ringing · घंटी बंद करें", 0xFF7F0000.toInt(), white) { stop() })
        col.addView(text("Accept the order in the app to stop the alarm on every phone.\nऑर्डर Accept करते ही सभी फ़ोन की घंटी बंद हो जाएगी।", 14f, 0xFFFFE0E0.toInt()).apply {
            gravity = Gravity.CENTER; setPadding(0, dp(20), 0, 0)
        })
        setContentView(ScrollView(this).apply { setBackgroundColor(0xFFC62828.toInt()); isFillViewport = true; addView(col) })

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() = stop()
        })
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleBackupAlert(intent)
        render()
    }

    /** Opened from the backup notification: the app is now in front, so the real alarm may start. */
    private fun handleBackupAlert(i: Intent?) {
        val a = Alert.from(i) ?: return
        Alarms.cancelBackup(this, a.id)
        AlarmService.ring(this, a)
    }

    override fun onStart() {
        super.onStart()
        AlarmService.listeners.add(refresh)
        render()
    }

    override fun onStop() {
        AlarmService.listeners.remove(refresh)
        super.onStop()
    }

    private fun render() {
        val list = AlarmService.active()
        if (list.isEmpty()) {
            // Give a just-started service a moment before closing an empty screen.
            window.decorView.postDelayed({ if (AlarmService.active().isEmpty() && !isFinishing) finish() }, 1500)
            if (title.text.isEmpty()) title.text = "New order"
            return
        }
        val a = list.last()
        title.text = a.title
        body.text = a.body
        more.text = if (list.size > 1) "+ ${list.size - 1} more waiting" else ""
    }

    private fun stop() {
        AlarmService.stopAll(this)
        finish()
    }

    private fun openOrder() {
        val url = AlarmService.active().lastOrNull()?.url
        AlarmService.stopAll(this)
        val open = { startActivity(MainActivity.openIntent(this, url, stopAlarm = false)); finish() }
        val km = getSystemService(KeyguardManager::class.java)
        if (Build.VERSION.SDK_INT >= 26 && km.isKeyguardLocked) {
            km.requestDismissKeyguard(this, object : KeyguardManager.KeyguardDismissCallback() {
                override fun onDismissSucceeded() = open()
                override fun onDismissCancelled() {}
                override fun onDismissError() = open()
            })
        } else open()
    }

    @Suppress("DEPRECATION")
    private fun showOverLockScreen() {
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        } else {
            window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
        }
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }
}
