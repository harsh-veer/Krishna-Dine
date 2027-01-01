package com.krishnadine.staff

import android.app.PendingIntent
import android.app.NotificationManager
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import kotlin.math.roundToInt

/**
 * Rings like an alarm clock: a looping tone on the ALARM volume, vibration, and a full-screen
 * "New order" screen over the lock screen. Keeps ringing until the order is accepted (server sends
 * "order-handled"), someone taps Stop, or 10 minutes pass.
 *
 * Follows the phone's sound setting (owner's request): on Silent or Do Not Disturb there is no
 * tone and no vibration, on Vibrate only vibration. The alert still shows. If the setting changes
 * while an order is ringing, the sound follows it straight away.
 */
class AlarmService : Service() {

    companion object {
        private const val TAG = "KdAlarm"
        private const val NOTIF_ID = 4242
        private const val MAX_RING_MS = 10L * 60 * 1000
        const val ACTION_RING = "com.krishnadine.staff.RING"
        const val ACTION_STOP = "com.krishnadine.staff.STOP"

        private val main = Handler(Looper.getMainLooper())

        @Volatile
        private var instance: AlarmService? = null

        /** Screens that show the ringing orders (AlarmActivity) refresh through this. Main thread. */
        val listeners = mutableSetOf<() -> Unit>()

        fun active(): List<Alert> = instance?.alerts?.values?.toList().orEmpty()

        fun ring(c: Context, a: Alert) {
            val i = a.putInto(Intent(c, AlarmService::class.java).setAction(ACTION_RING))
            try {
                ContextCompat.startForegroundService(c, i)
            } catch (e: Exception) {
                // Android refused to start the alarm from the background (battery restrictions).
                // The backup notification still plays the alarm tone over and over.
                Log.w(TAG, "could not start alarm service, using backup notification", e)
                Alarms.showBackup(c, a)
            }
        }

        /** The order was accepted somewhere: stop ringing for it. */
        fun handled(c: Context, id: String) {
            Alarms.cancelBackup(c, id)
            main.post { instance?.remove(id) }
        }

        /** Stop button: silence everything on this phone. */
        fun stopAll(c: Context) {
            Alarms.cancelBackup(c, null)
            main.post { instance?.stopEverything() }
        }

        private fun notifyListeners() = listeners.toList().forEach { runCatching { it() } }
    }

    private val alerts = LinkedHashMap<String, Alert>()
    private var player: MediaPlayer? = null
    private var vibrator: Vibrator? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var savedVolume = -1
    private var ringing = false
    private val timeout = Runnable { stopEverything() }

    /** Phone switched to/from Silent, Vibrate or Do Not Disturb while ringing. */
    private val ringerWatch = object : BroadcastReceiver() {
        override fun onReceive(c: Context?, i: Intent?) {
            if (ringing) applyRinger()
        }
    }
    private var watching = false

