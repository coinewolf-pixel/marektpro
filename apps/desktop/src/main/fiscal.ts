import {
  HDM_NOT_PRINTED,
  HDM_UNCONFIRMED,
  isUnconfirmed,
  type HdmClient,
  type HdmFiscalResponse,
} from "../devices/hdm-client.js";
import type { FiscalJob, PendingFiscal, ReceiptRecord } from "../shared/types.js";
import type { MarketProDb } from "./db.js";

/** Номер ФН аппарат сообщает только сразу после печати. У чека, найденного позже, его взять негде. */
export const FISCAL_UNKNOWN = "—";

type Printed = Pick<HdmFiscalResponse, "rseq" | "crn" | "fiscal" | "cashAsPartial"> & { total?: number };

/** С карты деньги могли списаться уже после нашего ожидания, поэтому такой чек сами неудачным не объявляем. */
function usesCard(pending: PendingFiscal): boolean {
  return pending.kind === "return" || pending.kind === "advance_return" || pending.payload.cardAmd > 0;
}

async function askDevice(db: MarketProDb, hdm: HdmClient, pending: PendingFiscal): Promise<Printed | "absent" | "unknown"> {
  if (!hdm.findPrinted || !pending.crn || pending.afterRseq <= 0) return "unknown";
  const answer = await hdm
    .findPrinted({
      kind: pending.kind,
      crn: pending.crn,
      afterRseq: pending.afterRseq,
      totalAmd: pending.totalAmd,
      taken: (rseq) => db.rseqTaken(pending.crn, rseq),
    })
    .catch(() => null);
  if (answer?.state === "printed") return { rseq: answer.rseq, crn: answer.crn, fiscal: FISCAL_UNKNOWN };
  return answer?.state === "absent" && !usesCard(pending) ? "absent" : "unknown";
}

function record(db: MarketProDb, pending: PendingFiscal, fiscal: Printed): ReceiptRecord {
  const at = { pendingId: pending.id, createdAt: pending.createdAt };
  switch (pending.kind) {
    case "return": return db.commitReturn({ ...pending.payload, ...at, fiscal });
    case "advance": return db.takeAdvance({ ...pending.payload, ...at, fiscal });
    case "advance_return": return db.returnAdvance({ ...pending.payload, ...at, fiscal });
    default: return db.checkoutSale({ ...pending.payload, ...at, fiscal });
  }
}

/**
 * Печать чека, после которой касса не может остаться в неведении: намерение записано до отправки,
 * чек и списание со склада — одной записью после ответа, а если ответа нет, спрашиваем сам аппарат.
 */
export async function printAndRecord(options: {
  db: MarketProDb;
  hdm: HdmClient;
  job: FiscalJob;
  totalAmd: number;
  print: () => Promise<HdmFiscalResponse>;
}): Promise<{ receipt: ReceiptRecord; fiscal: HdmFiscalResponse }> {
  const { db, hdm } = options;
  const pending = db.beginFiscal(options.job, options.totalAmd);
  let fiscal: Printed;
  try {
    fiscal = await options.print();
  } catch (err) {
    if (!isUnconfirmed(err)) {
      db.endFiscal(pending.id);
      throw err;
    }
    const answer = await askDevice(db, hdm, pending);
    if (answer === "absent") {
      db.endFiscal(pending.id);
      throw new Error(`${HDM_NOT_PRINTED}: ${err.message}`);
    }
    if (answer === "unknown") {
      db.markUnconfirmed(pending.id);
      throw new Error(err.message.includes(HDM_UNCONFIRMED) ? err.message : `${HDM_UNCONFIRMED}: ${err.message}`);
    }
    fiscal = answer;
  }
  const receipt = record(db, pending, fiscal);
  const { total } = fiscal;
  if (total && Math.abs(total - options.totalAmd) > 0.011) db.logProblem({ area: options.job.kind === "return" || options.job.kind === "advance_return" ? "return" : "sale", message: `TOTAL_DIFFERS ${total} ≠ ${options.totalAmd} #${fiscal.rseq}`, amountAmd: options.totalAmd });
  if (fiscal.cashAsPartial) db.logProblem({ area: "sale", message: "CASH_AS_PARTIAL", amountAmd: options.totalAmd });
  return { receipt, fiscal: { ...fiscal, total: fiscal.total ?? options.totalAmd } };
}

/** Аппарат снова на связи: спрашиваем про чеки, оставшиеся без ответа. `left` — те, что всё ещё неясны. */
export async function recheckPending(db: MarketProDb, hdm: HdmClient): Promise<{ left: PendingFiscal[]; printed: string[] }> {
  const printed: string[] = [];
  for (const pending of db.listPendingFiscal()) {
    const answer = await askDevice(db, hdm, pending);
    if (answer === "absent") db.endFiscal(pending.id);
    else if (answer !== "unknown") {
      record(db, pending, answer);
      printed.push(pending.id);
    }
  }
  return { left: db.listPendingFiscal(), printed };
}

/** Ответ кассира: чек вышел (номер с бумаги) или не вышел. */
export function resolvePending(db: MarketProDb, id: string, rseq: number | null): ReceiptRecord | null {
  const pending = db.listPendingFiscal().find((row) => row.id === id);
  if (!pending) return null;
  if (rseq === null) {
    db.endFiscal(id);
    return null;
  }
  const crn = pending.crn || db.getSettings().hdmCrn.trim() || FISCAL_UNKNOWN;
  if (!Number.isInteger(rseq) || rseq <= 0 || db.rseqTaken(crn, rseq)) throw new Error("RECEIPT_NUMBER");
  return record(db, pending, { rseq, crn, fiscal: FISCAL_UNKNOWN });
}
