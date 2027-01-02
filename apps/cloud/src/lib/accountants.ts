import { createHash, createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { accountantId, readAccountantId } from "./accountant-id";
import { accessRows, accountantsByEmail, addAccess, claimShortId, dropAccess, findAccountant, saveAccountant, type Accountant } from "./accountant-store";
import { DomainError } from "./domain-error";
import { EmailValidationError, requireEmail } from "./email";
import { ct } from "./i18n";
import { brandMail, mailLocales } from "./mail-layout";
import { mailConfigured, sendMail } from "./mailer";
import { moneyReport } from "./money";
import { sendEmailOtp, verifyEmailOtp } from "./otp";
import { hashPassword, verifyPassword } from "./password";
import type { Period } from "./period";
import { readDb } from "./persistence";
import { salesReport } from "./reports";
import { sessionSecret, signSession } from "./session";
import { siteContacts } from "./site-contacts";
import { siteUrl } from "./site-url";
import { rememberGuests } from "./staff-access";
import { listSuppliers } from "./suppliers";
import { taxState } from "./tax-sync";

/**
 * Бухгалтер ведёт несколько магазинов под одним входом. Доступ открывает владелец каждого магазина по ID или почте
 * бухгалтера и только к своему. Пароль бухгалтер придумывает сам после кода из письма: ни один владелец его не знает,
 * поэтому через бухгалтера в чужой магазин не попасть.
 */

export const ACCOUNTANT_COOKIE = "mp_accountant";
const STAY_MS = 30 * 86_400_000;
/** Открытый магазин. Короче, чем вход бухгалтера: из списка он открывается снова одним нажатием. */
const STORE_MS = 86_400_000;
export const MIN_PASSWORD = 8;

function emailOf(raw: unknown): string {
  try {
    return requireEmail(String(raw ?? ""));
  } catch (error) {
    if (error instanceof EmailValidationError) throw new DomainError("invalid_email");
    throw error;
  }
}

// ---- вход

/** В подпись входит пароль: сменил его, и все прежние входы закрыты. */
const signature = (body: string, accountant: Pick<Accountant, "passwordHash">) =>
  createHmac("sha256", sessionSecret()).update(`accountant:${body}:${createHash("sha256").update(accountant.passwordHash).digest("hex")}`).digest();

export function accountantToken(accountant: Accountant): string {
  const body = Buffer.from(JSON.stringify({ accountantId: accountant.id, exp: Date.now() + STAY_MS })).toString("base64url");
  return `${body}.${signature(body, accountant).toString("base64url")}`;
}

export async function readAccountant(request: Request): Promise<Accountant | null> {
  const found = new RegExp(`(?:^|; )${ACCOUNTANT_COOKIE}=([^;]+)`).exec(request.headers.get("cookie") ?? "")?.[1];
  // программа бухгалтера качает обновление мимо окна сайта и передаёт тот же вход заголовком
  const header = /^Bearer (\S+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
  const [body = "", sign = ""] = (found ? decodeURIComponent(found) : (header ?? "")).split(".");
  let id = "";
  try {
    const data = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { accountantId?: string; exp?: number };
    if (Number(data.exp) > Date.now()) id = String(data.accountantId ?? "");
  } catch {
    return null;
  }
  const accountant = id ? await findAccountant({ id }) : null;
  if (!accountant) return null;
  const [given, expected] = [Buffer.from(sign, "base64url"), signature(body, accountant)];
  return given.length === expected.length && timingSafeEqual(given, expected) ? accountant : null;
}

export async function loginAccountant(emailRaw: string, password: string): Promise<Accountant> {
  const accountant = await findAccountant({ email: emailOf(emailRaw) });
  if (!accountant || !verifyPassword(password, accountant.passwordHash)) throw new DomainError("invalid_credentials", 401);
  return accountant;
}

export async function sendAccountantCode(emailRaw: string): Promise<void> {
  await sendEmailOtp(emailOf(emailRaw), "accountant");
}

/** Первый вход или забытый пароль: почту подтверждает код. */
export async function setAccountantPassword(input: { email?: string; code?: string; name?: string; password?: string }): Promise<Accountant> {
  const email = emailOf(input.email);
  const password = String(input.password ?? "");
  if (password.length < MIN_PASSWORD || password.length > 200) throw new DomainError("weak_password");
  await verifyEmailOtp(email, String(input.code ?? ""), "accountant");
  const before = await findAccountant({ email });
  const name = String(input.name ?? "").replace(/\s+/g, " ").trim().slice(0, 80) || before?.name || email.split("@")[0]!;
  const accountant = await saveAccountant({ email, name, passwordHash: hashPassword(password) });
  await shortIdOf(accountant);
  for (const { storeId } of await accessRows({ email })) await refreshGuests(storeId);
  return accountant;
}

/** ID бухгалтера, который он даёт магазинам. Один раз выдан и больше не меняется. */
export async function shortIdOf(accountant: Pick<Accountant, "id" | "shortId">): Promise<string> {
  if (accountant.shortId) return accountant.shortId;
  for (let i = 0; i < 50; i += 1) {
    const given = await claimShortId(accountant.id, accountantId(randomInt(10_000, 100_000)));
    if (given) return given;
  }
  throw new Error("no free accountant id");
}

// ---- кому открыт магазин

export function accountantCookies(token: string | null): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${ACCOUNTANT_COOKIE}=${token ? encodeURIComponent(token) : ""}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${token ? STAY_MS / 1000 : 0}${secure}`;
}

/** Список держим в памяти: его спрашивает каждый запрос бухгалтера. */
async function refreshGuests(storeId: string): Promise<void> {
  const rows = await accessRows({ storeId });
  rememberGuests(storeId, (await accountantsByEmail(rows.map((row) => row.email))).map((a) => a.id));
}

export async function warmGuests(): Promise<void> {
  const rows = await accessRows({});
  const ids = new Map((await accountantsByEmail([...new Set(rows.map((row) => row.email))])).map((a) => [a.email, a.id]));
  const byStore = new Map<string, string[]>();
  for (const { storeId, email } of rows) byStore.set(storeId, [...(byStore.get(storeId) ?? []), ...(ids.has(email) ? [ids.get(email)!] : [])]);
  for (const [storeId, list] of byStore) rememberGuests(storeId, list);
}

export interface StoreAccountant {
  email: string;
  name: string;
  shortId: string | null;
  /** Ещё не входил: письмо с приглашением у него на почте. */
  waiting: boolean;
}

export async function storeAccountants(storeId: string): Promise<StoreAccountant[]> {
  const rows = await accessRows({ storeId });
  const known = new Map((await accountantsByEmail(rows.map((row) => row.email))).map((a) => [a.email, a]));
  return rows.map(({ email }) => ({ email, name: known.get(email)?.name ?? "", shortId: known.get(email)?.shortId ?? null, waiting: !known.has(email) }));
}

async function byShortId(raw: string): Promise<Accountant> {
  const shortId = readAccountantId(raw);
  if (!shortId) throw new DomainError("accountant_id_wrong");
  const accountant = await findAccountant({ shortId });
  if (!accountant) throw new DomainError("accountant_id_unknown", 404);
  return accountant;
}

export interface FoundAccountant {
  name: string;
  /** Почта закрыта звёздочками: владелец узнаёт своего бухгалтера, а чужую почту по ID не узнать. */
  email: string;
  already: boolean;
}

/** Кому принадлежит ID: владелец видит имя до того, как открыть магазин. */
export async function whoIs(storeId: string, rawId: string): Promise<FoundAccountant> {
  const { name, email } = await byShortId(rawId);
  const [box = "", domain = ""] = email.split("@");
  return { name, email: `${box.slice(0, 2)}***@${domain}`, already: (await accessRows({ storeId, email })).length > 0 };
}

export async function openAccess(storeId: string, who: { id: string } | { email: string }): Promise<{ mailed: boolean }> {
  const email = "id" in who ? (await byShortId(who.id)).email : emailOf(who.email);
  const store = (await readDb({ store: storeId })).stores.find((s) => s.id === storeId);
  if (!store) throw new DomainError("not_found", 404);
  if ((await accessRows({ storeId })).length >= 10) throw new DomainError("accountants_limit", 409, "Մեկ խանութին՝ մինչև 10 հաշվապահ", "На один магазин не больше 10 бухгалтеров");
  const fresh = await addAccess(storeId, email);
  await refreshGuests(storeId);
  if (!fresh) return { mailed: false };
  return { mailed: await invite(email, store.name) };
}

/** Доступ открыт и без письма: владелец может просто сказать бухгалтеру адрес. */
async function invite(email: string, storeName: string): Promise<boolean> {
  if (!(await mailConfigured())) return false;
  const known = await findAccountant({ email });
  const url = `${siteUrl()}/accountant${known ? "" : `#email=${encodeURIComponent(email)}`}`;
  const letter = brandMail(
    {
      subject: `MarketPro: ${mailLocales(known?.locale ?? null).map((locale) => ct(locale, "acc.mailTitle")).join(" / ")}: ${storeName}`,
      preview: storeName,
      parts: mailLocales(known?.locale ?? null).map((locale) => ({
        locale,
        title: ct(locale, "acc.mailTitle"),
        text: [ct(locale, "acc.mailText").replace("{store}", storeName)],
        button: { label: ct(locale, known ? "acc.mailOpen" : "acc.mailStart"), url },
        after: [ct(locale, "acc.mailIgnore")],
      })),
    },
    await siteContacts()
  );
  try {
    await sendMail({ to: email, ...letter });
    return true;
  } catch (error) {
    console.error("accountant invite failed", (error as Error).message);
    return false;
  }
}

export async function closeAccess(storeId: string, email: string): Promise<void> {
  await dropAccess(storeId, email.trim().toLowerCase());
  await refreshGuests(storeId);
}

// ---- магазины бухгалтера

export interface Company {
  storeId: string;
  name: string;
  tin: string;
  suspended: boolean;
}

export async function companiesOf(accountant: Accountant): Promise<Company[]> {
  const rows = await accessRows({ email: accountant.email });
  const found = await Promise.all(
    rows.map(async ({ storeId }): Promise<Company[]> => {
      const db = await readDb({ store: storeId });
      const store = db.stores.find((s) => s.id === storeId);
      const tin = db.organizations.find((o) => o.id === store?.organizationId)?.tin ?? "";
      return store ? [{ storeId, name: store.name, tin: /^\d{8}$/.test(tin) ? tin : "", suspended: store.status === "suspended" }] : [];
    })
  );
  return found.flat().sort((a, b) => a.name.localeCompare(b.name));
}

async function assertCompany(accountant: Accountant, storeId: string): Promise<void> {
  if (!(await accessRows({ storeId, email: accountant.email })).length) throw new DomainError("not_found", 404);
}

/** Сессия открытого магазина: дальше бухгалтер работает в нём как обычный бухгалтер магазина. */
export async function openCompany(accountant: Accountant, storeId: string): Promise<string> {
  await assertCompany(accountant, storeId);
  const store = (await readDb({ store: storeId })).stores.find((s) => s.id === storeId);
  if (!store) throw new DomainError("not_found", 404);
  await refreshGuests(storeId);
  return signSession({
    userId: accountant.id, organizationId: store.organizationId, storeId, role: "accountant", name: accountant.name, branchId: null, terminalId: null, guest: true, exp: Date.now() + STORE_MS,
  });
}

export interface CompanySummary {
  salesAmd: number;
  returnsAmd: number;
  netAmd: number;
  cashAmd: number;
  cardAmd: number;
  costAmd: number;
  expensesAmd: number;
  profitAmd: number;
  /** Выручка без закупочной цены: прибыль посчитана без неё. */
  noCostAmd: number;
  /** Долг поставщикам на сегодня. */
  debtAmd: number;
  tax: "off" | "on" | "problem";
}

export async function companySummary(accountant: Accountant, storeId: string, period: Period): Promise<CompanySummary> {
  await assertCompany(accountant, storeId);
  const [{ totals }, money, suppliers, tax] = await Promise.all([salesReport(storeId, period), moneyReport(storeId, period), listSuppliers(storeId), taxState(storeId)]);
  return {
    salesAmd: totals.salesAmd, returnsAmd: totals.returnsAmd, netAmd: totals.netAmd, cashAmd: totals.cashAmd, cardAmd: totals.cardAmd,
    costAmd: money.costAmd, expensesAmd: money.expensesAmd, profitAmd: money.profitAmd, noCostAmd: money.noCostAmd,
    debtAmd: suppliers.reduce((sum, row) => sum + Math.max(0, row.debtAmd), 0),
    tax: !tax.connected ? "off" : tax.blocked ? "problem" : "on",
  };
}
