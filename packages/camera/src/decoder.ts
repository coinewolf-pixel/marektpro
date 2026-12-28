type Decode = (canvas: HTMLCanvasElement, context: CanvasRenderingContext2D) => Promise<string | null>;

interface NativeDetector {
  detect(source: HTMLCanvasElement): Promise<Array<{ rawValue: string }>>;
}
interface NativeDetectorClass {
  new (options: { formats: string[] }): NativeDetector;
  getSupportedFormats(): Promise<string[]>;
}

const NATIVE_FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "itf"];

/** Встроенный распознаватель телефона быстрее; где его нет (iPhone, Windows, приложение), работает свой, без интернета. */
async function nativeDecoder(): Promise<Decode | null> {
  const Detector = (globalThis as { BarcodeDetector?: NativeDetectorClass }).BarcodeDetector;
  if (!Detector) return null;
  try {
    const supported = await Detector.getSupportedFormats();
    const formats = NATIVE_FORMATS.filter((format) => supported.includes(format));
    if (!formats.includes("ean_13")) return null;
    const detector = new Detector({ formats });
    return async (canvas) => (await detector.detect(canvas))[0]?.rawValue ?? null;
  } catch {
    return null;
  }
}

async function wasmDecoder(wasmUrl: string): Promise<Decode> {
  const { prepareZXingModule, readBarcodes } = await import("zxing-wasm/reader");
  await prepareZXingModule({ overrides: { locateFile: (path: string, prefix: string) => (path.endsWith(".wasm") ? wasmUrl : prefix + path) }, fireImmediately: true });
  return async (canvas, context) => {
    const image = context.getImageData(0, 0, canvas.width, canvas.height);
    const found = await readBarcodes(image, { formats: ["EAN13", "EAN8", "UPCA", "UPCE", "Code128", "Code39", "ITF"], tryHarder: true, tryRotate: true, maxNumberOfSymbols: 1 });
    return found.find((row) => row.isValid)?.text ?? null;
  };
}

export async function createDecoder(wasmUrl: string): Promise<Decode> {
  return (await nativeDecoder()) ?? wasmDecoder(wasmUrl);
}
