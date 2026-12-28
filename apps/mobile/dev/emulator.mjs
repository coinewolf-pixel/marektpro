/**
 * Телефон в браузере: собранное приложение и мост MpNative поверх Node (SQLite, TCP, HTTP).
 * Запуск: npm run emulate --workspace @marketpro/mobile, затем http://localhost:3400
 */
import { createReadStream, existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { WebSocketServer } from "ws";

const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../dist/www");
const port = Number(process.env.PORT ?? 3400);
const db = new Database(process.env.DB_FILE ?? ":memory:");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".woff2": "font/woff2" };

const bridge = `<script>(() => {
  const socket = new WebSocket("ws://" + location.host + "/native");
  const queue = [];
  const send = (message) => (socket.readyState === 1 ? socket.send(JSON.stringify(message)) : queue.push(message));
  socket.onopen = () => queue.splice(0).forEach(send);
  socket.onmessage = (event) => { const { channel, id, type, data } = JSON.parse(event.data); window.mpEvent(channel, id, type, data); };
  const sync = (path, body) => { const x = new XMLHttpRequest(); x.open("POST", path, false); x.send(body); return x.responseText; };
  window.MpNative = {
    info: () => JSON.stringify({ version: "0.1.1", fromPlay: false }),
    networks: () => JSON.stringify([{ name: "wlan0", address: "127.0.0.1", netmask: "255.255.255.0" }]),
    sql: (sql, params) => sync("/native/sql", JSON.stringify([sql, JSON.parse(params)])),
    batch: (work) => sync("/native/batch", work),
    tcpOpen: (id, host, port) => send({ op: "tcpOpen", id, host, port }),
    tcpWrite: (id, data) => send({ op: "tcpWrite", id, data }),
    tcpClose: (id) => send({ op: "tcpClose", id }),
    http: (id, request) => send({ op: "http", id, request: JSON.parse(request) }),
    httpAbort: () => undefined,
    openUrl: (url) => console.info("openUrl", url),
    printHtml: (html, w, h) => console.info("printHtml", html.length, w, h),
  };
})();</script>`;

function sql([statement, params]) {
  try {
    const prepared = db.prepare(statement);
    // мост Android нумерует параметры ?1, ?2…: better-sqlite3 принимает их объектом
    const bind = /\?\d/.test(statement) ? [Object.fromEntries(params.map((value, i) => [i + 1, value]))] : params;
    if (!prepared.reader) {
      const { changes, lastInsertRowid } = prepared.run(...bind);
      return { n: changes, id: Number(lastInsertRowid) };
    }
    const rows = prepared.raw().all(...bind);
    return { c: prepared.columns().map((column) => column.name), r: rows };
  } catch (error) {
    return { e: String(error.message) };
  }
}

function batch(work) {
  for (const [statement, rows] of work) {
    for (const params of rows) {
      const answer = sql([statement, params]);
      if (answer.e !== undefined) return answer;
    }
  }
  return {};
}

const bodies = new Map();
const server = createServer((request, response) => {
  const url = new URL(request.url, "http://localhost");
  if (url.pathname === "/native/sql" || url.pathname === "/native/batch") {
    const run = url.pathname === "/native/sql" ? sql : batch;
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk)).on("end", () => response.end(JSON.stringify(run(JSON.parse(Buffer.concat(chunks).toString("utf8"))))));
    return;
  }
  if (url.pathname.startsWith("/native/http/")) {
    const id = url.pathname.split("/").at(-1);
    response.end(bodies.get(id));
    bodies.delete(id);
    return;
  }
  const file = path.join(dist, url.pathname === "/" ? "index.html" : path.normalize(url.pathname));
  if (!file.startsWith(dist) || !existsSync(file)) return response.writeHead(404).end();
  response.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" });
  if (file.endsWith("index.html")) return response.end(readFileSync(file, "utf8").replace("<head>", () => `<head>${bridge}`));
  createReadStream(file).pipe(response);
});

new WebSocketServer({ server, path: "/native" }).on("connection", (page) => {
  const sockets = new Map();
  const emit = (channel, id, type, data = "") => page.readyState === 1 && page.send(JSON.stringify({ channel, id, type, data }));
  page.on("close", () => sockets.forEach((socket) => socket.destroy()));
  page.on("message", async (raw) => {
    const message = JSON.parse(raw);
    const { op, id } = message;
    if (op === "tcpOpen") {
      const socket = net.connect({ host: message.host, port: message.port });
      sockets.set(id, socket);
      socket.on("connect", () => emit("tcp", id, "connect"));
      socket.on("data", (chunk) => emit("tcp", id, "data", chunk.toString("base64")));
      socket.on("error", (error) => emit("tcp", id, "error", `${error.code ?? ""} ${error.message}`));
      socket.on("close", () => emit("tcp", id, "close"));
    } else if (op === "tcpWrite") sockets.get(id)?.write(Buffer.from(message.data, "base64"));
    else if (op === "tcpClose") sockets.get(id)?.end();
    else if (op === "http") {
      const { url, method, headers, body } = message.request;
      try {
        const res = await fetch(url, { method, headers, body: body ?? undefined });
        bodies.set(String(id), Buffer.from(await res.arrayBuffer()));
        emit("http", id, "done", JSON.stringify({ status: res.status, headers: Object.fromEntries(res.headers) }));
      } catch (error) {
        emit("http", id, "error", String(error.cause?.message ?? error.message));
      }
    }
  });
});

server.listen(port, () => console.log(`http://localhost:${port}`));
