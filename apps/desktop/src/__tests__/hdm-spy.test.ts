import net from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { encrypt3Des, derivePasswordKey } from "../devices/hdm-client.js";
import { HdmSpy } from "../devices/hdm-spy.js";

const MAGIC = Buffer.from([0xd5, 0x80, 0xd4, 0xb4, 0xd5, 0x84]);

function request(op: number, key: Buffer, json: unknown): Buffer {
  const body = encrypt3Des(Buffer.from(JSON.stringify(json)), key);
  const h = Buffer.alloc(12);
  MAGIC.copy(h, 0);
  h.writeUInt8(0, 6);
  h.writeUInt8(5, 7);
  h.writeUInt8(op, 8);
  h.writeUInt16BE(body.length, 10);
  return Buffer.concat([h, body]);
}

function response(code: number, key: Buffer, json: unknown): Buffer {
  const body = encrypt3Des(Buffer.from(JSON.stringify(json)), key);
  const h = Buffer.alloc(11);
  h.writeUInt16BE(code, 5);
  h.writeUInt16BE(body.length, 7);
  return Buffer.concat([h, body]);
}

const listen = (server: net.Server) =>
  new Promise<number>((res) => server.listen(0, "127.0.0.1", () => res((server.address() as net.AddressInfo).port)));

describe("HdmSpy", () => {
  const closers: Array<() => void> = [];
  afterEach(() => closers.splice(0).forEach((c) => c()));

  it("records decrypted requests and hides secrets", async () => {
    const pass = "pw-test";
    const passKey = derivePasswordKey(pass);
    const session = Buffer.alloc(24, 7);
    let step = 0;
    const hdm = net.createServer((s) => {
      s.on("data", () => {
        step += 1;
        s.write(step === 1 ? response(200, passKey, { key: session.toString("base64") }) : response(188, session, {}));
      });
    });
    const hdmPort = await listen(hdm);
    closers.push(() => hdm.close());
    const spy = new HdmSpy();
    const probe = net.createServer();
    const free = await listen(probe);
    probe.close();
    await spy.start(free, "127.0.0.1", hdmPort, pass);
    closers.push(() => spy.stop());

    const c = net.connect(free, "127.0.0.1");
    closers.push(() => c.destroy());
    await new Promise((r) => c.once("connect", r));
    c.write(request(2, passKey, { password: "secret", cashier: 3, pin: "1234" }));
    await new Promise((r) => setTimeout(r, 200));
    c.write(request(4, session, { seq: 1, paidAmount: 100, items: [] }));
    await new Promise((r) => setTimeout(r, 200));

    const text = JSON.stringify(spy.list());
    expect(text).not.toContain("secret");
    expect(text).not.toContain("1234");
    expect(text).toContain("paidAmount");
    expect(spy.list().some((e) => e.dir === "response" && e.op === 4 && e.code === 188)).toBe(true);
  });
});
