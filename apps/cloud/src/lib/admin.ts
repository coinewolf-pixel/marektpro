import { createHmac, timingSafeEqual } from "node:crypto";
import { hashPassword, verifyPassword } from "./password";
import { readSetting, writeSetting } from "./platform-settings";
import { DomainError, yearInUse } from "./domain";
import { prismaEnabled } from "./db-mode";
import { mutateDb, readDb } from "./persistence";
import { getPrismaClient } from "./prisma-client";
import { evaluateSubscription, isPlanId, shownInvoice } from "./billing";
import { newId, nowIso } from "./ids";
import { listLetters, type Letter } from "./letters";
import { sessionSecret } from "./session";
import { limitsForStore, rememberPaidTerms } from "./normalize";
import { cancelRaise, changePrice } from "./price-change";
import type { InvoiceStatus, SubscriptionStatus, TariffPlan } from "./types";

export const ADMIN_COOKIE = "mp_admin";
const SESSION_SECONDS = 12 * 3600;

function adminSecret(): string {
  return sessionSecret();
}

export function superAdminEmails(): string[] {
  return (process.env.SUPER_ADMIN_EMAILS || "")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
}

export function isSuperAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  return superAdminEmails().includes(email.trim().toLowerCase());
}

const PASSWORDS = "admin-passwords";
/** `server`: отпечаток пароля из файла сервера на момент смены. */
type OwnPasswords = Record<string, { hash: string; server: string }>;

const mark = (value: string) => createHmac("sha256", adminSecret()).update(`admin-password:${value}`).digest("base64url").slice(0, 22);
const serverPassword = () => process.env.SUPER_ADMIN_PASSWORD || "";

/**
 * Пароль, который владелец задал сам по коду из письма. Пока на сервере не сменили `SUPER_ADMIN_PASSWORD`, действует только он;
 * новый пароль с сервера (`nexorum marketpro-admin`) снова главный, чтобы войти можно было и без почты.
 */
async function ownPassword(email: string): Promise<string | null> {
  const own = (await readSetting<OwnPasswords>(PASSWORDS))?.[email.trim().toLowerCase()];
  return own && own.server === mark(serverPassword()) ? own.hash : null;
}

export async function verifySuperAdminPassword(email: string, password: string): Promise<boolean> {
  if (!isSuperAdminEmail(email)) return false;
  const own = await ownPassword(email);
  if (own) return verifyPassword(password, own);
  const a = Buffer.from(mark(password));
  const b = Buffer.from(mark(serverPassword()));
  return serverPassword() !== "" && a.length === b.length && timingSafeEqual(a, b);
}

export async function setSuperAdminPassword(email: string, password: string): Promise<void> {
  const own = { hash: hashPassword(password), server: mark(serverPassword()) };
  await writeSetting(PASSWORDS, { ...(await readSetting<OwnPasswords>(PASSWORDS)), [email.trim().toLowerCase()]: own });
}

/** Отпечаток действующего пароля. Он записан в сессии: сменили пароль, и все прежние входы закрылись. */
export const adminPasswordMark = async (email: string) => mark((await ownPassword(email)) ?? serverPassword());

