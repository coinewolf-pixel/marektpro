import fs from "node:fs";
import path from "node:path";
import { app } from "electron";
import { matchProductByBarcode } from "@marketpro/shared";
import { isValidClassifierCode } from "@marketpro/hdm-protocol";
import { SimulatedHdmClient, TcpHdmClient, type HdmClient, type HdmConnectionConfig } from "../devices/hdm-client.js";
import { SerialScales } from "../devices/scales.js";
import { EscPosThermalPrinter } from "../devices/thermal-printer.js";
import { openDatabase, type MarketProDb } from "./db.js";
import { SyncWorker } from "./sync-worker.js";
import type { DesktopSettings, HardwareStatus } from "../shared/types.js";

export interface DesktopRuntime {
  db: MarketProDb;
  sync: SyncWorker;
  scales: SerialScales;
  printer: EscPosThermalPrinter;
  getHdm: () => HdmClient;
  hardwareStatus: () => Promise<HardwareStatus>;
  reloadDevices: () => Promise<void>;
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
      const ping = await getHdm().ping();
      hdm = ping.ok ? "ready" : "offline";
    }
    return {
      scanner: "ready",
      scales: settings.scalesSimulation || scales.isSimulation() ? "simulation" : "ready",
      hdm,
      printer: settings.printerSimulation ? "simulation" : "ready",
    };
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
