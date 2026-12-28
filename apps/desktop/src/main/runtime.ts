import fs from "node:fs";
import path from "node:path";
import { app } from "electron";
import { matchProductByBarcode } from "@marketpro/shared";
import { HdmSpy } from "../devices/hdm-spy.js";
import { TcpHdmClient, isHdmEndpointConfigured, type HdmClient } from "../devices/hdm-client.js";
import { discoverHdmOnLan } from "../devices/hdm-discover.js";
import { getLocalNetworkInfo } from "../shared/local-network.js";
import { SerialScales } from "../devices/scales.js";
import { EscPosThermalPrinter } from "../devices/thermal-printer.js";
import { openDatabase, type MarketProDb } from "./db.js";
import { assertFiscalLines, hdmConfigFromSettings } from "./checkout.js";
import { SyncWorker } from "./sync-worker.js";
import { BridgeWorker } from "./bridge-worker.js";
import { hdmLinkState } from "../shared/hdm-status.js";
import type { HardwareStatus, HdmDiscoverHit, HdmTestResult, LocalNetworkInfo } from "../shared/types.js";

export { assertFiscalLines, hdmConfigFromSettings };

export interface DesktopRuntime {
  db: MarketProDb;
  sync: SyncWorker;
  bridge: BridgeWorker;
  scales: SerialScales;
  printer: EscPosThermalPrinter;
  getHdm: () => HdmClient;
  hardwareStatus: () => Promise<HardwareStatus>;
  reloadDevices: () => Promise<void>;
  getLocalNetworkInfo: () => LocalNetworkInfo;
  discoverHdm: (port?: number) => Promise<HdmDiscoverHit[]>;
  testHdm: (target?: { host?: string; port?: number }) => Promise<HdmTestResult>;
  spyStart: () => Promise<{ running: boolean; port: number }>;
  spyStop: () => void;
  diagSimpleCash: () => Promise<string>;
  diagCashMatrix: () => Promise<string>;
  spyState: () => { running: boolean; entries: Array<{ at: string; dir: string; op: number; code?: number; json: string }> };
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
  });

  let scales = new SerialScales({
    comPort: db.getSettings().scalesComPort,
    baudRate: db.getSettings().scalesBaudRate,
    protocol: "cas-er",
    simulation: db.getSettings().scalesSimulation,
  });
  let printer = new EscPosThermalPrinter({
    transport: { kind: "network", host: db.getSettings().printerHost, port: db.getSettings().printerPort },
    paperWidthMm: 80,
    codepage: "UTF-8",
    simulation: db.getSettings().printerSimulation,
  });

  // Один общий клиент с долгой сессией: ՀԴՄ принимает одно соединение, а новые входы после
  // каждой операции и фоновые проверки статуса вешали аппарат.
  const spy = new HdmSpy();
  let sharedHdm: TcpHdmClient | null = null;
  let sharedKey = "";
  const sharedClient = (): TcpHdmClient => {
    const config = { ...hdmConfigFromSettings(db.getSettings()), keepAlive: true };
    const key = JSON.stringify(config);
    if (!sharedHdm || key !== sharedKey) {
      sharedHdm?.dispose();
      sharedHdm = new TcpHdmClient(config);
      sharedKey = key;
    }
    return sharedHdm;
  };
  const getHdm = (): HdmClient => sharedClient();

  const reloadDevices = async () => {
    await scales.disconnect();
    const settings = db.getSettings();
    scales = new SerialScales({
      comPort: settings.scalesComPort,
      baudRate: settings.scalesBaudRate,
      protocol: "cas-er",
      simulation: settings.scalesSimulation,
    });
    printer = new EscPosThermalPrinter({
      transport: { kind: "network", host: settings.printerHost, port: settings.printerPort },
      paperWidthMm: 80,
      codepage: "UTF-8",
      simulation: settings.printerSimulation,
    });
    await scales.connect();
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
    return {
      scanner: "ready",
      scales: settings.scalesSimulation || scales.isSimulation() ? "simulation" : "ready",
      hdm,
      printer: settings.printerSimulation ? "simulation" : "ready",
    };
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

  await scales.connect();
  sync.start();
  // Кассы в браузере печатают чеки через этот компьютер
  const bridge = new BridgeWorker({ db, getHdm, version: appVersion(), afterSale: () => void sync.syncNow() });
  bridge.start();

  return {
    db,
    sync,
    bridge,
    get scales() {
      return scales;
    },
    get printer() {
      return printer;
    },
    getHdm,
    hardwareStatus,
    reloadDevices,
    getLocalNetworkInfo,
    discoverHdm: (port) =>
      discoverHdmOnLan({
        port: port && port > 0 ? port : db.getSettings().hdmPort || 1025,
      }),
    testHdm,
    spyStart: async () => {
      const s = db.getSettings();
      sharedHdm?.dispose();
      sharedHdm = null;
      const port = Number(s.hdmPort) || 1025;
      await spy.start(port, s.hdmHost.trim(), port, s.hdmPassword);
      return { running: true, port };
    },
    spyStop: () => spy.stop(),
    diagSimpleCash: async (): Promise<string> => sharedClient().diagnosticSimpleCash(1, 1),
    diagCashMatrix: async (): Promise<string> => sharedClient().diagnosticCashMatrix(1, "8544", "հատ"),
    spyState: () => ({ running: spy.running, entries: spy.list().slice(-40) }),
  };
}

export function resolveScan(db: MarketProDb, barcode: string) {
  const products = db.listProducts().map((p) => ({
    ...p,
    barcodes: p.barcodes,
    weightPlu: p.weightPlu,
  }));
  return matchProductByBarcode(barcode, products);
}
