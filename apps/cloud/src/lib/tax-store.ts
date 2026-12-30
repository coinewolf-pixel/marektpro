import { Prisma } from "@prisma/client";
import { prismaEnabled } from "./db-mode";
import type { EInvoice } from "./einvoice-xml";
import { getPrismaClient } from "./prisma-client";

export interface TaxAccount {
  storeId: string;
  tin: string;
  login: string;
  /** Зашифрован. */
  password: string;
  blocked: boolean;
  error: string;
  syncedAt: string | null;
}

export interface TaxInvoiceRow {
  taxId: string;
  status: string;
  day: string;
  doc: EInvoice;
}

/** Без PostgreSQL (тесты и локальный запуск) всё лежит в памяти. */
const memory = { accounts: new Map<string, TaxAccount>(), invoices: new Map<string, Map<string, TaxInvoiceRow>>() };
const own = (storeId: string) => memory.invoices.get(storeId) ?? memory.invoices.set(storeId, new Map()).get(storeId)!;

export function resetTaxStoreForTests(): void {
  memory.accounts.clear();
  memory.invoices.clear();
}

/** Магазин удалили. В PostgreSQL эти строки уходят вместе с остальными строками магазина. */
export function forgetTaxInMemory(storeId: string): void {
  memory.accounts.delete(storeId);
  memory.invoices.delete(storeId);
}

const toAccount = (row: { storeId: string; tin: string; login: string; password: string; blocked: boolean; error: string; syncedAt: Date | null }): TaxAccount => ({
  storeId: row.storeId, tin: row.tin, login: row.login, password: row.password, blocked: row.blocked, error: row.error, syncedAt: row.syncedAt?.toISOString() ?? null,
});

export async function taxAccount(storeId: string): Promise<TaxAccount | null> {
  if (!prismaEnabled()) return memory.accounts.get(storeId) ?? null;
  const row = await getPrismaClient().taxAccount.findUnique({ where: { storeId } });
  return row && toAccount(row);
}

export async function activeTaxAccounts(): Promise<TaxAccount[]> {
  if (!prismaEnabled()) return [...memory.accounts.values()].filter((a) => !a.blocked);
  return (await getPrismaClient().taxAccount.findMany({ where: { blocked: false } })).map(toAccount);
}

export async function saveTaxAccount(account: TaxAccount): Promise<void> {
  if (!prismaEnabled()) return void memory.accounts.set(account.storeId, account);
  const { storeId, ...rest } = account;
  const data = { ...rest, syncedAt: rest.syncedAt ? new Date(rest.syncedAt) : null };
  await getPrismaClient().taxAccount.upsert({ where: { storeId }, create: { storeId, ...data }, update: data });
}

/** Итог загрузки. Если за это время вход отключили или сменили пароль, писать уже некуда. */
export async function markTaxAccount(account: TaxAccount, values: Partial<Pick<TaxAccount, "blocked" | "error" | "syncedAt">>): Promise<void> {
  if (!prismaEnabled()) {
    const now = memory.accounts.get(account.storeId);
    if (now?.password === account.password) memory.accounts.set(account.storeId, { ...now, ...values });
    return;
  }
  await getPrismaClient().taxAccount.updateMany({
    where: { storeId: account.storeId, password: account.password },
    data: { ...values, ...(values.syncedAt === undefined ? {} : { syncedAt: values.syncedAt ? new Date(values.syncedAt) : null }) },
  });
}

/** Вместе с паролем: загруженные счета остаются. */
export async function dropTaxAccount(storeId: string): Promise<void> {
  if (!prismaEnabled()) return void memory.accounts.delete(storeId);
  await getPrismaClient().taxAccount.deleteMany({ where: { storeId } });
}

/** Уже загруженные счета. Нечитаемых здесь нет: их пробуем снова. */
export async function taxStatuses(storeId: string): Promise<Map<string, string>> {
  if (!prismaEnabled()) return new Map([...own(storeId).values()].filter((row) => row.doc.problem !== "unreadable").map((row) => [row.taxId, row.status]));
  const rows = await getPrismaClient().taxInvoice.findMany({ where: { storeId, NOT: { doc: { path: ["problem"], equals: "unreadable" } } }, select: { taxId: true, status: true } });
  return new Map(rows.map((row) => [row.taxId, row.status]));
}

export async function addTaxInvoice(storeId: string, row: TaxInvoiceRow): Promise<void> {
  if (!prismaEnabled()) return void own(storeId).set(row.taxId, row);
  const data = { ...row, doc: row.doc as unknown as Prisma.InputJsonValue };
  await getPrismaClient().taxInvoice.upsert({ where: { storeId_taxId: { storeId, taxId: row.taxId } }, create: { storeId, ...data }, update: data });
}

export async function setTaxStatus(storeId: string, taxId: string, status: string): Promise<void> {
  if (!prismaEnabled()) {
    const row = own(storeId).get(taxId);
    if (row) own(storeId).set(taxId, { ...row, status });
    return;
  }
  await getPrismaClient().taxInvoice.updateMany({ where: { storeId, taxId }, data: { status } });
}

export async function taxInvoicesSince(storeId: string, day: string): Promise<TaxInvoiceRow[]> {
  if (!prismaEnabled()) return [...own(storeId).values()].filter((row) => row.day >= day).sort((a, b) => b.day.localeCompare(a.day));
  const rows = await getPrismaClient().taxInvoice.findMany({ where: { storeId, day: { gte: day } }, orderBy: [{ day: "desc" }, { createdAt: "desc" }] });
  return rows.map(({ taxId, status, day: on, doc }) => ({ taxId, status, day: on, doc: doc as unknown as EInvoice }));
}