export function signAdminSession(email: string, pw = mark(serverPassword())): string {
  const body = Buffer.from(JSON.stringify({ email, pw, exp: Date.now() + SESSION_SECONDS * 1000 })).toString("base64url");
  const sig = createHmac("sha256", adminSecret()).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export async function readAdminSession(token: string | undefined | null): Promise<{ email: string } | null> {
  if (!token) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expected = createHmac("sha256", adminSecret()).update(body).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  let payload: { email: string; pw?: string; exp: number };
  try {
    payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as typeof payload;
  } catch {
    return null;
  }
  if (!payload.email || payload.exp < Date.now() || !isSuperAdminEmail(payload.email)) return null;
  return payload.pw === (await adminPasswordMark(payload.email)) ? { email: payload.email } : null;
}

/** Пустой token стирает cookie. */
export function adminCookieHeader(token: string): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${ADMIN_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${token ? SESSION_SECONDS : 0}${secure}`;
}

export async function adminFromRequest(request: Request): Promise<{ email: string } | null> {
  const cookie = request.headers.get("cookie") ?? "";
  const match = cookie.match(new RegExp(`(?:^|; )${ADMIN_COOKIE}=([^;]+)`));
  return readAdminSession(match?.[1] ? decodeURIComponent(match[1]) : null);
}

/** То, что владелец платформы видит о магазине. Продажи, чеки, цены и ключи сюда не попадают. */
export interface AdminStore {
  id: string;
  publicId: string;
  name: string;
  status: "active" | "suspended";
  createdAt: string;
  owner: { name: string; email: string | null; phone: string | null } | null;
  subscription: {
    planId: string;
    status: SubscriptionStatus;
    endsAt: string;
    maxTerminals: number;
    maxBranches: number;
    /** Кассы, оплаченные сверх тарифа; в `maxTerminals` они уже есть. */
    extraTills: number;
    /** Лимиты заданы вручную, а не тарифом. */
    customLimits: boolean;
  };
  /** Оплаченный год и сколько вернуть, если магазин откажется сегодня. */
  year: { billNo: string; paidAmd: number; monthlyAmd: number; startsAt: string; usedMonths: number; usedAmd: number; refundAmd: number } | null;
  branches: Array<{ id: string; name: string; address: string }>;
  terminals: Array<{ id: string; publicId: string; name: string; branchId: string; bound: boolean; lastSeenAt: string | null }>;
  productCount: number;
}

export interface AdminPayment {
  billNo: string;
  storeId: string;
  storeName: string;
  planId: string;
  amountAmd: number;
  months: number;
  method: string;
  status: InvoiceStatus;
  createdAt: string;
  paidAt: string | null;
  refundAmd: number | null;
  refundedAt: string | null;
  /** Письмо магазину о заказе или об оплате. */
  letter: { sentAt: string | null; waits: boolean; error: string | null } | null;
}

/** Сколько товаров у каждого магазина. Считает база: сами товары для списка не нужны. */
async function countGoods(): Promise<Map<string, number>> {
  if (prismaEnabled()) {
    const rows = await getPrismaClient().product.groupBy({ by: ["storeId"], where: { isActive: true }, _count: true });
    return new Map(rows.map((row) => [row.storeId, row._count]));
  }
  const goods = new Map<string, number>();
  // без Postgres сайт работает только в тестах
  for (const p of (await readDb(null)).products) if (p.isActive) goods.set(p.storeId, (goods.get(p.storeId) ?? 0) + 1);
  return goods;
}

export async function listAdminStores(): Promise<AdminStore[]> {
  const db = await readDb({ everyone: true });
  const goods = await countGoods();
  return db.stores
    .map((store): AdminStore => {
      const owner = db.users.find((u) => u.storeId === store.id && u.role === "owner");
      const saved = db.subscriptions.find((s) => s.organizationId === store.organizationId);
      const sub = saved ? evaluateSubscription(saved) : null;
      const limits = limitsForStore(db, store.id);
      const year = yearInUse(db, store.organizationId);
      return {
        id: store.id,
        publicId: store.publicId,
        name: store.name,
        status: store.status,
        createdAt: store.createdAt,
        owner: owner ? { name: owner.name, email: owner.email, phone: owner.phone } : null,
        subscription: {
          planId: limits.planId,
          status: sub?.status ?? "expired",
          endsAt: sub?.currentPeriodEnd ?? store.createdAt,
          maxTerminals: limits.maxTerminals,
          maxBranches: limits.maxBranches,
          extraTills: sub?.extraTills ?? 0,
          customLimits: sub?.maxTerminals != null || sub?.maxBranches != null,
        },
        year: year && {
          billNo: year.invoice.billNo, paidAmd: year.paidAmd, monthlyAmd: year.monthlyAmd, startsAt: year.startsAt,
          usedMonths: year.usedMonths, usedAmd: year.usedAmd, refundAmd: year.refundAmd,
        },
        branches: db.branches.filter((b) => b.storeId === store.id).map(({ id, name, address }) => ({ id, name, address })),
        terminals: db.terminals
          .filter((t) => t.storeId === store.id)
          .map((t) => ({ id: t.id, publicId: t.publicId, name: t.name, branchId: t.branchId, bound: Boolean(t.deviceId), lastSeenAt: t.lastSeenAt })),
        productCount: goods.get(store.id) ?? 0,
      };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function adminOwnerId(storeId: string): Promise<string> {
  const owner = (await readDb({ store: storeId })).users.find((u) => u.storeId === storeId && u.role === "owner");
  if (!owner) throw new DomainError("not_found", 404);
  return owner.id;
}

const letterState = (letter: Letter | undefined): AdminPayment["letter"] =>
  letter ? { sentAt: letter.sentAt === null ? null : new Date(letter.sentAt).toISOString(), waits: letter.nextAt !== null, error: letter.error } : null;

export async function listAdminPayments(): Promise<AdminPayment[]> {
  const [db, letters] = await Promise.all([readDb({ everyone: true }), listLetters()]);
  const names = new Map(db.stores.map((s) => [s.id, s.name]));
  // магазин удалён, а его оплаченные счета остались
  const firms = new Map(db.organizations.map((o) => [o.id, o.name]));
  return db.invoices
    .map((i) => shownInvoice(i))
    .map(({ billNo, storeId, organizationId, planId, amountAmd, months, method, status, createdAt, paidAt, refundAmd, refundedAt }) => ({
      billNo, storeId, storeName: names.get(storeId) ?? firms.get(organizationId) ?? "—", planId, amountAmd, months, method, status, createdAt, paidAt,
      refundAmd: refundAmd ?? null, refundedAt: refundedAt ?? null, letter: letterState(letters.get(billNo)),
    }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function adminUpdateStore(
  storeId: string,
  input: {
    status?: "active" | "suspended";
    planId?: string;
    seatLimit?: number;
    maxBranches?: number | null;
    maxTerminals?: number | null;
    extendDays?: number;
  }
) {
  return mutateDb({ store: storeId }, (db) => {
    const store = db.stores.find((s) => s.id === storeId);
    if (!store) throw new DomainError("not_found", 404);
    if (input.status) store.status = input.status;
    const sub = db.subscriptions.find((s) => s.organizationId === store.organizationId);
    if (sub) {
      const plan = db.tariffPlans.find((p) => p.code === (input.planId ?? sub.planId));
      if (input.planId && input.planId !== sub.planId) {
        sub.planId = input.planId;
        if (sub.status !== "trial") rememberPaidTerms(sub, plan, false);
      }
      if (input.seatLimit != null) sub.seatLimit = input.seatLimit;
      if (input.maxBranches !== undefined) sub.maxBranches = input.maxBranches;
      if (input.maxTerminals !== undefined) {
        // владелец платформы задаёт, сколько касс всего; оплаченные сверх тарифа уже входят в это число
        sub.maxTerminals = input.maxTerminals == null ? null : Math.max(0, input.maxTerminals - sub.extraTills);
        if (input.maxTerminals != null) sub.seatLimit = input.maxTerminals;
      }
      if (input.extendDays) {
        const base = new Date(Math.max(Date.now(), new Date(sub.currentPeriodEnd).getTime()));
        base.setUTCDate(base.getUTCDate() + input.extendDays);
        // продление от владельца платформы продолжает срок на тех же условиях
        if (sub.paidUntil && Date.parse(sub.paidUntil) > Date.now()) sub.paidUntil = base.toISOString();
        sub.currentPeriodEnd = base.toISOString();
        rememberPaidTerms(sub, plan, true);
        sub.status = "active";
      }
    }
    return { store, subscription: sub ?? null };
  });
}

export async function adminUnlinkTerminal(storeId: string, terminalId: string) {
  const { unlinkTerminal } = await import("./domain");
  return unlinkTerminal(storeId, terminalId);
}

export async function listTariffPlans(activeOnly = false): Promise<TariffPlan[]> {
  const db = await readDb({});
  return db.tariffPlans
    .filter((plan) => !activeOnly || plan.isActive)
    .sort((a, b) => a.sortOrder - b.sortOrder);
}

/** Владелец передумал повышать цену: магазины снова видят прежнюю. */
export async function cancelPlanRaise(code: string): Promise<TariffPlan> {
  return mutateDb({}, (db) => {
    const plan = db.tariffPlans.find((p) => p.code === code);
    if (!plan) throw new DomainError("not_found", 404);
    cancelRaise(plan);
    plan.updatedAt = nowIso();
    return plan;
  });
}

export async function upsertTariffPlan(
  input: Partial<TariffPlan> & { code: string; nameHy: string; nameRu: string; priceAmd: number; maxBranches: number; maxTerminals: number }
): Promise<TariffPlan> {
  const whole = (n: number, min: number) => Number.isInteger(n) && n >= min && n <= 100_000_000;
  if (!whole(input.maxBranches, 1) || !whole(input.maxTerminals, 1) || !whole(input.priceAmd, 0) || !whole(input.extraTillAmd ?? 0, 0)) throw new DomainError("invalid_plan");
  if (!isPlanId(input.code) || !input.nameHy?.trim() || !input.nameRu?.trim()) throw new DomainError("invalid_plan");
  return mutateDb({}, (db) => {
    const existing = input.id
      ? db.tariffPlans.find((plan) => plan.id === input.id)
      : db.tariffPlans.find((plan) => plan.code === input.code);
    const stamp = nowIso();
    if (existing) {
      // код тарифа записан в подписках магазинов, поэтому у существующего он не меняется
      existing.nameHy = input.nameHy;
      existing.nameRu = input.nameRu;
      changePrice(existing, input);
      existing.maxBranches = input.maxBranches;
      existing.maxTerminals = input.maxTerminals;
      if (input.isActive !== undefined) existing.isActive = input.isActive;
      if (input.sortOrder !== undefined) existing.sortOrder = input.sortOrder;
      if (input.featuresJson) existing.featuresJson = input.featuresJson;
      existing.updatedAt = stamp;
      return existing;
    }
    const plan: TariffPlan = {
      id: newId(),
      code: input.code,
      nameHy: input.nameHy,
      nameRu: input.nameRu,
      priceAmd: input.priceAmd,
      maxBranches: input.maxBranches,
      maxTerminals: input.maxTerminals,
      extraTillAmd: input.extraTillAmd ?? 0,
      nextPriceAmd: null,
      nextExtraTillAmd: null,
      nextPriceAt: null,
      isActive: input.isActive ?? true,
      sortOrder: input.sortOrder ?? db.tariffPlans.length + 1,
      featuresJson: input.featuresJson ?? {},
      createdAt: stamp,
      updatedAt: stamp,
    };
    db.tariffPlans.push(plan);
    return plan;
  });
}
