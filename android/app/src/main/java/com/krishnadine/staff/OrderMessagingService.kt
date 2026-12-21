package com.krishnadine.staff

import android.util.Log
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import org.json.JSONObject

/**
 * Receives the server's high-priority data messages, even with the phone locked or the app closed:
 *  - "new-order" / "test": start the looping alarm
 *  - "order-handled": someone accepted the order, stop ringing for it on this phone
 *  - "info": a plain notification for the owner (e.g. a WhatsApp bill reached a customer), no alarm
 */
class OrderMessagingService : FirebaseMessagingService() {

    override fun onMessageReceived(message: RemoteMessage) {
        val d = message.data
        Log.i("KdFcm", "message ${d["type"]} ${d["orderId"]}")
        when (d["type"]) {
            "new-order", "test" -> {
                val alert = Alert.fromData(d)
                // The server repeats the message every 30 s while nobody has accepted the order,
                // in case one was lost. Ring once per order; Stop on this phone means stop.
                if (Prefs.wasSeen(this, alert.id)) return
                Prefs.markSeen(this, alert.id)
                AlarmService.ring(this, alert)
            }
            "info" -> Alarms.showInfo(this, d["title"].orEmpty(), d["body"].orEmpty(), d["url"].orEmpty(), d["tag"].orEmpty())
            "order-handled" -> {
                val id = d["orderId"].orEmpty()
                if (id.isNotEmpty()) {
                    Prefs.markSeen(this, id)
                    AlarmService.handled(this, id)
                }
            }
        }
    }

    /** Google replaced this phone's token: tell the server, proving it with the old token. */
    override fun onNewToken(token: String) {
        val old = Prefs.token(this)
        Prefs.setToken(this, token)
        val api = Prefs.apiBase(this)
        if (!old.isNullOrEmpty() && old != token && !api.isNullOrEmpty()) {
            Thread {
                Http.postJson("$api/api/push/fcm/renew", JSONObject().put("oldToken", old).put("token", token))
            }.start()
        }
    }
}
