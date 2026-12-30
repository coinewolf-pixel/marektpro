export const DEFAULT_CLOUD_ORIGIN = "https://marketpro.am";

export type CloudPage = "forgot" | "billing" | "offer" | "terms" | "privacy" | "personalData" | "deleteAccount";

const PAGE_PATHS: Record<CloudPage, string> = {
  forgot: "/forgot",
  billing: "/app/billing",
  offer: "/legal/offer",
  terms: "/legal/terms",
  privacy: "/legal/privacy",
  personalData: "/legal/personal-data",
  deleteAccount: "/legal/delete-account",
};

/**
 * Адрес сайта для открытия в браузере. Допускается только https (или http для localhost при разработке),
 * чтобы программа не открывала произвольные схемы вроде file: или javascript:.
 */
export function cloudPageUrl(page: string, cloudUrl?: string | null): string {
  const path = PAGE_PATHS[page as CloudPage];
  if (!path) throw new Error("Unknown cloud page");
  return `${cloudOrigin(cloudUrl)}${path}`;
}

export type CabinetPage = "home" | "tax";

const CABINET_PATHS: Record<CabinetPage, string> = { home: "/app", tax: "/app/settings#e-invoicing" };

export function cabinetUrl(page: string, cloudUrl?: string | null): string {
  const path = CABINET_PATHS[page as CabinetPage];
  if (!path) throw new Error("Unknown cabinet page");
  return `${cloudOrigin(cloudUrl)}${path}`;
}

export function cloudOrigin(cloudUrl?: string | null): string {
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
  return origin;
}
