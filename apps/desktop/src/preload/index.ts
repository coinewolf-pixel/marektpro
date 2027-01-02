/**
 * Electron Preload Bridge (Context-Isolated IPC Surface).
 * Exposes only typed, RBAC-checked POS, device, and sync actions to the React renderer.
 */
import { contextBridge, ipcRenderer } from "electron";
import type { MarketProBridge } from "../shared/bridge.js";

export type { MarketProBridge };

const bridge: MarketProBridge = {
  platform: (process.platform as string) === "android" ? "android" : "windows",
  getSession: () => ipcRenderer.invoke("session:get"),
  login: (userId, pin) => ipcRenderer.invoke("session:login", userId, pin),
  unlockPin: (pin, userId) => ipcRenderer.invoke("session:unlockPin", pin, userId),
  setPin: (pin) => ipcRenderer.invoke("session:setPin", pin),
  logout: () => ipcRenderer.invoke("session:logout"),
  unbindAccount: () => ipcRenderer.invoke("session:unbind"),
  registerStart: (input) => ipcRenderer.invoke("account:registerStart", input),
  registerStore: (input) => ipcRenderer.invoke("account:register", input),
  activateAccount: (input) => ipcRenderer.invoke("session:activate", input),
  bindChoice: (input) => ipcRenderer.invoke("session:bindChoice", input),
  getUpdateState: () => ipcRenderer.invoke("update:get"),
  checkUpdate: () => ipcRenderer.invoke("update:check"),
  installUpdate: () => ipcRenderer.invoke("update:install"),
  onUpdateState: (listener) => {
    const handler = (_event: unknown, state: Parameters<typeof listener>[0]) => listener(state);
    ipcRenderer.on("update:state", handler);
    return () => ipcRenderer.removeListener("update:state", handler);
  },
  getHelp: () => ipcRenderer.invoke("help:get"),
  openRemoteTool: (id) => ipcRenderer.invoke("help:tool", id),
  openHelpLink: (link) => ipcRenderer.invoke("help:link", link),
  openCabinet: (page) => ipcRenderer.invoke("app:openCabinet", page),
  openCloudPage: (page, cloudUrl) => ipcRenderer.invoke("app:openCloudPage", page, cloudUrl),
  listProducts: () => ipcRenderer.invoke("products:list"),
  scanBarcode: (barcode) => ipcRenderer.invoke("products:scan", barcode),
  receiptByEmark: (scanned) => ipcRenderer.invoke("receipts:byEmark", scanned),
  saveProduct: (input) => ipcRenderer.invoke("products:save", input),
  addReadyGoods: (goods) => ipcRenderer.invoke("products:addReady", goods),
  deleteProduct: (id) => ipcRenderer.invoke("products:delete", id),
  stockAlerts: () => ipcRenderer.invoke("stock:alerts"),
  listDeliveries: () => ipcRenderer.invoke("stock:deliveries"),
  receiveStock: (input) => ipcRenderer.invoke("stock:receive", input),
  searchClassifiers: (query) => ipcRenderer.invoke("classifiers:search", query),
  suggestClassifiers: (nameHy, nameRu) => ipcRenderer.invoke("classifiers:suggest", nameHy, nameRu),
  checkClassifier: (code, nameHy, nameRu) => ipcRenderer.invoke("classifiers:check", code, nameHy, nameRu),
  lookupBarcode: (barcode) => ipcRenderer.invoke("catalog:barcode", barcode),
  searchMasterCatalog: (query, searchAll) => ipcRenderer.invoke("catalog:search", query, searchAll),
  discounts: () => ipcRenderer.invoke("discounts:get"),
  issueCard: (input) => ipcRenderer.invoke("discounts:issueCard", input),
  listQueues: () => ipcRenderer.invoke("queues:list"),
  saveQueue: (slot, items) => ipcRenderer.invoke("queues:save", slot, items),
  listReceipts: () => ipcRenderer.invoke("receipts:list"),
  orders: () => ipcRenderer.invoke("orders:get"),
  saveOrder: (draft) => ipcRenderer.invoke("orders:save", draft),
  cancelOrder: (id) => ipcRenderer.invoke("orders:cancel", id),
  takeAdvance: (input) => ipcRenderer.invoke("orders:advance", input),
  returnAdvance: (orderId) => ipcRenderer.invoke("orders:returnAdvance", orderId),
  payDebt: (input) => ipcRenderer.invoke("debts:pay", input),
  returnDebtPayment: (receiptId) => ipcRenderer.invoke("debts:returnPayment", receiptId),
  checkoutSale: (input) => ipcRenderer.invoke("checkout:sale", input),
  listPendingFiscal: () => ipcRenderer.invoke("fiscal:pending"),
  recheckPendingFiscal: () => ipcRenderer.invoke("fiscal:recheck"),
  deviceSalesStart: () => ipcRenderer.invoke("deviceSales:start"),
  deviceSalesStatus: () => ipcRenderer.invoke("deviceSales:status"),
  readDeviceSales: (from) => ipcRenderer.invoke("deviceSales:read", from),
  addDeviceSales: () => ipcRenderer.invoke("deviceSales:add"),
  onDeviceSales: (listener) => {
    const handler = (_event: unknown, news: Parameters<typeof listener>[0]) => listener(news);
    ipcRenderer.on("deviceSales:news", handler);
    return () => ipcRenderer.removeListener("deviceSales:news", handler);
  },
  resolvePendingFiscal: (id, rseq) => ipcRenderer.invoke("fiscal:resolve", id, rseq),
  previewReturn: (input) => ipcRenderer.invoke("returns:preview", input),
  lookupReturn: (crn, receiptId) => ipcRenderer.invoke("returns:lookup", crn, receiptId),
  commitReturn: (input) => ipcRenderer.invoke("returns:commit", input),
  getShift: () => ipcRenderer.invoke("shift:get"),
  openShift: (openingCashAmd) => ipcRenderer.invoke("shift:open", openingCashAmd),
  closeShift: (closingCashAmd) => ipcRenderer.invoke("shift:close", closingCashAmd),
  printXReport: (period) => ipcRenderer.invoke("shift:xReport", period ?? null),
  cashOp: (isCashIn, amountAmd, description) => ipcRenderer.invoke("shift:cash", isCashIn, amountAmd, description),
  saveLocale: (locale) => ipcRenderer.invoke("settings:locale", locale),
  getSettings: () => ipcRenderer.invoke("settings:get"),
  saveSettings: (patch) => ipcRenderer.invoke("settings:save", patch),
  getHardwareStatus: () => ipcRenderer.invoke("hardware:status"),
  readScaleWeight: () => ipcRenderer.invoke("hardware:readScale"),
  testScales: (target) => ipcRenderer.invoke("hardware:testScales", target),
  listSerialPorts: () => ipcRenderer.invoke("hardware:serialPorts"),
  printSlip: (image) => ipcRenderer.invoke("printer:slip", image),
  printTagPage: (page) => ipcRenderer.invoke("printer:tag", page),
  testPrinter: (target) => ipcRenderer.invoke("printer:test", target),
  printLabels: (items) => ipcRenderer.invoke("labels:print", items),
  listPrinters: () => ipcRenderer.invoke("labels:printers"),
  testLabel: (target) => ipcRenderer.invoke("labels:test", target),
  testHdm: (target) => ipcRenderer.invoke("hardware:testHdm", target),
  printTestReceipt: () => ipcRenderer.invoke("hdm:testReceipt"),
  returnTestReceipt: (receipt) => ipcRenderer.invoke("hdm:testReceiptReturn", receipt),
  listProblems: () => ipcRenderer.invoke("problems:list"),
  getLocalNetworkInfo: () => ipcRenderer.invoke("network:getLocalInfo"),
  discoverHdm: (port) => ipcRenderer.invoke("hdm:discover", port),
  getSyncStatus: () => ipcRenderer.invoke("sync:status"),
  syncNow: () => ipcRenderer.invoke("sync:now"),
};

contextBridge.exposeInMainWorld("marketpro", bridge);
