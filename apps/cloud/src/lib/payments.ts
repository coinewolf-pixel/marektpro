import { getInvoiceByBillNo, markInvoicePaid, type ManualPaymentMethod } from "./domain";
import { mailInvoice } from "./invoice-mail";
import type { Invoice } from "./types";

/** Письмо об оплате не должно мешать самой оплате: почта может быть выключена или адрес может не существовать. */
export function mailPaid(billNo: string): void {
  void mailInvoice(billNo).catch((error: Error) => console.error("paid mail skipped", billNo, error.message));
}

/** Деньги пришли, откуда бы об этом ни узнали: Idram, выписка банка, кнопка в админке или в Telegram. */
export async function confirmPayment(billNo: string, { transId = null, method }: { transId?: string | null; method?: ManualPaymentMethod } = {}): Promise<Invoice> {
  const before = await getInvoiceByBillNo(billNo);
  const invoice = await markInvoicePaid(billNo, transId, method);
  if (before && before.status !== "paid") mailPaid(invoice.billNo);
  return invoice;
}
