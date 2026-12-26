import fs from "node:fs";
import path from "node:path";
import { app } from "electron";
import { matchProductByBarcode } from "@marketpro/shared";
import { isValidClassifierCode } from "@marketpro/hdm-protocol";
import { SimulatedHdmClient, TcpHdmClient, type HdmClient, type HdmConnectionConfig } from "../devices/hdm-client.js";
import { discoverHdmOnLan } from "../devices/hdm-discover.js";
import { getLocalNetworkInfo } from "../shared/local-network.js";
import { SerialScales } from "../devices/scales.js";
import { EscPosThermalPrinter } from "../devices/thermal-printer.js";
import { openDatabase, type MarketProDb } from "./db.js";
import { SyncWorker } from "./sync-worker.js";
import type { DesktopSettings, HardwareStatus, HdmDiscoverHit, HdmTestResult, LocalNetworkInfo } from "../shared/types.js";

export interface DesktopRuntime {
  db: MarketProDb;
  sync: SyncWorker;
  scales: SerialScales;
  printer: EscPosThermalPrinter;
  getHdm: () => HdmClient;
  hardwareStatus: () => Promise<HardwareStatus>;
  reloadDevices: () => Promise<void>;
  getLocalNetworkInfo: () => LocalNetworkInfo;
  discoverHdm: (port?: number) => Promise<HdmDiscoverHit[]>;
  testHdm: (target?: { host?: string; port?: number }) => Promise<HdmTestResult>;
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

export function hdmConfigFromSettings(settings: DesktopSettings): HdmConnectionConfig {
  return {
    host: settings.hdmHost,
    port: settings.hdmPort,
    password: settings.hdmPassword,
    cashierId: settings.hdmCashier,
    cashierPin: settings.hdmPin,
    terminalConfig: { useExtPOS: settings.useExtPOS },
  };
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

  const getHdm = (): HdmClient => {
    const settings = db.getSettings();
    const config = hdmConfigFromSettings(settings);
    return settings.hdmSimulation ? new SimulatedHdmClient(config) : new TcpHdmClient(config);
  };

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
    let hdm: HardwareStatus["hdm"] = settings.hdmSimulation ? "simulation" : "offline";
    if (!settings.hdmSimulation) {
      if (!settings.hdmHost.trim()) {
        hdm = "offline";
      } else {
        const ping = await getHdm().ping();
        hdm = ping.ok ? "ready" : "offline";
      }
    }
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
    if (settings.hdmSimulation) {
      const ping = await new SimulatedHdmClient(hdmConfigFromSettings(settings)).ping();
      return { ok: ping.ok, code: ping.ok ? "simulation" : "error", detail: ping.detail };
    }
    const client = new TcpHdmClient({
      ...hdmConfigFromSettings(settings),
      host,
      port,
    });
    const ping = await client.ping();
    await client.logout().catch(() => undefined);
    if (ping.ok) {
      return { ok: true, code: "ok", detail: ping.detail };
    }
    const timeout = /timeout/i.test(ping.detail);
    return { ok: false, code: timeout ? "timeout" : "error", detail: ping.detail };
  };

  await scales.connect();
  sync.start();

  return {
    db,
    sync,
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

export function assertFiscalLines(items: Array<{ adgCode: string; dep: number; productName: string }>): void {
  for (const item of items) {
    if (!isValidClassifierCode(item.adgCode) || !Number.isInteger(item.dep) || item.dep <= 0) {
      throw new Error("MISSING_ATG");
    }
  }
}
