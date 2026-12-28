import { formatAmdAmount } from "@marketpro/shared";
import { getInvoiceByBillNo, getStore, markInvoicePaid } from "./domain";
import type { CloudI18nKey } from "./i18n";
import { answerOwnerButton, notifyOwner, type TelegramButton, type TelegramCallback } from "./telegram-bot";
import type { Invoice } from "./types";

type T = (key: CloudI18nKey) => string;

const line = (invoice: Invoice, storeName: string) => `${storeName}\n№ ${invoice.billNo} · ${formatAmdAmount(invoice.amountAmd)} ֏`;
const ask = (billNo: string) => (t: T): TelegramButton[][] => [[{ text: `✅ ${t("bot.moneyCame")}`, callback_data: `pay:${billNo}` }]];

/** Новый счёт владельцу платформы. Когда перевод пришёл на счёт, он открывает магазин кнопкой под сообщением. */
export async function notifyInvoice(invoice: Invoice, storeName: string): Promise<void> {
  await notifyOwner((t) => `🧾 ${t("bot.invoice")}\n${line(invoice, storeName)}`, "invoice", ask(invoice.billNo));
}

/**
 * Нажатие кнопки под счётом. Деньги подтверждаются в два шага, чтобы случайное касание не открыло магазин.
 * Кнопки чужих людей отсекает answerOwnerButton: действует только чат владельца.
 */
export async function handleInvoiceButton(query: TelegramCallback): Promise<void> {
  await answerOwnerButton(query, async (t) => {
    const match = /^(pay|yes|back):(MP\d{6,20})$/.exec(query.data ?? "");
    const invoice = match ? await getInvoiceByBillNo(match[2]!) : undefined;
    if (!match || !invoice) return null;
    const storeName = (await getStore(invoice.storeId))?.name ?? "";
    if (invoice.status !== "pending") {
      return { text: `${invoice.status === "paid" ? "✅" : "✖️"} ${t(`billing.invoice.${invoice.status}` as CloudI18nKey)}\n${line(invoice, storeName)}`, buttons: [] };
    }
    if (match[1] === "yes") {
      const paid = await markInvoicePaid(invoice.billNo, null);
      return { text: `✅ ${t("bot.activated")}\n${line(paid, storeName)}`, buttons: [] };
    }
    if (match[1] === "pay") {
      return {
        text: `❓ ${t("bot.moneySure")}\n${line(invoice, storeName)}`,
        buttons: [[{ text: `✅ ${t("bot.moneyYes")}`, callback_data: `yes:${invoice.billNo}` }], [{ text: `← ${t("bot.back")}`, callback_data: `back:${invoice.billNo}` }]],
      };
    }
    return { text: `🧾 ${t("bot.invoice")}\n${line(invoice, storeName)}`, buttons: ask(invoice.billNo)(t) };
  });
}
