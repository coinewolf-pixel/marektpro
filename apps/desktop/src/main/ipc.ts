import type { AppUpdater } from "./updater.js";
import { BrowserWindow, app, ipcMain, shell } from "electron";
import { assertPermission, formatAmdAmount, hasPermission, type OrderDraft, parseEmark, plainBarcode, t, type Permission, type Role } from "@marketpro/shared";
import type { ProblemArea } from "@marketpro/hdm-protocol";
import type { DesktopRuntime } from "./runtime.js";
import { resolveScan } from "./runtime.js";
import { listWindowsPrinters, printLabels } from "../devices/label-printer.js";
import { SerialScales, listSerialPorts } from "../devices/scales.js";
import { EscPosPrinter } from "../devices/thermal-printer.js";
import { customReportPeriod, shiftReportPeriod } from "./report-period.js";
import { TEST_RECEIPT_AMD, executeAdvance, executeFiscalReturn, payDebt, returnDebtPayment, executeFiscalSale, printTestReceipt, requireConfiguredHdm, returnAdvances, returnTestReceipt, saveOrder } from "./checkout.js";
import { DeviceSales, deviceSalesStart } from "./device-sales.js";
import { recheckPending, resolvePending } from "./fiscal.js";
import { closeCabinet, openCabinet } from "./cabinet.js";
import { CloudAuthClient, DEFAULT_CLOUD_URL } from "./cloud-auth.js";
import { lookupBarcodeOnline } from "./barcode-lookup.js";
import { HELP_LINKS, remoteTools, startTool, supportContacts } from "./remote-help.js";
import { cloudPageUrl, type CabinetPage } from "../shared/cloud-url.js";
import { cartTotalAmd } from "../shared/money.js";
import { canOpenCabinet, isTerminalBound, resolveDesktopGate } from "../shared/session-state.js";
import type { AdvanceInput, DebtPayment, BarcodeAnswer, CartLine, CheckoutInput, CheckoutResult, DesktopSettings, HelpInfo, PrintImage, RegisterInput, RemoteTool, ReturnInput, ScanMatch, SlipTag, StockReceiveInput, UserRecord } from "../shared/types.js";

let currentUser: UserRecord | null = null;
let pendingLoginUserId: string | null = null;

let staffDb: DesktopRuntime["db"] | null = null;

/** Кто вошёл паролем и ещё не выбрал PIN: запись в базе кассы. */
const PINLESS = "pinlessUserId";

/** Владелец мог сменить роль или убрать сотрудника в кабинете, пока тот стоит за кассой: права берём свежие. */
function activeUser(): UserRecord | null {
  if (!currentUser || !staffDb) return currentUser;
  const stored = staffDb.activeUser(currentUser.id);
  if (stored) {
    if (stored.role !== currentUser.role) currentUser = { ...currentUser, role: stored.role };
  } else if (staffDb.getUser(currentUser.id)) currentUser = null;
  return currentUser;
}

function requireUser(): UserRecord {
  const user = activeUser();
  if (!user) throw new Error("Not authenticated");
  // правку товара и склада журнал владельца запишет на этого человека
  if (staffDb) staffDb.actor = { id: user.id, name: user.nameHy };
  return user;
}

function requirePerm(permission: Permission): UserRecord {
  const user = requireUser();
  assertPermission(user.role, permission);
  return user;
}

function requireAny(...permissions: Permission[]): UserRecord {
  const user = requireUser();
  if (!permissions.some((permission) => hasPermission(user.role, permission))) throw new Error("Forbidden");
  return user;
}

/** Это не поломка: кассир не то нажал или ему сюда нельзя. */
const NOT_A_PROBLEM = /^(Forbidden|DISCOUNT_|CREDIT_|ORDER_|ADVANCE_|RETURN_WHOLE|Not authenticated|MIXED_SPLIT|PAYMENT|EMPTY_CART|SHIFT_CLOSED|ACCESS_CLOSED|No open shift|CLOSING_CASH|REPORT_PERIOD|Return quantity|RECEIPT_NUMBER)/;

