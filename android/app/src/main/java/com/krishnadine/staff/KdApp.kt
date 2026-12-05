package com.krishnadine.staff

import android.app.Application

class KdApp : Application() {
    override fun onCreate() {
        super.onCreate()
        Alarms.createChannels(this)
        // When a new-order message wakes the app from scratch, Firebase must be ready before the
        // message is handled. Its settings were saved the first time a staff member signed in.
        FirebaseSetup.initFromCache(this)
    }
}
