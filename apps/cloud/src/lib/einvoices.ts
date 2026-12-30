import { cleanDelivery, hasPermission, roundMoney, roundQty, sameDelivery, sumMoney, supplierKey, type Role } from "@marketpro/shared";
import { applyStockBatch } from "./domain";
import { DomainError } from "./domain-error";
import { parseEInvoices, type EInvoice, type EInvoiceLine } from "./einvoice-xml";
import { newId, nowIso } from "./ids";
import { readDb } from "./persistence";
import type { PaymentInput } from "./suppliers";
import type { DatabaseShape, Delivery } from "./types";

/**
 * Приход по счёту e-Invoicing. Штрихкодов в счёте нет, поэтому первый раз человек показывает, какой товар стоит за строкой,
 * а программа запоминает это для поставщика: со второго счёта строки находят товар сами.
 */

export interface OpenLine extends EInvoiceLine {
  productId: string | null;
  /** Сколько единиц магазина в одной единице счёта: в коробке 12 штук. */
  factor: number;
  /** Откуда взяли товар: запомнили с прошлого раза или совпало название. */
  by: "memory" | "name" | null;
}

export interface OpenInvoice extends Omit<EInvoice, "lines" | "problem"> {
  /** Поставщик, как он записан в магазине. */
  supplier: string;
  problem: EInvoice["problem"] | "own" | "received" | null;
  receivedAt: string | null;
  /** Счёт выписан на другой ՀՎՀՀ. */
  otherBuyer: boolean;
  lines: OpenLine[];
}

const ALL = 1_000_000;
const lineKey = (name: string, unit: string) => `${supplierKey(name)}|${supplierKey(unit)}`.slice(0, 320);

/** Приходы и цены видит только тот, кому можно и то, и другое. */
export const canReceiveInvoices = (role: Role) => hasPermission(role, "stock") && hasPermission(role, "cost_view");

/** Название поставщика: по ՀՎՀՀ из карточки, иначе из счёта. Двух поставщиков с одним названием различает ՀՎՀՀ. */
function supplierName(db: Pick<DatabaseShape, "suppliers">, tin: string, name: string): string {
  const card = tin ? db.suppliers.find((s) => s.tin === tin) : undefined;
  if (card) return card.name;
  const clean = cleanDelivery({ supplier: name }).supplier || tin;
  const twin = db.suppliers.find((s) => s.key === supplierKey(clean));
  return twin?.tin && tin ? `${clean.slice(0, 100)} (${tin})` : clean;
}

/** Номер счёта налоговая даёт один на всю страну, но прошлый приход могли вписать руками под своим названием поставщика. */
function received(deliveries: Delivery[], supplier: string, number: string): Delivery | undefined {
  const live = deliveries.filter((d) => d.kind === "receive" && !d.canceledAt);
  return sameDelivery(live, { supplier, number, date: null }) ?? (number.length >= 8 ? live.find((d) => supplierKey(d.number) === supplierKey(number)) : undefined);
}

export const openEInvoices = (storeId: string, xml: string): Promise<OpenInvoice[]> => matchEInvoices(storeId, parseEInvoices(xml));

/** Счета рядом с магазином: чей поставщик, принят ли уже, какой товар стоит за строкой. */
export async function matchEInvoices(storeId: string, invoices: EInvoice[]): Promise<OpenInvoice[]> {
  const db = await readDb({ store: storeId, products: "all", suppliers: true, deliveries: { latest: { limit: ALL, kind: "receive" } } });
  // магазин мог ещё не вписать свой ՀՎՀՀ: тогда сверять счёт не с чем
  const tin = db.organizations.find((o) => o.id === db.stores.find((s) => s.id === storeId)?.organizationId)?.tin ?? "";
  const ownTin = /^\d{8}$/.test(tin) ? tin : "";
  const products = db.products.filter((p) => p.storeId === storeId && p.isActive);
  const byId = new Map(products.map((p) => [p.id, p]));
  const byName = new Map(products.flatMap((p) => [p.nameHy, p.nameRu].filter(Boolean).map((name) => [lineKey(name, p.unit), p] as const)));
  const links = new Map(db.supplierItems.map((item) => [`${item.supplierTin}|${item.itemKey}`, item]));
  return invoices.map((invoice) => {
    const supplier = supplierName(db, invoice.supplierTin, invoice.supplierName);
    const before = received(db.deliveries, supplier, invoice.number);
    return {
      ...invoice,
      supplier,
      receivedAt: before?.createdAt ?? null,
      otherBuyer: Boolean(ownTin && invoice.buyerTin && invoice.buyerTin !== ownTin),
      problem: ownTin && invoice.supplierTin === ownTin ? "own" : (invoice.problem ?? (before ? "received" : null)),
      lines: invoice.lines.map((line) => {
        const key = lineKey(line.name, line.unit);
        const link = links.get(`${invoice.supplierTin}|${key}`);
        if (link && byId.has(link.productId)) return { ...line, productId: link.productId, factor: link.factor, by: "memory" as const };
        const same = byName.get(key);
        return { ...line, productId: same?.id ?? null, factor: 1, by: same ? ("name" as const) : null };
      }),
    };
  });
}

