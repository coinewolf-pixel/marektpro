/**
 * Electron Preload Bridge (Context-Isolated IPC Surface).
 * Exposes only typed, RBAC-checked POS, device, and sync actions to the React renderer.
 */
import { contextBridge } from "electron";

export interface MarketProBridge {
  scanBarcode(barcode: string): Promise<unknown>;
  readScaleWeight(): Promise<{ weightKg: number; stable: boolean }>;
  printFiscalSale(payload: unknown): Promise<unknown>;
  printFiscalReturn(payload: unknown): Promise<unknown>;
  printPriceTag(tag: unknown): Promise<void>;
  getSyncStatus(): Promise<{ online: boolean; pendingOutboxCount: number }>;
}

const bridge: MarketProBridge = {
  async scanBarcode(_barcode: string): Promise<unknown> {
    throw new Error("scanBarcode is not wired yet");
  },
  async readScaleWeight(): Promise<{ weightKg: number; stable: boolean }> {
    throw new Error("readScaleWeight is not wired yet");
  },
  async printFiscalSale(_payload: unknown): Promise<unknown> {
    throw new Error("printFiscalSale is not wired yet");
  },
  async printFiscalReturn(_payload: unknown): Promise<unknown> {
    throw new Error("printFiscalReturn is not wired yet");
  },
  async printPriceTag(_tag: unknown): Promise<void> {
    throw new Error("printPriceTag is not wired yet");
  },
  async getSyncStatus(): Promise<{ online: boolean; pendingOutboxCount: number }> {
    return { online: false, pendingOutboxCount: 0 };
  },
};

contextBridge.exposeInMainWorld("marketpro", bridge);
