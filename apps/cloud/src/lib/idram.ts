import { createHash, timingSafeEqual } from "node:crypto";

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

/** Без своих ключей Idram выключен: с известным всем ключом любой мог бы «оплатить» подписку поддельным ответом. */
export function idramConfig(): { enabled: boolean; recAccount: string; secretKey: string } {
  const recAccount = (process.env.IDRAM_REC_ACCOUNT || "").trim();
  const secretKey = (process.env.EDP_SECRET_KEY || process.env.IDRAM_SECRET_KEY || "").trim();
  return { enabled: Boolean(recAccount && secretKey), recAccount, secretKey };
}
