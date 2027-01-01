import type { ReaderOptions, ReadResult } from "zxing-wasm/reader";
import { drawMatrix, joinDots, readDots, toGray, toImage, type Quad } from "./dots.js";
import { pickCode, type SeenCode } from "./pick.js";

/** Кадр для распознавателя: пиксели по четыре числа. */
export interface Frame {
  data: Uint8ClampedArray<ArrayBufferLike>;
  width: number;
  height: number;
}
type Decode = (canvas: HTMLCanvasElement, context: CanvasRenderingContext2D) => Promise<string | null>;
export type ReadBarcodes = (image: ImageData, options: ReaderOptions) => Promise<ReadResult[]>;

interface NativeDetector {
  detect(source: HTMLCanvasElement): Promise<Array<{ rawValue: string; format: string }>>;
}
interface NativeDetectorClass {
  new (options: { formats: string[] }): NativeDetector;
  getSupportedFormats(): Promise<string[]>;
}

const NATIVE_FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "itf", "data_matrix", "qr_code"];

/** Встроенный распознаватель телефона: быстрый, но белый код на чёрной пачке и код из точек не читает. */
async function nativeDecoder(): Promise<((canvas: HTMLCanvasElement) => Promise<string | null>) | null> {
  const Detector = (globalThis as { BarcodeDetector?: NativeDetectorClass }).BarcodeDetector;
  if (!Detector) return null;
  try {
    const supported = await Detector.getSupportedFormats();
    const formats = NATIVE_FORMATS.filter((format) => supported.includes(format));
    if (!formats.includes("ean_13")) return null;
    const detector = new Detector({ formats });
    return async (canvas) => pickCode((await detector.detect(canvas)).map((row) => ({ text: row.rawValue, square: row.format === "data_matrix" || row.format === "qr_code" })));
  } catch {
    return null;
  }
}

const seenOf = (found: readonly ReadResult[]): SeenCode[] => found.filter((row) => row.isValid).map((row) => ({ text: row.text, square: row.format === "DataMatrix" || row.format === "QRCode" }));
const SQUARE: ReaderOptions = { formats: ["DataMatrix"], tryHarder: true, tryRotate: true, tryInvert: true, returnErrors: true, maxNumberOfSymbols: 2, textMode: "Plain" };
/** Кадр целиком для точек не нужен: код подносят к середине. */
const DOTS_SIDE = 640;

/** Штрихкоды, QR и обычный Data Matrix. */
export async function readFrame(read: ReadBarcodes, frame: Frame): Promise<string | null> {
  return pickCode(seenOf(await read(frame as ImageData, { formats: ["EAN13", "EAN8", "UPCA", "UPCE", "Code128", "Code39", "ITF", "DataMatrix", "QRCode"], tryHarder: true, tryRotate: true, tryInvert: true, maxNumberOfSymbols: 4, textMode: "Plain" })));
}

/** Код маркировки из точек. Распознаватель находит, где он лежит, а клетки снимаем сами (dots.ts). */
export async function readDotted(read: ReadBarcodes, frame: Frame, light: boolean, scale: 1 | 2): Promise<string | null> {
  const gray = toGray(frame.data as Uint8ClampedArray, frame.width, frame.height, scale);
  for (const row of await read(toImage(joinDots(gray, light)) as ImageData, SQUARE)) {
    if (row.isValid) {
      const code = pickCode(seenOf([row]));
      if (code) return code;
      continue;
    }
    for (const matrix of readDots(gray, row.position as Quad, light)) {
      const code = pickCode(seenOf(await read(toImage(drawMatrix(matrix)) as ImageData, { formats: ["DataMatrix"], isPure: true, textMode: "Plain" })));
      if (code) return code;
    }
  }
  return null;
}

/** Как искать код из точек, по очереди от кадра к кадру: светлые точки на тёмной пачке встречаются чаще. */
const DOTS: ReadonlyArray<readonly [light: boolean, scale: 1 | 2]> = [[true, 1], [true, 2], [false, 1], [false, 2]];

export async function createDecoder(wasmUrl: string): Promise<Decode> {
  const [native, { prepareZXingModule, readBarcodes }] = await Promise.all([nativeDecoder(), import("zxing-wasm/reader")]);
  const ready = prepareZXingModule({ overrides: { locateFile: (path: string, prefix: string) => (path.endsWith(".wasm") ? wasmUrl : prefix + path) }, fireImmediately: true });
  // без встроенного распознавателя ждём свой; с ним камера читает сразу, а свой подключается, когда загрузится
  if (!native) await ready;
  let own = !native;
  if (native) void ready.then(() => (own = true), () => undefined);
  let turn = 0;
  return async (canvas, context) => {
    const quick = native ? await native(canvas).catch(() => null) : null;
    if (quick || !own) return quick;
    const code = await readFrame(readBarcodes, context.getImageData(0, 0, canvas.width, canvas.height));
    if (code) return code;
    // крупный план и весь кадр идут через один: каждый вид точек ищем и там, и там
    const [light, scale] = DOTS[(turn >> 1) % DOTS.length]!;
    const width = Math.min(DOTS_SIDE, canvas.width);
    const height = Math.min(DOTS_SIDE, canvas.height);
    const dotted = await readDotted(readBarcodes, context.getImageData((canvas.width - width) >> 1, (canvas.height - height) >> 1, width, height), light, scale);
    // получилось: следующая пачка в той же стопке напечатана так же
    if (!dotted) turn += 1;
    return dotted;
  };
}
