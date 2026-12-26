import { isLocale } from "@/lib/i18n";
import { LOCALE_COOKIE } from "@/lib/session";
import { ok, readJson } from "@/lib/api";

export async function POST(request: Request) {
  const body = await readJson<{ locale: string }>(request);
  const locale = isLocale(body.locale) ? body.locale : "hy";
  const response = ok({ locale });
  response.headers.append(
    "set-cookie",
    `${LOCALE_COOKIE}=${locale}; Path=/; SameSite=Lax; Max-Age=${60 * 60 * 24 * 365}`
  );
  return response;
}
