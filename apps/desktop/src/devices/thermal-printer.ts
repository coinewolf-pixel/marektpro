import net from "node:net";

/**
 * ESC/POS Thermal Receipt & Price-Tag Printer.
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
  simulation?: boolean;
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

const ESC = 0x1b;
const GS = 0x1d;

export function encodeEscPosText(text: string): Buffer {
  return Buffer.from(text, "utf8");
}

export function buildInit(): Buffer {
  return Buffer.from([ESC, 0x40]);
}

export function buildAlign(align: "left" | "center" | "right"): Buffer {
  const n = align === "center" ? 1 : align === "right" ? 2 : 0;
  return Buffer.from([ESC, 0x61, n]);
}

export function buildBold(on: boolean): Buffer {
  return Buffer.from([ESC, 0x45, on ? 1 : 0]);
}

export function buildCut(): Buffer {
  return Buffer.from([GS, 0x56, 0x00]);
}

export function buildCashDrawerKick(): Buffer {
  return Buffer.from([ESC, 0x70, 0x00, 0x19, 0xfa]);
}

export function buildNonFiscalSlip(lines: string[]): Buffer {
  const parts: Buffer[] = [buildInit(), buildAlign("center"), buildBold(true), encodeEscPosText("MarketPro\n"), buildBold(false), buildAlign("left")];
  for (const line of lines) {
    parts.push(encodeEscPosText(`${line}\n`));
  }
  parts.push(encodeEscPosText("\n\n"), buildCut());
  return Buffer.concat(parts);
}

/**
 * Настоящий (сканируемый) штрихкод ESC/POS: EAN-13, EAN-8 или CODE128 для остальных цифровых кодов,
 * с цифрами под штрихами. Раньше код печатался только текстом, и сканер его не читал.
 */
export function buildBarcode(barcode: string): Buffer {
  const code = barcode.trim();
  const setup = Buffer.from([GS, 0x68, 80, GS, 0x77, 2, GS, 0x48, 2, GS, 0x66, 0]); // высота 80, ширина 2, цифры снизу
  if (/^\d{13}$/.test(code)) return Buffer.concat([setup, Buffer.from([GS, 0x6b, 67, 13]), Buffer.from(code, "ascii"), Buffer.from("\n")]);
  if (/^\d{8}$/.test(code)) return Buffer.concat([setup, Buffer.from([GS, 0x6b, 68, 8]), Buffer.from(code, "ascii"), Buffer.from("\n")]);
  if (/^[\x20-\x7e]{1,40}$/.test(code)) {
    const data = Buffer.from(`{B${code}`, "ascii");
    return Buffer.concat([setup, Buffer.from([GS, 0x6b, 73, data.length]), data, Buffer.from("\n")]);
  }
  return encodeEscPosText(`${code}\n`);
}

export function buildPriceTag(tag: PriceTagJob, paperWidthMm: 58 | 80): Buffer {
  const width = paperWidthMm === 80 ? 42 : 32;
  const price = `${tag.priceAmd} AMD / ${tag.unit}`;
  const parts = [
    buildInit(),
    buildAlign("center"),
    buildBold(true),
    encodeEscPosText(`${tag.productName}\n`),
    buildBold(false),
    encodeEscPosText(`${price}\n`),
    encodeEscPosText(`ԱՏԳ ԱԱ ${tag.adgCode}\n`),
    ...(tag.barcode.trim() ? [buildBarcode(tag.barcode)] : []),
    encodeEscPosText("-".repeat(width) + "\n\n"),
    buildCut(),
  ];
  return Buffer.concat(parts);
}

function sendTcp(host: string, port: number, payload: Buffer, timeoutMs = 4000): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port });
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error(`ESC/POS printer timeout ${host}:${port}`));
    }, timeoutMs);
    socket.once("connect", () => {
      socket.write(payload, () => {
        clearTimeout(timer);
        socket.end();
        resolve();
      });
    });
    socket.once("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

export class EscPosThermalPrinter implements ThermalPrinterDriver {
  lastJob: Buffer | null = null;

  constructor(private readonly config: ThermalPrinterConfig) {}

  async printNonFiscalSlip(lines: string[]): Promise<void> {
    await this.dispatch(buildNonFiscalSlip(lines));
  }

  async printPriceTag(tag: PriceTagJob): Promise<void> {
    await this.dispatch(buildPriceTag(tag, this.config.paperWidthMm));
  }

  async openCashDrawer(): Promise<void> {
    await this.dispatch(buildCashDrawerKick());
  }

  private async dispatch(payload: Buffer): Promise<void> {
    this.lastJob = payload;
    if (this.config.simulation) return;
    if (this.config.transport.kind === "network") {
      await sendTcp(this.config.transport.host, this.config.transport.port, payload);
      return;
    }
    throw new Error("USB ESC/POS transport requires a platform USB backend; use network :9100 or simulation");
  }
}

export class EscPosThermalPrinterStub extends EscPosThermalPrinter {}
