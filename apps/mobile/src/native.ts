/**
 * Мост к телефону (android/…/NativeBridge.kt). Вызовы синхронные, как у better-sqlite3 на Windows;
 * то, что ждёт сеть, отвечает событием с тем же номером.
 */
export interface NativeBridge {
  info(): string;
  /** Одна команда с параметрами. Ответ: {c: столбцы, r: строки} или {n: изменено, id}, при ошибке {e: текст}. */
  sql(statement: string, params: string): string;
  /** Много записей подряд одним вызовом: [[команда, [параметры, …]], …]. Ответ: {} или {e: текст}. */
  batch(work: string): string;
  networks(): string;
  tcpOpen(id: number, host: string, port: number): void;
  tcpWrite(id: number, base64: string): void;
  tcpClose(id: number): void;
  /** Ответ приходит событием done с кодом и заголовками, тело страница читает по адресу /native/http/<id>. */
  http(id: number, request: string): void;
  httpAbort(id: number): void;
  openUrl(url: string): void;
  printHtml(html: string, widthMm: number, heightMm: number): void;
}

export interface NativeInfo {
  version: string;
  /** Поставлено из Google Play: обновляет его магазин, а не мы. */
  fromPlay: boolean;
}

type Listener = (type: string, data: string) => void;

declare global {
  interface Window {
    MpNative: NativeBridge;
    /** Телефон сообщает о событии: канал, номер, вид события, данные. */
    mpBack: () => boolean;
    mpEvent: (channel: "tcp" | "http", id: number, type: string, data: string) => void;
  }
}

const listeners = { tcp: new Map<number, Listener>(), http: new Map<number, Listener>() };
let lastId = 0;

window.mpEvent = (channel, id, type, data) => listeners[channel].get(id)?.(type, data);

export const native = (): NativeBridge => window.MpNative;
export const nativeInfo = (): NativeInfo => JSON.parse(native().info()) as NativeInfo;

export function listen(channel: "tcp" | "http", listener: Listener): number {
  const id = ++lastId;
  listeners[channel].set(id, listener);
  return id;
}

export function forget(channel: "tcp" | "http", id: number): void {
  listeners[channel].delete(id);
}
