/**
 * Код маркировки, напечатанный точками (сигареты, крышки, донышки бутылок): каждый квадратик это отдельная точка,
 * а столбики точек у такого принтера сдвинуты друг относительно друга почти на полклетки. Обычный распознаватель видит,
 * где лежит код, но читает его с ошибками. Здесь точки сначала соединяются, чтобы код нашёлся, а потом клетки снимаются
 * заново: у каждого столбика свой сдвиг.
 */

export interface Gray {
  data: Float32Array;
  width: number;
  height: number;
}
export interface Point {
  x: number;
  y: number;
}
/** Углы кода по часовой стрелке; сплошные стороны сходятся в bottomLeft. */
export interface Quad {
  topLeft: Point;
  topRight: Point;
  bottomRight: Point;
  bottomLeft: Point;
}
/** true: клетка кода заполнена. Строки сверху вниз. */
export type Matrix = boolean[][];

const clamp = (value: number, from: number, to: number) => Math.min(to, Math.max(from, value));

/** scale 2: вдвое меньше, крупная точка становится мелкой. */
export function toGray(rgba: Uint8ClampedArray, width: number, height: number, scale: 1 | 2 = 1): Gray {
  const w = Math.floor(width / scale);
  const h = Math.floor(height / scale);
  const data = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1)
    for (let x = 0; x < w; x += 1) {
      let sum = 0;
      for (let j = 0; j < scale; j += 1)
        for (let i = 0; i < scale; i += 1) {
          const at = ((y * scale + j) * width + x * scale + i) * 4;
          sum += rgba[at]! * 0.299 + rgba[at + 1]! * 0.587 + rgba[at + 2]! * 0.114;
        }
      data[y * w + x] = sum / (scale * scale);
    }
  return { data, width: w, height: h };
}

/** Точки растут на один пиксель и сливаются в линии. light: код светлый на тёмном. */
export function joinDots({ data, width, height }: Gray, light: boolean): Gray {
  const pick = light ? Math.max : Math.min;
  const rows = new Float32Array(data.length);
  const grown = new Float32Array(data.length);
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      const at = y * width + x;
      rows[at] = pick(data[at]!, data[x > 0 ? at - 1 : at]!, data[x < width - 1 ? at + 1 : at]!);
    }
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      const at = y * width + x;
      grown[at] = pick(rows[at]!, rows[y > 0 ? at - width : at]!, rows[y < height - 1 ? at + width : at]!);
    }
  return blur({ data: grown, width, height });
}

/** Среднее по квадрату 3×3. */
function blur({ data, width, height }: Gray): Gray {
  const rows = new Float32Array(data.length);
  const out = new Float32Array(data.length);
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      const at = y * width + x;
      rows[at] = (data[at]! + data[x > 0 ? at - 1 : at]! + data[x < width - 1 ? at + 1 : at]!) / 3;
    }
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      const at = y * width + x;
      out[at] = (rows[at]! + rows[y > 0 ? at - width : at]! + rows[y < height - 1 ? at + width : at]!) / 3;
    }
  return { data: out, width, height };
}

/** Картинка для распознавателя. */
export function toImage({ data, width, height }: Gray): { data: Uint8ClampedArray<ArrayBuffer>; width: number; height: number; colorSpace: "srgb" } {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 1) {
    rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = data[i]!;
    rgba[i * 4 + 3] = 255;
  }
  return { data: rgba, width, height, colorSpace: "srgb" };
}

function sample({ data, width, height }: Gray, x: number, y: number): number {
  const px = clamp(x - 0.5, 0, width - 1.001);
  const py = clamp(y - 0.5, 0, height - 1.001);
  const [ix, iy] = [Math.floor(px), Math.floor(py)];
  const [fx, fy] = [px - ix, py - iy];
  const at = iy * width + ix;
  return (data[at]! * (1 - fx) + data[at + 1]! * fx) * (1 - fy) + (data[at + width]! * (1 - fx) + data[at + width + 1]! * fx) * fy;
}

