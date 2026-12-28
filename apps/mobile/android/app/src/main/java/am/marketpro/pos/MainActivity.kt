package am.marketpro.pos

import android.Manifest
import android.annotation.SuppressLint
import android.content.pm.PackageManager
import android.os.Bundle
import android.print.PrintAttributes
import android.print.PrintManager
import android.view.WindowManager
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewAssetLoader.AssetsPathHandler
import org.json.JSONObject

/** Одно окно с кассой. Сама касса та же, что на Windows, и лежит внутри приложения: без интернета она открывается и продаёт. */
class MainActivity : ComponentActivity() {
    private lateinit var page: WebView
    private var printing: WebView? = null
    private var cameraRequest: PermissionRequest? = null
    private val askCamera = registerForActivityResult(ActivityResultContracts.RequestPermission()) { allowed ->
        cameraRequest?.let { if (allowed) it.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) else it.deny() }
        cameraRequest = null
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)

        page = WebView(this)
        page.setBackgroundColor(ContextCompat.getColor(this, R.color.background))
        page.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = false
            textZoom = 100
        }
        val http = HttpBridge { id, type, data -> emit("http", id, type, data) }
        val tcp = TcpBridge(this) { id, type, data -> emit("tcp", id, type, data) }
        page.addJavascriptInterface(NativeBridge(this, database(), tcp, http), "MpNative")
        page.webViewClient = client(http)
        page.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) = runOnUiThread { onCamera(request) }
        }

        val root = FrameLayout(this)
        root.setBackgroundColor(ContextCompat.getColor(this, R.color.background))
        root.addView(page, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        // страница не заходит под строку состояния, кнопки Android и клавиатуру
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val edge = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            view.setPadding(edge.left, edge.top, edge.right, edge.bottom)
            WindowInsetsCompat.CONSUMED
        }
        setContentView(root)
        WindowCompat.getInsetsController(window, root).isAppearanceLightStatusBars = false

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                // «Назад» закрывает окно внутри кассы, а не саму кассу посреди продажи
                page.evaluateJavascript("window.mpBack ? window.mpBack() : false") { handled -> if (handled != "true") moveTaskToBack(true) }
            }
        })
        page.loadUrl("$ORIGIN/index.html")
    }

    /** Повторный запуск окна в том же процессе берёт уже открытую базу: два подключения мешали бы друг другу. */
    private fun database(): SqlBridge = opened ?: SqlBridge(getDatabasePath("marketpro.sqlite")).also { opened = it }

    private fun client(http: HttpBridge) = object : WebViewClient() {
        private val files = AssetsPathHandler(this@MainActivity)
        private val loader = WebViewAssetLoader.Builder()
            .addPathHandler("/native/http/", http)
            .addPathHandler("/") { path -> files.handle("www/$path") }
            .build()

        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? = loader.shouldInterceptRequest(request.url)

        /** Чужая страница получила бы мост к базе и ՀԴՄ, поэтому внутри открывается только касса. */
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = !request.url.toString().startsWith("$ORIGIN/")

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            // телефону не хватило памяти: открываем кассу заново, чеки и корзины лежат в базе
            recreate()
            return true
        }
    }

    private fun onCamera(request: PermissionRequest) {
        if (request.origin.toString().trimEnd('/') != ORIGIN || PermissionRequest.RESOURCE_VIDEO_CAPTURE !in request.resources) return request.deny()
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            return request.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE))
        }
        cameraRequest?.deny()
        cameraRequest = request
        askCamera.launch(Manifest.permission.CAMERA)
    }

    private fun emit(channel: String, id: Int, type: String, data: String) {
        page.post { page.evaluateJavascript("mpEvent('$channel',$id,'$type',${JSONObject.quote(data)})", null) }
    }

    fun printLabels(html: String, widthMm: Int, heightMm: Int) {
        val sheet = WebView(this)
        printing = sheet // пока Android готовит печать, страницу нельзя отпускать
        sheet.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView, url: String?) {
                val size = PrintAttributes.MediaSize("marketpro_label", "$widthMm × $heightMm", mils(widthMm), mils(heightMm))
                val attributes = PrintAttributes.Builder().setMediaSize(size).setMinMargins(PrintAttributes.Margins.NO_MARGINS).build()
                (getSystemService(PRINT_SERVICE) as PrintManager).print("MarketPro", view.createPrintDocumentAdapter("MarketPro"), attributes)
            }
        }
        sheet.loadDataWithBaseURL(null, html, "text/html", "utf-8", null)
    }

    override fun onDestroy() {
        page.destroy()
        super.onDestroy()
    }

    private companion object {
        const val ORIGIN = "https://appassets.androidplatform.net"
        var opened: SqlBridge? = null

        /** Тысячные доли дюйма: в них Android измеряет бумагу. */
        fun mils(mm: Int): Int = Math.round(mm / 25.4f * 1000)
    }
}
