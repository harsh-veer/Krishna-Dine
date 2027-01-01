package com.krishnadine.staff

import android.app.NotificationManager
import android.content.Context
import android.media.AudioManager

/**
 * What the phone's own sound setting allows for an order alert.
 *  - SILENT: phone on Silent, or Do Not Disturb on -> no sound, no vibration (the alert still shows)
 *  - VIBRATE: phone on Vibrate -> vibration only
 *  - RING: normal -> alarm tone + vibration
 */
enum class Ringer { SILENT, VIBRATE, RING;

    companion object {
        fun now(c: Context): Ringer {
            val nm = c.getSystemService(NotificationManager::class.java)
            val filter = nm?.currentInterruptionFilter ?: NotificationManager.INTERRUPTION_FILTER_UNKNOWN
            if (filter == NotificationManager.INTERRUPTION_FILTER_PRIORITY ||
                filter == NotificationManager.INTERRUPTION_FILTER_ALARMS ||
                filter == NotificationManager.INTERRUPTION_FILTER_NONE) return SILENT
            return when (c.getSystemService(AudioManager::class.java)?.ringerMode) {
                AudioManager.RINGER_MODE_SILENT -> SILENT
                AudioManager.RINGER_MODE_VIBRATE -> VIBRATE
                else -> RING
            }
        }

        /** For the web panels and the setup screen. */
        fun label(r: Ringer): String = when (r) {
            SILENT -> "silent"
            VIBRATE -> "vibrate"
            RING -> "ring"
        }
    }
}
