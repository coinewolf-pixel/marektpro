import type { SerialPort } from "serialport";

/**
 * Весы на COM-порту (RS-232 или USB-переходник). Поддерживаются два распространённых способа:
 * 1. Весы отвечают на запрос: касса шлёт ENQ, весы ACK, касса DC1, весы присылают блок
 *    SOH STX статус знак вес единица BCC ETX EOT (CAS и совместимые).
 * 2. Весы сами шлют строки с весом: «ST,GS,+  0.500kg». Без отметки «ST» вес считается устойчивым,
 *    когда две строки подряд одинаковые.
 * Весы с этикетками (EAN-13, префикс 20–29) порт не используют: их этикетку читает сканер.
 */
export interface WeightReading {
  weightKg: number;
  stable: boolean;
}

export const SCALE_SPEEDS = [1200, 2400, 4800, 9600, 19200] as const;

const ENQ = 0x05;
const ACK = 0x06;
const DC1 = 0x11;
const SOH = 0x01;
const STX = 0x02;
const ETX = 0x03;
const EOT = 0x04;
const STABLE = 0x53;
const ANSWER_MS = 700;
const BUFFER_LIMIT = 512;

/** Граммы и килограммы; остальные единицы (фунты, цзини) в магазине не нужны, и вес в них не принимаем. */
function toKg(value: number, unit: string): number | null {
  const name = unit.trim().toLowerCase();
  if (name === "kg" || name === "") return value;
  return name === "g" ? value / 1000 : null;
}

function parseBlock(buffer: Buffer): WeightReading | null {
  const end = buffer.lastIndexOf(EOT);
  const start = end < 0 ? -1 : buffer.lastIndexOf(SOH, end);
  if (start < 0 || buffer[start + 1] !== STX || buffer[end - 1] !== ETX) return null;
  const body = buffer.subarray(start + 2, end - 2);
  // контрольная сумма: вес с помехой на линии не должен попасть в чек
  if (body.length < 7 || body.reduce((sum, byte) => sum ^ byte, 0) !== buffer[end - 2]) return null;
  const match = /^(.)([- +]?)\s*(\d+(?:\.\d+)?)\s*([a-z]*)\s*$/i.exec(body.toString("latin1"));
  const kg = match && toKg(Number(match[3]), match[4]!);
  if (!match || kg === null) return null;
  return { weightKg: match[2] === "-" ? -kg : kg, stable: body[0] === STABLE };
}

function parseLine(line: string): (WeightReading & { marked: boolean }) | null {
  if (/\bOL\b/.test(line)) return null;
  const match = /([-+]?)\s*(\d+(?:\.\d+)?)\s*(kg|g|lb)?\b/i.exec(line.replace(/^\s*(ST|US)\s*,?\s*(GS|NT|TR)?\s*,?/i, "").replace(",", "."));
  const kg = match && toKg(Number(match[2]), match[3] ?? "");
  if (!match || kg === null) return null;
  return { weightKg: match[1] === "-" ? -kg : kg, stable: /^\s*ST\b/i.test(line), marked: /^\s*(ST|US)\b/i.test(line) };
}

/** Последнее целое показание в том, что пришло с порта; недописанный хвост не считается. */
export function parseReading(buffer: Buffer): WeightReading | null {
  const block = parseBlock(buffer);
  if (block) return block;
  const text = buffer.toString("latin1");
  // первая строка могла прийти с середины, последняя ещё не дописана
  const lines = text.slice(0, Math.max(0, text.search(/[\r\n][^\r\n]*$/) + 1)).split(/[\r\n]+/).filter((line) => /\d/.test(line)).slice(1);
  const [before, last] = [lines.at(-2), lines.at(-1)].map((line) => (line ? parseLine(line) : null));
  if (!last) return null;
  return { weightKg: last.weightKg, stable: last.marked ? last.stable : before?.weightKg === last.weightKg };
}

export class SerialScales {
  private port: SerialPort | null = null;
  private buffer = Buffer.alloc(0);

  constructor(private readonly config: { comPort: string; baudRate: number }) {}

  /** Порт открывается при первом взвешивании: весы, которых нет, не мешают кассе запуститься. */
  private async open(): Promise<SerialPort> {
    if (this.port?.isOpen) return this.port;
    if (!this.config.comPort.trim()) throw new Error("SCALES_NOT_SET");
    const { SerialPort: Port } = await import("serialport");
    const port = new Port({ path: this.config.comPort.trim(), baudRate: this.config.baudRate, autoOpen: false });
    await new Promise<void>((resolve, reject) => port.open((err) => (err ? reject(new Error(`SCALES_PORT ${err.message}`)) : resolve())));
    port.on("data", (data: Buffer) => {
      this.buffer = Buffer.concat([this.buffer, data]).subarray(-BUFFER_LIMIT);
    });
    port.on("close", () => (this.port = null));
    port.on("error", () => (this.port = null));
    this.port = port;
    return port;
  }

  disconnect(): void {
    if (this.port?.isOpen) this.port.close();
    this.port = null;
  }

  /** Вес, который лежит на весах сейчас. Старые показания в расчёт не берутся. */
  async readWeight(): Promise<WeightReading> {
    const port = await this.open();
    this.buffer = Buffer.alloc(0);
    port.write(Buffer.from([ENQ]));
    let asked = false;
    for (const until = Date.now() + ANSWER_MS; Date.now() < until; await new Promise((done) => setTimeout(done, 20))) {
      if (!asked && this.buffer.includes(ACK)) {
        asked = true;
        this.buffer = Buffer.alloc(0);
        port.write(Buffer.from([DC1]));
      }
      const reading = parseReading(this.buffer);
      // поток строк: одной мало, чтобы судить об устойчивости
      if (reading?.stable) return reading;
    }
    const reading = parseReading(this.buffer);
    if (!reading) throw new Error("SCALES_SILENT");
    return reading;
  }
}

/** Порты этого компьютера, чтобы не угадывать номер. */
export async function listSerialPorts(): Promise<Array<{ path: string; name: string }>> {
  const { SerialPort: Port } = await import("serialport");
  return (await Port.list()).map((port) => ({ path: port.path, name: (port as { friendlyName?: string }).friendlyName ?? port.manufacturer ?? "" }));
}
