import { forget, listen, native } from "./native";

interface NativeResponse {
  status: number;
  headers: Record<string, string>;
}

/**
 * Запросы на сервер идут через телефон: у страницы приложения свой адрес, и браузерный fetch упёрся бы в CORS.
 * Файлы самого приложения загружаются как обычно.
 */
export function installFetch(): void {
  const own = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), window.location.href);
    if (url.origin === window.location.origin || !/^https?:$/.test(url.protocol)) return own(input, init);
    const signal = init?.signal;
    signal?.throwIfAborted();
    let id = 0;
    const answer = await new Promise<NativeResponse>((resolve, reject) => {
      id = listen("http", (type, data) => {
        forget("http", id);
        signal?.removeEventListener("abort", abort);
        if (type === "done") resolve(JSON.parse(data) as NativeResponse);
        else reject(new TypeError(`fetch failed: ${data}`));
      });
      const abort = () => {
        forget("http", id);
        native().httpAbort(id);
        reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
      };
      signal?.addEventListener("abort", abort, { once: true });
      const headers = Object.fromEntries(new Headers(init?.headers).entries());
      native().http(id, JSON.stringify({ url: url.href, method: init?.method ?? "GET", headers, body: typeof init?.body === "string" ? init.body : null }));
    });
    const body = await own(`/native/http/${id}`).then((res) => res.blob());
    const empty = answer.status === 204 || answer.status === 304;
    return new Response(empty ? null : body, { status: answer.status, headers: answer.headers });
  };
}
