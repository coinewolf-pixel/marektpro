import { parseWeightBarcode, type ParsedWeightBarcode } from "@marketpro/shared";

/**
 * Electronic Scales Driver.
 *
 * Supports two standard Armenian retail workflows:
 * 1. Live weight polling over RS-232 / USB-Serial COM port (CAS, Shtrih-M, Massa-K).
 * 2. Pre-weighed EAN-13 prefix 20–29 barcode labels parsed via @marketpro/shared.
 */
export type ScaleProtocol = "cas-er" | "shtrih-m" | "massa-k" | "generic-ascii";

export interface ScalesConfig {
  comPort: string; // e.g. 'COM3' on Windows
  baudRate: number; // e.g. 9600
  protocol: ScaleProtocol;
  simulation?: boolean;
}

export interface WeightReading {
  weightKg: number;
  stable: boolean;
  tareKg: number;
  measuredAt: string;
}

export interface ElectronicScalesDriver {
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  readWeight(): Promise<WeightReading>;
  parseLabelBarcode(barcode: string): ParsedWeightBarcode | null;
  isSimulation(): boolean;
}

function parseAsciiWeight(frame: string): number | null {
  const match = frame.replace(",", ".").match(/(-?\d+(?:\.\d+)?)/);
  if (!match?.[1]) return null;
  const value = Number.parseFloat(match[1]);
  if (!Number.isFinite(value)) return null;
  if (/g\b/i.test(frame) && !/kg/i.test(frame)) {
    return value / 1000;
  }
  return value;
}

export class SerialScales implements ElectronicScalesDriver {
  private port: { close: () => void; on: (ev: string, cb: (data: Buffer) => void) => void; write?: (data: Buffer) => void } | null =
    null;
  private lastFrame = "";
  private simulationWeight = 0.456;

  constructor(private readonly config: ScalesConfig) {}

  isSimulation(): boolean {
    return Boolean(this.config.simulation) || !this.port;
  }

  async connect(): Promise<void> {
    if (this.config.simulation) {
      this.port = null;
      return;
    }
    try {
      const serial = await import("serialport");
      const SerialPort = serial.SerialPort;
      const port = new SerialPort({
        path: this.config.comPort,
        baudRate: this.config.baudRate,
        autoOpen: false,
      });
      await new Promise<void>((resolve, reject) => {
        port.open((err) => (err ? reject(err) : resolve()));
      });
      port.on("data", (data: Buffer) => {
        this.lastFrame += data.toString("ascii");
        if (this.lastFrame.length > 256) {
          this.lastFrame = this.lastFrame.slice(-128);
        }
      });
      this.port = port;
      this.requestWeight();
    } catch {
      this.port = null;
    }
  }

  async disconnect(): Promise<void> {
    if (this.port) {
      this.port.close();
      this.port = null;
    }
  }

  async readWeight(): Promise<WeightReading> {
    if (!this.port) {
      this.simulationWeight = Math.round((0.35 + ((Date.now() / 7000) % 0.4)) * 1000) / 1000;
      return {
        weightKg: this.simulationWeight,
        stable: true,
        tareKg: 0,
        measuredAt: new Date().toISOString(),
      };
    }
    this.requestWeight();
    await new Promise((r) => setTimeout(r, 120));
    const parsed = parseAsciiWeight(this.lastFrame) ?? 0;
    return {
      weightKg: parsed,
      stable: parsed > 0,
      tareKg: 0,
      measuredAt: new Date().toISOString(),
    };
  }

  parseLabelBarcode(barcode: string): ParsedWeightBarcode | null {
    return parseWeightBarcode(barcode);
  }

  private requestWeight(): void {
    if (!this.port?.write) return;
    if (this.config.protocol === "cas-er") {
      this.port.write(Buffer.from([0x05]));
    } else if (this.config.protocol === "massa-k") {
      this.port.write(Buffer.from([0x4a]));
    } else {
      this.port.write(Buffer.from("W\r\n", "ascii"));
    }
  }
}

export class SerialScalesStub extends SerialScales {}
