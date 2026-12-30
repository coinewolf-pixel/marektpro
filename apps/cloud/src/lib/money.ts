import { createHash } from "node:crypto";
import { roundMoney, sumMoney, supplierKey } from "@marketpro/shared";
import { prismaEnabled } from "./db-mode";
import { DomainError } from "./domain-error";
import { newId, nowIso } from "./ids";
import { EXPENSE_KINDS, guessKind, isExpenseKind, type ExpenseKind } from "./money-kinds";
import type { BankOut } from "./money-statement";
import { addDays, dayOf, dayStartIso, isDay, periodBounds, type Period } from "./period";
import { mutateDb, readDb } from "./persistence";
import { getPrismaClient } from "./prisma-client";
import { salesReport, stockReport } from "./reports";
import { pushPayment, reopenLine } from "./suppliers";
import type { DatabaseShape, Expense, MoneyLine } from "./types";

/**
 * Деньги магазина: расходы и чистая прибыль. Товар становится расходом, когда он продан, поэтому оплаты
 * поставщикам в расходы не входят: иначе одна и та же закупка вычиталась бы дважды.
 */

const ALL = 1_000_000;
/** Изъятия из кассы старше этого срока уже не разбирают. */
const TILL_DAYS = 60;
/** Перевод и запись о нём руками расходятся на несколько дней. */
const SAME_DAYS = 5;

const text = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");

export interface MoneyReport {
  period: Period;
  netAmd: number;
  /** Выручка товаров без закупочной цены: в прибыль она не входит. */
  noCostAmd: number;
  costAmd: number;
  salesProfitAmd: number;
  writeoffAmd: number;
  /** Недостача минус излишек по инвентаризациям. */
  countLossAmd: number;
  expenses: Array<{ kind: ExpenseKind; amountAmd: number }>;
  expensesAmd: number;
  profitAmd: number;
  /** Для справки: в прибыль не входит. */
  suppliersAmd: number;
}

export async function moneyReport(storeId: string, period: Period): Promise<MoneyReport> {
  const { fromIso, toIso } = periodBounds(period);
  const [sales, stock, db] = await Promise.all([
    salesReport(storeId, period),
    stockReport(storeId, period),
    readDb({ store: storeId, money: true, suppliers: true, deliveries: { latest: { limit: ALL, kind: "count", from: fromIso } } }),
  ]);
  const inside = (day: string) => day >= period.from && day <= period.to;
  const spent = db.expenses.filter((e) => !e.canceledAt && inside(e.day));
  const expenses = EXPENSE_KINDS.map((kind) => ({ kind, amountAmd: sumMoney(spent.filter((e) => e.kind === kind).map((e) => e.amountAmd)) })).filter((row) => row.amountAmd > 0).sort((a, b) => b.amountAmd - a.amountAmd);
  const counts = db.deliveries.filter((d) => d.kind === "count" && !d.canceledAt && d.createdAt < toIso);
  const { netAmd, noCostAmd, costAmd, profitAmd } = sales.totals;
  const writeoffAmd = roundMoney(sumMoney(stock.map((row) => row.writtenOffQty * (row.costPriceAmd ?? 0))));
  const countLossAmd = roundMoney(sumMoney(counts.map((d) => d.shortageAmd - d.surplusAmd)));
  const expensesAmd = sumMoney(expenses.map((row) => row.amountAmd));
  const salesProfitAmd = profitAmd ?? 0;
  return {
    period, netAmd, noCostAmd: noCostAmd ?? 0, costAmd: costAmd ?? 0, salesProfitAmd, writeoffAmd, countLossAmd, expenses, expensesAmd,
    profitAmd: roundMoney(salesProfitAmd - writeoffAmd - countLossAmd - expensesAmd),
    suppliersAmd: sumMoney(db.supplierPayments.filter((p) => !p.canceledAt && inside(p.paidOn)).map((p) => p.amountAmd)),
  };
}

export async function listExpenses(storeId: string, period: Period): Promise<Expense[]> {
  const db = await readDb({ store: storeId, money: true });
  return db.expenses.filter((e) => !e.canceledAt && e.day >= period.from && e.day <= period.to).sort((a, b) => b.day.localeCompare(a.day) || b.createdAt.localeCompare(a.createdAt));
}

export interface ExpenseInput {
  day?: string;
  kind: ExpenseKind;
  amountAmd: number;
  method: Expense["method"];
  note?: string;
}

function pushExpense(db: DatabaseShape, storeId: string, input: ExpenseInput, author: string): Expense {
  const amountAmd = roundMoney(Number(input.amountAmd));
  const today = dayOf(Date.now());
  const day = input.day || today;
  if (!Number.isFinite(amountAmd) || amountAmd <= 0 || amountAmd > 10_000_000_000) throw new DomainError("invalid_amount", 400, "Ստուգեք գումարը", "Проверьте сумму");
  if (!isDay(day) || day > today) throw new DomainError("invalid_day", 400, "Ստուգեք ամսաթիվը", "Проверьте дату");
  if (!isExpenseKind(input.kind)) throw new DomainError("invalid_kind", 400, "Ընտրեք ծախսի տեսակը", "Выберите вид расхода");
  if (input.method !== "cash" && input.method !== "bank") throw new DomainError("invalid_method");
  const expense: Expense = { id: newId(), storeId, day, kind: input.kind, amountAmd, method: input.method, note: text(input.note, 300), author: text(author, 120), canceledAt: null, createdAt: nowIso() };
  db.expenses.push(expense);
  return expense;
}

