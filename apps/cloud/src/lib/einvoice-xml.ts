import { DOMParser, type Element } from "@xmldom/xmldom";
import { roundMoney, sumMoney } from "@marketpro/shared";
import { DomainError } from "./domain-error";
import { dayOf } from "./period";

/**
 * Файл XML, который отдаёт e-Invoicing налоговой. Формат: пакет «invoice_package» на src.am (invoice.xsd, accdoc.xsd).
 * В одном файле бывает много счетов: налоговые (ExportedData) или счета-վավերագիր (ExportedAccDocData), с подписью и без.
 */
export interface EInvoiceLine {
  name: string;
  /** Код ԱՏԳ из счёта. */
  adgCode: string;
  unit: string;
  qty: number;
  /** Сколько стоит вся строка вместе с налогами. */
  sumAmd: number;
}

export interface EInvoice {
  /** Серия и номер вместе. */
  number: string;
  /** День поставки, ГГГГ-ММ-ДД. */
  date: string | null;
  supplierTin: string;
  supplierName: string;
  buyerTin: string;
  buyerName: string;
  totalAmd: number;
  lines: EInvoiceLine[];
  /** Почему по нему нельзя принять товар. */
  problem: "canceled" | "correction" | "services" | "unreadable" | null;
}

export const EINVOICE_MAX_BYTES = 20 * 1024 * 1024;
const MAX_INVOICES = 1000;

const kids = (node: Element, name: string): Element[] => {
  const found: Element[] = [];
  for (let child = node.firstChild; child; child = child.nextSibling) if (child.nodeType === 1 && (child as Element).localName === name) found.push(child as Element);
  return found;
};
/** Элемент по пути: `at(doc, "SupplierInfo", "Taxpayer", "TIN")`. */
const at = (node: Element | undefined, ...path: string[]): Element | undefined => path.reduce<Element | undefined>((from, name) => from && kids(from, name)[0], node);
const read = (node: Element | undefined, ...path: string[]): string => (at(node, ...path)?.textContent ?? "").replace(/\s+/g, " ").trim();
/** NaN: числа нет или это не число. */
const number = (value: string): number => (/^-?\d+(\.\d+)?$/.test(value) ? Number(value) : Number.NaN);

/** «2026-12-30», «2026-12-30+04:00» или время в UTC: полночь по Еревану там ещё прошлый день. */
function day(value: string): string | null {
  if (/^\d{4}-\d{2}-\d{2}(?!T)/.test(value)) return value.slice(0, 10);
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : dayOf(time);
}

function readLine(good: Element): EInvoiceLine {
  const total = number(read(good, "TotalPrice"));
  const parts = ["Price", "ExciseTax", "VAT"].map((name) => number(read(good, name))).filter((n) => !Number.isNaN(n));
  return {
    name: read(good, "Description").slice(0, 256),
    adgCode: /^\d{4}$/.test(read(good, "ClassifierCode")) ? read(good, "ClassifierCode") : "",
    unit: read(good, "Unit").slice(0, 50),
    qty: number(read(good, "Amount")),
    sumAmd: roundMoney(Number.isNaN(total) ? sumMoney(parts) : total),
  };
}

function readInvoice(doc: Element, status: string, services: boolean): EInvoice {
  const info = at(doc, "GeneralInfo");
  const lines = kids(at(doc, "GoodsInfo") ?? doc, "Good").map(readLine);
  const total = number(read(doc, "GoodsInfo", "Total", "TotalPrice"));
  const corrects = read(info, "AdjustmentAccount") === "true" || Boolean(read(info, "AdjustmentDiffFlag"));
  const bad = lines.length === 0 || lines.some((line) => !line.name || !(line.qty > 0) || line.sumAmd < 0);
  return {
    number: `${read(info, "InvoiceNumber", "Series")}${read(info, "InvoiceNumber", "Number")}`,
    date: day(read(info, "SupplyDate") || read(info, "DeliveryDate")),
    supplierTin: read(doc, "SupplierInfo", "Taxpayer", "TIN"),
    supplierName: read(doc, "SupplierInfo", "Taxpayer", "Name"),
    buyerTin: read(doc, "BuyerInfo", "Taxpayer", "TIN"),
    buyerName: read(doc, "BuyerInfo", "Taxpayer", "Name"),
    totalAmd: roundMoney(Number.isNaN(total) ? sumMoney(lines.map((line) => line.sumAmd)) : total),
    lines,
    problem: status === "1" ? "canceled" : corrects ? "correction" : services ? "services" : bad ? "unreadable" : null,
  };
}

const notInvoice = () => new DomainError("not_einvoice", 400, "Սա e-Invoicing-ի XML ֆայլ չէ", "Это не файл XML из e-Invoicing");

export function parseEInvoices(xml: string): EInvoice[] {
  // в файле налоговой описаний DTD не бывает: с ними приходит только подделка
  if (/<!DOCTYPE/i.test(xml)) throw notInvoice();
  let root: Element | null;
  try {
    root = new DOMParser({
      onError: (level, message) => {
        if (level !== "warning") throw new Error(message);
      },
    }).parseFromString(xml.replace(/^\uFEFF/, "").trim(), "text/xml").documentElement;
  } catch {
    throw notInvoice();
  }
  const kind = root?.localName;
  if (!root || (kind !== "ExportedData" && kind !== "ExportedAccDocData")) throw notInvoice();
  const tax = kind === "ExportedData";
  const signed = kids(root, tax ? "SignedData" : "SignedAccDocData").map((node) => ({
    doc: at(node, "Data", "SignableData"),
    status: read(node, tax ? "InvoiceMetadata" : "AccDocMetadata", "InvoiceDocStatus"),
  }));
  const plain = kids(root, tax ? "Invoice" : "AccountingDocument").map((doc) => ({ doc, status: "" }));
  const found = [...signed, ...plain].filter((row): row is { doc: Element; status: string } => Boolean(row.doc)).slice(0, MAX_INVOICES);
  if (found.length === 0) throw notInvoice();
  // типы 3 и 4 налогового счёта: услуги и лизинг, на склад по ним принимать нечего
  return found.map(({ doc, status }) => readInvoice(doc, status, tax && ["3", "4"].includes(read(doc, "Type"))));
}
