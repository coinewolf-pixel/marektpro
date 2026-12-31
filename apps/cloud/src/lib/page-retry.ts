const KEY = "mp_page_retry";
const DELAYS = [2_000, 3_000, 5_000];
/** Обновление сайта занимает меньше: дольше трёх минут ждать нечего. */
const GIVE_UP_MS = 3 * 60_000;
/** После такого перерыва это уже новая ошибка, а не продолжение прошлой. */
const FORGET_MS = 60_000;

/**
 * Через сколько открыть страницу ещё раз; `null`, если пора сказать человеку.
 * Ошибка сервера проходит сама, а ошибка в самом браузере повторится, поэтому её пробуем один раз:
 * так лечится страница, открытая до обновления сайта.
 */
export function nextRetry(storage: Pick<Storage, "getItem" | "setItem">, page: string, server: boolean, now: number): number | null {
  let last: { page: string; first: number; at: number; tries: number } | null = null;
  try {
    last = JSON.parse(storage.getItem(KEY) ?? "null");
  } catch {
    // запись испорчена: считаем с начала
  }
  const same = last && last.page === page && now - last.at < FORGET_MS ? last : { page, first: now, at: now, tries: 0 };
  if (server ? now - same.first > GIVE_UP_MS : same.tries >= 1) return null;
  try {
    storage.setItem(KEY, JSON.stringify({ ...same, at: now, tries: same.tries + 1 }));
  } catch {
    // память браузера закрыта: без счётчика страница перезагружалась бы без конца
    return null;
  }
  return DELAYS[Math.min(same.tries, DELAYS.length - 1)]!;
}
