import { cookies } from "next/headers";
import { isLocale, type Locale } from "./i18n";
import { LOCALE_COOKIE } from "./session";

export async function getLocale(): Promise<Locale> {
  const jar = await cookies();
  const value = jar.get(LOCALE_COOKIE)?.value;
  return isLocale(value) ? value : "hy";
}
