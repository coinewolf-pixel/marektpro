import { parseWeightBarcode, type ParsedWeightBarcode } from "@marketpro/shared";

/**
 * Electronic Scales Driver Interface & Stub.
 *
 * Supports two standard Armenian retail workflows:
 * 1. Live weight polling over RS-232 / USB-Serial COM port (CAS, Shtrih-M, Massa-K).
 * 2. Pre-weighed EAN-13 prefix 20–29 barcode labels parsed via @marketpro/shared.
 */
export type ScaleProtocol = "cas-er" | "shtrih-m" | "massa-k" | "generic-ascii";

export interface ScalesConfig {
  comPort: string;       // e.g. 'COM3' on Windows
  baudRate: number;      // e.g. 9600
  protocol: ScaleProtocol;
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
}

export class SerialScalesStub implements ElectronicScalesDriver {
  constructor(private readonly config: ScalesConfig) {}

  async connect(): Promise<void> {
    // TODO: open SerialPort({ path: this.config.comPort, baudRate: this.config.baudRate })
    void this.config;
  }

  async disconnect(): Promise<void> {
    // TODO: close SerialPort handle cleanly
  }

  async readWeight(): Promise<WeightReading> {
    throw new Error(`Serial scale polling not yet wired for ${this.config.comPort} (${this.config.protocol})`);
  }

  parseLabelBarcode(barcode: string): ParsedWeightBarcode | null {
    return parseWeightBarcode(barcode);
  }
}
