import { appUrl } from "./google-oauth";

/** Полный адрес страницы сайта: для писем и поисковиков. */
export function siteUrl(path = ""): string {
  return `${appUrl().replace(/\/+$/, "")}${path}`;
}
