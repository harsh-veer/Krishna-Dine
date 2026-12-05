package com.krishnadine.staff

import android.content.Intent

/** One order that is ringing. */
data class Alert(val id: String, val title: String, val body: String, val url: String, val test: Boolean) {
    fun putInto(i: Intent): Intent = i
        .putExtra(EXTRA_ID, id).putExtra(EXTRA_TITLE, title).putExtra(EXTRA_BODY, body)
        .putExtra(EXTRA_URL, url).putExtra(EXTRA_TEST, test)

    companion object {
        const val EXTRA_ID = "kd_alert_id"
        const val EXTRA_TITLE = "kd_alert_title"
        const val EXTRA_BODY = "kd_alert_body"
        const val EXTRA_URL = "kd_alert_url"
        const val EXTRA_TEST = "kd_alert_test"

        fun from(i: Intent?): Alert? {
            val id = i?.getStringExtra(EXTRA_ID) ?: return null
            return Alert(
                id,
                i.getStringExtra(EXTRA_TITLE) ?: "New order",
                i.getStringExtra(EXTRA_BODY) ?: "",
                i.getStringExtra(EXTRA_URL) ?: "/login",
                i.getBooleanExtra(EXTRA_TEST, false),
            )
        }

        fun fromData(d: Map<String, String>): Alert {
            val test = d["type"] == "test"
            val id = d["orderId"].orEmpty().ifEmpty { "alert-${System.currentTimeMillis()}" }
            return Alert(
                id = id,
                title = d["title"].orEmpty().ifEmpty { if (test) "Test order alarm" else "New order" },
                body = d["body"].orEmpty().ifEmpty { if (test) "Order alarms are working on this phone." else "Open the app to see it." },
                url = d["url"].orEmpty().ifEmpty { "/login" },
                test = test,
            )
        }
    }
}
