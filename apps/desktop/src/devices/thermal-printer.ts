/**
 * ESC/POS Thermal Receipt & Price-Tag Printer Interface & Stub.
 * Used for non-fiscal customer slips, warehouse slips, and shelf price tags.
 * Fiscal receipts MUST always go through HdmClient (Op 4 / Op 6).
 */
export type ThermalTransport =
  | { kind: "network"; host: string; port: number } // Standard ESC/POS TCP 9100
  | { kind: "usb"; vendorId: number; productId: number };

export interface ThermalPrinterConfig {
  transport: ThermalTransport;
  paperWidthMm: 58 | 80;
  codepage: "UTF-8" | "CP866" | "CP1251";
}

export interface PriceTagJob {
  productName: string;
  barcode: string;
  priceAmd: number;
  unit: string;
  adgCode: string;
}

export interface ThermalPrinterDriver {
  printNonFiscalSlip(lines: string[]): Promise<void>;
  printPriceTag(tag: PriceTagJob): Promise<void>;
  openCashDrawer(): Promise<void>;
}

export class EscPosThermalPrinterStub implements ThermalPrinterDriver {
  constructor(private readonly config: ThermalPrinterConfig) {}

  async printNonFiscalSlip(_lines: string[]): Promise<void> {
    throw new Error(`ESC/POS thermal printer not yet wired (${this.config.transport.kind}, ${this.config.paperWidthMm}mm)`);
  }

  async printPriceTag(_tag: PriceTagJob): Promise<void> {
    throw new Error(`ESC/POS price tag printing not yet wired (${this.config.transport.kind})`);
  }

  async openCashDrawer(): Promise<void> {
    // Standard ESC/POS kick pulse: 0x1B 0x70 0x00 0x19 0xFA
    throw new Error("ESC/POS cash drawer kick pulse not yet wired");
  }
}
