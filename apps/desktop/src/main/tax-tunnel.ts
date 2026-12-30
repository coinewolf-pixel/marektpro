import net from "node:net";

/**
 * Вход магазина в e-Invoicing. Служба входа налоговой отвечает только адресам Армении, поэтому соединение с ней
 * открывает касса, а сайт говорит сквозь неё. Касса видит только зашифрованные байты.
 * Адрес постоянный: сайт не может попросить кассу соединиться с чем-то другим.
 */
export const TAX_LOGIN = { host: "ews.taxservice.am", port: 443 } as const;
const LIFE_MS = 60_000;

export type TunnelPost = (body: Record<string, unknown>) => Promise<{ data?: string; closed?: boolean }>;

export async function runTaxTunnel(tunnelId: string, post: TunnelPost, connect: (target: { host: string; port: number }) => net.Socket = net.connect): Promise<void> {
  const socket = connect({ ...TAX_LOGIN });
  let open = true;
  const answers: Buffer[] = [];
  let ended: { closed: true; error?: string } | null = null;
  let sending: Promise<void> | null = null;

  // ответы налоговой уходят по порядку, по одному запросу
  const send = (): Promise<void> =>
    (sending ??= (async () => {
      while (answers.length > 0 || ended) {
        const last = ended;
        ended = null;
        const reply = await post({ tunnelId, action: "write", data: Buffer.concat(answers.splice(0)).toString("base64"), ...last });
        if (last || reply.closed) return stop();
      }
    })()
      .catch(() => stop())
      .finally(() => {
        sending = null;
      }));

  const stop = () => {
    if (!open) return;
    open = false;
    clearTimeout(life);
    socket.destroy();
  };
  const life = setTimeout(stop, LIFE_MS);
  const finish = (error?: string) => {
    if (!open || ended) return;
    ended = { closed: true, ...(error ? { error } : {}) };
    void send();
  };

  socket.on("data", (chunk: Buffer) => {
    answers.push(Buffer.from(chunk));
    void send();
  });
  socket.on("error", (error: NodeJS.ErrnoException) => finish(error.code ?? "ESOCKET"));
  socket.on("close", () => finish());

  try {
    while (open) {
      const { data, closed } = await post({ tunnelId, action: "read" });
      if (data && open) socket.write(Buffer.from(data, "base64"));
      if (closed) break;
    }
  } catch {
    // связь с сайтом оборвалась: сайт сам сообщит владельцу, что вход не удался
  }
  // последний ответ ещё может быть в пути
  if (sending) await sending;
  stop();
}
