import { roundMoney, sumMoney } from "@marketpro/shared";
import { addDays, isDay } from "./period";

/**
 * Выписка банка, которую магазин скачал сам. Каждый банк называет и ставит колонки по-своему, поэтому программа
 * угадывает их по заголовкам и по содержимому, а человек видит итог и может поправить до записи.
 */
export const STATEMENT_ROLES = ["day", "out", "in", "amount", "party", "details"] as const;
export type StatementRole = (typeof STATEMENT_ROLES)[number];
export interface StatementColumns extends Record<StatementRole, number | null> {
  /** Строка заголовков: данные ниже неё. */
  header: number;
}

export interface BankOut {
  day: string;
  amountAmd: number;
  party: string;
  details: string;
}

export interface StatementTotals {
  outCount: number;
  outAmd: number;
  inCount: number;
  inAmd: number;
  from: string | null;
  to: string | null;
}

const MAX_LINES = 5000;
const SCAN_ROWS = 60;

/** «30.12.2026», «30/12/26 14:05», «2026-12-30T00:00:00», число дней из Excel. */
export function statementDay(cell: string): string | null {
  const value = cell.trim();
  if (/^\d{5}(\.\d+)?$/.test(value)) {
    const serial = Math.floor(Number(value));
    return serial > 40_000 && serial < 60_000 ? addDays("1899-12-30", serial) : null;
  }
  const iso = /^(\d{4})[-./](\d{1,2})[-./](\d{1,2})(?!\d)/.exec(value);
  const local = /^(\d{1,2})[-./](\d{1,2})[-./](\d{4}|\d{2})(?!\d)/.exec(value);
  if (!iso && !local) return null;
  let [year, month, date] = iso ? [iso[1]!, iso[2]!, iso[3]!] : [local![3]!, local![2]!, local![1]!];
  if (Number(month) > 12) [month, date] = [date, month];
  const day = `${year.length === 2 ? `20${year}` : year}-${month.padStart(2, "0")}-${date.padStart(2, "0")}`;
  return isDay(day) ? day : null;
}