    override fun onCreate() {
        super.onCreate()
        instance = this
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_RING -> {
                val a = Alert.from(intent)
                if (a != null) alerts[a.id] = a
                goForeground() // must happen within seconds of startForegroundService
                if (alerts.isEmpty()) {
                    stopEverything()
                } else {
                    a?.let { Alarms.cancelBackup(this, it.id) }
                    startRinging()
                    main.removeCallbacks(timeout)
                    main.postDelayed(timeout, MAX_RING_MS)
                    notifyListeners()
                }
            }
            ACTION_STOP -> stopEverything()
            else -> if (alerts.isEmpty()) stopEverything()
        }
        return START_NOT_STICKY
    }

    private fun goForeground() {
        val type = if (Build.VERSION.SDK_INT >= 29) ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK else 0
        ServiceCompat.startForeground(this, NOTIF_ID, buildNotification(), type)
    }

    private fun buildNotification(): android.app.Notification {
        val latest = alerts.values.lastOrNull()
        val title = when {
            alerts.size > 1 -> "🔔 ${alerts.size} new orders waiting"
            latest != null -> "🔔 ${latest.title}"
            else -> "Krishna Dine"
        }
        val text = latest?.body ?: ""
        val flags = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        val full = PendingIntent.getActivity(
            this, 1,
            Intent(this, AlarmActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_USER_ACTION),
            flags,
        )
        val stop = PendingIntent.getService(this, 2, Intent(this, AlarmService::class.java).setAction(ACTION_STOP), flags)
        val open = PendingIntent.getActivity(this, 3, MainActivity.openIntent(this, latest?.url, stopAlarm = true), flags)
        return NotificationCompat.Builder(this, Alarms.CH_ALARM)
            .setSmallIcon(R.drawable.ic_stat_order)
            .setColor(0xFF5C2A12.toInt())
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setFullScreenIntent(full, true)
            .setContentIntent(full)
            .addAction(0, "Stop ringing · बंद करें", stop)
            .addAction(0, "Open order · खोलें", open)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build()
    }

    private fun startRinging() {
        if (wakeLock?.isHeld != true) {
            wakeLock = getSystemService(PowerManager::class.java)
                .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "kdstaff:alarm")
                .apply { acquire(MAX_RING_MS + 5000) }
        }
        ringing = true
        watchRinger()
        applyRinger()
    }

    /** Sound and vibration as the phone's Silent / Vibrate / Ring setting allows right now. */
    private fun applyRinger() {
        val mode = Ringer.now(this)
        Log.i(TAG, "ringer mode ${Ringer.label(mode)}")
        if (mode == Ringer.RING) {
            if (player?.isPlaying != true) {
                raiseAlarmVolume()
                player = createPlayer()
            }
        } else {
            stopTone()
        }
        if (mode == Ringer.SILENT) stopVibration()
        else if (vibrator == null) startVibration()
    }

    private fun watchRinger() {
        if (watching) return
        val f = IntentFilter(AudioManager.RINGER_MODE_CHANGED_ACTION)
        f.addAction(NotificationManager.ACTION_INTERRUPTION_FILTER_CHANGED)
        ContextCompat.registerReceiver(this, ringerWatch, f, ContextCompat.RECEIVER_NOT_EXPORTED)
        watching = true
    }

    private fun unwatchRinger() {
        if (!watching) return
        runCatching { unregisterReceiver(ringerWatch) }
        watching = false
    }

    private fun stopTone() {
        runCatching { player?.stop() }
        runCatching { player?.release() }
        player = null
        restoreAlarmVolume()
    }

    private fun stopVibration() {
        runCatching { vibrator?.cancel() }
        vibrator = null
    }

    private fun createPlayer(): MediaPlayer? {
        val sources = listOf(Alarms.soundUri(this), RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM))
        for (uri in sources) {
            if (uri == null) continue
            try {
                return MediaPlayer().apply {
                    setAudioAttributes(Alarms.alarmAudio)
                    setDataSource(this@AlarmService, uri)
                    isLooping = true
                    prepare()
                    start()
                }
            } catch (e: Exception) {
                Log.w(TAG, "could not play $uri", e)
            }
        }
        return null
    }

    /** Alarm volume to at least 90 % while ringing; put back afterwards. */
    private fun raiseAlarmVolume() {
        val am = getSystemService(AudioManager::class.java)
        val max = am.getStreamMaxVolume(AudioManager.STREAM_ALARM)
        val cur = am.getStreamVolume(AudioManager.STREAM_ALARM)
        val target = (max * 0.9).roundToInt().coerceAtLeast(1)
        if (cur < target) {
            try {
                am.setStreamVolume(AudioManager.STREAM_ALARM, target, 0)
                savedVolume = cur
            } catch (e: SecurityException) {
                Log.w(TAG, "volume change not allowed (Do Not Disturb)", e)
            }
        }
    }

    private fun restoreAlarmVolume() {
        if (savedVolume < 0) return
        try {
            getSystemService(AudioManager::class.java).setStreamVolume(AudioManager.STREAM_ALARM, savedVolume, 0)
        } catch (_: SecurityException) {
        }
        savedVolume = -1
    }

    @Suppress("DEPRECATION")
    private fun startVibration() {
        val v = if (Build.VERSION.SDK_INT >= 31) getSystemService(VibratorManager::class.java).defaultVibrator
        else getSystemService(Vibrator::class.java)
        if (v == null || !v.hasVibrator()) return
        val effect = VibrationEffect.createWaveform(longArrayOf(0, 800, 400, 800, 1200), 0)
        if (Build.VERSION.SDK_INT >= 33) v.vibrate(effect, VibrationAttributes.createForUsage(VibrationAttributes.USAGE_ALARM))
        else v.vibrate(effect, Alarms.alarmAudio)
        vibrator = v
    }

    private fun remove(id: String) {
        if (alerts.remove(id) == null) return
        if (alerts.isEmpty()) stopEverything() else {
            goForeground()
            notifyListeners()
        }
    }

    private fun releaseSound() {
        ringing = false
        unwatchRinger()
        stopTone()
        stopVibration()
        if (wakeLock?.isHeld == true) runCatching { wakeLock?.release() }
        wakeLock = null
    }

    fun stopEverything() {
        alerts.keys.forEach { Prefs.markSeen(this, it) }
        alerts.clear()
        main.removeCallbacks(timeout)
        releaseSound()
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        stopSelf()
        notifyListeners()
    }

    override fun onDestroy() {
        main.removeCallbacks(timeout)
        releaseSound()
        if (instance === this) instance = null
        notifyListeners()
        super.onDestroy()
    }
}
