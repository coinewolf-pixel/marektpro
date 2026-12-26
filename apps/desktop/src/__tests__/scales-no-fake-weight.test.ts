import { describe, expect, it } from "vitest";
import { SerialScales } from "../devices/scales";

describe("scales never invent a weight", () => {
  it("returns an unstable zero reading when no scale is connected", async () => {
    const scales = new SerialScales({ comPort: "COM99", baudRate: 9600, protocol: "cas-er", simulation: false });
    await scales.connect();
    const reading = await scales.readWeight();
    expect(reading.weightKg).toBe(0);
    expect(reading.stable).toBe(false);
  });

  it("explicit simulation mode also reports zero instead of a random weight", async () => {
    const scales = new SerialScales({ comPort: "COM3", baudRate: 9600, protocol: "cas-er", simulation: true });
    await scales.connect();
    expect((await scales.readWeight()).weightKg).toBe(0);
  });
});
