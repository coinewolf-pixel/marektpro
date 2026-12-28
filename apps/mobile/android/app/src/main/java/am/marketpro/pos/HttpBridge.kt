package am.marketpro.pos

import android.webkit.WebResourceResponse
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

/** Запросы к marketpro.am. Тело ответа страница забирает отдельно: каталог на тысячи товаров не пролезает строкой через мост. */
class HttpBridge(private val emit: (id: Int, type: String, data: String) -> Unit) : WebViewAssetLoader.PathHandler {
    private val pool = Executors.newCachedThreadPool()
    private val running = ConcurrentHashMap<Int, HttpURLConnection>()
    private val bodies = ConcurrentHashMap<Int, ByteArray>()

    fun request(id: Int, json: String) {
        pool.execute {
            try {
                val request = JSONObject(json)
                val connection = URL(request.getString("url")).openConnection() as HttpURLConnection
                running[id] = connection
                connection.requestMethod = request.getString("method")
                connection.connectTimeout = CONNECT_TIMEOUT_MS
                connection.readTimeout = READ_TIMEOUT_MS
                val headers = request.getJSONObject("headers")
                for (name in headers.keys()) connection.setRequestProperty(name, headers.getString(name))
                if (!request.isNull("body")) {
                    connection.doOutput = true
                    connection.outputStream.use { it.write(request.getString("body").toByteArray()) }
                }
                val status = connection.responseCode
                val stream = if (status >= 400) connection.errorStream else connection.inputStream
                bodies[id] = stream?.use { it.readBytes() } ?: ByteArray(0)
                val answer = JSONObject()
                for ((name, values) in connection.headerFields) if (name != null) answer.put(name.lowercase(), values.joinToString(", "))
                if (running.containsKey(id)) emit(id, "done", JSONObject().put("status", status).put("headers", answer).toString()) else bodies.remove(id)
            } catch (error: Exception) {
                bodies.remove(id)
                if (running.containsKey(id)) emit(id, "error", error.message ?: error.toString())
            } finally {
                running.remove(id)?.disconnect()
            }
        }
    }

    fun abort(id: Int) {
        val connection = running.remove(id) ?: return
        pool.execute { connection.disconnect() }
    }

    override fun handle(path: String): WebResourceResponse {
        val body = path.toIntOrNull()?.let(bodies::remove) ?: return WebResourceResponse("text/plain", null, 404, "Not Found", emptyMap(), null)
        return WebResourceResponse("application/octet-stream", null, body.inputStream())
    }

    private companion object {
        const val CONNECT_TIMEOUT_MS = 15_000
        const val READ_TIMEOUT_MS = 60_000
    }
}
