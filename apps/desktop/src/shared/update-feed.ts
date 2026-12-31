import { cloudPageUrl } from "./cloud-url.js";

/**
 * Адрес ленты обновлений: сервер MarketPro отдаёт latest.yml и установщик с GitHub Releases.
 * Берётся из настроек облака кассы; допускается только https (или localhost для разработки).
 */
export function updateFeedUrl(cloudUrl?: string): string {
  const base = cloudPageUrl("forgot", cloudUrl);
  const url = new URL(base);
  return `${url.origin}/api/desktop/updates`;
}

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
