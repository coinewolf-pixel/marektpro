import { formatAmdAmount } from "@marketpro/shared";
import { formatDateTime } from "./format";
import type { CloudI18nKey } from "./i18n";
import { printHtml } from "./print-labels";
import type { TransferLine } from "./transfers";
import type { Delivery } from "./types";
import { unitLabel } from "./units";

export interface Waybill {
  transfer: Omit<Delivery, "totalAmd"> & { totalAmd: number | null };
  store: { name: string; tin: string };
  from: { name: string; address: string };
  to: { name: string; address: string };
  note: string;
  lines: TransferLine[];
}

const esc = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Накладная на листе А4: что уехало, откуда и куда, и место для двух подписей. */
export function waybillHtml(bill: Waybill, locale: "hy" | "ru", t: (key: CloudI18nKey) => string): string {
  const name = (line: TransferLine) => (locale === "hy" ? line.nameHy : line.nameRu) || line.nameHy;
  const costs = bill.transfer.totalAmd !== null;
  const row = (line: TransferLine, index: number) =>
    `<tr><td>${index + 1}</td><td>${esc(name(line))}<small>${esc(line.barcode)}</small></td><td>${esc(unitLabel(line.unit, t))}</td><td class="n">${line.qty}</td>${
      costs ? `<td class="n">${line.costPriceAmd === null ? "" : formatAmdAmount(line.costPriceAmd)}</td><td class="n">${line.costPriceAmd === null ? "" : formatAmdAmount(line.qty * line.costPriceAmd)}</td>` : ""
    }</tr>`;
  const place = (title: CloudI18nKey, at: { name: string; address: string }) => `<p><span>${esc(t(title))}</span><b>${esc(at.name)}</b>${at.address ? `, ${esc(at.address)}` : ""}</p>`;
  return `<!doctype html><html lang="${locale}"><meta charset="utf-8"><title>${esc(t("tr.title"))} № ${esc(bill.transfer.number)}</title><style>
@page{size:A4;margin:14mm}*{box-sizing:border-box}body{margin:0;font:12pt/1.4 "Noto Sans Armenian","Noto Sans",Arial,sans-serif;color:#000}
h1{margin:0 0 2mm;font-size:16pt}p{margin:0 0 1.5mm}p span{display:inline-block;min-width:34mm;color:#444}
table{width:100%;margin:6mm 0;border-collapse:collapse;font-size:11pt}th,td{padding:2mm;border:1px solid #888;text-align:left;vertical-align:top}thead{display:table-header-group}tr{break-inside:avoid}
small{display:block;color:#555;font-size:9pt}.n{text-align:right;white-space:nowrap}.s{display:flex;gap:14mm;margin-top:14mm}.s div{flex:1;border-top:1px solid #000;padding-top:1.5mm;font-size:10pt}
</style><h1>${esc(t("tr.title"))} № ${esc(bill.transfer.number)}</h1><p>${esc(formatDateTime(bill.transfer.createdAt))}${bill.transfer.canceledAt ? ` · <b>${esc(t("delivery.canceled"))}</b>` : ""}</p>
<p><span>${esc(t("tr.company"))}</span><b>${esc(bill.store.name)}</b>${bill.store.tin ? `, ${esc(t("tr.tin"))} ${esc(bill.store.tin)}` : ""}</p>${place("branch.from", bill.from)}${place("branch.to", bill.to)}${bill.note ? `<p><span>${esc(t("stock.note"))}</span>${esc(bill.note)}</p>` : ""}
<table><thead><tr><th>№</th><th>${esc(t("products.name"))}</th><th>${esc(t("products.unit"))}</th><th class="n">${esc(t("stock.qty"))}</th>${costs ? `<th class="n">${esc(t("products.cost"))}</th><th class="n">${esc(t("delivery.sum"))}</th>` : ""}</tr></thead><tbody>${bill.lines.map(row).join("")}</tbody>
${costs ? `<tfoot><tr><td colspan="5"><b>${esc(t("delivery.total"))}</b></td><td class="n"><b>${formatAmdAmount(bill.transfer.totalAmd!)}</b></td></tr></tfoot>` : ""}</table>
<div class="s"><div>${esc(t("tr.gave"))}${bill.transfer.author ? `: ${esc(bill.transfer.author)}` : ""}</div><div>${esc(t("tr.took"))}</div></div></html>`;
}

export function printWaybill(bill: Waybill, locale: "hy" | "ru", t: (key: CloudI18nKey) => string): void {
  printHtml(waybillHtml(bill, locale, t));
}
