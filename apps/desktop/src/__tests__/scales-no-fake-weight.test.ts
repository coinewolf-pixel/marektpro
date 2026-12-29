import { beforeEach, describe, expect, it, vi } from "vitest";

/** Весы на другом конце кабеля: отвечают так, как описано в их протоколе. */
const wire = { answer: (_byte: number): Buffer | null => null, stream: null as string | null, openError: "" };
vi.mock("serialport", () => ({
  SerialPort: class {
    isOpen = false;
    private listeners: Array<(data: Buffer) => void> = [];
    private timer: NodeJS.Timeout | undefined;
    open(done: (err: Error | null) => void) {
      if (wire.openError) return done(new Error(wire.openError));
      this.isOpen = true;
      if (wire.stream) this.timer = setInterval(() => this.listeners.forEach((fn) => fn(Buffer.from(wire.stream!, "latin1"))), 30);
      done(null);
    }
    on(event: string, fn: (data: Buffer) => void) {
      if (event === "data") this.listeners.push(fn);
    }
    write(data: Buffer) {
      const back = wire.answer(data[0]!);
      if (back) setTimeout(() => this.listeners.forEach((fn) => fn(back)), 5);
    }
    close() {
      clearInterval(this.timer);
      this.isOpen = false;
    }
  },
}));
const { SerialScales, parseReading } = await import("../devices/scales");

const block = (status: string, sign: string, weight: string, unit = "kg") => {
  const body = Buffer.from(`${status}${sign}${weight}${unit}`, "latin1");
  return Buffer.from([0x01, 0x02, ...body, body.reduce((sum, byte) => sum ^ byte, 0), 0x03, 0x04]);
};
const asked = (frame: () => Buffer) => (byte: number) => (byte === 0x05 ? Buffer.from([0x06]) : byte === 0x11 ? frame() : null);
const scales = () => new SerialScales({ comPort: "COM3", baudRate: 9600 });

beforeEach(() => Object.assign(wire, { answer: () => null, stream: null, openError: "" }));

describe("scales", () => {
  it("asks for the weight and takes the one that is on the plate now, not the previous one", async () => {
    let onPlate = " 0.450";
    wire.answer = asked(() => block("S", " ", onPlate));
    const device = scales();
    expect(await device.readWeight()).toEqual({ weightKg: 0.45, stable: true });
    onPlate = " 1.285";
    expect(await device.readWeight()).toEqual({ weightKg: 1.285, stable: true });
    device.disconnect();
  });

  it("does not trust a weight that is still moving or damaged on the wire", async () => {
    wire.answer = asked(() => block("U", " ", " 0.731"));
    const device = scales();
    expect(await device.readWeight()).toEqual({ weightKg: 0.731, stable: false });
    device.disconnect();
    const broken = block("S", " ", " 0.450");
    broken[6] = 0x39;
    expect(parseReading(broken)).toBeNull();
    expect(parseReading(block("S", " ", "  450", "g"))).toEqual({ weightKg: 0.45, stable: true });
    expect(parseReading(block("S", " ", " 1.200", "LB"))).toBeNull();
  });

  it("reads scales that send lines by themselves", async () => {
    wire.stream = "ST,GS,+  0.512kg\r\n";
    const marked = scales();
    expect(await marked.readWeight()).toEqual({ weightKg: 0.512, stable: true });
    marked.disconnect();
    // без отметки об устойчивости нужны две одинаковые строки подряд
    expect(parseReading(Buffer.from(" 0.500 kg\r\n 0.500 kg\r\n 0.520 kg\r\n 0.5"))).toEqual({ weightKg: 0.52, stable: false });
    expect(parseReading(Buffer.from(" 0.300 kg\r\n 0.520 kg\r\n 0.520 kg\r\n"))).toEqual({ weightKg: 0.52, stable: true });
    expect(parseReading(Buffer.from("\r\nUS,GS,+  0.700kg\r\nUS,GS,+  0.710kg\r\n"))?.stable).toBe(false);
    expect(parseReading(Buffer.from("1,2\r\nOL,GS,+ 99.999kg\r\n"))).toBeNull();
  });

  it("never invents a weight when nothing answers", async () => {
    await expect(scales().readWeight()).rejects.toThrow("SCALES_SILENT");
    await expect(new SerialScales({ comPort: "", baudRate: 9600 }).readWeight()).rejects.toThrow("SCALES_NOT_SET");
    wire.openError = "File not found";
    await expect(scales().readWeight()).rejects.toThrow("SCALES_PORT");
  });
});
