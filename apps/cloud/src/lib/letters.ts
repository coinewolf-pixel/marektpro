import { prismaEnabled } from "./db-mode";
import { mailInvoice } from "./invoice-mail";
import { getPrismaClient } from "./prisma-client";
import { notifyOwner } from "./telegram-bot";

/**
 * Письма о заказе и об оплате. Почта может не ответить в ту самую минуту, когда пришли деньги, поэтому письмо
 * записывается в базу и уходит, как только почта заработает, даже если сайт за это время перезапустили.
 */
export type LetterKind = "order" | "paid";

export interface Letter {
  billNo: string;
  kind: LetterKind;
  tries: number;
  /** Когда пробовать снова. `null`: больше не пробуем, письмо ушло или его некому отправить. */
  nextAt: number | null;
  /** Почему не ушло: код ошибки, текст к нему `admin.err.…`. */
  error: string | null;
  sentAt: number | null;
}

const MINUTE = 60_000;
/** Паузы между попытками, всего около трёх суток. */
const PAUSES = [1, 5, 15, 60, 180, 360, 720, 1440, 1440].map((minutes) => minutes * MINUTE);
/** Пока письмо отправляется, второй раз его никто не берёт. */
const LEASE_MS = 3 * MINUTE;
/** Ждать нечего: адреса у магазина нет или счёт отменён. */
const FINAL = new Set(["mail_no_address", "invoice_missing"]);

const memory = new Map<string, Letter>();
export const resetLettersForTests = (): void => memory.clear();

type Row = { billNo: string; kind: string; tries: number; nextAt: Date | null; error: string | null; sentAt: Date | null };
const toLetter = (row: Row): Letter => ({ ...row, kind: row.kind as LetterKind, nextAt: row.nextAt?.getTime() ?? null, sentAt: row.sentAt?.getTime() ?? null });
const date = (ms: number | null) => (ms === null ? null : new Date(ms));

async function put(letter: Letter): Promise<void> {
  if (!prismaEnabled()) return void memory.set(letter.billNo, letter);
  const { billNo, ...rest } = letter;
  const data = { ...rest, nextAt: date(rest.nextAt), sentAt: date(rest.sentAt) };
  await getPrismaClient().invoiceLetter.upsert({ where: { billNo }, create: { billNo, ...data }, update: data });
}

export async function listLetters(): Promise<Map<string, Letter>> {
  const rows = prismaEnabled() ? (await getPrismaClient().invoiceLetter.findMany()).map(toLetter) : [...memory.values()];
  return new Map(rows.map((row) => [row.billNo, row]));
}

/** Берёт письмо в работу. `null`: ещё рано, уже ушло или его отправляет кто-то другой. */
async function claim(billNo: string, now: number): Promise<Letter | null> {
  if (!prismaEnabled()) {
    const row = memory.get(billNo);
    if (!row || row.nextAt === null || row.nextAt > now) return null;
    const taken = { ...row, tries: row.tries + 1, nextAt: now + LEASE_MS };
    memory.set(billNo, taken);
    return taken;
  }
  const db = getPrismaClient().invoiceLetter;
  const { count } = await db.updateMany({ where: { billNo, nextAt: { lte: new Date(now) } }, data: { tries: { increment: 1 }, nextAt: new Date(now + LEASE_MS) } });
  const row = count === 1 ? await db.findUnique({ where: { billNo } }) : null;
  return row && toLetter(row);
}

/** Итог попытки. Если за это время магазин оплатил заказ, вместо письма о заказе уже ждёт письмо об оплате: его не трогаем. */
async function finish(letter: Letter, result: Pick<Letter, "nextAt" | "error" | "sentAt">): Promise<void> {
  if (!prismaEnabled()) {
    const row = memory.get(letter.billNo);
    if (row?.kind === letter.kind) memory.set(letter.billNo, { ...row, ...result });
    return;
  }
  await getPrismaClient().invoiceLetter.updateMany({ where: { billNo: letter.billNo, kind: letter.kind }, data: { ...result, nextAt: date(result.nextAt), sentAt: date(result.sentAt) } });
}

/** Одна попытка. Возвращает, ушло ли письмо. */
export async function sendLetter(billNo: string, now = Date.now()): Promise<boolean> {
  const letter = await claim(billNo, now);
  if (!letter) return false;
  try {
    await mailInvoice(billNo, letter.kind === "order");
    await finish(letter, { nextAt: null, error: null, sentAt: now });
    return true;
  } catch (error) {
    const code = (error as Error).message;
    const pause = FINAL.has(code) ? undefined : PAUSES[letter.tries - 1];
    await finish(letter, { nextAt: pause === undefined ? null : now + pause, error: code, sentAt: null });
    console.error("letter not sent", billNo, letter.kind, code, pause === undefined ? "gave up" : `again in ${pause / MINUTE} min`);
    if (pause === undefined && code !== "invoice_missing") await notifyOwner((t) => `✉️ ${t("admin.letterFailed")}\n№ ${billNo}`, "invoice");
    return false;
  }
}

/** Записывает письмо и сразу пробует отправить. Оплату и заказ оно не задерживает и не отменяет. */
export async function queueLetter(billNo: string, kind: LetterKind): Promise<void> {
  try {
    await put({ billNo, kind, tries: 0, nextAt: Date.now(), error: null, sentAt: null });
    void sendLetter(billNo).catch((error: Error) => console.error("letter failed", billNo, error.message));
  } catch (error) {
    console.error("letter not queued", billNo, (error as Error).message);
  }
}

/** Письмо отправили кнопкой в админке. */
export const letterSent = (billNo: string, kind: LetterKind): Promise<void> => put({ billNo, kind, tries: 1, nextAt: null, error: null, sentAt: Date.now() });

/** Всё, чему пора уйти. Запускается раз в минуту. */
export async function sendDueLetters(now = Date.now()): Promise<number> {
  const due = prismaEnabled()
    ? (await getPrismaClient().invoiceLetter.findMany({ where: { nextAt: { lte: new Date(now) } }, orderBy: { nextAt: "asc" }, take: 50 })).map((row) => row.billNo)
    : [...memory.values()].filter((row) => row.nextAt !== null && row.nextAt <= now).map((row) => row.billNo);
  let sent = 0;
  for (const billNo of due) if (await sendLetter(billNo, now)) sent += 1;
  return sent;
}
