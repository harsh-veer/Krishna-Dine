package com.krishnadine.staff

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat

/** Notification channels, phone checks and the backup alarm notification. */
object Alarms {
    const val CH_ALARM = "order_alarm_v1"
    // v2: the backup tone now plays as a notification sound, so Silent / Vibrate / DND mute it.
    // (Android never lets an app change a channel's sound once made, hence the new id.)
    const val CH_FALLBACK = "order_alarm_backup_v2"
    private const val OLD_FALLBACK = "order_alarm_backup_v1"
    const val FALLBACK_ID = 5151
    const val CH_INFO = "owner_info_v1"
    const val INFO_ID = 5252

    val alarmAudio: AudioAttributes = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_ALARM)
        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
        .build()

    /** Backup tone: a notification sound, which the phone mutes on Silent and Do Not Disturb. */
    private val notificationAudio: AudioAttributes = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_NOTIFICATION_EVENT)
        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
        .build()

    fun soundUri(c: Context): Uri = Uri.parse("android.resource://${c.packageName}/${R.raw.order_alarm}")

    fun createChannels(c: Context) {
        val nm = c.getSystemService(NotificationManager::class.java)
        // Main channel: silent itself, because AlarmService plays the looping tone and vibrates.
        val main = NotificationChannel(CH_ALARM, c.getString(R.string.channel_alarm), NotificationManager.IMPORTANCE_HIGH).apply {
            description = c.getString(R.string.channel_alarm_desc)
            setSound(null, null)
            enableVibration(false)
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            setBypassDnd(true)
        }
        // Backup channel: used only if the phone refuses to start the alarm service. The tone
        // repeats (FLAG_INSISTENT) until the notification is opened or dismissed. It plays as a
        // notification sound, so the phone keeps it quiet on Silent / Vibrate / Do Not Disturb.
        val backup = NotificationChannel(CH_FALLBACK, c.getString(R.string.channel_fallback), NotificationManager.IMPORTANCE_HIGH).apply {
            description = c.getString(R.string.channel_fallback_desc)
            setSound(soundUri(c), notificationAudio)
            enableVibration(true)
            vibrationPattern = longArrayOf(0, 800, 400, 800, 400, 800)
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        }
        // Owner updates (WhatsApp bill / thank-you / sorry sent): normal sound, not an alarm.
        val info = NotificationChannel(CH_INFO, "Owner updates", NotificationManager.IMPORTANCE_DEFAULT).apply {
            description = "WhatsApp messages sent to customers, and ones that failed"
        }
        nm.createNotificationChannels(listOf(main, backup, info))
        runCatching { nm.deleteNotificationChannel(OLD_FALLBACK) }
    }

    // ---- Checks shown on the setup screen and to the web panels

    fun notificationsOk(c: Context): Boolean {
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(c, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return false
        val nmc = NotificationManagerCompat.from(c)
        if (!nmc.areNotificationsEnabled()) return false
        val ch = c.getSystemService(NotificationManager::class.java).getNotificationChannel(CH_ALARM)
        return ch == null || ch.importance >= NotificationManager.IMPORTANCE_HIGH
    }

    fun fullScreenOk(c: Context): Boolean =
        Build.VERSION.SDK_INT < 34 || c.getSystemService(NotificationManager::class.java).canUseFullScreenIntent()

    fun batteryOk(c: Context): Boolean =
        c.getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(c.packageName)

    // ---- Backup alarm

    fun showBackup(c: Context, a: Alert) {
        if (!notificationsOk(c)) return
        val full = PendingIntent.getActivity(
            c, a.id.hashCode(),
            a.putInto(Intent(c, AlarmActivity::class.java)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_USER_ACTION),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val n = NotificationCompat.Builder(c, CH_FALLBACK)
            .setSmallIcon(R.drawable.ic_stat_order)
            .setColor(0xFF5C2A12.toInt())
            .setContentTitle("🔔 ${a.title}")
            .setContentText(a.body)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setFullScreenIntent(full, true)
            .setContentIntent(full)
            .setAutoCancel(true)
            .build()
        n.flags = n.flags or Notification.FLAG_INSISTENT
        try {
            NotificationManagerCompat.from(c).notify(a.id, FALLBACK_ID, n)
        } catch (_: SecurityException) {
            // Notifications not allowed: nothing more we can do; the setup screen shows this.
        }
    }

    fun cancelBackup(c: Context, id: String?) {
        val nmc = NotificationManagerCompat.from(c)
        if (id != null) nmc.cancel(id, FALLBACK_ID)
        else c.getSystemService(NotificationManager::class.java).activeNotifications
            .filter { it.id == FALLBACK_ID }.forEach { nmc.cancel(it.tag, FALLBACK_ID) }
    }

    // ---- Plain owner updates

    fun showInfo(c: Context, title: String, body: String, url: String, tag: String) {
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(c, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        val key = tag.ifEmpty { "info-${System.currentTimeMillis()}" }
        val open = PendingIntent.getActivity(
            c, key.hashCode(),
            MainActivity.openIntent(c, url.ifEmpty { "/admin/orders" }, stopAlarm = false).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val n = NotificationCompat.Builder(c, CH_INFO)
            .setSmallIcon(R.drawable.ic_stat_order)
            .setColor(0xFF5C2A12.toInt())
            .setContentTitle(title.ifEmpty { "Krishna Dine" })
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setContentIntent(open)
            .setAutoCancel(true)
            .build()
        try {
            NotificationManagerCompat.from(c).notify(key, INFO_ID, n)
        } catch (_: SecurityException) {
            // Notifications not allowed on this phone.
        }
    }
}
