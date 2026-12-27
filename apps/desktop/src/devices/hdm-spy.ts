import net from "node:net";
import { decrypt3Des, derivePasswordKey } from "./hdm-client.js";

/**
 * Диагностический прокси между чужой кассовой программой и ՀԴՄ: пересылает байты без изменений
 * и записывает расшифрованные запросы/ответы (пароль, PIN и ключ сессии скрываются).
 * Нужен, чтобы увидеть, какой именно запрос печати чека работает на этом аппарате.
 */
export interface SpyEntry {
  at: string;
  dir: "request" | "response";
  op: number;
  code?: number;
  json: string;
}

const SECRET_KEYS = new Set(["password", "pin", "key", "token"]);
const REQUEST_HEADER = 12;
const RESPONSE_HEADER = 11;

function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SECRET_KEYS.has(k.toLowerCase()) ? "***" : redact(v);
    }
    return out;
  }
  return value;
}

export class HdmSpy {
  private server: net.Server | null = null;
  private entries: SpyEntry[] = [];
  private sockets = new Set<net.Socket>();

  get running(): boolean {
    return this.server !== null;
  }

  list(): SpyEntry[] {
    return this.entries;
  }

  start(listenPort: number, hdmHost: string, hdmPort: number, password: string): Promise<void> {
    this.stop();
    this.entries = [];
    const passKey = derivePasswordKey(password);
    return new Promise((resolve, reject) => {
      const server = net.createServer((client) => {
        const upstream = net.connect({ host: hdmHost, port: hdmPort });
        this.sockets.add(client);
        this.sockets.add(upstream);
        let sessionKey: Buffer | null = null;
        let c2s = Buffer.alloc(0);
        let s2c = Buffer.alloc(0);
        const ops: number[] = [];

        const keyFor = (op: number) => (op === 1 || op === 2 ? passKey : sessionKey);
        const record = (e: Omit<SpyEntry, "at">) => {
          this.entries.push({ at: new Date().toISOString(), ...e });
          if (this.entries.length > 200) this.entries.shift();
        };

        client.on("data", (chunk) => {
          upstream.write(chunk);
          try {
            c2s = Buffer.concat([c2s, chunk]);
            while (c2s.length >= REQUEST_HEADER) {
              const len = c2s.readUInt16BE(10);
              if (c2s.length < REQUEST_HEADER + len) break;
              const op = c2s[8] ?? 0;
              const body = c2s.subarray(REQUEST_HEADER, REQUEST_HEADER + len);
              c2s = c2s.subarray(REQUEST_HEADER + len);
              ops.push(op);
              const key = keyFor(op);
              if (key && body.length > 0) {
                const json = JSON.parse(decrypt3Des(body, key).toString("utf8"));
                record({ dir: "request", op, json: JSON.stringify(redact(json)) });
              } else {
                record({ dir: "request", op, json: "" });
              }
            }
          } catch {
            c2s = Buffer.alloc(0);
          }
        });

        upstream.on("data", (chunk) => {
          client.write(chunk);
          try {
            s2c = Buffer.concat([s2c, chunk]);
            while (s2c.length >= RESPONSE_HEADER) {
              const len = s2c.readUInt16BE(7);
              if (s2c.length < RESPONSE_HEADER + len) break;
              const code = s2c.readUInt16BE(5);
              const body = s2c.subarray(RESPONSE_HEADER, RESPONSE_HEADER + len);
              s2c = s2c.subarray(RESPONSE_HEADER + len);
              const op = ops.shift() ?? 0;
              let text = "";
              const key = keyFor(op);
              if (key && body.length > 0) {
                const json = JSON.parse(decrypt3Des(body, key).toString("utf8")) as Record<string, unknown>;
                if (op === 2 && code === 200 && typeof json.key === "string") sessionKey = Buffer.from(json.key, "base64");
                text = JSON.stringify(redact(json));
              }
              record({ dir: "response", op, code, json: text });
            }
          } catch {
            s2c = Buffer.alloc(0);
          }
        });

        const close = () => {
          client.destroy();
          upstream.destroy();
          this.sockets.delete(client);
          this.sockets.delete(upstream);
        };
        client.on("error", close);
        client.on("close", close);
        upstream.on("error", close);
        upstream.on("close", close);
      });
      server.once("error", reject);
      server.listen(listenPort, "0.0.0.0", () => {
        this.server = server;
        resolve();
      });
    });
  }

  stop(): void {
    this.server?.close();
    this.server = null;
    for (const s of this.sockets) s.destroy();
    this.sockets.clear();
  }
}