/** Точка кода (u вправо, v вниз, от 0 до 1) на картинке, с учётом наклона пачки. */
function projection({ topLeft: a, topRight: b, bottomRight: c, bottomLeft: d }: Quad): (u: number, v: number) => Point {
  const [dx1, dx2, sx] = [b.x - c.x, d.x - c.x, a.x - b.x + c.x - d.x];
  const [dy1, dy2, sy] = [b.y - c.y, d.y - c.y, a.y - b.y + c.y - d.y];
  const det = dx1 * dy2 - dx2 * dy1 || 1e-9;
  const g = (sx * dy2 - dx2 * sy) / det;
  const h = (dx1 * sy - sx * dy1) / det;
  const [m11, m12, m13] = [b.x - a.x + g * b.x, d.x - a.x + h * d.x, a.x];
  const [m21, m22, m23] = [b.y - a.y + g * b.y, d.y - a.y + h * d.y, a.y];
  return (u, v) => {
    const w = g * u + h * v + 1;
    return { x: (m11 * u + m12 * v + m13) / w, y: (m21 * u + m22 * v + m23) / w };
  };
}

/** Одна область данных без внутренних рамок. Пачка сигарет это 20×20. */
const SIZES = [20, 22, 24, 26, 18, 16] as const;
/** На сколько клеток концы столбика бывают сдвинуты вдоль и поперёк. */
const ALONG = 0.8;
const ACROSS = 0.45;
/** Сколько клеток рамки (две сплошные стороны и две через одну) могут не совпасть: блик, царапина. */
const FRAME_MISS = 0.16;

const isFrame = (row: number, column: number, size: number): boolean | null => {
  if (column === 0 || row === size - 1) return true;
  if (row === 0) return column % 2 === 0;
  if (column === size - 1) return row % 2 === 1;
  return null;
};

/**
 * Снимает клетки кода. Положение столбика (сдвиг его начала и конца) подбирается так, чтобы клетки получились как можно
 * контрастнее: мимо точек все они одинаково серые. rows: у принтера сдвинуты строки, а не столбики.
 * shifted: false для ровного кода, который просто плохо виден.
 */
function readCells(gray: Gray, quad: Quad, size: number, light: boolean, rows: boolean, shifted: boolean): Float32Array {
  const at = projection(quad);
  const cells = new Float32Array(size * size);
  const line = new Float32Array(size);
  const sign = light ? 1 : -1;
  // сплошная сторона и так известна, подбирать её не по чему
  const solid = rows ? size - 1 : 0;
  let near = [0, 0, 0, 0];
  for (let k = 0; k < size; k += 1) {
    const ends = rows ? [isFrame(k, 0, size), isFrame(k, size - 1, size)] : [isFrame(0, k, size), isFrame(size - 1, k, size)];
    /** place: сдвиг начала и конца вдоль столбика, начала и конца поперёк. */
    const contrast = (place: readonly number[]): number => {
      let sum = 0;
      let squares = 0;
      for (let n = 0; n < size; n += 1) {
        const part = n / (size - 1);
        const main = (n + 0.5 + place[0]! * (1 - part) + place[1]! * part) / size;
        const side = (k + 0.5 + place[2]! * (1 - part) + place[3]! * part) / size;
        const point = rows ? at(main, side) : at(side, main);
        const value = sample(gray, point.x, point.y) * sign;
        line[n] = value;
        sum += value;
        squares += value * value;
      }
      const mean = sum / size;
      if (k === solid) return mean;
      const spread = Math.sqrt(Math.max(1e-6, squares / size - mean * mean));
      // концы столбика известны заранее: по ним видно, что он не съехал на целую клетку
      const frame = (ends[0] ? 1 : -1) * (line[0]! - mean) + (ends[1] ? 1 : -1) * (line[size - 1]! - mean);
      return spread + frame * 0.12 - spread * 0.05 * (Math.abs(place[0]! - place[1]!) + Math.abs(place[2]! - place[3]!));
    };
    let best = [...near];
    let top = contrast(best);
    const consider = (place: number[]) => {
      if (Math.abs(place[0]!) > ALONG || Math.abs(place[1]!) > ALONG || Math.abs(place[2]!) > ACROSS || Math.abs(place[3]!) > ACROSS) return false;
      const value = contrast(place);
      if (value <= top) return false;
      top = value;
      best = place;
      return true;
    };
    if (shifted) for (let from = -ALONG; from <= ALONG + 1e-9; from += 0.2) for (let to = -ALONG; to <= ALONG + 1e-9; to += 0.2) consider([from, to, near[2]!, near[3]!]);
    for (const step of shifted ? [0.15, 0.07] : []) for (let moved = true, turn = 0; moved && turn < 6; turn += 1) {
      moved = false;
      for (let i = 0; i < 4; i += 1) for (const by of [step, -step]) moved = consider(best.map((value, j) => (j === i ? value + by : value))) || moved;
    }
    contrast(best);
    // соседний столбик лежит рядом: поперечный сдвиг у них почти одинаковый
    near = [0, 0, best[2]!, best[3]!];
    for (let n = 0; n < size; n += 1) cells[rows ? k * size + n : n * size + k] = line[n]!;
  }
  return cells;
}