/** Действие, ошибка которого должна попасть в журнал владельца. */
async function watched<T>(runtime: DesktopRuntime, area: ProblemArea, action: () => Promise<T>, amountAmd?: number): Promise<T> {
  try {
    return await action();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (!NOT_A_PROBLEM.test(message)) runtime.db.logProblem({ area, message, userName: currentUser?.nameHy, amountAmd });
    throw err;
  }
}

/** Без принтера этикеток ценники печатает чековый принтер в сети: их рисует экран. */
async function printTags(runtime: DesktopRuntime, items: Array<{ productId: string; copies: number }>): Promise<SlipTag[]> {
  const { db } = runtime;
  const tags = items.map(({ productId, copies }): SlipTag => {
    const product = db.getProduct(productId);
    if (!product) throw new Error("product_not_found");
    return {
      name: product.nameHy || product.nameRu,
      priceAmd: product.salePriceAmd,
      unit: product.unit,
      adgCode: product.adgCode,
      barcode: product.barcodes[0] ?? "",
      copies: copyCount(copies),
    };
  });
  const { labelPrinter, labelSize } = db.getSettings();
  if (labelPrinter) {
    await printLabels(tags, { printer: labelPrinter, size: labelSize });
    return [];
  }
  if (!runtime.printer().configured) throw new Error("PRINTER_NOT_SET");
  return tags;
}

const copyCount = (copies: number) => Math.max(1, Math.min(500, Math.round(copies) || 1));

function requireOwner(): UserRecord {
  const user = requireUser();
  if (user.role !== "owner") throw new Error("Forbidden");
  return user;
}

/** Ящик открывается после наличной продажи. Сломанный ящик продаже не мешает, но владелец о нём узнает. */
function openDrawer(runtime: DesktopRuntime, result: Pick<CheckoutResult, "receipt">): void {
  const printer = runtime.printer();
  if (result.receipt.cashAmd > 0 && printer.configured) void watched(runtime, "label", () => printer.openCashDrawer()).catch(() => undefined);
}

function publicProduct<T extends { costPriceAmd: number | null }>(role: Role, product: T): T {
  if (hasPermission(role, "cost_view")) return product;
  return { ...product, costPriceAmd: null };
}

/** Пароль и PIN аппарата нужны на экране только тому, кто его настраивает. */
function visibleSettings(settings: DesktopSettings): DesktopSettings {
  if (currentUser && hasPermission(currentUser.role, "shift_admin")) return settings;
  return { ...settings, hdmPassword: "", hdmPin: "", apiToken: "", sessionToken: "", terminalToken: "" };
}

function sessionPayload(runtime: DesktopRuntime) {
  activeUser();
  const settings = runtime.db.getSettings();
  const users = runtime.db.listUsers();
  const bound = isTerminalBound(settings);
  return {
    user: currentUser,
    users,
    shift: runtime.db.getOpenShift(),
    settings: visibleSettings(settings),
    bound,
    gate: resolveDesktopGate({ bound, user: currentUser, users, settings }),
  };
}

