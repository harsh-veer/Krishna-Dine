package com.krishnadine.staff

import android.Manifest
import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.ViewGroup
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import org.json.JSONObject

/**
 * The staff panels (owner, kitchen, waiter) of the Krishna Dine website, inside the app.
 * Customers keep ordering from the QR code in their own browser; this app is for staff only.
 */
class MainActivity : ComponentActivity() {

    companion object {
        private const val EXTRA_PATH = "kd_path"
        private const val EXTRA_STOP = "kd_stop_alarm"

        fun openIntent(c: Context, path: String?, stopAlarm: Boolean): Intent =
            Intent(c, MainActivity::class.java)
                .putExtra(EXTRA_PATH, path ?: "")
                .putExtra(EXTRA_STOP, stopAlarm)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    }

    lateinit var web: WebView
        private set
    private val siteUri: Uri = Uri.parse(BuildConfig.SITE_URL)

    /** Host of the page now showing; the JavaScript bridge only answers our own site. */
    @Volatile
    var currentHost: String? = null
        private set

    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private val pickFile = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
        fileCallback?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(r.resultCode, r.data))
        fileCallback = null
    }
    private val askNotifications = registerForActivityResult(ActivityResultContracts.RequestPermission()) { maybeOpenSetup() }

    fun isOurSite(host: String?): Boolean = host != null && host.equals(siteUri.host, ignoreCase = true)

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        web = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.cacheMode = WebSettings.LOAD_DEFAULT
            settings.setSupportZoom(false)
            settings.userAgentString = settings.userAgentString + " KrishnaDineStaffApp/" + BuildConfig.VERSION_NAME
            addJavascriptInterface(NativeBridge(this@MainActivity), "KrishnaDineApp")
            webViewClient = Client()
            webChromeClient = Chrome()
        }
        val root = FrameLayout(this).apply {
            setBackgroundColor(0xFF5C2A12.toInt())
            addView(web, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        }
        // Android 15 draws apps edge to edge: keep the site clear of the status bar and keyboard.
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime())
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }
        setContentView(root)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (web.canGoBack()) web.goBack() else finish()
            }
        })

        if (savedInstanceState != null) web.restoreState(savedInstanceState)
        else web.loadUrl(urlFor(intent.getStringExtra(EXTRA_PATH)))
        if (intent.getBooleanExtra(EXTRA_STOP, false)) AlarmService.stopAll(this)

        if (savedInstanceState == null) {
            if (Build.VERSION.SDK_INT >= 33 && !Alarms.notificationsOk(this)) askNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
            else maybeOpenSetup()
        }
    }

    /** First start (or anything missing later): show the phone setup checklist once per launch. */
    private fun maybeOpenSetup() {
        if (!Alarms.notificationsOk(this) || !Alarms.fullScreenOk(this) || !Alarms.batteryOk(this) || !Prefs.setupShown(this)) {
            Prefs.setSetupShown(this)
            startActivity(Intent(this, SetupActivity::class.java))
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (intent.getBooleanExtra(EXTRA_STOP, false)) AlarmService.stopAll(this)
        val path = intent.getStringExtra(EXTRA_PATH)
        if (!path.isNullOrEmpty()) web.loadUrl(urlFor(path))
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        web.saveState(outState)
    }

    private fun urlFor(path: String?): String {
        val p = path?.takeIf { it.startsWith("/") } ?: "/login"
        return BuildConfig.SITE_URL.trimEnd('/') + p
    }

    /** Sends an event to the website: window 'kd-native' with `detail`. */
    fun dispatchToPage(detail: JSONObject) = runOnUiThread {
        web.evaluateJavascript("window.dispatchEvent(new CustomEvent('kd-native',{detail:$detail}));", null)
    }

    private inner class Client : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val uri = request.url
            if ((uri.scheme == "https" || uri.scheme == "http") && isOurSite(uri.host)) return false
            // WhatsApp bill links, UPI, phone numbers and other sites open in their own apps.
            openOutside(uri)
            return true
        }

        override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
            currentHost = url?.let { Uri.parse(it).host }
        }

        override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) {
            currentHost = url?.let { Uri.parse(it).host }
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (!request.isForMainFrame) return
            val retry = BuildConfig.SITE_URL.trimEnd('/') + "/login"
            view.loadDataWithBaseURL(
                null,
                """<html><body style="font-family:sans-serif;background:#FFF8EC;color:#3B1A0B;padding:32px;text-align:center">
                   <h2>No internet</h2><p>Krishna Dine could not load. Check Wi-Fi or mobile data.</p>
                   <p>इंटरनेट नहीं है। Wi-Fi या मोबाइल डेटा जाँचें।</p>
                   <p><a href="$retry" style="display:inline-block;background:#5C2A12;color:#fff;padding:14px 28px;border-radius:14px;text-decoration:none;font-weight:bold">Try again</a></p>
                   </body></html>""",
                "text/html", "utf-8", null,
            )
        }
    }

    private inner class Chrome : WebChromeClient() {
        override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
            fileCallback?.onReceiveValue(null)
            fileCallback = callback
            return try {
                pickFile.launch(params.createIntent())
                true
            } catch (_: ActivityNotFoundException) {
                fileCallback = null
                false
            }
        }
    }

    private fun openOutside(uri: Uri) {
        try {
            val i = if (uri.scheme == "intent") Intent.parseUri(uri.toString(), Intent.URI_INTENT_SCHEME)
                .apply { addCategory(Intent.CATEGORY_BROWSABLE); component = null; selector = null }
            else Intent(Intent.ACTION_VIEW, uri)
            startActivity(i)
        } catch (_: Exception) {
            Toast.makeText(this, "No app on this phone can open this link", Toast.LENGTH_LONG).show()
        }
    }

    override fun onResume() {
        super.onResume()
        web.onResume()
        // Let the panel refresh its alarm status (permissions may have changed in Settings).
        dispatchToPage(JSONObject().put("kind", "resume"))
    }

    override fun onDestroy() {
        fileCallback?.onReceiveValue(null)
        web.destroy()
        super.onDestroy()
    }
}
