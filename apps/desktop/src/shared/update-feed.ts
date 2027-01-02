import { cloudPageUrl } from "./cloud-url.js";

/**
 * Адрес ленты обновлений. Сервер MarketPro отдаёт новую версию только своим: касса показывает ключ магазина.
 * Берётся из настроек облака кассы; допускается только https (или localhost для разработки).
 */
export function updateFeedUrl(cloudUrl?: string): string {
  const base = cloudPageUrl("forgot", cloudUrl);
  const url = new URL(base);
  return `${url.origin}/api/desktop/updates`;
}

/** Касса не подключена к магазину или её ключ отозван: обновления ей пока не положены, это не сбой связи. */
export const NOT_CONNECTED = "NOT_CONNECTED";

/** Ключ уходит только туда, откуда его получили: по https или на этот же компьютер. */
export const updateHeaders = (token: string | null | undefined): Record<string, string> | null => (token ? { authorization: `Bearer ${token}` } : null);

export const updateProblem = (error: unknown): string => {
  const text = String((error as Error)?.message ?? error);
  return /\b401\b/.test(text) ? NOT_CONNECTED : text.slice(0, 160);
};

export type UpdateStatus = "idle" | "checking" | "downloading" | "ready" | "error";

export interface UpdateState {
  status: UpdateStatus;
  version: string | null;
  percent: number;
  /** Версия установленной программы. */
  current: string;
  /** Причина, по которой последняя проверка не удалась (null = всё хорошо). */
  error: string | null;
  /** true после завершённой проверки без ошибок. */
  checked: boolean;
  /** Программу поставил и обновляет Microsoft Store. */
  store?: boolean;
}