export async function addExpense(storeId: string, input: ExpenseInput, author: string): Promise<Expense> {
  return mutateDb({ store: storeId, money: true }, (db) => pushExpense(db, storeId, input, author));
}

export async function cancelExpense(storeId: string, id: string): Promise<Expense> {
  return mutateDb({ store: storeId, money: true }, (db) => {
    const expense = db.expenses.find((e) => e.id === id);
    if (!expense) throw new DomainError("not_found", 404);
    expense.canceledAt ??= nowIso();
    reopenLine(db, id);
    return expense;
  });
}

/** Ключ строки: одинаковые платежи одного дня различает порядковый номер, поэтому выписку можно загружать повторно. */
function bankKeys(lines: BankOut[]): string[] {
  const seen = new Map<string, number>();
  return lines.map((line) => {
    const same = [line.day, line.amountAmd, line.party, line.details].join("|").toLowerCase().replace(/\s/g, "");
    const n = (seen.get(same) ?? 0) + 1;
    seen.set(same, n);
    return `bank:${createHash("sha256").update(`${same}|${n}`).digest("hex").slice(0, 32)}`;
  });
}

const past = (lines: BankOut[]) => lines.filter((line) => line.day <= dayOf(Date.now()));

/** Сколько строк выписки ещё не записано. */
export async function freshLines(storeId: string, lines: BankOut[]): Promise<number> {
  const db = await readDb({ store: storeId, money: true });
  const known = new Set(db.moneyLines.map((l) => l.key));
  return bankKeys(past(lines)).filter((key) => !known.has(key)).length;
}

export async function saveStatement(storeId: string, lines: BankOut[]): Promise<number> {
  const rows = past(lines);
  const keys = bankKeys(rows);
  return mutateDb({ store: storeId, money: true }, (db) => {
    const known = new Set(db.moneyLines.map((l) => l.key));
    let added = 0;
    rows.forEach((line, i) => {
      if (known.has(keys[i]!)) return;
      db.moneyLines.push({ id: newId(), storeId, key: keys[i]!, source: "bank", ...line, state: "new", refId: null, createdAt: nowIso() });
      added += 1;
    });
    return added;
  });
}

/** Изъятия из кассы за последние недели: деньги взяли, а на что, программа не знает. */
async function tillTakes(storeId: string): Promise<Array<BankOut & { key: string }>> {
  const from = dayStartIso(addDays(dayOf(Date.now()), -TILL_DAYS));
  const ops = prismaEnabled()
    ? (await getPrismaClient().cashOp.findMany({ where: { storeId, isCashIn: false, createdAt: { gte: new Date(from) } } })).map((op) => ({ ...op, createdAt: op.createdAt.toISOString() }))
    : (await readDb({ store: storeId, sales: { shiftPage: { limit: ALL }, page: { limit: 1 } } }).then(async (db) => (await readDb({ store: storeId, sales: { closing: db.shifts.map((s) => s.id) } })).cashOps)).filter((op) => !op.isCashIn && op.createdAt >= from);
  return ops.filter((op) => op.amountAmd > 0).map((op) => ({ key: `till:${op.id}`, day: dayOf(op.createdAt), amountAmd: op.amountAmd, party: "", details: text(op.description ?? "", 300) }));
}

export interface Decision {
  to: "expense" | "supplier" | "skip";
  kind?: ExpenseKind;
  /** Название поставщика. */
  supplier?: string;
}

export interface OpenMoneyLine {
  key: string;
  source: MoneyLine["source"];
  day: string;
  amountAmd: number;
  party: string;
  details: string;
  /** Что программа предлагает; решает человек. */
  hint: Decision | null;
  /** День похожей записи, сделанной руками: второй раз записывать не нужно. */
  already: string | null;
}

const near = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) <= SAME_DAYS * 86_400_000;
/** Деньги отдали владельцу или в банк: это не расход. */
const HANDED = /инкас|сдал|выручк|владел|хозяин|հանձն|ինկաս|հասույթ|տեր(?:ը|ին)/i;

