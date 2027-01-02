import { useRef, useState } from "react";
import type { Locale } from "@marketpro/shared";
import { hdmErrorCode, hdmErrorText, problemText } from "@marketpro/hdm-protocol";
import { dt, type DesktopI18nKey } from "./i18n";

/** Ответы сайта при регистрации. */
const CLOUD_ERRORS: Record<string, DesktopI18nKey> = {
  email_taken: "reg.err.email",
  phone_taken: "reg.err.phone",
  weak_password: "reg.err.password",
  invalid_email: "reg.err.badEmail",
  store_required: "reg.err.store",
  consent_required: "reg.err.consent",
  otp_invalid: "reg.err.code",
  otp_required: "reg.err.code",
  rate_limited: "reg.err.often",
  mail_unavailable: "reg.err.mail",
};

const ORDER_ERRORS: Record<string, DesktopI18nKey> = {
  CREDIT_OFF: "cr.err.off",
  CREDIT_LIMIT: "cr.err.limit",
  CREDIT_AMOUNT: "cr.err.amount",
  CREDIT_RETURNED: "cr.err.returned",
  ORDER_CLOSED: "co.err.closed",
  ORDER_OVERPAID: "co.err.overpaid",
  ORDER_HAS_ADVANCE: "co.err.hasAdvance",
  ORDER_LINES: "co.err.lines",
  ORDER_NAME: "co.err.name",
  ORDER_DAY: "co.err.day",
  ADVANCE_AMOUNT: "co.err.amount",
  RETURN_WHOLE_ONLY: "co.whole",
};

/** Сообщение главного процесса словами для человека; незнакомое показываем как есть. */
export function deviceErrorText(locale: Locale, raw: string): string {
  const text = raw.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/i, "");
  if (text.startsWith("barcode_taken:")) return `${dt(locale, "error.barcodeTaken")} ${text.slice("barcode_taken:".length)}`;
  if (text.startsWith("invalid_till_code")) return dt(locale, "codes.invalid");
  if (text.startsWith("till_code_taken:")) {
    const taken = JSON.parse(text.slice("till_code_taken:".length)) as { code: string; hy: string; ru: string };
    return dt(locale, "codes.taken").replace("{code}", taken.code).replace("{name}", taken[locale]);
  }
  if (text.startsWith("cloud_error:")) {
    const body = JSON.parse(text.slice("cloud_error:".length)) as { code: string; hy?: string; ru?: string };
    const known = CLOUD_ERRORS[body.code];
    return (locale === "hy" ? body.hy : body.ru) || dt(locale, known ?? (/credentials|password|invalid_email/.test(body.code) ? "error.credentials" : "error.login"));
  }
  if (/fetch failed|ENOTFOUND|EAI_AGAIN|aborted due to timeout/i.test(text)) return dt(locale, "error.offlineLogin");
  if (text.startsWith("CABINET_OFFLINE")) return dt(locale, "cabinet.offline");
  if (text.includes("DISCOUNT_TOBACCO")) return dt(locale, "disc.tobacco");
  if (text.includes("DISCOUNT_LIMIT")) return dt(locale, "disc.limit");
  const order = /^(ORDER_\w+|CREDIT_\w+|ADVANCE_AMOUNT|RETURN_WHOLE_ONLY)/.exec(text)?.[1];
  if (order && ORDER_ERRORS[order]) return dt(locale, ORDER_ERRORS[order]!);
  if (text.startsWith("CARD_EMPTY")) return dt(locale, "disc.cardEmpty");
  if (text.startsWith("CARD_TAKEN")) return `${dt(locale, "disc.cardTaken")} ${text.slice("CARD_TAKEN ".length)}`;
  if (text.startsWith("already_received")) return dt(locale, "receive.already");
  if (text.startsWith("label_printer_missing")) return dt(locale, "label.missing");
  if (text.startsWith("label_print")) return `${dt(locale, "label.failed")} ${text.replace(/^label_print_\w+:?\s*/, "")}`.trim();
  if (text.startsWith("PRINTER_NOT_SET")) return dt(locale, "slip.notSet");
  if (text.startsWith("SCALES_SILENT")) return dt(locale, "scales.silent");
  if (text.startsWith("SCALES_")) return dt(locale, "scales.noPort");
  if (/ESC\/POS printer|EHOSTUNREACH|ECONNREFUSED|ENETUNREACH/.test(text)) return dt(locale, "label.noPrinter");
  if (text.includes("HDM_NOT_PRINTED")) return dt(locale, "error.hdmNotPrinted");
  if (text.includes("HDM_UNCONFIRMED")) return dt(locale, "error.hdmUnconfirmed");
  if (text.includes("DEVICE_SALES_NO_CRN")) return dt(locale, "ds.noCrn");
  if (text.includes("DEVICE_SALES_PENDING")) return dt(locale, "ds.pending");
  if (text.includes("RECEIPT_NUMBER")) return dt(locale, "error.receiptNumber");
  if (text.includes("RETURN_NO_FISCAL")) return dt(locale, "error.returnNoFiscal");
  if (text.includes("PRODUCT_NOT_SYNCED")) return dt(locale, "error.productMissing");
  // код маркировки: рядом с пояснением видно, какая это упаковка
  const emark = /EMARK_(?:REJECTED|SOLD|RETURN)\s*(.*?…\S+)?/.exec(text);
  if (emark) return `${problemText(locale, text)} ${emark[1] ?? ""}`.trim();
  const hdmCode = hdmErrorCode(text);
  if (hdmCode !== null) return hdmErrorText(locale, hdmCode);
  if (text.includes("CLOSING_CASH")) return dt(locale, "error.closingCash");
  if (text.includes("REPORT_PERIOD")) return dt(locale, "error.reportPeriod");
  if (/ՀԴՄ (TCP|connect)/.test(text)) return dt(locale, "error.hdmNoAnswer");
  if (text.includes("HDM_NOT_CONFIGURED")) return dt(locale, "error.hdmNotConfigured");
  if (/No open shift|SHIFT_CLOSED/.test(text)) return dt(locale, "pay.needShift");
  if (text.includes("ACCESS_CLOSED")) return dt(locale, "access.error");
  if (text.includes("Cart is empty")) return dt(locale, "error.emptyCart");
  if (text.includes("exceeds remaining")) return dt(locale, "error.returnTooMuch");
  if (text.includes("Payment is less")) return dt(locale, "error.payment");
  if (/^Forbidden/.test(text)) return dt(locale, "error.forbidden");
  if (text.includes("Not authenticated")) return dt(locale, "error.relogin");
  if (/(Invalid|Missing) ԱՏԳ/.test(text)) return dt(locale, "error.invalidAtg");
  return text || dt(locale, "error.generic");
}

export function useDeviceAction(locale: Locale): {
  busy: boolean;
  error: string;
  run: (action: () => Promise<unknown>) => Promise<boolean>;
} {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const run = async (action: () => Promise<unknown>) => {
    if (lock.current) return false;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
      return true;
    } catch (err) {
      setError(deviceErrorText(locale, err instanceof Error ? err.message : String(err)));
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  return { busy, error, run };
}