export function registerIpc(runtime: DesktopRuntime, updater: Pick<AppUpdater, "getState" | "check" | "install">): void {
  const { db } = runtime;
  currentUser = null;
  pendingLoginUserId = null;
  staffDb = db;
  const cloud = new CloudAuthClient({ db });

  /**
   * Человек вошёл паролем, но PIN ещё не выбрал. Если программу в этот момент закрыли, после запуска он выбирает PIN,
   * а не вводит тот, которого никогда не было.
   */
  const rememberPinless = (user: UserRecord | null) => db.setMeta(PINLESS, user && !user.hasPin ? user.id : "");
  const waiting = db.getMeta(PINLESS) ? db.getUser(db.getMeta(PINLESS)) : null;
  if (waiting && !waiting.hasPin) {
    currentUser = waiting;
    pendingLoginUserId = waiting.id;
  } else rememberPinless(null);

  ipcMain.handle("session:get", async () => sessionPayload(runtime));

  ipcMain.handle("session:login", async (_e, userId: string, pin: string) => {
    const user = db.authenticate(userId, pin);
    if (!user) throw new Error("Invalid PIN");
    if (user.id !== currentUser?.id) closeCabinet();
    currentUser = user;
    pendingLoginUserId = user.id;
    rememberPinless(null);
    return user;
  });

  ipcMain.handle("session:unlockPin", async (_e, pin: string, userId?: string) => {
    const user = userId ? db.authenticate(userId, pin) : db.authenticatePin(pin);
    if (!user) throw new Error("Invalid PIN");
    if (user.id !== currentUser?.id) closeCabinet();
    currentUser = user;
    pendingLoginUserId = user.id;
    rememberPinless(null);
    return user;
  });

  ipcMain.handle("session:setPin", async (_e, pin: string) => {
    const userId = currentUser?.id ?? pendingLoginUserId;
    if (!userId) throw new Error("Not authenticated");
    currentUser = db.setUserPin(userId, pin);
    rememberPinless(null);
    return currentUser;
  });

  ipcMain.handle("session:logout", async () => {
    closeCabinet();
    currentUser = null;
    rememberPinless(null);
    return sessionPayload(runtime);
  });

  ipcMain.handle("update:get", () => updater.getState());
  ipcMain.handle("update:check", () => updater.check());
  ipcMain.handle("update:install", () => updater.install());

  // помощь нужна и тому, кто не может войти, поэтому без проверки роли
  ipcMain.handle("help:get", async (): Promise<HelpInfo> => {
    const settings = db.getSettings();
    const [contacts, tools] = await Promise.all([supportContacts(db, settings.cloudUrl || DEFAULT_CLOUD_URL), remoteTools()]);
    return {
      contacts,
      tools,
      windows: process.platform === "win32",
      version: app.getVersion(),
      store: settings.storePublicId || "",
      ip: runtime.getLocalNetworkInfo().interfaces.map((item) => item.address).join(", "),
    };
  });

  ipcMain.handle("help:tool", async (_event, id: RemoteTool["id"]) => startTool(id));

  ipcMain.handle("help:link", async (_event, link: keyof typeof HELP_LINKS) => {
    if (!Object.hasOwn(HELP_LINKS, link)) throw new Error("Unknown help link");
    await shell.openExternal(HELP_LINKS[link]);
  });

  ipcMain.handle("app:openCloudPage", async (_event, page: string, cloudUrl?: string) => {
    await shell.openExternal(cloudPageUrl(page, cloudUrl));
  });

  ipcMain.handle("app:openCabinet", async (event, page: CabinetPage = "home") => {
    const user = page === "tax" ? requirePerm("tax_account") : requireUser();
    if (!canOpenCabinet(user.role)) throw new Error("Forbidden");
    const { cloudUrl, sessionToken, locale } = db.getSettings();
    await openCabinet({ parent: BrowserWindow.fromWebContents(event.sender), cloudUrl, page, userId: user.id, token: sessionToken, locale });
  });

  ipcMain.handle("session:unbind", async () => {
    closeCabinet();
    currentUser = null;
    pendingLoginUserId = null;
    rememberPinless(null);
    db.unbindAccount();
    return sessionPayload(runtime);
  });

  // магазина ещё нет, поэтому и роли проверять не у кого: всё проверяет сайт
  ipcMain.handle("account:registerStart", (_e, input: RegisterInput) => cloud.register(input));
  ipcMain.handle("account:register", (_e, input: RegisterInput & { code: string }) => cloud.register(input, String(input.code)));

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
      rememberPinless(currentUser);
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
    rememberPinless(staffUser);
    return { ...sessionPayload(runtime), settings, needsChoice: false };
  });

  ipcMain.handle("products:list", async () => {
    const user = requireUser();
    if (!hasPermission(user.role, "pos") && !hasPermission(user.role, "stock")) {
      throw new Error("Forbidden");
    }
    return db.listProducts().map((p) => publicProduct(user.role, p));
  });

  ipcMain.handle("products:scan", async (_e, barcode: string): Promise<ScanMatch | null> => {
    const user = requirePerm("pos");
    const match = resolveScan(db, barcode);
    if (!match) return null;
    const markSoldAt = match.mark ? db.emarkSoldAt(match.mark) : null;
    return { product: publicProduct(user.role, match.product), qty: match.qty, isWeight: match.isWeight, ...(match.mark ? { mark: match.mark } : {}), ...(markSoldAt ? { markSoldAt } : {}) };
  });

  ipcMain.handle("stock:deliveries", async () => {
    const canCost = hasPermission(requirePerm("stock").role, "cost_view");
    const deliveries = db.listDeliveries();
    return {
      suppliers: db.listSuppliers(),
      deliveries: canCost
        ? deliveries
        : deliveries.map((row) => ({ ...row, totalAmd: null, lines: row.lines.map((line) => ({ ...line, costPriceAmd: null })) })),
    };
  });

  ipcMain.handle("stock:alerts", async () => {
    requireAny("pos", "stock");
    return db.stockAlerts();
  });

  ipcMain.handle("products:save", async (_e, form: Parameters<typeof db.upsertProduct>[0]) => {
    const user = requirePerm("stock");
    // остаток меняется только приёмкой, а себестоимость сохраняет лишь тот, кто её видит
    const { stockQty: _stock, enqueueSync: _sync, ...input } = form;
    if (!hasPermission(user.role, "cost_view")) {
      input.costPriceAmd = input.id ? (db.getProduct(input.id)?.costPriceAmd ?? null) : null;
    }
    if (!db.isValidClassifier(input.adgCode)) {
      throw new Error("Invalid ԱՏԳ ԱԱ");
    }
    // отдел в карточке не показан: у нового товара он такой же, как у остальных
    if (!input.id) input.dep = db.usualDep();
    return publicProduct(user.role, db.upsertProduct(input));
  });

  ipcMain.handle("products:addReady", async (_e, goods: unknown) => {
    const user = requirePerm("stock");
    const added = db.addReadyGoods(goods);
    void runtime.sync.syncNow();
    return added.map((p) => publicProduct(user.role, p));
  });

  ipcMain.handle("products:delete", async (_e, id: string) => {
    requirePerm("stock");
    db.deleteProduct(id);
  });

  ipcMain.handle("stock:receive", async (_e, input: StockReceiveInput) => {
    const user = requirePerm("stock");
    const canCost = hasPermission(user.role, "cost_view");
    const received = db.receiveStock({
      batchId: input.batchId,
      lines: input.lines.map((line) => ({ ...line, costPriceAmd: canCost ? line.costPriceAmd : undefined })),
      delivery: input.delivery,
    });
    void runtime.sync.syncNow();
    return received.map((p) => publicProduct(user.role, p));
  });

  ipcMain.handle("classifiers:search", async (_e, query: string) => {
    requireAny("pos", "stock");
    return db.searchClassifiers(query);
  });

  ipcMain.handle("classifiers:suggest", async (_e, nameHy: string, nameRu: string) => {
    requirePerm("stock");
    return db.suggestClassifiers(String(nameHy ?? ""), String(nameRu ?? ""));
  });

  ipcMain.handle("classifiers:check", async (_e, code: string, nameHy: string, nameRu: string) => {
    requirePerm("stock");
    return db.checkClassifier(String(code ?? ""), String(nameHy ?? ""), String(nameRu ?? ""));
  });

  ipcMain.handle("catalog:search", async (_e, query: string, searchAll?: boolean) => {
    const user = requireUser();
    if (!hasPermission(user.role, "pos") && !hasPermission(user.role, "stock")) {
      throw new Error("Forbidden");
    }
    return db.searchMasterCatalog(query, 20, Boolean(searchAll));
  });

  ipcMain.handle("catalog:barcode", async (_e, barcode: string): Promise<BarcodeAnswer> => {
    requirePerm("stock");
    const code = plainBarcode(String(barcode ?? ""));
    const local = db.searchMasterCatalog(code, 20, true).find((hit) => hit.barcode === code);
    if (local?.brand) return { hit: local, asked: true };
    // незнакомый штрихкод или товар без фирмы: на сайте база на миллионы товаров, держать её на каждой кассе незачем
    const found = await lookupBarcodeOnline(db.getSettings(), code);
    return { hit: found?.hit ?? local ?? null, asked: found !== undefined || local !== undefined, near: found?.near ?? [] };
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
    requirePerm("pos_return");
    return db.listReceipts();
  });

  ipcMain.handle("receipts:byEmark", async (_e, scanned: string) => {
    requirePerm("pos_return");
    const mark = parseEmark(String(scanned ?? ""));
    return mark ? db.saleByEmark(mark.code) : null;
  });

  ipcMain.handle("receipts:get", async (_e, id: string) => {
    requirePerm("pos_return");
    return db.getReceipt(id);
  });

  ipcMain.handle("discounts:get", async () => {
    requirePerm("pos");
    return db.discounts();
  });

  ipcMain.handle("discounts:issueCard", async (_e, input: { name: string; phone: string; code: string }) => {
    requirePerm("pos");
    return db.issueCard(input);
  });

  ipcMain.handle("orders:get", async () => {
    requirePerm("pos");
    return db.orders();
  });

  ipcMain.handle("orders:save", async (_e, draft: OrderDraft) => {
    const order = saveOrder(db, requirePerm("pos"), draft);
    void runtime.sync.syncNow();
    return order;
  });

  ipcMain.handle("orders:cancel", async (_e, id: string) => {
    requirePerm("pos");
    const order = db.cancelOrder(String(id));
    void runtime.sync.syncNow();
    return order;
  });

  ipcMain.handle("orders:advance", async (_e, input: AdvanceInput) => {
    const user = requirePerm("pos");
    const answer = await watched(runtime, "sale", () => executeAdvance({ db, cashierId: user.id, input, hdm: runtime.getHdm() }), input.amountAmd);
    if (answer.receipt) openDrawer(runtime, { receipt: answer.receipt });
    void runtime.sync.syncNow();
    return answer;
  });

  // деньги покупателю отдаёт тот, кому доверены возвраты
  ipcMain.handle("orders:returnAdvance", async (_e, orderId: string) => {
    requirePerm("pos_return");
    const answer = await watched(runtime, "return", () => returnAdvances({ db, orderId: String(orderId), hdm: runtime.getHdm() }));
    void runtime.sync.syncNow();
    return answer;
  });

  ipcMain.handle("debts:pay", async (_e, input: DebtPayment) => {
    const user = requirePerm("pos");
    const receipt = await watched(runtime, "sale", () => payDebt({ db, cashierId: user.id, input, hdm: runtime.getHdm() }), input.amountAmd);
    openDrawer(runtime, { receipt });
    void runtime.sync.syncNow();
    return receipt;
  });

  ipcMain.handle("debts:returnPayment", async (_e, receiptId: string) => {
    requirePerm("pos_return");
    const receipt = await watched(runtime, "return", () => returnDebtPayment({ db, receiptId: String(receiptId), hdm: runtime.getHdm() }));
    void runtime.sync.syncNow();
    return receipt;
  });

  ipcMain.handle("checkout:sale", async (_e, input: CheckoutInput) => {
    const user = requirePerm("pos");
    const result = await watched(
      runtime,
      "sale",
      () => executeFiscalSale({ db, cashierId: user.id, input, hdm: runtime.getHdm() }),
      cartTotalAmd(input.items)
    );

    // ящик и нефискальный листок не задерживают кассира: принтера может не быть, и ответа от него ждали бы секунды
    openDrawer(runtime, result);
    return result;
  });

  ipcMain.handle("fiscal:pending", async () => {
    requirePerm("pos");
    return db.listPendingFiscal();
  });

  ipcMain.handle("fiscal:recheck", async () => {
    requirePerm("pos");
    return db.listPendingFiscal().length > 0 ? recheckPending(db, runtime.getHdm()) : { left: [], printed: [] };
  });

  ipcMain.handle("fiscal:resolve", async (_e, id: string, rseq: number | null) => {
    requirePerm("pos");
    const job = db.listPendingFiscal().find((row) => row.id === id);
    resolvePending(db, id, rseq);
    // ответ кассира виден владельцу: «чека нет» он сможет сверить с отчётом ՀԴՄ
    if (job) db.logProblem({ area: "pending", message: rseq === null ? "ANSWER_ABSENT" : `ANSWER_PRINTED ${rseq}`, userName: currentUser?.nameHy, amountAmd: job.totalAmd });
    return db.listPendingFiscal();
  });

  // чеки, пробитые прямо на аппарате: новые товары создаются из чека, поэтому нужны оба права
  const deviceSales = new DeviceSales(db);
  const requireOwnerOfSales = () => {
    requirePerm("stock");
    return requirePerm("shift_admin");
  };
  ipcMain.handle("deviceSales:start", async () => {
    requireOwnerOfSales();
    return deviceSalesStart(db);
  });

  ipcMain.handle("deviceSales:status", async () => {
    requireOwnerOfSales();
    return runtime.deviceSalesStatus();
  });

  ipcMain.handle("deviceSales:read", async (_e, from?: number) => {
    requireOwnerOfSales();
    requireConfiguredHdm(db.getSettings());
    const hdm = runtime.getHdm();
    return deviceSales.read(hdm, from).finally(() => hdm.logout().catch(() => undefined));
  });

  ipcMain.handle("deviceSales:add", async () => {
    const user = requireOwnerOfSales();
    const result = deviceSales.add(user.id);
    if (result.added > 0) void runtime.sync.syncNow();
    return result;
  });

  ipcMain.handle("returns:preview", async (_e, input: ReturnInput) => {
    requirePerm("pos_return");
    return db.previewReturn(input.originalReceiptId, input.items, input.preferredMethod ?? "proportional");
  });

  ipcMain.handle("returns:lookup", async (_e, crn: string, receiptId: string) => {
    requirePerm("pos_return");
    requireConfiguredHdm(db.getSettings());
    const hdm = runtime.getHdm();
    const data = await hdm.lookupReturnableReceipt(crn, receiptId);
    await hdm.logout().catch(() => undefined);
    return data;
  });

  ipcMain.handle("returns:commit", async (_e, input: ReturnInput) => {
    requirePerm("pos_return");
    return watched(runtime, "return", () => executeFiscalReturn({ db, input, hdm: runtime.getHdm() }));
  });

  ipcMain.handle("shift:get", async () => {
    // кассиру достаточно знать, открыта ли смена; суммы видят владелец и менеджер
    const user = requirePerm("pos");
    const shift = db.getOpenShift();
    const details = shift && hasPermission(user.role, "shift_admin") ? shift : null;
    return {
      shift,
      totals: details ? db.shiftTotals(details.id) : null,
      cashOps: details ? db.listCashOps(details.id) : [],
    };
  });

  ipcMain.handle("shift:open", async (_e, openingCashAmd: number) => {
    const user = requirePerm("pos");
    const shift = db.openShift(user.id, openingCashAmd);
    runtime.bridge.poke();
    return shift;
  });

  ipcMain.handle("shift:close", async (_e, closingCashAmd: number) => {
    requirePerm("shift_admin");
    requireConfiguredHdm(db.getSettings());
    const open = db.getOpenShift();
    if (!open) throw new Error("No open shift");
    if (!Number.isFinite(closingCashAmd) || closingCashAmd < 0) throw new Error("CLOSING_CASH");
    const hdm = runtime.getHdm();
    await watched(runtime, "report", () => hdm.printReport(2, shiftReportPeriod(open.openedAt, db.lastShiftClosedAt())));
    await hdm.logout().catch(() => undefined);
    const shift = db.closeShift(closingCashAmd, "Z");
    runtime.bridge.poke();
    return shift;
  });

  ipcMain.handle("shift:xReport", async (_e, period?: { from: number; to: number } | null) => {
    requirePerm("shift_admin");
    requireConfiguredHdm(db.getSettings());
    const range = period ? customReportPeriod(period) : shiftReportPeriod(db.getOpenShift()?.openedAt ?? null, db.lastShiftClosedAt());
    const hdm = runtime.getHdm();
    await watched(runtime, "report", () => hdm.printReport(1, range));
    await hdm.logout().catch(() => undefined);
  });

  ipcMain.handle("shift:cash", async (_e, isCashIn: boolean, amountAmd: number, description: string) => {
    requirePerm("shift_admin");
    requireConfiguredHdm(db.getSettings());
    const hdm = runtime.getHdm();
    await watched(runtime, "cash", () => hdm.cashInOut(amountAmd, isCashIn, description), amountAmd);
    await hdm.logout().catch(() => undefined);
    return db.recordCashOp(isCashIn, amountAmd, description);
  });

  ipcMain.handle("settings:get", async () => {
    requireUser();
    return visibleSettings(db.getSettings());
  });

  // язык экрана не настройка магазина: его меняют и до входа, поэтому без проверки роли
  ipcMain.handle("settings:locale", async (_e, locale: string) => {
    if (locale === "hy" || locale === "ru") db.saveSettings({ locale });
  });

  ipcMain.handle("settings:save", async (_e, patch: Partial<DesktopSettings>) => {
    requirePerm("shift_admin");
    const next = db.saveSettings(patch);
    await runtime.reloadDevices();
    runtime.bridge.poke();
    return next;
  });

  ipcMain.handle("hardware:status", async () => runtime.hardwareStatus());

  ipcMain.handle("hardware:readScale", async () => {
    requirePerm("pos");
    return runtime.scales().readWeight();
  });

  ipcMain.handle("hardware:testScales", async (_e, target: { comPort: string; baudRate: number }) => {
    requirePerm("shift_admin");
    // порт один: пока им владеет касса, пробное подключение его не получит
    runtime.scales().disconnect();
    const scales = new SerialScales({ comPort: String(target.comPort), baudRate: Number(target.baudRate) });
    try {
      return await scales.readWeight();
    } finally {
      scales.disconnect();
    }
  });

  ipcMain.handle("hardware:serialPorts", async () => {
    requirePerm("shift_admin");
    return listSerialPorts();
  });

  ipcMain.handle("printer:slip", async (_e, image: PrintImage) => {
    requirePerm("pos");
    await watched(runtime, "label", () => runtime.printer().printPage(image));
  });

  ipcMain.handle("printer:tag", async (_e, page: { image: PrintImage; barcode: string; copies: number }) => {
    requireAny("pos", "stock");
    await watched(runtime, "label", async () => {
      for (let i = 0; i < copyCount(page.copies); i += 1) await runtime.printer().printPage(page.image, String(page.barcode ?? ""));
    });
  });

  ipcMain.handle("printer:test", async (_e, target: { host: string; image: PrintImage }) => {
    requirePerm("shift_admin");
    const printer = new EscPosPrinter({ host: String(target.host), port: db.getSettings().printerPort });
    await printer.printPage(target.image);
    await printer.openCashDrawer();
  });

  ipcMain.handle("labels:print", async (_e, items: Array<{ productId: string; copies: number }>) => {
    requireAny("pos", "stock");
    return watched(runtime, "label", () => printTags(runtime, items));
  });

  ipcMain.handle("labels:printers", async () => {
    requirePerm("shift_admin");
    return listWindowsPrinters();
  });

  ipcMain.handle("labels:test", async (_e, target: { printer: string; size: string }) => {
    requirePerm("shift_admin");
    await printLabels([{ name: "MarketPro", priceAmd: 0, unit: "—", barcode: "0400000000008", copies: 1 }], target);
  });

  ipcMain.handle("hardware:testHdm", async (_e, target?: { host?: string; port?: number }) => {
    requirePerm("shift_admin");
    return runtime.testHdm(target);
  });

  // тест печатает настоящий чек, поэтому он только у владельца
  ipcMain.handle("hdm:testReceipt", async () => {
    requireOwner();
    return watched(runtime, "sale", () => printTestReceipt(db, runtime.getHdm()), TEST_RECEIPT_AMD);
  });

  ipcMain.handle("hdm:testReceiptReturn", async (_e, receipt: { rseq: number; crn: string }) => {
    requireOwner();
    return watched(runtime, "return", () => returnTestReceipt(db, runtime.getHdm(), receipt), TEST_RECEIPT_AMD);
  });

  ipcMain.handle("problems:list", async () => {
    requirePerm("shift_admin");
    return db.listProblems();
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