function hintFor(line: Pick<OpenMoneyLine, "source" | "day" | "amountAmd" | "party" | "details">, db: DatabaseShape, known: Array<{ name: string; key: string; tin: string }>): Pick<OpenMoneyLine, "hint" | "already"> {
  const words = `${line.party} ${line.details}`;
  const flat = supplierKey(words);
  const method = line.source === "bank" ? "bank" : "cash";
  const used = new Set(db.moneyLines.map((l) => l.refId).filter(Boolean));
  const tins: string[] = words.match(/(?<!\d)\d{8}(?!\d)/g) ?? [];
  const supplier = known.find((s) => s.tin && tins.includes(s.tin)) ?? known.filter((s) => s.key.length >= 4 && flat.includes(s.key)).sort((a, b) => b.key.length - a.key.length)[0];
  if (supplier) {
    const twin = db.supplierPayments.find((p) => !p.canceledAt && !used.has(p.id) && p.supplierKey === supplier.key && p.method === method && p.amountAmd === line.amountAmd && near(p.paidOn, line.day));
    return twin ? { hint: { to: "skip" }, already: twin.paidOn } : { hint: { to: "supplier", supplier: supplier.name }, already: null };
  }
  const twin = db.expenses.find((e) => !e.canceledAt && !used.has(e.id) && e.method === method && e.amountAmd === line.amountAmd && near(e.day, line.day));
  if (twin) return { hint: { to: "skip" }, already: twin.day };
  // как решили про того же получателя в прошлый раз
  const same = supplierKey(line.party || line.details);
  const before = same ? db.moneyLines.filter((l) => l.state !== "new" && l.source === line.source && supplierKey(l.party || l.details) === same).sort((a, b) => b.day.localeCompare(a.day))[0] : undefined;
  if (before?.state === "skip") return { hint: { to: "skip" }, already: null };
  if (before?.state === "expense") {
    const kind = db.expenses.find((e) => e.id === before.refId)?.kind;
    if (kind) return { hint: { to: "expense", kind }, already: null };
  }
  if (line.source === "till" && HANDED.test(words)) return { hint: { to: "skip" }, already: null };
  const kind = guessKind(words);
  return { hint: kind ? { to: "expense", kind } : null, already: null };
}

const knownSuppliers = (db: DatabaseShape) => {
  const found = new Map(db.suppliers.map((s) => [s.key, { name: s.name, key: s.key, tin: s.tin }]));
  for (const d of db.deliveries) {
    const key = supplierKey(d.supplier);
    if (key && !d.canceledAt && !found.has(key)) found.set(key, { name: d.supplier, key, tin: "" });
  }
  return [...found.values()];
};

/** Что ещё не разобрано: новые строки выписки и изъятия из кассы. */
export async function openLines(storeId: string): Promise<{ lines: OpenMoneyLine[]; suppliers: string[] }> {
  const [db, takes] = await Promise.all([readDb({ store: storeId, money: true, suppliers: true, deliveries: { latest: { limit: ALL } } }), tillTakes(storeId)]);
  const known = knownSuppliers(db);
  const states = new Map(db.moneyLines.map((l) => [l.key, l.state]));
  const lines = [
    ...db.moneyLines.filter((l) => l.source === "bank" && l.state === "new").map(({ key, source, day, amountAmd, party, details }) => ({ key, source, day, amountAmd, party, details })),
    ...takes.filter((t) => (states.get(t.key) ?? "new") === "new").map((t) => ({ ...t, source: "till" as const })),
  ];
  return {
    lines: lines.map((line) => ({ ...line, ...hintFor(line, db, known) })).sort((a, b) => b.day.localeCompare(a.day) || b.amountAmd - a.amountAmd),
    suppliers: known.map((s) => s.name).sort((a, b) => a.localeCompare(b)),
  };
}

/** Решения человека: каждая строка становится расходом, оплатой поставщику или остаётся «не расход». */
export async function decideLines(storeId: string, decisions: Array<Decision & { key: string }>, author: string): Promise<number> {
  const asked = (Array.isArray(decisions) ? decisions : []).slice(0, 1000);
  const takes = asked.some((d) => String(d.key).startsWith("till:")) ? await tillTakes(storeId) : [];
  return mutateDb({ store: storeId, money: true, suppliers: true }, (db) => {
    let done = 0;
    for (const { key, to, kind, supplier } of asked) {
      let line = db.moneyLines.find((l) => l.key === key);
      const take = takes.find((t) => t.key === key);
      if (!line && take) {
        line = { id: newId(), storeId, source: "till", ...take, state: "new", refId: null, createdAt: nowIso() };
        db.moneyLines.push(line);
      }
      if (!line) throw new DomainError("not_found", 404);
      // решили с другого экрана: второй расход не нужен
      if (line.state !== "new") continue;
      const method = line.source === "bank" ? "bank" : "cash";
      const note = [line.party, line.details].filter(Boolean).join(" · ");
      if (to === "expense") line.refId = pushExpense(db, storeId, { day: line.day, kind: kind!, amountAmd: line.amountAmd, method, note }, author).id;
      else if (to === "supplier") {
        const name = text(supplier, 120);
        const own = supplierKey(name);
        line.refId = pushPayment(db, storeId, name, { amountAmd: line.amountAmd, method, paidOn: line.day, note: note.slice(0, 200) }, { author }).id;
        if (!db.suppliers.some((s) => s.key === own)) db.suppliers.push({ id: newId(), storeId, name, key: own, tin: "", phone: "", note: "", openingAmd: 0, createdAt: nowIso() });
      } else if (to !== "skip") throw new DomainError("invalid_action");
      line.state = to;
      done += 1;
    }
    return done;
  });
}