export interface ReceiveInvoiceInput {
  batchId?: string;
  branchId?: string | null;
  supplierTin: string;
  supplierName: string;
  number: string;
  date: string | null;
  /** `productId: null`: строка на склад не идёт (доставка, услуга), но деньги за неё должны. */
  lines: Array<{ name: string; unit: string; qty: number; sumAmd: number; productId: string | null; factor: number }>;
  paid?: PaymentInput;
  author?: string;
}

export async function receiveEInvoice(storeId: string, input: ReceiveInvoiceInput): Promise<{ positions: number }> {
  const tin = /^\d{8,14}$/.test(String(input.supplierTin)) ? String(input.supplierTin) : "";
  const rows = (Array.isArray(input.lines) ? input.lines : []).map((line) => ({
    name: String(line.name ?? ""), unit: String(line.unit ?? ""), productId: line.productId ? String(line.productId) : null,
    qty: Number(line.qty), sumAmd: Number(line.sumAmd), factor: roundQty(Number(line.factor)),
  }));
  const goods = rows.filter((row) => row.productId);
  const badNumber = (n: number) => !Number.isFinite(n) || n < 0 || n > 10_000_000_000;
  if (goods.length === 0 || rows.some((row) => badNumber(row.qty) || badNumber(row.sumAmd)) || goods.some((row) => !(row.factor > 0) || !(roundQty(row.qty * row.factor) > 0))) {
    throw new DomainError("invalid_move");
  }
  const known = await readDb({ store: storeId, suppliers: true, deliveries: { latest: { limit: ALL, kind: "receive" } } });
  const supplier = supplierName(known, tin, input.supplierName);
  const { number, date } = cleanDelivery({ number: input.number, date: input.date });
  if (!number || !supplier) throw new DomainError("invalid_move");
  if (received(known.deliveries, supplier, number)) {
    throw new DomainError("invoice_received", 409, "Այս հաշիվն արդեն մուտքագրված է", "Этот счёт уже принят");
  }
  // один товар двумя строками (часть со скидкой, часть в подарок): в приходе он один, цена средняя
  const packs = new Map<string, { qty: number; sumAmd: number }>();
  for (const row of goods) {
    const pack = packs.get(row.productId!) ?? { qty: 0, sumAmd: 0 };
    packs.set(row.productId!, { qty: roundQty(pack.qty + roundQty(row.qty * row.factor)), sumAmd: roundMoney(pack.sumAmd + row.sumAmd) });
  }
  const otherAmd = roundMoney(sumMoney(rows.filter((row) => !row.productId).map((row) => row.sumAmd)));
  const touched = await applyStockBatch(
    storeId,
    {
      batchId: input.batchId,
      branchId: input.branchId,
      type: "receive",
      delivery: { supplier, number, date },
      paid: input.paid,
      author: input.author,
      lines: [...packs].map(([productId, { qty, sumAmd }]) => ({ productId, qty, costPriceAmd: roundMoney(sumAmd / qty), sumAmd })),
    },
    (db, deliveryId) => {
      const delivery = db.deliveries.find((d) => d.id === deliveryId)!;
      delivery.otherAmd = otherAmd;
      delivery.totalAmd = roundMoney(delivery.totalAmd + otherAmd);
      if (!tin) return;
      const at = nowIso();
      const card = db.suppliers.find((s) => s.tin === tin) ?? db.suppliers.find((s) => s.key === supplierKey(supplier));
      if (card) card.tin ||= tin;
      else db.suppliers.push({ id: newId(), storeId, name: supplier, key: supplierKey(supplier), tin, phone: "", note: "", openingAmd: 0, createdAt: at });
      for (const row of goods) {
        const itemKey = lineKey(row.name, row.unit);
        const link = db.supplierItems.find((item) => item.supplierTin === tin && item.itemKey === itemKey);
        if (link) Object.assign(link, { productId: row.productId, factor: row.factor, updatedAt: at });
        else db.supplierItems.push({ id: newId(), storeId, supplierTin: tin, itemKey, productId: row.productId!, factor: row.factor, updatedAt: at });
      }
    }
  );
  return { positions: touched.length };
}
