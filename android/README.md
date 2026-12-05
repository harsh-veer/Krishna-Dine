# KD Staff: Android app for owner, kitchen and waiter phones

The app opens the normal Krishna Dine staff panels (login, kitchen, waiter, owner) and adds
one thing a website cannot do: **for every new order it rings like an alarm clock**, even when the
phone is locked, the screen is off or another app is open.

- Loud looping alarm tone on the phone's **alarm volume** (rings in silent mode too), with vibration.
- Big red "New order · Table 5" screen over the lock screen, with **Open order** and **Stop ringing**.
- Keeps ringing until someone **accepts** the order (then it stops on every phone by itself),
  someone taps **Stop** on that phone, or 10 minutes pass.
- Customers are not affected: they still order from the QR code in their own browser.

How it works: when an order is placed, the server sends a high-priority Firebase Cloud Messaging
(FCM) message to every signed-in staff phone. Android wakes the app, which starts a foreground
alarm service. When the order is accepted, the server sends "order-handled" and the alarm stops.

Firebase settings are **not** built into the APK. The app gets them from the Krishna Dine server,
so the same APK works as soon as the two Firebase files are added on Render (step 1).

---

## 1. Firebase (once, about 10 minutes, free)

1. Open https://console.firebase.google.com and sign in with the restaurant's Google account.
2. **Create a project** (any name, for example `krishna-dine`). Google Analytics is not needed.
3. On the project page click the **Android** icon ("Add app").
   - Android package name: `com.krishnadine.staff` (exactly this)
   - Click **Register app**, then **Download google-services.json**. Skip the remaining steps.
4. Gear icon → **Project settings** → **Service accounts** → **Generate new private key** →
   **Generate key**. A second `.json` file downloads. Keep it secret: it lets someone send
   notifications to your staff.
5. Render dashboard → the API service (`krishna-dine-api`) → **Environment** → **Secret Files** →
   **Add Secret File** twice:
   - File name `google-services.json`, contents: paste the whole first file.
   - File name `firebase-service-account.json`, contents: paste the whole second file.
   Save, then **Manual Deploy → Deploy latest commit**.

(Alternative to Secret Files: environment variables `FIREBASE_ANDROID_CONFIG` and
`FIREBASE_SERVICE_ACCOUNT` holding the same JSON, raw or base64.)

If the test alarm later says `403 PERMISSION_DENIED` / "API has not been used", open
https://console.cloud.google.com/apis/library/fcm.googleapis.com for the same project and click
**Enable** (new projects have it on already).

## 2. Get the APK

### Easiest: let GitHub build it (no software to install)

1. Copy the `android` folder and the `.github` folder from this zip into the repository folder
   (next to `client` and `server`), together with the other changed files, and push as usual.
2. On github.com open the repository → **Actions**. "Build KD Staff Android app" runs by itself
   (about 5 minutes). If it is not there, open it and click **Run workflow**.
3. When it is green, open the repository's **Releases** → **KD Staff app (latest)** →
   download **krishna-dine-staff.apk**. Each new push to `android/` makes a fresh one.

### Or: build on a Windows PC with Android Studio

1. Install Android Studio from https://developer.android.com/studio (default options).
2. Android Studio → **Open** → choose the `android` folder (the one with `settings.gradle.kts`).
   Wait until the bottom bar says the Gradle sync finished (first time: 5–15 minutes, it downloads
   the Android SDK). Accept any "Install missing platform / Accept licences" prompts.
3. Menu **Build → Build App Bundle(s) / APK(s) → Build APK(s)**. When it finishes click
   **locate**: the file is `android\app\build\outputs\apk\debug\app-debug.apk`.
   (Or in Android Studio's **Terminal** tab: `.\gradlew assembleRelease` →
   `android\app\build\outputs\apk\release\app-release.apk`.)

Both ways sign with the same key (`app/krishna-dine-staff.keystore`), so a newer APK installs
over an older one without losing the login.

## 3. Install on each staff phone

1. Send the APK to the phone (WhatsApp to self, Google Drive, or open the Releases link in Chrome).
2. Tap it. If Android asks, allow **Install unknown apps** for Chrome / Files / WhatsApp, then
   **Install**. (Play Protect may warn "unknown app": tap **More details → Install anyway**.)
3. Open **KD Staff**. Allow notifications. The **Alarm setup** screen opens: make every line green:
   - Allow notifications
   - Show alarm over the lock screen (Android 14+)
   - Battery: Unrestricted
   - Alarm volume up; **Test alarm now** rings it once
   - Xiaomi / Vivo / Oppo / Realme / Samsung: follow the brand line (Autostart ON, lock the app in
     Recent apps)
4. Sign in with that person's staff login. The bell button at the top turns to **Alerts on**.
5. Bell → **Send a test alert** → lock the phone straight away. Within a few seconds it should ring
   with the red New order screen. Tap **Stop ringing**.

Signing out stops alarms on that phone. Each phone rings for every new order (owner, kitchen and
waiter alike); accepting the order on any phone stops all of them.

## Notes

- Website address: `kdSiteUrl` in `gradle.properties` (default `https://krishna-dine.vercel.app`).
  Change it only if the site moves, then rebuild.
- Your own signing key (optional): put a base64 keystore and passwords in the GitHub repository
  secrets `KD_KEYSTORE_BASE64`, `KD_KEYSTORE_PASSWORD`, `KD_KEY_ALIAS`, `KD_KEY_PASSWORD`.
  Phones then need the app uninstalled once before installing the newly signed one.
- Downloads (PDF/CSV reports) are saved in `Downloads/Krishna Dine` on the phone.
- WhatsApp bill links, UPI and phone links open in their own apps.
- iPhone: not covered by this app. iPhones keep using the installed website (Web Push).
