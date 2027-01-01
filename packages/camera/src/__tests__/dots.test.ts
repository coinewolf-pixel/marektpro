import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { beforeAll, describe, expect, it } from "vitest";
import { prepareZXingModule, readBarcodes } from "zxing-wasm/reader";
import { prepareZXingModule as prepareWriter, writeBarcode } from "zxing-wasm/writer";
import { readDotted, readFrame, type Frame } from "../decoder";

const wasm = (name: string) => readFileSync(createRequire(import.meta.url).resolve(`zxing-wasm/${name}`));
const bytes = (file: Buffer) => file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;
beforeAll(async () => {
  await prepareZXingModule({ overrides: { wasmBinary: bytes(wasm("reader/zxing_reader.wasm")) }, fireImmediately: true });
  await prepareWriter({ overrides: { wasmBinary: bytes(wasm("writer/zxing_writer.wasm")) }, fireImmediately: true });
});

/** Пачка сигарет: GTIN, номер, цена и код проверки подряд, 29 знаков. Номера придуманы. */
const PACK = "00000048500005aB3cD9eAB1.xY7z";
const BOTTLE = "0104850000000014215aBcDe\u001d93AbCd";

function random(seed: number) {
  let state = seed;
  return () => (state = (state * 16807) % 2147483647) / 2147483647;
}

/** Как это выглядит у камеры: точки вместо квадратиков, сдвинутые столбики, наклон, блик и шум. */
async function photo(text: string, o: { pitch: number; dot: number; shift: number; light?: boolean; seed?: number; tilt?: number; glare?: boolean }): Promise<Frame> {
  const symbol = (await writeBarcode(text, { format: "DataMatrix", scale: 1, addQuietZones: false })).symbol;
  const [size, next] = [symbol.width, random(o.seed ?? 5)];
  const filled = (r: number, c: number) => symbol.data[r * size + c]! < 128;
  const shifts = Array.from({ length: size }, () => (next() - 0.5) * 2 * o.shift);
  const side = Math.round(size * o.pitch + 70);
  const light = o.light ?? true;
  const [ink, paper] = light ? [170, 38] : [52, 176];
  const tilt = o.tilt ?? 0.05;
  const value = new Float32Array(side * side).fill(paper);
  const radius = o.pitch * o.dot;
  for (let r = 0; r < size; r += 1)
    for (let c = 0; c < size; c += 1) {
      if (!filled(r, c)) continue;
      const [u, v] = [(c + 0.5) * o.pitch, (r + 0.5 + shifts[c]!) * o.pitch];
      const [cx, cy] = [35 + u - v * tilt, 30 + v + u * tilt * 0.4];
      const strength = 0.75 + next() * 0.25;
      for (let y = Math.floor(cy - radius - 2); y <= cy + radius + 2; y += 1)
        for (let x = Math.floor(cx - radius - 2); x <= cx + radius + 2; x += 1) {
          const cover = Math.min(1, Math.max(0, radius + 0.5 - Math.hypot(x + 0.5 - cx, y + 0.5 - cy))) * strength;
          const at = y * side + x;
          if (cover > 0) value[at] = light ? Math.max(value[at]!, paper + (ink - paper) * cover) : Math.min(value[at]!, paper + (ink - paper) * cover);
        }
    }
  const data = new Uint8ClampedArray(side * side * 4);
  for (let y = 0; y < side; y += 1)
    for (let x = 0; x < side; x += 1) {
      let sum = 0;
      for (let j = -1; j <= 1; j += 1) for (let i = -1; i <= 1; i += 1) sum += value[Math.min(side - 1, Math.max(0, y + j)) * side + Math.min(side - 1, Math.max(0, x + i))]! * (i === 0 ? 2 : 1) * (j === 0 ? 2 : 1);
      const shine = o.glare ? 90 * Math.exp(-((x - side * 0.45) ** 2 + (y - 36) ** 2) / (o.pitch * 1.6) ** 2) : 0;
      const pixel = sum / 16 + shine + (next() - 0.5) * 12;
      data.set([pixel, pixel, pixel, 255], (y * side + x) * 4);
    }
  return { data, width: side, height: side };
}

describe("код маркировки через камеру", () => {
  it("пачка сигарет из сдвинутых точек: обычный распознаватель молчит, свой читает", async () => {
    let read = 0;
    for (let seed = 1; seed <= 12; seed += 1) {
      const frame = await photo(PACK, { pitch: 5, dot: 0.3, shift: 0.3, seed, glare: seed % 3 === 0 });
      expect(await readFrame(readBarcodes, frame)).toBeNull();
      const code = await readDotted(readBarcodes, frame, true, 1);
      if (code) expect(code).toBe(PACK);
      if (code === PACK) read += 1;
    }
    // камера показывает до десяти кадров в секунду: хватает и половины удачных
    expect(read).toBeGreaterThanOrEqual(6);
  });

  it("крупный план читается через уменьшенный кадр, тёмные точки на светлом тоже", async () => {
    expect(await readDotted(readBarcodes, await photo(PACK, { pitch: 10, dot: 0.3, shift: 0.2, seed: 3 }), true, 2)).toBe(PACK);
    expect(await readDotted(readBarcodes, await photo(PACK, { pitch: 5, dot: 0.3, shift: 0.2, seed: 4, light: false }), false, 1)).toBe(PACK);
  });

  it("обычный код, белый на чёрной пачке и чёрный на этикетке", async () => {
    for (const light of [true, false]) {
      expect(await readFrame(readBarcodes, await photo(PACK, { pitch: 5, dot: 0.62, shift: 0, light }))).toBe(PACK);
      expect(await readFrame(readBarcodes, await photo(BOTTLE, { pitch: 5, dot: 0.62, shift: 0, light }))).toBe(BOTTLE);
    }
  });

  it("пустой кадр и шум кодом не становятся", async () => {
    const next = random(9);
    const data = new Uint8ClampedArray(300 * 300 * 4).map(() => next() * 255);
    for (const light of [true, false]) expect(await readDotted(readBarcodes, { data, width: 300, height: 300 }, light, 1)).toBeNull();
  });
});
