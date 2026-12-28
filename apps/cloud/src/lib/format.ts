/** Дата и время магазина по Еревану: 28.12.2026, 01:35. Формат один для hy и ru: у браузеров нет полных данных hy-AM. */
export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Yerevan",
  }).format(date);
}

/** Только дата: 28.12.2026. */
export function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Asia/Yerevan" }).format(date);
}

const HY_MONTHS = ["հունվարի", "փետրվարի", "մարտի", "ապրիլի", "մայիսի", "հունիսի", "հուլիսի", "օգոստոսի", "սեպտեմբերի", "հոկտեմբերի", "նոյեմբերի", "դեկտեմբերի"];

/** День словами: «13 января», «հունվարի 13-ը». Месяцы на армянском пишем сами: в браузерах их часто нет. */
export function formatDay(iso: string | number, locale: "hy" | "ru"): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  if (locale === "ru") return new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", timeZone: "Asia/Yerevan" }).format(date);
  const local = new Date(date.getTime() + 4 * 3_600_000);
  return `${HY_MONTHS[local.getUTCMonth()]} ${local.getUTCDate()}-ը`;
}
