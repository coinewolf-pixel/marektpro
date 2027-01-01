import { cleanDelivery, deliveryTotal, roundMoney, roundQty, sumMoney, supplierKey } from "@marketpro/shared";
import { stockRow, syncCatalogStockMirror } from "./chain";
import { DomainError } from "./domain-error";
import { newId, nowIso } from "./ids";
import { dayOf, isDay, type Period } from "./period";
import { mutateDb, readDb } from "./persistence";
import type { DatabaseShape, Delivery, Supplier, SupplierPayment } from "./types";

/**
 * Расчёты с поставщиками. Долг = сколько были должны в начале + приходы − возвраты − оплаты.
 * Приход знает поставщика по названию, поэтому долг виден и там, где карточку ещё никто не заводил.
 */

/** Приходов у магазина за годы набирается несколько тысяч: для долга нужны все. */
const ALL = 1_000_000;
const everything = (storeId: string) => ({ store: storeId, suppliers: true, deliveries: { latest: { limit: ALL } } });

export interface SupplierBalance {
  key: string;
  name: string;
  tin: string;
  phone: string;
  note: string;
  openingAmd: number;
  receivedAmd: number;
  returnedAmd: number;
  paidAmd: number;
  /** Плюс: магазин должен. Минус: заплатил вперёд. */
  debtAmd: number;
  /** Приходы до появления расчётов: в долг не входят. */
  oldDeliveries: number;
  lastAt: string | null;
}

export interface StatementLine {
  id: string;
  day: string;
  kind: "receive" | "supplier_return" | "payment";
  number: string;
  method: SupplierPayment["method"] | null;
  note: string;
  /** Насколько вырос и уменьшился долг. */
  plusAmd: number;
  minusAmd: number;
  balanceAmd: number;
}

export interface Statement {
  supplier: SupplierBalance;
  period: Period;
  openingAmd: number;
  lines: StatementLine[];
  closingAmd: number;
}

const live = (row: { canceledAt: string | null }) => !row.canceledAt;

function balancesOf(db: DatabaseShape): SupplierBalance[] {
  const found = new Map<string, SupplierBalance>();
  const row = (key: string, name: string) => {
    const known = found.get(key);
    if (known) return known;
    const fresh: SupplierBalance = { key, name, tin: "", phone: "", note: "", openingAmd: 0, receivedAmd: 0, returnedAmd: 0, paidAmd: 0, debtAmd: 0, oldDeliveries: 0, lastAt: null };
    found.set(key, fresh);
    return fresh;
  };
  for (const card of db.suppliers) Object.assign(row(card.key, card.name), { tin: card.tin, phone: card.phone, note: card.note, openingAmd: card.openingAmd });
  for (const d of [...db.deliveries].sort((a, b) => b.createdAt.localeCompare(a.createdAt))) {
    const key = supplierKey(d.supplier);
    if (!key || !live(d) || d.kind === "count" || d.kind === "transfer") continue;
    const own = row(key, d.supplier);
    if (d.kind === "receive") own.lastAt ??= d.createdAt;
    if (!d.inDebt) own.oldDeliveries += d.kind === "receive" ? 1 : 0;
    else if (d.kind === "receive") own.receivedAmd += d.totalAmd;
    else own.returnedAmd += d.totalAmd;
  }
  // приход отменили, а оплата осталась: название берём из отменённого
  const nameOf = (key: string) => db.deliveries.find((d) => supplierKey(d.supplier) === key)?.supplier ?? key;
  for (const p of db.supplierPayments) if (live(p)) row(p.supplierKey, nameOf(p.supplierKey)).paidAmd += p.amountAmd;
  return [...found.values()].map((b) => {
    const [receivedAmd, returnedAmd, paidAmd] = [roundMoney(b.receivedAmd), roundMoney(b.returnedAmd), roundMoney(b.paidAmd)];
    return { ...b, receivedAmd, returnedAmd, paidAmd, debtAmd: roundMoney(b.openingAmd + receivedAmd - returnedAmd - paidAmd) };
  });
}

/** Сначала те, кому должны больше всех. */
export async function listSuppliers(storeId: string): Promise<SupplierBalance[]> {
  return balancesOf(await readDb(everything(storeId))).sort((a, b) => b.debtAmd - a.debtAmd || a.name.localeCompare(b.name));
}

