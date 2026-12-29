import net from "node:net";
import type { PrintImage } from "../shared/types.js";

/**
 * Чековый принтер ESC/POS в сети магазина (порт 9100): листок покупателю, ценники и денежный ящик.
 * Фискальный чек печатает только ՀԴՄ. Листок рисует экран кассы и присылает картинкой: армянских букв
 * в самих принтерах обычно нет, и вместо текста выходили бы случайные знаки.
 */
const ESC = 0x1b;
const GS = 0x1d;
const MAX_WIDTH = 640;
const MAX_HEIGHT = 8000;
/** Старые принтеры принимают картинку только полосами. */
const BAND = 200;

const INIT = Buffer.from([ESC, 0x40]);
const CENTER = Buffer.from([ESC, 0x61, 1]);
const FEED_AND_CUT = Buffer.from([0x0a, 0x0a, 0x0a, GS, 0x56, 0x00]);
export const DRAWER_KICK = Buffer.from([ESC, 0x70, 0x00, 0x19, 0xfa]);

export function buildImage({ width, height, bits }: PrintImage): Buffer {
  const data = Buffer.from(bits, "base64");
  const row = width / 8;
  if (!Number.isInteger(row) || row < 1 || width > MAX_WIDTH || !Number.isInteger(height) || height < 1 || height > MAX_HEIGHT || data.length !== row * height) {
    throw new Error("PRINT_IMAGE_SIZE");
  }
  const parts: Buffer[] = [];
  for (let top = 0; top < height; top += BAND) {
    const lines = Math.min(BAND, height - top);
    parts.push(Buffer.from([GS, 0x76, 0x30, 0, row & 0xff, row >> 8, lines & 0xff, lines >> 8]), data.subarray(top * row, (top + lines) * row));
  }
  return Buffer.concat(parts);
}

/** Сканируемый штрихкод: EAN-13, EAN-8 или CODE128 для остальных кодов, с цифрами под штрихами. */
export function buildBarcode(barcode: string): Buffer {
  const code = barcode.trim();
  const setup = Buffer.from([GS, 0x68, 80, GS, 0x77, 2, GS, 0x48, 2, GS, 0x66, 0]); // высота 80, ширина 2, цифры снизу
  if (/^\d{13}$/.test(code)) return Buffer.concat([setup, Buffer.from([GS, 0x6b, 67, 13]), Buffer.from(`${code}\n`, "ascii")]);
  if (/^\d{8}$/.test(code)) return Buffer.concat([setup, Buffer.from([GS, 0x6b, 68, 8]), Buffer.from(`${code}\n`, "ascii")]);
  if (!/^[\x20-\x7e]{1,40}$/.test(code)) return Buffer.alloc(0);
  const data = Buffer.from(`{B${code}`, "ascii");
  return Buffer.concat([setup, Buffer.from([GS, 0x6b, 73, data.length]), data, Buffer.from("\n")]);
}

export function buildPage(image: PrintImage, barcode = ""): Buffer {
  return Buffer.concat([INIT, CENTER, buildImage(image), buildBarcode(barcode), FEED_AND_CUT]);
}

export class EscPosPrinter {
  constructor(private readonly target: { host: string; port: number }) {}

  get configured(): boolean {
    return Boolean(this.target.host.trim());
  }

  printPage(image: PrintImage, barcode?: string): Promise<void> {
    return this.send(buildPage(image, barcode));
  }

  openCashDrawer(): Promise<void> {
    return this.send(DRAWER_KICK);
  }

  private send(payload: Buffer, timeoutMs = 4000): Promise<void> {
    const { host, port } = this.target;
    if (!this.configured) return Promise.reject(new Error("PRINTER_NOT_SET"));
    return new Promise((resolve, reject) => {
      const socket = net.connect({ host: host.trim(), port });
      const timer = setTimeout(() => {
        socket.destroy();
        reject(new Error(`ESC/POS printer timeout ${host}:${port}`));
      }, timeoutMs);
      socket.once("connect", () => socket.write(payload, () => {
        clearTimeout(timer);
        socket.end();
        resolve();
      }));
      socket.once("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
  }
}
