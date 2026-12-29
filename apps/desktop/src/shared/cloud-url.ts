export const DEFAULT_CLOUD_ORIGIN = "https://marketpro.am";

export type CloudPage = "forgot" | "register" | "billing" | "privacy" | "deleteAccount";

const PAGE_PATHS: Record<CloudPage, string> = {
  forgot: "/forgot",
  register: "/register",
  billing: "/app/billing",
  privacy: "/legal/privacy",
  deleteAccount: "/legal/delete-account",
};

/**
 * Адрес сайта для открытия в браузере. Допускается только https (или http для localhost при разработке),
 * чтобы программа не открывала произвольные схемы вроде file: или javascript:.
 */
export function cloudPageUrl(page: string, cloudUrl?: string | null): string {
  const path = PAGE_PATHS[page as CloudPage];
  if (!path) throw new Error("Unknown cloud page");
  let origin = DEFAULT_CLOUD_ORIGIN;
  if (cloudUrl) {
    try {
      const parsed = new URL(cloudUrl.trim());
      const local = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
      if (parsed.protocol === "https:" || (parsed.protocol === "http:" && local)) origin = parsed.origin;
    } catch {
      // неверный адрес: открываем основной сайт
    }
  }
  return `${origin}${path}`;
}
