import { ipcMain } from "electron";
import { assertPermission, calculateCashTender, hasPermission, type Permission, type Role } from "@marketpro/shared";
import { isValidClassifierCode } from "@marketpro/hdm-protocol";
import type { DesktopRuntime } from "./runtime.js";
import { assertFiscalLines, resolveScan } from "./runtime.js";
import { cartTotalAmd, lineTotalAmd } from "../shared/money.js";
import type { CartLine, CheckoutInput, DesktopSettings, ReturnInput, UserRecord } from "../shared/types.js";

let currentUser: UserRecord | null = null;

function requireUser(): UserRecord {
  if (!currentUser) throw new Error("Not authenticated");
  return currentUser;
}

function requirePerm(permission: Permission): UserRecord {
  const user = requireUser();
  assertPermission(user.role, permission);
  return user;
}

function publicProduct<T extends { costPriceAmd: number | null }>(role: Role, product: T): T {
  if (hasPermission(role, "cost_view")) return product;
  return { ...product, costPriceAmd: null };
}

export function registerIpc(runtime: DesktopRuntime): void {
  const { db } = runtime;
  currentUser = db.getUser("cashier-1");

  ipcMain.handle("session:get", async () => ({
    user: currentUser,
    users: db.listUsers(),
    shift: db.getOpenShift(),
    settings: db.getSettings(),
  }));

  ipcMain.handle("session:login", async (_e, userId: string, pin: string) => {
    const user = db.authenticate(userId, pin);
    if (!user) throw new Error("Invalid PIN");
    currentUser = user;
    return user;
  });

  ipcMain.handle("products:list", async () => {
    const user = requirePerm("pos");
    return db.listProducts().map((p) => publicProduct(user.role, p));
  });

  ipcMain.handle("products:search", async (_e, query: string) => {
    const user = requirePerm("pos");
    return db.searchProducts(query).map((p) => publicProduct(user.role, p));
  });

  ipcMain.handle("products:scan", async (_e, barcode: string) => {
    requirePerm("pos");
    const match = resolveScan(db, barcode);
    if (!match) return null;
    return { product: match.product, qty: match.qty, isWeight: match.isWeight };
  });

  ipcMain.handle("products:save", async (_e, input: Parameters<typeof db.upsertProduct>[0]) => {
    const user = requirePerm("stock");
    if (!isValidClassifierCode(input.adgCode) && !db.isValidClassifier(input.adgCode)) {
      throw new Error("Invalid ԱՏԳ ԱԱ");
    }
    return publicProduct(user.role, db.upsertProduct(input));
  });

  ipcMain.handle("products:delete", async (_e, id: string) => {
    requirePerm("stock");
    db.deleteProduct(id);
  });

  ipcMain.handle("products:receive", async (_e, id: string, qty: number) => {
    const user = requirePerm("stock");
    return publicProduct(user.role, db.receiveStock(id, qty));
  });

  ipcMain.handle("classifiers:search", async (_e, query: string) => {
    requirePerm("pos");
    return db.searchClassifiers(query);
  });

  ipcMain.handle("queues:list", async () => {
    requirePerm("pos");
    return db.listHeldQueues();
  });

  ipcMain.handle("queues:save", async (_e, slot: number, items: CartLine[]) => {
    const user = requirePerm("pos");
    return db.saveHeldQueue(slot, user.id, items);
  });

  ipcMain.handle("receipts:list", async () => {
    requirePerm("pos");
    return db.listReceipts();
  });

  ipcMain.handle("receipts:get", async (_e, id: string) => {
    requirePerm("pos");
    return db.getReceipt(id);
  });

  ipcMain.handle("checkout:sale", async (_e, input: CheckoutInput) => {
    const user = requirePerm("pos");
    const settings = db.getSettings();
    if (!db.getOpenShift()) throw new Error("SHIFT_CLOSED");
    if (!input.items.length) throw new Error("EMPTY_CART");
    const items = input.items.map((line) => ({
      ...line,
      lineTotalAmd: lineTotalAmd(line.qty, line.unitPriceAmd, line.discountPct),
    }));
    assertFiscalLines(items.map((line) => ({ adgCode: line.adgCode, dep: line.dep, productName: line.nameHy })));
    const total = cartTotalAmd(items);
    let cashAmd = input.cashAmd;
    let cardAmd = input.cardAmd;
    if (input.paymentMethod === "cash") {
      cashAmd = total;
      cardAmd = 0;
    } else if (input.paymentMethod === "card" || input.paymentMethod === "idram") {
      cashAmd = 0;
      cardAmd = total;
    }
    if (cashAmd + cardAmd < total) throw new Error("PAYMENT");

    const hdm = runtime.getHdm();
    const fiscal = await hdm.printSale({
      paidAmount: cashAmd,
      paidAmountCard: cardAmd,
      partnerTin: input.partnerTin ?? null,
      items: items.map((line) => ({
        dep: line.dep,
        qty: line.qty,
        price: line.unitPriceAmd,
        productCode: line.sku,
        productName: line.nameHy,
        adgCode: line.adgCode,
        unit: line.unit,
        discount: line.discountPct > 0 ? line.discountPct : undefined,
        discountType: line.discountPct > 0 ? 1 : undefined,
      })),
    });
    await hdm.logout().catch(() => undefined);

    const receipt = db.checkoutSale({
      cashierId: user.id,
      items,
      cashAmd,
      cardAmd,
      useExtPOS: settings.useExtPOS,
      fiscal,
    });

    if (cashAmd > 0) {
      await runtime.printer.openCashDrawer().catch(() => undefined);
    }
    const tenderedAmd = input.tenderedAmd || cashAmd;
    const tender = calculateCashTender(cashAmd, tenderedAmd);
    await runtime.printer
      .printNonFiscalSlip([
        `Receipt ${receipt.hdmRseq ?? ""}`,
        ...receipt.items.map((i) => `${i.productName} ${i.qty} x ${i.unitPriceAmd} = ${i.lineTotalAmd}`),
        `TOTAL ${receipt.totalAmd} AMD`,
        `CASH ${receipt.cashAmd} AMD`,
        `TENDERED ${tender.tenderedAmd} AMD`,
        `CHANGE ${tender.changeAmd} AMD`,
      ])
      .catch(() => undefined);

    return { receipt, tenderedAmd: tender.tenderedAmd, changeAmd: tender.changeAmd, fiscal };
  });

  ipcMain.handle("returns:preview", async (_e, input: ReturnInput) => {
    requirePerm("pos_return");
    return db.previewReturn(input.originalReceiptId, input.items, input.preferredMethod ?? "proportional");
  });

  ipcMain.handle("returns:lookup", async (_e, crn: string, receiptId: string) => {
    requirePerm("pos_return");
    const hdm = runtime.getHdm();
    const data = await hdm.lookupReturnableReceipt(crn, receiptId);
    await hdm.logout().catch(() => undefined);
    return data;
  });

  ipcMain.handle("returns:commit", async (_e, input: ReturnInput) => {
    requirePerm("pos_return");
    const settings = db.getSettings();
    const preview = db.previewReturn(input.originalReceiptId, input.items, input.preferredMethod ?? "proportional");
    const original = preview.original;
    const hdm = runtime.getHdm();
    if (original.hdmCrn && original.hdmRseq) {
      await hdm.lookupReturnableReceipt(original.hdmCrn, String(original.hdmRseq)).catch(() => undefined);
    }
    const fiscal = await hdm.printReturn({
      crn: original.hdmCrn || settings.hdmCrn,
      returnTicketId: original.hdmRseq || 1,
      cashAmountForReturn: preview.split.cashAmountForReturn,
      cardAmountForReturn: preview.split.cardAmountForReturn,
      returnItemList: preview.returnItems.map((i) => ({ rpid: i.rpid, quantity: i.quantity })),
    });
    await hdm.logout().catch(() => undefined);
    return db.commitReturn({
      ...input,
      fiscal,
      useExtPOS: settings.useExtPOS,
    });
  });

  ipcMain.handle("shift:get", async () => {
    requirePerm("pos");
    const shift = db.getOpenShift();
    return {
      shift,
      totals: shift ? db.shiftTotals(shift.id) : null,
      cashOps: shift ? db.listCashOps(shift.id) : [],
    };
  });

  ipcMain.handle("shift:open", async (_e, openingCashAmd: number) => {
    const user = requirePerm("pos");
    return db.openShift(user.id, openingCashAmd);
  });

  ipcMain.handle("shift:close", async (_e, closingCashAmd: number) => {
    requirePerm("shift_admin");
    const hdm = runtime.getHdm();
    await hdm.printReport(2);
    await hdm.logout().catch(() => undefined);
    return db.closeShift(closingCashAmd, "Z");
  });

  ipcMain.handle("shift:xReport", async () => {
    requirePerm("pos");
    const hdm = runtime.getHdm();
    await hdm.printReport(1);
    await hdm.logout().catch(() => undefined);
  });

  ipcMain.handle("shift:cash", async (_e, isCashIn: boolean, amountAmd: number, description: string) => {
    requirePerm("pos");
    const hdm = runtime.getHdm();
    await hdm.cashInOut(amountAmd, isCashIn, description);
    await hdm.logout().catch(() => undefined);
    return db.recordCashOp(isCashIn, amountAmd, description);
  });

  ipcMain.handle("settings:get", async () => {
    requireUser();
    return db.getSettings();
  });

  ipcMain.handle("settings:save", async (_e, patch: Partial<DesktopSettings>) => {
    requirePerm("shift_admin");
    const next = db.saveSettings(patch);
    await runtime.reloadDevices();
    return next;
  });

  ipcMain.handle("hardware:status", async () => runtime.hardwareStatus());

  ipcMain.handle("hardware:readScale", async () => {
    requirePerm("pos");
    return runtime.scales.readWeight();
  });

  ipcMain.handle("hardware:printTag", async (_e, productId: string) => {
    requirePerm("pos");
    const product = db.getProduct(productId);
    if (!product) throw new Error("Product not found");
    await runtime.printer.printPriceTag({
      productName: product.nameHy,
      barcode: product.barcodes[0] ?? product.sku,
      priceAmd: product.salePriceAmd,
      unit: product.unit,
      adgCode: product.adgCode,
    });
  });

  ipcMain.handle("hardware:testHdm", async () => {
    requirePerm("shift_admin");
    const hdm = runtime.getHdm();
    const result = await hdm.ping();
    await hdm.logout().catch(() => undefined);
    return result;
  });

  ipcMain.handle("sync:status", async () => runtime.sync.getStatus());
  ipcMain.handle("sync:now", async () => runtime.sync.syncNow());
}
