import fs from "node:fs";
import path from "node:path";
import { app, BrowserWindow } from "electron";
import { barcodeSpellings, matchProductByBarcode, parseWeightBarcode } from "@marketpro/shared";
import { TcpHdmClient, isHdmEndpointConfigured, type HdmClient, type SaleFormat } from "../devices/hdm-client.js";
import { discoverHdmOnLan } from "../devices/hdm-discover.js";
import { getLocalNetworkInfo } from "../shared/local-network.js";
import { SerialScales } from "../devices/scales.js";
import { EscPosPrinter } from "../devices/thermal-printer.js";
import { openDatabase, type MarketProDb } from "./db.js";
import { assertFiscalLines, hdmConfigFromSettings } from "./checkout.js";
import { SyncWorker } from "./sync-worker.js";
import { BridgeWorker } from "./bridge-worker.js";
import { DeviceSalesLive } from "./device-sales.js";
import { hdmLinkState } from "../shared/hdm-status.js";
import type { DeviceSalesStatus, HardwareStatus, HdmDiscoverHit, HdmTestResult, LocalNetworkInfo } from "../shared/types.js";

export { assertFiscalLines, hdmConfigFromSettings };

export interface DesktopRuntime {
  db: MarketProDb;
  sync: SyncWorker;
  bridge: BridgeWorker;
  /** Весы и принтер с сохранёнными настройками. */
  scales: () => SerialScales;
  printer: () => EscPosPrinter;
  getHdm: () => HdmClient;
  deviceSalesStatus: () => DeviceSalesStatus;
  hardwareStatus: () => Promise<HardwareStatus>;
  reloadDevices: () => Promise<void>;
  getLocalNetworkInfo: () => LocalNetworkInfo;
  discoverHdm: (port?: number) => Promise<HdmDiscoverHit[]>;
  testHdm: (target?: { host?: string; port?: number }) => Promise<HdmTestResult>;
}

function appVersion(): string {
  try {
    return app.getVersion();
  } catch {
    return "";
  }
}

export function resolveClassifiersDir(): string {
  const candidates = [
    process.resourcesPath ? path.join(process.resourcesPath, "classifiers") : "",
    path.resolve(__dirname, "../../../data/classifiers"),
    path.resolve(process.cwd(), "data/classifiers"),
    path.resolve(process.cwd(), "../../data/classifiers"),
  ].filter(Boolean);
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "atg_aa_2026_official.json"))) return dir;
  }
  return candidates[candidates.length - 1] ?? "";
}