export async function supplierStatement(storeId: string, key: string, period: Period): Promise<Statement & { payments: SupplierPayment[] }> {
  const db = await readDb(everything(storeId));
  const supplier = balancesOf(db).find((b) => b.key === key);
  if (!supplier) throw new DomainError("not_found", 404);
  const moves: Array<Omit<StatementLine, "balanceAmd"> & { at: string }> = [
    ...db.deliveries
      .filter((d) => live(d) && d.inDebt && (d.kind === "receive" || d.kind === "supplier_return") && supplierKey(d.supplier) === key)
      .map((d) => ({
        id: d.id, day: dayOf(d.createdAt), at: d.createdAt, kind: d.kind as "receive" | "supplier_return", number: d.number, method: null, note: "",
        plusAmd: d.kind === "receive" ? d.totalAmd : 0, minusAmd: d.kind === "receive" ? 0 : d.totalAmd,
      })),
    ...db.supplierPayments
      .filter((p) => live(p) && p.supplierKey === key)
      .map((p) => ({ id: p.id, day: p.paidOn, at: p.createdAt, kind: "payment" as const, number: "", method: p.method, note: p.note, plusAmd: 0, minusAmd: p.amountAmd })),
  ].sort((a, b) => a.day.localeCompare(b.day) || a.at.localeCompare(b.at));
  const before = moves.filter((m) => m.day < period.from);
  const openingAmd = roundMoney(supplier.openingAmd + sumMoney(before.map((m) => m.plusAmd)) - sumMoney(before.map((m) => m.minusAmd)));
  let balance = openingAmd;
  const lines = moves
    .filter((m) => m.day >= period.from && m.day <= period.to)
    .map(({ at: _at, ...m }) => {
      balance = roundMoney(balance + m.plusAmd - m.minusAmd);
      return { ...m, balanceAmd: balance };
    });
  const payments = db.supplierPayments.filter((p) => p.supplierKey === key).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return { supplier, period, openingAmd, lines, closingAmd: balance, payments };
}

const text = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** Карточка. Если меняют название, приходы и оплаты переходят на новое вместе с ней. */
export async function saveSupplier(storeId: string, input: { key?: string; name: string; tin?: string; phone?: string; note?: string; openingAmd?: number }): Promise<Supplier> {
  const name = cleanDelivery({ supplier: input.name }).supplier;
  const key = supplierKey(name);
  const tin = text(input.tin, 8);
  const opening = Number(input.openingAmd ?? 0);
  if (!key) throw new DomainError("supplier_name", 400, "Գրեք մատակարարի անվանումը", "Введите название поставщика");
  if (tin && !/^\d{8}$/.test(tin)) throw new DomainError("supplier_tin", 400, "ՀՎՀՀ-ն պետք է լինի 8 թիվ", "ՀՎՀՀ: ровно 8 цифр");
  if (!Number.isFinite(opening) || Math.abs(opening) > 10_000_000_000) throw new DomainError("invalid_amount");
  const openingAmd = roundMoney(opening);
  return mutateDb(everything(storeId), (db) => {
    const old = input.key ? db.suppliers.find((s) => s.key === input.key) : undefined;
    const from = input.key || key;
    if (db.suppliers.some((s) => s.key === key && s !== old)) throw new DomainError("supplier_taken", 409, "Այս անունով մատակարար արդեն կա", "Поставщик с таким названием уже есть");
    const card: Supplier = old ?? { id: newId(), storeId, name, key, tin: "", phone: "", note: "", openingAmd: 0, createdAt: nowIso() };
    Object.assign(card, { name, key, tin, phone: text(input.phone, 40), note: text(input.note, 300), openingAmd });
    if (!old) db.suppliers.push(card);
    for (const d of db.deliveries) if (supplierKey(d.supplier) === from) d.supplier = name;
    for (const p of db.supplierPayments) if (p.supplierKey === from) p.supplierKey = key;
    return card;
  });
}

export interface PaymentInput {
  amountAmd: number;
  method: SupplierPayment["method"];
  paidOn?: string;
  note?: string;
}

function cleanPayment(input: PaymentInput): Pick<SupplierPayment, "amountAmd" | "method" | "paidOn" | "note"> {
  const amountAmd = roundMoney(Number(input.amountAmd));
  if (!Number.isFinite(amountAmd) || amountAmd <= 0 || amountAmd > 10_000_000_000) throw new DomainError("invalid_amount", 400, "Ստուգեք գումարը", "Проверьте сумму");
  if (input.method !== "cash" && input.method !== "bank") throw new DomainError("invalid_method");
  const today = dayOf(Date.now());
  const paidOn = input.paidOn ? input.paidOn : today;
  if (!isDay(paidOn) || paidOn > today) throw new DomainError("invalid_day", 400, "Ստուգեք ամսաթիվը", "Проверьте дату");
  return { amountAmd, method: input.method, paidOn, note: text(input.note, 200) };
}

/** Оплата вместе с приходом записывается той же операцией, что и сам приход. */
export function pushPayment(db: DatabaseShape, storeId: string, supplier: string, input: PaymentInput, more: { author?: string; deliveryId?: string | null } = {}): SupplierPayment {
  const key = supplierKey(supplier);
  if (!key) throw new DomainError("supplier_name", 400, "Գրեք մատակարարի անվանումը", "Введите название поставщика");
  const payment: SupplierPayment = { id: newId(), storeId, supplierKey: key, ...cleanPayment(input), author: text(more.author, 120), deliveryId: more.deliveryId ?? null, canceledAt: null, createdAt: nowIso() };
  db.supplierPayments.push(payment);
  return payment;
}

export async function paySupplier(storeId: string, key: string, input: PaymentInput, author: string): Promise<SupplierPayment> {
  return mutateDb(everything(storeId), (db) => {
    if (!balancesOf(db).some((b) => b.key === key)) throw new DomainError("not_found", 404);
    return pushPayment(db, storeId, key, input, { author });
  });
}

