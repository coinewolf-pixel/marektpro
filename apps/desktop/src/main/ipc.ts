import { ipcMain } from "electron";
import { assertPermission, calculateCashTender, hasPermission, type Permission, type Role } from "@marketpro/shared";
import { isValidClassifierCode } from "@marketpro/hdm-protocol";
import type { DesktopRuntime } from "./runtime.js";
import { assertFiscalLines, resolveScan } from "./runtime.js";
import { CloudAuthClient } from "./cloud-auth.js";
import { cartTotalAmd, lineTotalAmd } from "../shared/money.js";
import { isTerminalBound, resolveDesktopGate } from "../shared/session-state.js";
import type { CartLine, CheckoutInput, DesktopSettings, ReturnInput, UserRecord } from "../shared/types.js";

let currentUser: UserRecord | null = null;
let pendingLoginUserId: string | null = null;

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

function sessionPayload(runtime: DesktopRuntime) {
  const settings = runtime.db.getSettings();
  const users = runtime.db.listUsers();
  const bound = isTerminalBound(settings);
  return {
    user: currentUser,
    users,
    shift: runtime.db.getOpenShift(),
    settings,
    bound,
    gate: resolveDesktopGate({ bound, user: currentUser, users, settings }),
  };
}

export function registerIpc(runtime: DesktopRuntime): void {
  const { db } = runtime;
  currentUser = null;
  pendingLoginUserId = null;
  const cloud = new CloudAuthClient({ db });

  ipcMain.handle("session:get", async () => sessionPayload(runtime));

  ipcMain.handle("session:login", async (_e, userId: string, pin: string) => {
    const user = db.authenticate(userId, pin);
    if (!user) throw new Error("Invalid PIN");
    currentUser = user;
    pendingLoginUserId = user.id;
    return user;
  });

  ipcMain.handle("session:unlockPin", async (_e, pin: string, userId?: string) => {
    const user = userId ? db.authenticate(userId, pin) : db.authenticatePin(pin);
    if (!user) throw new Error("Invalid PIN");
    currentUser = user;
    pendingLoginUserId = user.id;
    return user;
  });

  ipcMain.handle("session:setPin", async (_e, pin: string) => {
    const userId = currentUser?.id ?? pendingLoginUserId;
    if (!userId) throw new Error("Not authenticated");
    currentUser = db.setUserPin(userId, pin);
    return currentUser;
  });

  ipcMain.handle("session:logout", async () => {
    currentUser = null;
    return sessionPayload(runtime);
  });

  ipcMain.handle("session:unbind", async () => {
    currentUser = null;
    pendingLoginUserId = null;
    db.unbindAccount();
    return sessionPayload(runtime);
  });

  ipcMain.handle(
    "session:activate",
    async (
      _e,
      input: { loginId: string; password: string; cloudUrl?: string; branchId?: string; terminalId?: string }
    ) => {
      const result = await cloud.activate(input);
      pendingLoginUserId = result.login.user.id;
      if (result.needsChoice) {
        return { ...sessionPayload(runtime), login: result.login, needsChoice: true };
      }
      const staffUser = db.getUser(result.login.user.id);
      pendingLoginUserId = result.login.user.id;
      if (staffUser?.hasPin) {
        currentUser = staffUser;
      } else if (staffUser) {
        currentUser = { ...staffUser, role: result.login.user.role };
      } else {
        currentUser = {
          id: result.login.user.id,
          nameHy: result.login.user.name,
          nameRu: result.login.user.name,
          role: result.login.user.role,
          hasPin: false,
        };
      }
      return { ...sessionPayload(runtime), login: result.login, needsChoice: false };
    }
  );

  ipcMain.handle("session:bindChoice", async (_e, input: { branchId: string; terminalId?: string }) => {
    await cloud.bindTerminal(input);
    await cloud.bootstrap();
    const settings = db.getSettings();
    const userId = pendingLoginUserId;
    const staffUser = userId ? db.getUser(userId) : null;
    currentUser = staffUser;
    return { ...sessionPayload(runtime), settings, needsChoice: false };
  });

  ipcMain.handle("products:list", async () => {
    const user = requireUser();
    if (!hasPermission(user.role, "pos") && !hasPermission(user.role, "stock")) {
      throw new Error("Forbidden");
    }
    return db.listProducts().map((p) => publicProduct(user.role, p));
  });

  ipcMain.handle("products:search", async (_e, query: string) => {
    const user = requireUser();
    if (!hasPermission(user.role, "pos") && !hasPermission(user.role, "stock")) {
      throw new Error("Forbidden");
    }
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

  ipcMain.handle("catalog:search", async (_e, query: string, searchAll?: boolean) => {
    const user = requireUser();
    if (!hasPermission(user.role, "pos") && !hasPermission(user.role, "stock")) {
      throw new Error("Forbidden");
    }
    return db.searchMasterCatalog(query, 20, Boolean(searchAll));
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

  ipcMain.handle("hardware:testHdm", async (_e, target?: { host?: string; port?: number }) => {
    requirePerm("shift_admin");
    return runtime.testHdm(target);
  });

  ipcMain.handle("network:getLocalInfo", async () => {
    requirePerm("shift_admin");
    return runtime.getLocalNetworkInfo();
  });

  ipcMain.handle("hdm:discover", async (_e, port?: number) => {
    requirePerm("shift_admin");
    return runtime.discoverHdm(port);
  });

  ipcMain.handle("sync:status", async () => runtime.sync.getStatus());
  ipcMain.handle("sync:now", async () => runtime.sync.syncNow());
}
