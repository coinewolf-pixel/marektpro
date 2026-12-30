/**
 * Память процесса, одна на весь сайт. Next собирает расписания (instrumentation) и адреса сайта отдельно,
 * и обычная переменная модуля у них разная: то, что запомнило расписание, адреса бы не увидели.
 */
const holder = globalThis as unknown as { __mpShared?: Map<string, unknown> };

export function shared<T>(key: string, create: () => T): T {
  const all = (holder.__mpShared ??= new Map());
  if (!all.has(key)) all.set(key, create());
  return all.get(key) as T;
}