/** Сумма со знаком: «-83 000,00», «83,000.00», «(1 200)», «83000 AMD», число из Excel. */
export function signedAmount(cell: string): number | null {
  const plain = cell.trim();
  // число из ячейки Excel: 1234.5599999999999 или 1.2E7
  if (/^-?\d+\.\d{4,}$/.test(plain) || /^-?\d+(\.\d+)?E\+?\d+$/i.test(plain)) return roundMoney(Number(plain));
  const raw = plain.replace(/(amd|դր\.?|դրամ|драм\.?|֏)$/i, "").replace(/[\s\u00a0\u202f'’]/g, "").replace(/[−–]/g, "-");
  const [, open, body, minus] = /^(\(|-)?\+?(\d[\d.,]*)(\)|-)?$/.exec(raw) ?? [];
  if (!body) return null;
  const [, whole = "", cents = ""] = /^([\d.,]*?)(?:[.,](\d{1,2}))?$/.exec(body) ?? [];
  const value = Number(`${whole.replace(/[.,]/g, "")}.${cents || "0"}`);
  return Number.isFinite(value) ? roundMoney(open || minus ? -value : value) : null;
}

const HEAD: Record<StatementRole, RegExp> = {
  day: /ամսաթ|дата|\bdate/i,
  out: /դեբետ|дебет|debit|ելքագր|ելք|списан|расход|withdraw|outgoing/i,
  in: /կրեդիտ|кредит|credit|մուտքագր|մուտք|поступл|приход|зачисл|deposit|incoming/i,
  amount: /գումար|сумма|amount/i,
  party: /ստացող|վճարող|թղթակից|գործընկեր|получател|плательщик|корреспондент|контрагент|beneficiar|counterpart|payee|payer/i,
  details: /նպատակ|նկարագր|մանրամասն|назначен|описани|основани|purpose|detail|descript/i,
};
/** «Счёт дебета» и «Остаток» это не суммы платежей. */
const NOT_SUM = /հաշվեհամար|հաշիվ|сч[её]т|account|\bacc\b|մնացորդ|остат|balance|փոխարժեք|курс|rate/i;

const fits: Record<StatementRole, (cell: string) => boolean> = {
  day: (cell) => statementDay(cell) !== null,
  out: (cell) => signedAmount(cell) !== null,
  in: (cell) => signedAmount(cell) !== null,
  amount: (cell) => signedAmount(cell) !== null,
  party: (cell) => cell.trim() !== "",
  details: (cell) => cell.trim() !== "",
};

export function guessColumns(rows: string[][]): StatementColumns {
  let best: { score: number; columns: StatementColumns } = { score: -1, columns: { header: 0, day: null, out: null, in: null, amount: null, party: null, details: null } };
  for (let at = 0; at < Math.min(rows.length, SCAN_ROWS); at++) {
    // заголовок бывает в две строки: сверху «Сумма», под ней «Дебет» и «Кредит»
    for (const height of [1, 2]) {
      const width = Math.max(...rows.slice(at, at + height).map((row) => row.length), 0);
      const heads = Array.from({ length: width }, (_, i) => rows.slice(at, at + height).map((row) => row[i] ?? "").join(" "));
      const below = rows.slice(at + height, at + height + 200);
      const columns: StatementColumns = { header: at + height - 1, day: null, out: null, in: null, amount: null, party: null, details: null };
      const taken = new Set<number>();
      let score = 0;
      for (const role of STATEMENT_ROLES) {
        const money = role === "out" || role === "in" || role === "amount";
        const options = heads
          .map((head, i) => ({ i, head, cells: below.filter((row) => fits[role](row[i] ?? "")).length }))
          .filter(({ i, head, cells }) => !taken.has(i) && cells > 0 && HEAD[role].test(head) && !(money && NOT_SUM.test(head)))
          .sort((a, b) => Number(/դրամ|amd|драм/i.test(b.head)) - Number(/դրամ|amd|драм/i.test(a.head)) || b.cells - a.cells);
        // раздельные «списано» и «поступило» точнее одной общей суммы
        if (!options[0] || (role === "amount" && columns.out !== null)) continue;
        columns[role] = options[0].i;
        taken.add(options[0].i);
        score += role === "day" || money ? 3 : 1;
      }
      if (score > best.score) best = { score, columns };
    }
  }
  return best.columns;
}

export const columnsReady = (columns: StatementColumns) => columns.day !== null && (columns.out !== null || columns.amount !== null);

const words = (value: string | undefined, max: number) => (value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/** Списания из выписки. Поступления только считаются: оплата картой уже есть в чеках. */
export function readStatement(rows: string[][], columns: StatementColumns): { lines: BankOut[]; totals: StatementTotals } {
  const lines: BankOut[] = [];
  const income: number[] = [];
  const days: string[] = [];
  const cell = (row: string[], role: StatementRole) => (columns[role] === null ? "" : (row[columns[role]!] ?? ""));
  for (const row of rows.slice(columns.header + 1)) {
    const day = statementDay(cell(row, "day"));
    if (!day) continue;
    const amount = signedAmount(cell(row, "amount")) ?? 0;
    const out = Math.abs(signedAmount(cell(row, "out")) ?? 0) || (columns.out === null && amount < 0 ? -amount : 0);
    const into = Math.abs(signedAmount(cell(row, "in")) ?? 0) || (columns.out === null && amount > 0 ? amount : 0);
    if (!out && !into) continue;
    days.push(day);
    if (out && lines.length < MAX_LINES) lines.push({ day, amountAmd: out, party: words(cell(row, "party"), 120), details: words(cell(row, "details"), 300) });
    else if (!out) income.push(into);
  }
  days.sort();
  return {
    lines,
    totals: { outCount: lines.length, outAmd: sumMoney(lines.map((l) => l.amountAmd)), inCount: income.length, inAmd: sumMoney(income), from: days[0] ?? null, to: days.at(-1) ?? null },
  };
}
