import { EventEmitter } from "events";
import { Buffer } from "buffer";
import { forget, listen, native } from "../native";

/** TCP-соединение телефона с интерфейсом net.Socket: им пользуются ՀԴՄ и принтер чеков. */
export class Socket extends EventEmitter {
  destroyed = false;
  private readonly id: number;

  constructor(host: string, port: number) {
    super();
    this.id = listen("tcp", (type, data) => this.receive(type, data));
    native().tcpOpen(this.id, host, port);
  }

  private receive(type: string, data: string): void {
    if (this.destroyed) return;
    if (type === "connect") this.emit("connect");
    else if (type === "data") this.emit("data", Buffer.from(data, "base64"));
    else if (type === "error") {
      this.release();
      if (this.listenerCount("error") > 0) this.emit("error", Object.assign(new Error(data), { code: /^E[A-Z]+/.exec(data)?.[0] }));
      this.emit("close");
    } else if (type === "close") {
      this.release();
      this.emit("close");
    }
  }

  private release(): void {
    this.destroyed = true;
    forget("tcp", this.id);
  }

  write(data: Uint8Array, done?: () => void): boolean {
    if (this.destroyed) return false;
    native().tcpWrite(this.id, Buffer.from(data).toString("base64"));
    // мост отправляет по порядку, поэтому закрытие не обгонит эти данные
    if (done) queueMicrotask(done);
    return true;
  }

  end(): void {
    this.destroy();
  }

  destroy(): this {
    if (this.destroyed) return this;
    this.release();
    native().tcpClose(this.id);
    queueMicrotask(() => this.emit("close"));
    return this;
  }

  setNoDelay(): this {
    return this;
  }
}

export default {
  connect: ({ host, port }: { host: string; port: number }) => new Socket(host, port),
};