export async function createRuntime(dbPath?: string): Promise<DesktopRuntime> {
  const userData = dbPath ? path.dirname(dbPath) : app.getPath("userData");
  const resolvedDb = dbPath ?? path.join(userData, "marketpro.sqlite");
  const db = openDatabase({
    dbPath: resolvedDb,
    classifiersDir: resolveClassifiersDir(),
  });
  const sync = new SyncWorker({
    db,
    getSettings: () => db.getSettings(),
    deviceAsk: () => deviceSales.ask(),
    onDevice: (answer) => deviceSales.answered(answer),
  });

  const openScales = () => new SerialScales({ comPort: db.getSettings().scalesComPort, baudRate: db.getSettings().scalesBaudRate });
  let scales = openScales();
  const printer = () => new EscPosPrinter({ host: db.getSettings().printerHost, port: db.getSettings().printerPort });

  // Один общий клиент с долгой сессией: ՀԴՄ принимает одно соединение, а новые входы после
  // каждой операции и фоновые проверки статуса вешали аппарат.
  // у другого аппарата свой вид наличных, поэтому помним его вместе с адресом
  const cashFormat = {
    load: (): SaleFormat | null => {
      const [place, saved] = db.getMeta("cashFormat").split("|");
      return saved && place === db.getSettings().hdmHost.trim() ? (JSON.parse(saved) as SaleFormat) : null;
    },
    save: (format: SaleFormat) => db.setMeta("cashFormat", `${db.getSettings().hdmHost.trim()}|${JSON.stringify(format)}`),
  };
  let sharedHdm: TcpHdmClient | null = null;
  let sharedKey = "";
  const sharedClient = (): TcpHdmClient => {
    const config = { ...hdmConfigFromSettings(db.getSettings()), keepAlive: true };
    const key = JSON.stringify(config);
    if (!sharedHdm || key !== sharedKey) {
      sharedHdm?.dispose();
      sharedHdm = new TcpHdmClient({ ...config, cashFormat, shared: () => deviceSales.shared() });
      sharedKey = key;
    }
    return sharedHdm;
  };
  const getHdm = (): HdmClient => sharedClient();

  const reloadDevices = async () => {
    scales.disconnect();
    scales = openScales();
  };

  const hardwareStatus = async (): Promise<HardwareStatus> => {
    const settings = db.getSettings();
    const configured = isHdmEndpointConfigured(settings.hdmHost, settings.hdmPort);
    // индикатор статуса НЕ обращается к аппарату: только состояние общей сессии и итог последней операции
    const client = configured ? sharedClient() : null;
    const hdm = hdmLinkState({
      configured,
      sessionActive: client?.isSessionActive() ?? false,
      lastOkAt: client?.lastOkAt ?? 0,
      lastFailAt: client?.lastFailAt ?? 0,
      now: Date.now(),
    });
    return { hdm };
  };

  const testHdm = async (target?: { host?: string; port?: number }): Promise<HdmTestResult> => {
    const settings = db.getSettings();
    const host = (target?.host ?? settings.hdmHost).trim();
    const port = Number(target?.port ?? settings.hdmPort) || 1025;
    if (!host) {
      return { ok: false, code: "empty_host", detail: "" };
    }
    const sameTarget = host === settings.hdmHost.trim() && port === (Number(settings.hdmPort) || 1025);
    // для текущего аппарата проверяем через общую сессию (второе соединение аппарат не примет)
    const client = sameTarget
      ? sharedClient()
      : new TcpHdmClient({ ...hdmConfigFromSettings(settings), host, port });
    if (sameTarget) sharedHdm?.dispose();
    const ping = await client.ping();
    if (!sameTarget) client.dispose();
    if (ping.ok) {
      return { ok: true, code: "ok", detail: ping.detail };
    }
    const timeout = /timeout/i.test(ping.detail);
    return { ok: false, code: timeout ? "timeout" : "error", detail: ping.detail };
  };

  sync.start();
  // Кассы в браузере печатают чеки через этот компьютер
  const bridge = new BridgeWorker({ db, getHdm, version: appVersion(), afterSale: () => void sync.syncNow() });
  bridge.start();
  const deviceSales = new DeviceSalesLive({
    db,
    getHdm,
    onNews: (news) => {
      for (const win of BrowserWindow.getAllWindows()) win.webContents.send("deviceSales:news", news);
      if (news.added.length > 0) void sync.syncNow();
    },
  });
  deviceSales.start();

  return {
    db,
    sync,
    bridge,
    scales: () => scales,
    printer,
    getHdm,
    deviceSalesStatus: () => deviceSales.status(),
    hardwareStatus,
    reloadDevices,
    getLocalNetworkInfo,
    discoverHdm: (port) =>
      discoverHdmOnLan({
        port: port && port > 0 ? port : db.getSettings().hdmPort || 1025,
      }),
    testHdm,
  };
}

/**
 * Товар по скану. Спрашиваем базу только об этом коде: раньше на каждый скан читался весь список, и на телефоне
 * с большим магазином экран не успевал за сканером.
 */
export function resolveScan(db: MarketProDb, barcode: string) {
  const byCode = matchProductByBarcode(barcode, db.productsWithBarcodes(barcodeSpellings(barcode)));
  return byCode ?? (parseWeightBarcode(barcode) ? matchProductByBarcode(barcode, db.weighedProducts()) : null);
}
