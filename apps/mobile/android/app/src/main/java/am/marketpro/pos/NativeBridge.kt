package am.marketpro.pos

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.webkit.JavascriptInterface
import org.json.JSONObject

/** Всё, что страница кассы может попросить у телефона. Список совпадает с src/native.ts. */
class NativeBridge(private val activity: MainActivity, private val sql: SqlBridge, private val tcp: TcpBridge, private val http: HttpBridge) {
    @JavascriptInterface
    fun info(): String = JSONObject().put("version", BuildConfig.VERSION_NAME).put("fromPlay", installer() == "com.android.vending").toString()

    @JavascriptInterface
    fun sql(statement: String, params: String): String = sql.run(statement, params)

    @JavascriptInterface
    fun batch(work: String): String = sql.batch(work)

    @JavascriptInterface
    fun networks(): String = tcp.networks()

    @JavascriptInterface
    fun tcpOpen(id: Int, host: String, port: Int) = tcp.open(id, host, port)

    @JavascriptInterface
    fun tcpWrite(id: Int, base64: String) = tcp.write(id, base64)

    @JavascriptInterface
    fun tcpClose(id: Int) = tcp.close(id)

    @JavascriptInterface
    fun http(id: Int, request: String) = http.request(id, request)

    @JavascriptInterface
    fun httpAbort(id: Int) = http.abort(id)

    @JavascriptInterface
    fun openUrl(url: String) {
        val uri = Uri.parse(url)
        if (uri.scheme !in setOf("https", "http", "tel", "mailto")) return
        activity.runOnUiThread { runCatching { activity.startActivity(Intent(Intent.ACTION_VIEW, uri)) } }
    }

    @JavascriptInterface
    fun printHtml(html: String, widthMm: Int, heightMm: Int) = activity.runOnUiThread { activity.printLabels(html, widthMm, heightMm) }

    @Suppress("DEPRECATION")
    private fun installer(): String? =
        runCatching {
            val packages = activity.packageManager
            if (Build.VERSION.SDK_INT >= 30) packages.getInstallSourceInfo(activity.packageName).installingPackageName
            else packages.getInstallerPackageName(activity.packageName)
        }.getOrNull()
}
