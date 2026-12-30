import { prismaEnabled } from "./db-mode";
import { newId, nowIso } from "./ids";
import { getPrismaClient } from "./prisma-client";

export interface Accountant {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  locale: "hy" | "ru" | null;
}

export interface AccessRow {
  storeId: string;
  email: string;
  createdAt: string;
}

/** Без PostgreSQL (тесты и локальный запуск) всё лежит в памяти. */
const memory = { accountants: new Map<string, Accountant>(), access: [] as AccessRow[] };

export function resetAccountantsForTests(): void {
  memory.accountants.clear();
  memory.access = [];
}

/** Магазин удалили. В PostgreSQL эти строки уходят вместе с остальными строками магазина. */
export function forgetAccessInMemory(storeId: string): void {
  memory.access = memory.access.filter((row) => row.storeId !== storeId);
}

const toAccountant = (row: { id: string; email: string; name: string; passwordHash: string; locale: string | null }): Accountant => ({
  id: row.id, email: row.email, name: row.name, passwordHash: row.passwordHash, locale: row.locale === "hy" || row.locale === "ru" ? row.locale : null,
});

export async function findAccountant(by: { id: string } | { email: string }): Promise<Accountant | null> {
  if (!prismaEnabled()) return [...memory.accountants.values()].find((a) => ("id" in by ? a.id === by.id : a.email === by.email)) ?? null;
  const row = await getPrismaClient().accountant.findUnique({ where: by });
  return row && toAccountant(row);
}

/** Новый бухгалтер или новый пароль прежнему: почту он только что подтвердил кодом. */
export async function saveAccountant(input: { email: string; name: string; passwordHash: string }): Promise<Accountant> {
  if (!prismaEnabled()) {
    const before = await findAccountant({ email: input.email });
    const saved = { ...(before ?? { id: newId(), locale: null }), ...input };
    memory.accountants.set(saved.id, saved);
    return saved;
  }
  const { email, ...rest } = input;
  return toAccountant(await getPrismaClient().accountant.upsert({ where: { email }, create: input, update: rest }));
}

export async function setAccountantLocale(id: string, locale: "hy" | "ru"): Promise<void> {
  if (!prismaEnabled()) {
    const row = memory.accountants.get(id);
    if (row) memory.accountants.set(id, { ...row, locale });
    return;
  }
  await getPrismaClient().accountant.updateMany({ where: { id }, data: { locale } });
}

/** `false`: доступ уже был. */
export async function addAccess(storeId: string, email: string): Promise<boolean> {
  if (!prismaEnabled()) {
    if (memory.access.some((row) => row.storeId === storeId && row.email === email)) return false;
    memory.access.push({ storeId, email, createdAt: nowIso() });
    return true;
  }
  return (await getPrismaClient().accountantAccess.createMany({ data: [{ storeId, email }], skipDuplicates: true })).count > 0;
}

export async function dropAccess(storeId: string, email: string): Promise<void> {
  if (!prismaEnabled()) {
    memory.access = memory.access.filter((row) => row.storeId !== storeId || row.email !== email);
    return;
  }
  await getPrismaClient().accountantAccess.deleteMany({ where: { storeId, email } });
}

export async function accessRows(where: { storeId?: string; email?: string }): Promise<AccessRow[]> {
  if (!prismaEnabled()) return memory.access.filter((row) => (!where.storeId || row.storeId === where.storeId) && (!where.email || row.email === where.email));
  const rows = await getPrismaClient().accountantAccess.findMany({ where, orderBy: { createdAt: "asc" } });
  return rows.map((row) => ({ storeId: row.storeId, email: row.email, createdAt: row.createdAt.toISOString() }));
}

export async function accountantsByEmail(emails: string[]): Promise<Accountant[]> {
  if (!prismaEnabled()) return [...memory.accountants.values()].filter((a) => emails.includes(a.email));
  return (await getPrismaClient().accountant.findMany({ where: { email: { in: emails } } })).map(toAccountant);
}
