import { runTaxTunnel } from "../main/tax-tunnel.js";

type Fetch = (path: string, init: RequestInit) => Promise<Response>;

const HOLD_TIMEOUT_MS = 40_000;
/** Бухгалтер ещё не вошёл или нет связи. */
const IDLE_MS = 10_000;

/**
 * Вход магазинов бухгалтера в e-Invoicing. Служба входа налоговой отвечает только из Армении, поэтому соединение с ней
 * открывает эта программа, как и касса магазина. Она передаёт зашифрованные байты и пароля не видит.
 */
export class AccountantTunnel {
  constructor(private readonly fetchImpl: Fetch, private readonly run: typeof runTaxTunnel = runTaxTunnel) {}

  start(): void {
    void (async () => {
      for (;;) {
        const pause = await this.step();
        if (pause > 0) await new Promise((resolve) => setTimeout(resolve, pause));
      }
    })();
  }

  /** Одно ожидание. Возвращает паузу до следующего. */
  async step(): Promise<number> {
    try {
      const { tunnelId } = await this.post({ action: "next" });
      if (typeof tunnelId === "string" && tunnelId) void this.run(tunnelId, (body) => this.post(body));
      return 0;
    } catch {
      return IDLE_MS;
    }
  }

  private async post(body: Record<string, unknown>): Promise<Record<string, any>> {
    const res = await this.fetchImpl("/api/accountant/tunnel", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      credentials: "include",
      signal: AbortSignal.timeout(HOLD_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as Record<string, any>;
  }
}
