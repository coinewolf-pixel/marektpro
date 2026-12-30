package am.marketpro.pos

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.util.Base64
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.Socket
import java.net.SocketTimeoutException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import org.json.JSONArray
import org.json.JSONObject

/** Соединения с ՀԴՄ и принтером чеков в сети магазина. */
class TcpBridge(context: Context, private val emit: (id: Int, type: String, data: String) -> Unit) {
    private class Link(val socket: Socket, val writer: ExecutorService) {
        @Volatile var closed = false
    }

    private val connectivity = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
    private val links = ConcurrentHashMap<Int, Link>()

    fun open(id: Int, host: String, port: Int) {
        val link = Link(Socket(), Executors.newSingleThreadExecutor())
        links[id] = link
        link.writer.execute {
            try {
                val address = InetAddress.getByName(host)
                networkOf(address)?.bindSocket(link.socket)
                link.socket.tcpNoDelay = true
                link.socket.connect(InetSocketAddress(address, port), CONNECT_TIMEOUT_MS)
                emit(id, "connect", "")
                Thread { read(id, link) }.start()
            } catch (error: Exception) {
                fail(id, link, error)
            }
        }
    }

    fun write(id: Int, base64: String) {
        val link = links[id] ?: return
        link.writer.execute {
            try {
                link.socket.getOutputStream().apply { write(Base64.decode(base64, Base64.NO_WRAP)); flush() }
            } catch (error: Exception) {
                fail(id, link, error)
            }
        }
    }

    /** Закрытие стоит в той же очереди, что и запись: чек, отправленный перед ним, уйдёт целиком. */
    fun close(id: Int) {
        val link = links.remove(id) ?: return
        link.closed = true
        if (!link.socket.isConnected) runCatching { link.socket.close() }
        link.writer.execute { runCatching { link.socket.close() } }
        link.writer.shutdown()
    }

    private fun read(id: Int, link: Link) {
        val buffer = ByteArray(16 * 1024)
        try {
            val input = link.socket.getInputStream()
            while (true) {
                val size = input.read(buffer)
                if (size < 0) break
                emit(id, "data", Base64.encodeToString(buffer, 0, size, Base64.NO_WRAP))
            }
            if (!link.closed) {
                close(id)
                emit(id, "close", "")
            }
        } catch (error: Exception) {
            fail(id, link, error)
        }
    }

    private fun fail(id: Int, link: Link, error: Exception) {
        if (link.closed) return
        close(id)
        val text = error.message ?: error.toString()
        val code = if (error is SocketTimeoutException) "ETIMEDOUT" else Regex("E[A-Z]{4,}").find(text)?.value ?: "EIO"
        emit(id, "error", "$code $text")
    }

    /**
     * Wi-Fi магазина часто без интернета, и телефон уводит соединения в мобильную сеть, где ՀԴՄ нет.
     * Поэтому соединение привязываем к той сети, в адресах которой находится аппарат. У мобильной сети
     * адреса бывают такие же, как в магазине, а ՀԴՄ там нет: её берём, только если другой не нашлось.
     */
    @Suppress("DEPRECATION")
    private fun networkOf(address: InetAddress): Network? =
        connectivity.allNetworks
            .filter { network -> connectivity.getLinkProperties(network)?.linkAddresses.orEmpty().any { sameNetwork(it.address, address, it.prefixLength) } }
            .minByOrNull { network -> if (connectivity.getNetworkCapabilities(network)?.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) == true) 1 else 0 }

    fun networks(): String {
        val list = JSONArray()
        for (device in NetworkInterface.getNetworkInterfaces()) {
            if (!device.isUp || device.isLoopback || MOBILE.any(device.name::startsWith)) continue
            for (item in device.interfaceAddresses) {
                val address = item.address as? Inet4Address ?: continue
                if (!address.isSiteLocalAddress) continue
                list.put(JSONObject().put("name", device.name).put("address", address.hostAddress).put("netmask", netmask(item.networkPrefixLength.toInt())))
            }
        }
        return list.toString()
    }

    private companion object {
        const val CONNECT_TIMEOUT_MS = 15_000
        val MOBILE = listOf("rmnet", "ccmni", "pdp", "tun", "dummy")

        fun sameNetwork(a: InetAddress, b: InetAddress, prefix: Int): Boolean {
            val (x, y) = a.address to b.address
            if (x.size != 4 || y.size != 4 || prefix == 0) return false
            return bits(x) ushr (32 - prefix) == bits(y) ushr (32 - prefix)
        }

        fun bits(bytes: ByteArray): Int = bytes.fold(0) { all, byte -> (all shl 8) or (byte.toInt() and 0xff) }

        fun netmask(prefix: Int): String {
            val mask = if (prefix == 0) 0 else -1 shl (32 - prefix)
            return listOf(24, 16, 8, 0).joinToString(".") { ((mask ushr it) and 0xff).toString() }
        }
    }
}
