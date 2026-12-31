import { LEGAL } from "./legal-config";
import type { Locale } from "./i18n";

/** Контакты и реквизиты, которые видят магазины: сайт, оферта, счета, письма. Меняются в /admin/settings. */
export interface SiteContacts {
  companyNameHy: string;
  companyNameRu: string;
  tin: string;
  addressHy: string;
  addressRu: string;
  email: string;
  supportEmail: string;
  phone: string;
  whatsapp: string;
  telegram: string;
  bankNameHy: string;
  bankNameRu: string;
  bankAccount: string;
}

/** WhatsApp по умолчанию нет: пустое поле лучше выдуманного номера, по которому никто не ответит. */
export const DEFAULT_CONTACTS: SiteContacts = {
  companyNameHy: LEGAL.companyNameHy,
  companyNameRu: LEGAL.companyNameRu,
  tin: LEGAL.tin,
  addressHy: LEGAL.addressHy,
  addressRu: LEGAL.addressRu,
  email: LEGAL.email,
  supportEmail: LEGAL.supportEmail,
  phone: LEGAL.phone,
  whatsapp: "",
  telegram: LEGAL.telegram,
  bankNameHy: LEGAL.bankNameHy,
  bankNameRu: LEGAL.bankNameRu,
  bankAccount: LEGAL.bankAccount,
};

export const CONTACT_KEYS = Object.keys(DEFAULT_CONTACTS) as Array<keyof SiteContacts>;

const REQUIRED: ReadonlySet<keyof SiteContacts> = new Set([
  "companyNameHy", "companyNameRu", "tin", "addressHy", "addressRu", "email", "bankNameHy", "bankNameRu", "bankAccount",
]);

const RULES: Partial<Record<keyof SiteContacts, RegExp>> = {
  tin: /^\d{8}$/,
  bankAccount: /^\d{11,20}$/,
  email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
  supportEmail: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
  phone: /^\+?[\d\s()-]{8,20}$/,
  whatsapp: /^\+?[\d\s()-]{8,20}$/,
  telegram: /^@[A-Za-z][A-Za-z0-9_]{4,31}$/,
};

/** Приводит ввод к виду, в котором он хранится: @имя вместо ссылки, счёт без пробелов. */
export function normalizeContact(key: keyof SiteContacts, raw: unknown): string {
  const value = String(raw ?? "").trim().replace(/\s+/g, " ").slice(0, 200);
  if (key === "bankAccount" || key === "tin") return value.replace(/\D/g, "");
  if (key === "telegram" && value) return `@${value.replace(/^https?:\/\//i, "").replace(/^(t|telegram)\.me\//i, "").replace(/^@+/, "").replace(/[/?].*$/, "")}`;
  return value;
}

export function contactIssue(key: keyof SiteContacts, value: string): "required" | "invalid" | null {
  if (!value) return REQUIRED.has(key) ? "required" : null;
  const rule = RULES[key];
  return rule && !rule.test(value) ? "invalid" : null;
}

export function telegramUrl(handle: string): string {
  return `https://t.me/${handle.trim().replace(/^@+/, "")}`;
}

/** Куда ведёт кнопка «Поддержка»: Telegram, а пока он не указан, почта. */
export function supportUrl(contacts: SiteContacts): string {
  return contacts.telegram ? telegramUrl(contacts.telegram) : `mailto:${contacts.supportEmail || contacts.email}`;
}

export const telHref = (phone: string): string => `tel:${phone.replace(/[^\d+]/g, "")}`;
export const whatsappHref = (phone: string): string => `https://wa.me/${phone.replace(/\D/g, "")}`;

export const companyName = (contacts: SiteContacts, locale: Locale): string => (locale === "hy" ? contacts.companyNameHy : contacts.companyNameRu);
export const companyAddress = (contacts: SiteContacts, locale: Locale): string => (locale === "hy" ? contacts.addressHy : contacts.addressRu);
export const companyBank = (contacts: SiteContacts, locale: Locale): string => (locale === "hy" ? contacts.bankNameHy : contacts.bankNameRu);