/** Порог свой для каждого места: пачка блестит, и точки с одной стороны ярче. level: где между тёмным и светлым граница. */
function toMatrix(cells: Float32Array, size: number, level: number): Matrix {
  const around = 3;
  return Array.from({ length: size }, (_, r) =>
    Array.from({ length: size }, (_, c) => {
      let [low, high] = [Infinity, -Infinity];
      for (let y = Math.max(0, r - around); y <= Math.min(size - 1, r + around); y += 1)
        for (let x = Math.max(0, c - around); x <= Math.min(size - 1, c + around); x += 1) {
          low = Math.min(low, cells[y * size + x]!);
          high = Math.max(high, cells[y * size + x]!);
        }
      return cells[r * size + c]! > low + (high - low) * level;
    })
  );
}

function frameMiss(matrix: Matrix): number {
  const size = matrix.length;
  let wrong = 0;
  for (let r = 0; r < size; r += 1)
    for (let c = 0; c < size; c += 1) {
      const expected = isFrame(r, c, size);
      if (expected !== null && expected !== matrix[r]![c]) wrong += 1;
    }
  return wrong / (size * 4 - 4);
}

/** Варианты прочтения кода внутри углов, лучшие первыми. Верный узнают по контрольным знакам самого кода. */
export function readDots(gray: Gray, quad: Quad, light: boolean): Matrix[] {
  const found: Array<{ matrix: Matrix; miss: number }> = [];
  for (const size of SIZES)
    for (const [rows, shifted] of [[false, false], [false, true], [true, true]] as const) {
      const cells = readCells(gray, quad, size, light, rows, shifted);
      for (const level of [0.5, 0.4, 0.6]) {
        const matrix = toMatrix(cells, size, level);
        const miss = frameMiss(matrix);
        if (miss <= FRAME_MISS) found.push({ matrix, miss });
      }
    }
  return found.sort((a, b) => a.miss - b.miss).slice(0, 6).map(({ matrix }) => matrix);
}

/** Чистая картинка кода: рамку рисуем как положено, она всегда одна и та же. */
export function drawMatrix(matrix: Matrix): Gray {
  const size = matrix.length;
  const [cell, edge] = [4, 2];
  const width = (size + edge * 2) * cell;
  const data = new Float32Array(width * width).fill(255);
  matrix.forEach((row, r) =>
    row.forEach((filled, c) => {
      if (!(isFrame(r, c, size) ?? filled)) return;
      for (let y = 0; y < cell; y += 1) data.fill(0, ((r + edge) * cell + y) * width + (c + edge) * cell, ((r + edge) * cell + y) * width + (c + edge + 1) * cell);
    })
  );
  return { data, width, height: width };
}
