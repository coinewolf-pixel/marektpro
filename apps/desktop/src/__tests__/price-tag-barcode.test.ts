import net from "node:net";
import { describe, expect, it } from "vitest";
import { EscPosPrinter, buildBarcode, buildImage, buildPage } from "../devices/thermal-printer";

const image = (height: number) => ({ width: 16, height, bits: Buffer.alloc(2 * height, 0xaa).toString("base64") });

describe("slip printer", () => {
  it("prints a scannable barcode", () => {
    const bytes = buildBarcode("0412345678905");
    const start = bytes.indexOf(Buffer.from([0x1d, 0x6b, 67, 13]));
    expect(start).toBeGreaterThanOrEqual(0);
    expect(bytes.subarray(start + 4, start + 17).toString("ascii")).toBe("0412345678905");
    expect(buildBarcode("12345670").includes(Buffer.from([0x1d, 0x6b, 68, 8]))).toBe(true);
    expect(buildBarcode("MP-77").includes(Buffer.from("{BMP-77", "ascii"))).toBe(true);
    expect(buildBarcode("")).toHaveLength(0);
  });

  it("sends the picture in bands and refuses a picture of a wrong size", () => {
    const bytes = buildImage(image(450));
    const heads = [200, 200, 50].map((lines) => Buffer.from([0x1d, 0x76, 0x30, 0, 2, 0, lines, 0]));
    expect(bytes).toHaveLength(3 * 8 + 900);
    let from = 0;
    for (const head of heads) {
      const at = bytes.indexOf(head, from);
      expect(at).toBeGreaterThanOrEqual(from);
      from = at + head.length;
    }
    expect(() => buildImage({ ...image(10), height: 11 })).toThrow("PRINT_IMAGE_SIZE");
    expect(() => buildImage({ width: 8000, height: 1, bits: Buffer.alloc(1000).toString("base64") })).toThrow("PRINT_IMAGE_SIZE");
    // текста принтеру не посылаем: армянских букв в нём нет
    expect(buildPage(image(1), "0412345678905").includes(Buffer.from("ԱՏԳ", "utf8"))).toBe(false);
  });

  it("delivers the page and the drawer pulse over the network, and says when no printer is set", async () => {
    const got: Buffer[] = [];
    const server = net.createServer((socket) => socket.on("data", (data) => got.push(data)));
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const printer = new EscPosPrinter({ host: "127.0.0.1", port: (server.address() as net.AddressInfo).port });
    await printer.printPage(image(8));
    await printer.openCashDrawer();
    await new Promise((done) => setTimeout(done, 50));
    expect(Buffer.concat(got).includes(Buffer.from([0x1b, 0x70, 0x00]))).toBe(true);
    expect(Buffer.concat(got).includes(Buffer.from([0x1d, 0x56, 0x00]))).toBe(true);
    server.close();
    await expect(new EscPosPrinter({ host: " ", port: 9100 }).openCashDrawer()).rejects.toThrow("PRINTER_NOT_SET");
  });
});
