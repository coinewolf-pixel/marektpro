import { formatAmdAmount } from "@marketpro/shared";
import { notifyOwner } from "@/lib/telegram-bot";
import { getInvoiceByBillNo, getStore } from "@/lib/domain";
import { amountsMatch, idramConfig, verifyIdramChecksum, type IdramCallbackFields } from "@/lib/idram";
import { confirmPayment } from "@/lib/payments";

async function parseFields(request: Request): Promise<IdramCallbackFields> {
  const contentType = request.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    return (await request.json()) as IdramCallbackFields;
  }
  const text = await request.text();
  const params = new URLSearchParams(text);
  const fields: IdramCallbackFields = {};
  for (const [key, value] of params.entries()) {
    (fields as Record<string, string>)[key] = value;
  }
  return fields;
}

function plain(body: string, status = 200) {
  return new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8" } });
}

export async function POST(request: Request) {
  const fields = await parseFields(request);
  const cfg = await idramConfig();
  if (!cfg.enabled) return plain("NO", 400);
  const billNo = fields.EDP_BILL_NO ?? "";
  const invoice = await getInvoiceByBillNo(billNo);
  if (!invoice) return plain("NO", 400);
  if (fields.EDP_REC_ACCOUNT && fields.EDP_REC_ACCOUNT !== cfg.recAccount) return plain("NO", 400);
  if (!fields.EDP_AMOUNT || !amountsMatch(fields.EDP_AMOUNT, invoice.amountAmd)) return plain("NO", 400);

  if (fields.EDP_PRECHECK === "YES") {
    // отменённый или уже оплаченный счёт повторно не принимаем: деньги бы ушли впустую
    return invoice.status === "pending" ? plain("OK") : plain("NO", 400);
  }

  if (!verifyIdramChecksum(fields, cfg.secretKey, cfg.recAccount)) return plain("NO", 400);
  const first = invoice.status !== "paid";
  await confirmPayment(invoice.billNo, { transId: fields.EDP_TRANS_ID ?? "" });
  const store = await getStore(invoice.storeId);
  if (first) void notifyOwner((t) => `✅ ${t("bot.paid")}\n${store?.name ?? ""}\n№ ${invoice.billNo} · ${formatAmdAmount(invoice.amountAmd)} ֏`, "invoice");
  return plain("OK");
}
