import { createHash, timingSafeEqual } from "node:crypto";
import { DomainError } from "./domain-error";
import { readSetting, writeSetting } from "./platform-settings";
import { seal, unseal } from "./secret-box";

export const IDRAM_PAYMENT_URL = "https://banking.idram.am/Payment/GetPayment";

export interface IdramCheckoutFields {
  EDP_LANGUAGE: "AM" | "RU" | "EN";
  EDP_REC_ACCOUNT: string;
  EDP_DESCRIPTION: string;
  EDP_AMOUNT: string;
  EDP_BILL_NO: string;
}

export interface IdramCallbackFields {
  EDP_PRECHECK?: string;
  EDP_BILL_NO?: string;
  EDP_REC_ACCOUNT?: string;
  EDP_AMOUNT?: string;
  EDP_PAYER_ACCOUNT?: string;
  EDP_TRANS_ID?: string;
  EDP_TRANS_DATE?: string;
  EDP_CHECKSUM?: string;
}

export function buildIdramChecksum(input: {
  recAccount: string;
  amount: string;
  secretKey: string;
  billNo: string;
  payerAccount: string;
  transId: string;
  transDate: string;
}): string {
  const raw = [
    input.recAccount,
    input.amount,
    input.secretKey,
    input.billNo,
    input.payerAccount,
    input.transId,
    input.transDate,
  ].join(":");
  return createHash("md5").update(raw, "utf8").digest("hex").toUpperCase();
}

export function verifyIdramChecksum(
  fields: IdramCallbackFields,
  secretKey: string,
  expectedRecAccount: string
): boolean {
  if (!fields.EDP_CHECKSUM || !fields.EDP_AMOUNT || !fields.EDP_BILL_NO) return false;
  if (!fields.EDP_PAYER_ACCOUNT || !fields.EDP_TRANS_ID || !fields.EDP_TRANS_DATE) return false;
  const expected = buildIdramChecksum({
    recAccount: expectedRecAccount,
    amount: fields.EDP_AMOUNT,
    secretKey,
    billNo: fields.EDP_BILL_NO,
    payerAccount: fields.EDP_PAYER_ACCOUNT,
    transId: fields.EDP_TRANS_ID,
    transDate: fields.EDP_TRANS_DATE,
  });
  const actual = fields.EDP_CHECKSUM.trim().toUpperCase();
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function amountsMatch(received: string, expectedAmd: number): boolean {
  const value = Number.parseFloat(received);
  if (!Number.isFinite(value)) return false;
  return Math.abs(value - expectedAmd) < 0.001;
}

const KEY = "idram";
const SECRET = "idram";

interface StoredIdram {
  recAccount: string;
  /** Зашифрован, наружу не отдаётся. */
  secret: string;
}

export interface IdramConfig {
  enabled: boolean;
  recAccount: string;
  secretKey: string;
  source: "admin" | "server" | null;
}

/**
 * Ключи из /admin/settings, а если их там нет, из файла сервера.
 * Без своих ключей Idram выключен: с известным всем ключом любой мог бы «оплатить» подписку поддельным ответом.
 */
export async function idramConfig(): Promise<IdramConfig> {
  const stored = await readSetting<StoredIdram>(KEY);
  const secret = stored ? unseal(SECRET, stored.secret) : null;
  if (stored && secret) return { enabled: true, recAccount: stored.recAccount, secretKey: secret, source: "admin" };
  const recAccount = (process.env.IDRAM_REC_ACCOUNT || "").trim();
  const secretKey = (process.env.EDP_SECRET_KEY || process.env.IDRAM_SECRET_KEY || "").trim();
  const enabled = Boolean(recAccount && secretKey);
  return { enabled, recAccount, secretKey, source: enabled ? "server" : null };
}

/** Адреса, которые нужно передать Idram при подключении магазина. */
export function idramUrls(siteUrl: string) {
  const base = siteUrl.replace(/\/+$/, "");
  return {
    result: `${base}/api/billing/idram/callback`,
    success: `${base}/api/billing/idram/return?ok=1`,
    fail: `${base}/api/billing/idram/return?ok=0`,
  };
}

/** Состояние для админки: без секретного ключа. */
export async function idramStatus(siteUrl: string) {
  const { enabled, recAccount, source } = await idramConfig();
  return { enabled, recAccount, source, urls: idramUrls(siteUrl) };
}

export type IdramStatus = Awaited<ReturnType<typeof idramStatus>>;

export async function saveIdram(input: { recAccount?: unknown; secretKey?: unknown }): Promise<void> {
  const recAccount = String(input.recAccount ?? "").replace(/\s+/g, "");
  const secretKey = String(input.secretKey ?? "").trim();
  if (!/^\d{6,15}$/.test(recAccount)) throw new DomainError("idram_account");
  if (secretKey.length < 6 || secretKey.length > 200) throw new DomainError("idram_secret");
  await writeSetting(KEY, { recAccount, secret: seal(SECRET, secretKey) } satisfies StoredIdram);
}

export async function removeIdram(): Promise<void> {
  await writeSetting(KEY, null);
}
