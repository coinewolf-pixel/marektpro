import { listAdminPayments, type AdminPayment } from "./admin";
import { DomainError } from "./domain-error";
import { confirmPayment } from "./payments";
import { readDelimited, readXlsx } from "./product-import";

export type StatementState = "paid" | "already" | "amount" | "closed" | "unknown";

export interface StatementHit {
  billNo: string;
  storeName: string;
  amountAmd: number | null;
  state: StatementState;
}

const strip = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/&nbsp;|&#160;/g, " ").replace(/&amp;/g, "&").trim();

function decode(file: Buffer): string {
  if (file[0] === 0xff && file[1] === 0xfe) return new TextDecoder("utf-16le").decode(file);
  if (file[0] === 0xfe && file[1] === 0xff) return new TextDecoder("utf-16be").decode(file);
  // номера счетов и суммы состоят из латиницы и цифр, поэтому читаются в любой кодировке
  return new TextDecoder("utf-8").decode(file);
}

/** Строки выписки. Каждый банк выгружает её по-своему, поэтому колонки не угадываются: важны только сами ячейки. */
export function statementRows(file: Buffer): string[][] {
  try {
    if (file.subarray(0, 2).toString("latin1") === "PK") return readXlsx(file);
  } catch {
    throw new DomainError("statement_format");
  }
  const head = file.subarray(0, 4).toString("latin1");
  // старый двоичный .xls и PDF
  if (head === "\xd0\xcf\x11\xe0" || head === "%PDF") throw new DomainError("statement_format");
  const text = decode(file);
  // многие банки отдают под видом .xls страницу или XML с таблицей
  const marked = [...text.matchAll(/<(?:\w+:)?(tr|row)\b[^>]*>([\s\S]*?)<\/(?:\w+:)?\1>/gi)];
  if (marked.length > 0) return marked.map((row) => [...row[2]!.matchAll(/<(?:\w+:)?(td|th|cell)\b[^>]*>([\s\S]*?)<\/(?:\w+:)?\1>/gi)].map((cell) => strip(cell[2]!)));
  const count = (ch: string) => text.split(ch).length;
  const delimiter = ["\t", ";", ","].sort((a, b) => count(b) - count(a))[0]!;
  return readDelimited(text, delimiter);
}

/** Сумма из ячейки: «83 000,00», «83,000.00», «83000 AMD». Списания (со знаком минус) не считаются. */
export function cellAmount(cell: string): number | null {
  const raw = cell.replace(/(amd|դր\.?|драм\.?|֏)$/i, "").replace(/[\s\u00a0\u202f'’]/g, "");
  if (!/^\+?\d[\d.,]*$/.test(raw)) return null;
  const [, whole = "", cents = ""] = /^\+?([\d.,]*?)(?:[.,](\d{1,2}))?$/.exec(raw) ?? [];
  const value = Number(`${whole.replace(/[.,]/g, "")}.${cents || "0"}`);
  return Number.isFinite(value) ? value : null;
}

/** Номера счетов в строке. «MP» часто набирают кириллицей, через пробел или пропускают совсем. */
function billNumbers(row: string[]): Array<{ billNo: string; named: boolean }> {
  const found = new Map<string, boolean>();
  for (const match of row.join(" | ").matchAll(/(?:([MМՄ][PРՊ])[\s\-№#:]*|(?<!\d))(\d{6,20})(?!\d)/giu)) {
    const named = Boolean(match[1]);
    if (!named && match[2]!.length !== 6) continue;
    const billNo = `MP${match[2]}`;
    found.set(billNo, named || Boolean(found.get(billNo)));
  }
  return [...found].map(([billNo, named]) => ({ billNo, named }));
}

const RANK: Record<StatementState, number> = { paid: 4, amount: 3, closed: 2, already: 1, unknown: 0 };

function judge(payment: AdminPayment | undefined, amounts: number[], named: boolean): StatementState | null {
  const exact = payment ? amounts.includes(payment.amountAmd) : false;
  // просто шесть цифр значат что угодно: это наш счёт, только если совпала и сумма
  if (!named && !exact) return null;
  if (!payment) return "unknown";
  if (payment.status === "paid") return "already";
  if (payment.status === "cancelled") return "closed";
  return exact ? "paid" : "amount";
}

/**
 * Засчитывает оплаты из выписки: номер счёта и точная сумма в одной строке. Одну и ту же выписку можно
 * загружать сколько угодно раз. Всё, что не сошлось, остаётся человеку.
 */
export async function applyStatement(rows: string[][]): Promise<StatementHit[]> {
  const payments = new Map((await listAdminPayments()).map((p) => [p.billNo, p]));
  const hits = new Map<string, StatementHit>();
  for (const row of rows) {
    const amounts = row.map(cellAmount).filter((n): n is number => n !== null);
    for (const { billNo, named } of billNumbers(row)) {
      const payment = payments.get(billNo);
      const state = judge(payment, amounts, named);
      if (!state) continue;
      const known = hits.get(billNo);
      if (known && RANK[known.state] >= RANK[state]) continue;
      hits.set(billNo, { billNo, storeName: payment?.storeName ?? "", amountAmd: payment?.amountAmd ?? null, state });
    }
  }
  for (const hit of hits.values()) if (hit.state === "paid") await confirmPayment(hit.billNo, { method: "bank" });
  return [...hits.values()].sort((a, b) => RANK[b.state] - RANK[a.state]);
}