/** Расход или оплату, сделанные из строки выписки, отменили: строку снова нужно разобрать. */
export function reopenLine(db: Pick<DatabaseShape, "moneyLines">, refId: string): void {
  for (const line of db.moneyLines) if (line.refId === refId) Object.assign(line, { state: "new", refId: null });
}

/** Ошибочная оплата остаётся в списке с пометкой, долг возвращается. */
export async function cancelSupplierPayment(storeId: string, id: string): Promise<SupplierPayment> {
  return mutateDb({ store: storeId, suppliers: true, money: true }, (db) => {
    const payment = db.supplierPayments.find((p) => p.id === id);
    if (!payment) throw new DomainError("not_found", 404);
    payment.canceledAt ??= nowIso();
    reopenLine(db, id);
    return payment;
  });
}

/** Сколько каждого товара из прихода уже вернули поставщику. */
export function returnedFrom(db: Pick<DatabaseShape, "deliveries" | "stockMoves">, deliveryId: string): Map<string, number> {
  const back = new Map<string, number>();
  for (const doc of db.deliveries) {
    if (doc.originalId !== deliveryId || !live(doc)) continue;
    for (const move of db.stockMoves) if (move.id.startsWith(`${doc.id}:`)) back.set(move.productId, roundQty((back.get(move.productId) ?? 0) + move.qty));
  }
  return back;
}

/** Возврат товара поставщику по приходу: не больше, чем в нём пришло, и по той же цене. */
export async function returnToSupplier(storeId: string, deliveryId: string, input: { batchId?: string; lines: Array<{ productId: string; qty: number }>; author?: string }): Promise<Delivery> {
  const lines = (Array.isArray(input.lines) ? input.lines : []).map((l) => ({ productId: String(l.productId), qty: roundQty(Number(l.qty)) }));
  if (lines.length === 0 || lines.some((l) => !(l.qty > 0)) || new Set(lines.map((l) => l.productId)).size !== lines.length) throw new DomainError("invalid_move");
  const id = /^[\w-]{8,64}$/.test(input.batchId ?? "") ? `${storeId}:${input.batchId}` : newId();
  const docs = { latest: { limit: ALL, kind: "supplier_return" as const }, ids: [deliveryId] };
  const known = (await readDb({ store: storeId, deliveries: docs })).deliveries.filter((d) => d.originalId === deliveryId).map((d) => d.id);
  return mutateDb({ store: storeId, products: { ids: lines.map((l) => l.productId) }, deliveries: docs, moves: { batches: [deliveryId, id, ...known] } }, (db) => {
    const delivery = db.deliveries.find((d) => d.id === deliveryId && d.kind === "receive");
    if (!delivery || delivery.canceledAt) throw new DomainError("not_found", 404);
    if (db.deliveries.some((d) => d.id === id)) throw new DomainError("already_received", 409);
    // пока читали, тот же приход вернули с другого экрана: его строк мы не видели
    if (db.deliveries.some((d) => d.originalId === deliveryId && !known.includes(d.id))) throw new DomainError("retry", 409, "Տվյալները փոխվել են, փորձեք նորից", "Данные изменились, попробуйте ещё раз");
    const back = returnedFrom(db, deliveryId);
    const taken = lines.map(({ productId, qty }) => {
      const came = db.stockMoves.filter((m) => m.type === "receive" && m.productId === productId && m.id.startsWith(`${deliveryId}:`));
      const product = db.products.find((p) => p.id === productId && p.storeId === storeId);
      const left = roundQty(came.reduce((sum, m) => sum + m.qty, 0) - (back.get(productId) ?? 0));
      if (!product || qty > left) throw new DomainError("return_too_much", 409, `Կարելի է վերադարձնել առավելագույնը ${left}`, `Вернуть можно не больше ${left}`);
      return { product, qty, costPriceAmd: came[0]!.costPriceAmd };
    });
    const createdAt = nowIso();
    taken.forEach(({ product, qty, costPriceAmd }, index) => {
      const row = stockRow(db, delivery.branchId, product.id);
      row.stockQty = roundQty(row.stockQty - qty);
      product.updatedAt = createdAt;
      syncCatalogStockMirror(db, product);
      db.stockMoves.push({ id: `${id}:${index}`, storeId, branchId: delivery.branchId, productId: product.id, type: "supplier_return", qty, costPriceAmd, note: null, counterpartBranchId: null, createdAt });
    });
    const document: Delivery = {
      id, storeId, branchId: delivery.branchId, supplier: delivery.supplier, number: delivery.number, invoiceDate: null, totalAmd: deliveryTotal(taken), positions: taken.length,
      kind: "supplier_return", surplusAmd: 0, shortageAmd: 0, author: text(input.author, 120), originalId: deliveryId, otherAmd: 0, inDebt: delivery.inDebt, canceledAt: null, createdAt,
    };
    db.deliveries.push(document);
    return document;
  });
}
