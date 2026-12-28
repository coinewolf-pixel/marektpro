package am.marketpro.pos

import androidx.sqlite.SQLITE_DATA_BLOB
import androidx.sqlite.SQLITE_DATA_FLOAT
import androidx.sqlite.SQLITE_DATA_INTEGER
import androidx.sqlite.SQLITE_DATA_NULL
import androidx.sqlite.SQLiteStatement
import androidx.sqlite.driver.bundled.BundledSQLiteDriver
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/** База кассы. Страница вызывает её синхронно, как better-sqlite3 на Windows: чек записан до того, как код пошёл дальше. */
class SqlBridge(file: File) {
    private val db = BundledSQLiteDriver().open(file.apply { parentFile?.mkdirs() }.absolutePath)

    /** Разбор команды дороже её выполнения, а касса повторяет одни и те же. */
    private val prepared = object : LinkedHashMap<String, SQLiteStatement>(CACHED, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, SQLiteStatement>): Boolean {
            if (size <= CACHED) return false
            eldest.value.close()
            return true
        }
    }

    @Synchronized
    fun run(sql: String, params: String): String = answer { execute(sql, JSONArray(params)) }

    @Synchronized
    fun batch(work: String): String = answer {
        val groups = JSONArray(work)
        for (i in 0 until groups.length()) {
            val group = groups.getJSONArray(i)
            val rows = group.getJSONArray(1)
            use(group.getString(0)) { statement ->
                for (j in 0 until rows.length()) {
                    bind(statement, rows.getJSONArray(j))
                    while (statement.step()) Unit
                    statement.reset()
                }
            }
        }
        "{}"
    }

    private inline fun answer(work: () -> String): String =
        try {
            work()
        } catch (error: Exception) {
            JSONObject().put("e", error.message ?: error.toString()).toString()
        }

    private inline fun <T> use(sql: String, work: (SQLiteStatement) -> T): T {
        val statement = prepared.getOrPut(sql) { db.prepare(sql) }
        try {
            return work(statement)
        } finally {
            // после ошибки reset повторяет её: сама ошибка уже летит наверх
            runCatching { statement.reset() }
            runCatching { statement.clearBindings() }
        }
    }

    private fun execute(sql: String, params: JSONArray): String = use(sql) { statement ->
        bind(statement, params)
        val columns = statement.getColumnCount()
        if (columns == 0) {
            while (statement.step()) Unit
            return@use use("SELECT changes(), last_insert_rowid()") { it.step(); "{\"n\":${it.getLong(0)},\"id\":${it.getLong(1)}}" }
        }
        val out = StringBuilder("{\"r\":[")
        var first = true
        while (statement.step()) {
            out.append(if (first) "[" else ",[")
            first = false
            for (i in 0 until columns) {
                if (i > 0) out.append(',')
                when (statement.getColumnType(i)) {
                    SQLITE_DATA_NULL, SQLITE_DATA_BLOB -> out.append("null")
                    SQLITE_DATA_INTEGER -> out.append(statement.getLong(i))
                    SQLITE_DATA_FLOAT -> out.append(JSONObject.numberToString(statement.getDouble(i)))
                    else -> out.append(JSONObject.quote(statement.getText(i)))
                }
            }
            out.append(']')
        }
        // имена столбцов после строк: у SELECT * они известны точно, когда команда уже выполнена
        out.append("],\"c\":[")
        for (i in 0 until columns) out.append(if (i > 0) "," else "").append(JSONObject.quote(statement.getColumnName(i)))
        out.append("]}").toString()
    }

    private fun bind(statement: SQLiteStatement, params: JSONArray) {
        for (i in 0 until params.length()) {
            when (val value = params.get(i)) {
                JSONObject.NULL -> statement.bindNull(i + 1)
                is Int -> statement.bindLong(i + 1, value.toLong())
                is Long -> statement.bindLong(i + 1, value)
                is Number -> statement.bindDouble(i + 1, value.toDouble())
                else -> statement.bindText(i + 1, value.toString())
            }
        }
    }

    private companion object {
        const val CACHED = 64
    }
}
