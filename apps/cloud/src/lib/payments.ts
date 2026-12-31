import { getInvoiceByBillNo, markInvoicePaid, type ManualPaymentMethod } from "./domain";
import { queueLetter } from "./letters";
import type { Invoice } from "./types";

/** Деньги пришли, откуда бы об этом ни узнали: Idram, выписка банка, кнопка в админке или в Telegram. */
export async function confirmPayment(billNo: string, { transId = null, method }: { transId?: string | null; method?: ManualPaymentMethod } = {}): Promise<Invoice> {
  const before = await getInvoiceByBillNo(billNo);
  const invoice = await markInvoicePaid(billNo, transId, method);
  if (before && before.status !== "paid") await queueLetter(invoice.billNo, "paid");
  return invoice;
}
