/** Что сказать человеку, когда счета из налоговой не загрузились. */
const MESSAGES = {
  secret: { hy: "Գրեք գաղտնաբառը նորից", ru: "Введите пароль ещё раз" },
  offline: { hy: "Հարկային ծառայությունը չի պատասխանում", ru: "Налоговая не отвечает" },
  rejected: { hy: "Հարկային ծառայությունը չընդունեց մուտքանունը կամ գաղտնաբառը", ru: "Налоговая не приняла логин или пароль" },
  refused: { hy: "Հարկային ծառայությունը մերժեց հարցումը", ru: "Налоговая отклонила запрос" },
  skipped: { hy: "Հաշիվներ, որոնք հարկային ծառայությունը չտվեց", ru: "Счетов налоговая не отдала" },
};

/** `вид:слова налоговой` на языке экрана. */
export function taxMessage(error: string, locale: "hy" | "ru"): string {
  const [kind = "", ...rest] = error.split(":");
  const known = MESSAGES[kind as keyof typeof MESSAGES];
  return known ? [known[locale], rest.join(":")].filter(Boolean).join(": ") : error;
}
