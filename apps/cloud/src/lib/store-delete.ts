import { prismaEnabled } from "./db-mode";
import { DomainError } from "./domain-error";
import { mutateMemoryDb } from "./memory-store";
import { readDb } from "./persistence";
import { withPrismaTransaction } from "./prisma-store";
import { rememberGuests, rememberStaffRoles } from "./staff-access";
import type { DatabaseShape } from "./types";
import { forgetAccessInMemory } from "./accountant-store";
import { forgetTaxInMemory } from "./tax-store";

/**
 * Удаляет магазин насовсем: филиалы, кассы, сотрудников, товары, склад, чеки и отчёты. Его почта, телефон и ИНН снова свободны.
 * Оплаченные счета закон велит хранить: ради них остаются название и ИНН организации, без почты и телефона.
 * Название набирают вручную, чтобы не удалить соседний магазин.
 */
export async function adminDeleteStore(storeId: string, typedName: string): Promise<void> {
  const seen = await readDb({ store: storeId });
  const store = seen.stores.find((s) => s.id === storeId);
  if (!store) throw new DomainError("not_found", 404);
  if (typedName.trim() !== store.name.trim()) throw new DomainError("delete_name", 409);
  if (prismaEnabled()) await deleteFromPrisma(storeId, store.organizationId);
  else {
    await mutateMemoryDb(null, (db) => deleteFromMemory(db, storeId, store.organizationId), () => undefined);
    forgetTaxInMemory(storeId);
    forgetAccessInMemory(storeId);
  }
  // открытые кабинеты этого магазина закрываются сразу, а не когда истечёт сессия
  rememberStaffRoles([store], []);
  rememberGuests(storeId, []);
}

async function deleteFromPrisma(storeId: string, organizationId: string): Promise<void> {
  await withPrismaTransaction({ store: storeId }, async (tx) => {
    const where = { where: { storeId } };
    const users = await tx.user.findMany({ ...where, select: { email: true } });
    await tx.receipt.deleteMany(where);
    await tx.advance.deleteMany(where);
    await tx.customerOrder.deleteMany(where);
    await tx.cashOp.deleteMany(where);
    await tx.heldQueue.deleteMany(where);
    await tx.stockMovement.deleteMany(where);
    await tx.delivery.deleteMany(where);
    await tx.supplierPayment.deleteMany(where);
    await tx.supplierItem.deleteMany(where);
    await tx.expense.deleteMany(where);
    await tx.moneyLine.deleteMany(where);
    await tx.taxQuarter.deleteMany(where);
    await tx.actionLog.deleteMany(where);
    await tx.discountRule.deleteMany(where);
    await tx.customer.deleteMany(where);
    await tx.productBatch.deleteMany(where);
    await tx.recipe.deleteMany(where);
    await tx.taxInvoice.deleteMany(where);
    await tx.taxAccount.deleteMany(where);
    await tx.accountantAccess.deleteMany(where);
    await tx.supplier.deleteMany(where);
    await tx.syncEvent.deleteMany(where);
    await tx.shift.deleteMany(where);
    await tx.product.deleteMany(where);
    await tx.terminal.deleteMany(where);
    await tx.branch.deleteMany(where);
    await tx.subscription.deleteMany(where);
    await tx.billingPayment.deleteMany({ where: { storeId, status: { not: "paid" } } });
    await tx.user.deleteMany(where);
    await tx.emailOtp.deleteMany({ where: { email: { in: users.flatMap((u) => u.email ?? []) } } });
    await tx.store.delete({ where: { id: storeId } });
    if (await tx.store.count({ where: { organizationId } })) return;
    await tx.consentRecord.deleteMany({ where: { organizationId } });
    if (await tx.billingPayment.count({ where: { organizationId } })) {
      await tx.organization.update({ where: { id: organizationId }, data: { phone: null, email: null, address: null } });
    } else await tx.organization.delete({ where: { id: organizationId } });
  });
}

/** Без Postgres сайт работает только в тестах. */
function deleteFromMemory(db: DatabaseShape, storeId: string, organizationId: string): void {
  const other = (row: { storeId: string }) => row.storeId !== storeId;
  const emails = new Set(db.users.filter((u) => u.storeId === storeId).map((u) => u.email));
  const branches = new Set(db.branches.filter((b) => b.storeId === storeId).map((b) => b.id));
  db.receipts = db.receipts.filter(other);
  db.advances = db.advances.filter(other);
  db.orders = db.orders.filter(other);
  db.cashOps = db.cashOps.filter(other);
  db.queues = db.queues.filter(other);
  db.stockMoves = db.stockMoves.filter(other);
  db.deliveries = db.deliveries.filter(other);
  db.suppliers = db.suppliers.filter(other);
  db.supplierPayments = db.supplierPayments.filter(other);
  db.supplierItems = db.supplierItems.filter(other);
  db.expenses = db.expenses.filter(other);
  db.moneyLines = db.moneyLines.filter(other);
  db.taxQuarters = db.taxQuarters.filter(other);
  db.actions = db.actions.filter(other);
  db.discountRules = db.discountRules.filter(other);
  db.customers = db.customers.filter(other);
  db.productBatches = db.productBatches.filter(other);
  db.recipes = db.recipes.filter(other);
  db.syncEvents = db.syncEvents.filter(other);
  db.shifts = db.shifts.filter(other);
  db.branchStock = db.branchStock.filter((row) => !branches.has(row.branchId));
  db.products = db.products.filter(other);
  db.terminals = db.terminals.filter(other);
  db.branches = db.branches.filter(other);
  db.subscriptions = db.subscriptions.filter(other);
  db.invoices = db.invoices.filter((i) => other(i) || i.status === "paid");
  db.users = db.users.filter(other);
  db.emailOtps = db.emailOtps.filter((o) => !emails.has(o.email));
  db.stores = db.stores.filter((s) => s.id !== storeId);
  if (db.stores.some((s) => s.organizationId === organizationId)) return;
  db.consents = db.consents.filter((c) => c.organizationId !== organizationId);
  const kept = db.organizations.find((o) => o.id === organizationId);
  if (kept && db.invoices.some((i) => i.organizationId === organizationId)) Object.assign(kept, { phone: null, email: null, address: null });
  else db.organizations = db.organizations.filter((o) => o.id !== organizationId);
}
