import { CONTACT_KEYS, DEFAULT_CONTACTS, contactIssue, normalizeContact, type SiteContacts } from "./contacts";
import { DomainError } from "./domain-error";
import { readSetting, writeSetting } from "./platform-settings";
import { botSupportHandle } from "./telegram-bot";

const KEY = "contacts";

/** То, что записал владелец платформы. */
export async function storedContacts(): Promise<SiteContacts> {
  return { ...DEFAULT_CONTACTS, ...((await readSetting<Partial<SiteContacts>>(KEY)) ?? {}) };
}

/** То, что видят посетители: если поддержка ведётся через бота, Telegram указывает на него. */
export async function siteContacts(): Promise<SiteContacts> {
  try {
    const contacts = await storedContacts();
    const bot = await botSupportHandle();
    return bot ? { ...contacts, telegram: bot } : contacts;
  } catch (error) {
    // сайт и вход должны открываться, даже если настройки прочитать не удалось
    console.error("site contacts unavailable", error);
    return DEFAULT_CONTACTS;
  }
}

export async function saveContacts(input: Partial<Record<keyof SiteContacts, unknown>>): Promise<{ contacts: SiteContacts; requisitesChanged: boolean }> {
  const before = await storedContacts();
  const next = { ...before };
  for (const key of CONTACT_KEYS) {
    if (!(key in input)) continue;
    next[key] = normalizeContact(key, input[key]);
    const issue = contactIssue(key, next[key]);
    if (issue) throw new DomainError(`contact_${issue}:${key}`);
  }
  await writeSetting(KEY, next);
  const requisites = ["companyNameHy", "companyNameRu", "tin", "bankNameHy", "bankNameRu", "bankAccount"] as const;
  return { contacts: next, requisitesChanged: requisites.some((key) => before[key] !== next[key]) };
}
