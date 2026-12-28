import { listInvoices } from "@/lib/domain";
import { isLocale } from "@/lib/i18n";
import { invoiceDoc, invoiceHtml } from "@/lib/invoice-doc";
import { invoicePdf } from "@/lib/invoice-pdf";
import { jsonError, requireOwner } from "@/lib/rbac-http";

/** Счёт на листе А4 для бухгалтера: страница для печати или готовый PDF. Чужой счёт не открывается. */
export async function GET(request: Request) {
  const session = requireOwner(request, { allowSuspended: true });
  if (session instanceof Response) return session;
  const params = new URL(request.url).searchParams;
  const locale = params.get("lang") ?? "hy";
  const invoice = (await listInvoices(session.organizationId)).find((i) => i.billNo === params.get("no"));
  if (!invoice) return jsonError("invoice_missing", 404);
  const doc = await invoiceDoc(invoice, isLocale(locale) ? locale : "hy");
  if (params.get("format") !== "pdf") {
    return new Response(invoiceHtml(doc), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store" } });
  }
  return new Response(Buffer.from(await invoicePdf(doc)), {
    headers: { "content-type": "application/pdf", "content-disposition": `attachment; filename="MarketPro-${invoice.billNo}.pdf"`, "cache-control": "private, no-store" },
  });
}
