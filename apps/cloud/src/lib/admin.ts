import { createHmac, timingSafeEqual } from "node:crypto";
import { DomainError, getStore, listStoreBranches, listStoreTerminals } from "./domain";
import { mutateDb, readDb } from "./persistence";
import { evaluateSubscription } from "./billing";
import { newId, nowIso } from "./ids";
import type { TariffPlan } from "./types";

export const ADMIN_COOKIE = "mp_admin";

function adminSecret(): string {
  return process.env.SESSION_SECRET || "marketpro-dev-session-secret";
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

export function verifySuperAdminPassword(email: string, password: string): boolean {
  if (!isSuperAdminEmail(email)) return false;
  const expected = process.env.SUPER_ADMIN_PASSWORD || "";
  if (!expected) return false;
  const a = Buffer.from(password);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function signAdminSession(email: string): string {
  const body = Buffer.from(JSON.stringify({ email, exp: Date.now() + 12 * 3600000 })).toString("base64url");
  const sig = createHmac("sha256", adminSecret()).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function readAdminSession(token: string | undefined | null): { email: string } | null {
  if (!token) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expected = createHmac("sha256", adminSecret()).update(body).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { email: string; exp: number };
    if (!payload.email || payload.exp < Date.now() || !isSuperAdminEmail(payload.email)) return null;
    return { email: payload.email };
  } catch {
    return null;
  }
}

export function adminFromRequest(request: Request): { email: string } | null {
  const cookie = request.headers.get("cookie") ?? "";
  const match = cookie.match(new RegExp(`(?:^|; )${ADMIN_COOKIE}=([^;]+)`));
  return readAdminSession(match?.[1] ? decodeURIComponent(match[1]) : null);
}

export async function listAdminStores() {
  const db = await readDb();
  return Promise.all(
    db.stores.map(async (store) => {
      const org = db.organizations.find((o) => o.id === store.organizationId);
      const sub = db.subscriptions.find((s) => s.organizationId === store.organizationId);
      return {
        store,
        organization: org ?? null,
        subscription: sub ? evaluateSubscription(sub) : null,
        branches: await listStoreBranches(store.id),
        terminals: await listStoreTerminals(store.id),
        productCount: db.products.filter((p) => p.storeId === store.id && p.isActive).length,
        receiptCount: db.receipts.filter((r) => r.storeId === store.id).length,
      };
    })
  );
}

export async function inspectStore(storeId: string) {
  const db = await readDb();
  const store = await getStore(storeId);
  if (!store) throw new DomainError("not_found", 404);
  return {
    store,
    branches: db.branches.filter((b) => b.storeId === storeId),
    terminals: db.terminals.filter((t) => t.storeId === storeId),
    products: db.products.filter((p) => p.storeId === storeId).slice(0, 50),
    receipts: db.receipts.filter((r) => r.storeId === storeId).slice(-30).reverse(),
    syncEvents: db.syncEvents.filter((e) => e.storeId === storeId).slice(-30).reverse(),
    subscription: db.subscriptions.find((s) => s.organizationId === store.organizationId) ?? null,
  };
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
  return mutateDb((db) => {
    const store = db.stores.find((s) => s.id === storeId);
    if (!store) throw new DomainError("not_found", 404);
    if (input.status) store.status = input.status;
    const sub = db.subscriptions.find((s) => s.organizationId === store.organizationId);
    if (sub) {
      if (input.planId) sub.planId = input.planId;
      if (input.seatLimit != null) sub.seatLimit = input.seatLimit;
      if (input.maxBranches !== undefined) sub.maxBranches = input.maxBranches;
      if (input.maxTerminals !== undefined) {
        sub.maxTerminals = input.maxTerminals;
        if (input.maxTerminals != null) sub.seatLimit = input.maxTerminals;
      }
      if (input.extendDays) {
        const base = new Date(Math.max(Date.now(), new Date(sub.currentPeriodEnd).getTime()));
        base.setUTCDate(base.getUTCDate() + input.extendDays);
        sub.currentPeriodEnd = base.toISOString();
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
  const db = await readDb();
  return db.tariffPlans
    .filter((plan) => !activeOnly || plan.isActive)
    .sort((a, b) => a.sortOrder - b.sortOrder);
}

export async function upsertTariffPlan(
  input: Partial<TariffPlan> & { code: string; nameHy: string; nameRu: string; priceAmd: number; maxBranches: number; maxTerminals: number }
): Promise<TariffPlan> {
  if (input.maxBranches < 1 || input.maxTerminals < 1) throw new DomainError("invalid_plan");
  return mutateDb((db) => {
    const existing = input.id
      ? db.tariffPlans.find((plan) => plan.id === input.id)
      : db.tariffPlans.find((plan) => plan.code === input.code);
    const stamp = nowIso();
    if (existing) {
      existing.code = input.code;
      existing.nameHy = input.nameHy;
      existing.nameRu = input.nameRu;
      existing.priceAmd = input.priceAmd;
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
