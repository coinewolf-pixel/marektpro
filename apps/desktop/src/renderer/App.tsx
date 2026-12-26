import { t, type Locale } from "@marketpro/shared";

export function App({ locale = "hy" }: { locale?: Locale }) {
  return `${t(locale, "app.name")} — ${t(locale, "pos.title")}`;
}
