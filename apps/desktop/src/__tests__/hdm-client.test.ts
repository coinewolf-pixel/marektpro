import net from "node:net";
import { describe, expect, it } from "vitest";
import { HDM_OP, buildReturnPayload, buildSalePayload } from "@marketpro/hdm-protocol";
import {
  TcpHdmClient,
  assertConfirmedFiscalResponse,
  buildRequestHeader,
  buildResponseHeader,
  decodeSessionKey,
  decrypt3Des,
  derivePasswordKey,
  encrypt3Des,
  parseRequestHeader,
  parseResponseHeader,
} from "../devices/hdm-client";

const SESSION_KEY = Buffer.alloc(24, 7);
const SESSION_KEY_B64 = SESSION_KEY.toString("base64");

describe("ՀԴՄ 3DES framing", () => {
  it("derives the password key as the first 24 bytes of SHA-256 and roundtrips PKCS7", () => {
    const key = derivePasswordKey("1234ABCD");
    expect(key).toHaveLength(24);
    const plain = Buffer.from(JSON.stringify({ password: "1234ABCD", cashier: 3, pin: "3233" }), "utf8");
    const encrypted = encrypt3Des(plain, key);
    expect(encrypted.length % 8).toBe(0);
    expect(decrypt3Des(encrypted, key).toString("utf8")).toBe(plain.toString("utf8"));
  });

  it("builds a 12-byte request header with magic, op code and big-endian length", () => {
    const header = buildRequestHeader(HDM_OP.SALE_RECEIPT, 32);
    expect(header).toHaveLength(12);
    expect([...header.subarray(0, 6)]).toEqual([0xd5, 0x80, 0xd4, 0xb4, 0xd5, 0x84]);
    expect(parseRequestHeader(header)).toEqual({ op: 4, length: 32 });
    const response = parseResponseHeader(buildResponseHeader(200, 16));
    expect(response.responseCode).toBe(200);
    expect(response.length).toBe(16);
  });
});

describe("Op 6 vs Op 10 and useExtPOS", () => {
  it("prints returns with Op 6 and keeps lookup on Op 10", () => {
    const printed = buildReturnPayload({
      seq: 9,
      crn: "31008940",
      returnTicketId: 205,
      cashAmountForReturn: 600,
      cardAmountForReturn: 400,
    });
    expect(printed.op).toBe(6);
    expect(printed.op).not.toBe(HDM_OP.LOOKUP_RETURN);
    expect(HDM_OP.LOOKUP_RETURN).toBe(10);
  });

  it("never hardcodes useExtPOS from card amount", () => {
    const cmd = buildSalePayload({
      seq: 1,
      paidAmount: 0,
      paidAmountCard: 2790,
      terminalConfig: { useExtPOS: false },
      items: [
        {
          dep: 1,
          qty: 1,
          price: 2790,
          productCode: "1",
          productName: "Կաթ",
          adgCode: "0401",
          unit: "հատ",
        },
      ],
    });
    expect(cmd.payload.useExtPOS).toBe(false);
  });

  it("rejects sale lines without a valid ԱՏԳ ԱԱ code before any TCP socket is opened", async () => {
    const client = new TcpHdmClient({
      host: "127.0.0.1",
      port: 1,
      password: "x",
      cashierId: 3,
      cashierPin: "1",
      terminalConfig: { useExtPOS: false },
      timeoutMs: 200,
    });
    await expect(
      client.printSale({
        paidAmount: 100,
        paidAmountCard: 0,
        items: [{ dep: 1, qty: 1, price: 100, productCode: "1", productName: "X", adgCode: "", unit: "հատ" }],
      })
    ).rejects.toThrow(/ԱՏԳ ԱԱ|ԱԴԳՏ/);
  });

  it("rejects a ՀԴՄ sale response that has no real fiscal number", () => {
    expect(() => assertConfirmedFiscalResponse({ rseq: 0, crn: "", fiscal: "" })).toThrow("HDM_MISSING_FISCAL");
    expect(() => assertConfirmedFiscalResponse({ total: 520 })).toThrow("HDM_MISSING_FISCAL");
  });
});

describe("TCP client against a local mock ՀԴՄ", () => {
  it("logs in with Op 2, prints a sale with Op 4, and looks up with Op 10", async () => {
    const password = "hdm-pass";
    const passwordKey = derivePasswordKey(password);
    const seenOps: number[] = [];

    const server = net.createServer((socket) => {
      const chunks: Buffer[] = [];
      socket.on("data", (chunk) => {
        chunks.push(chunk);
        const buf = Buffer.concat(chunks);
        if (buf.length < 12) return;
        const header = parseRequestHeader(buf.subarray(0, 12));
        if (buf.length < 12 + header.length) return;
        seenOps.push(header.op);
        const key = header.op === HDM_OP.LOGIN || header.op === HDM_OP.LIST ? passwordKey : SESSION_KEY;
        const req = JSON.parse(decrypt3Des(buf.subarray(12, 12 + header.length), key).toString("utf8")) as Record<string, unknown>;
        let payload: Record<string, unknown> = {};
        if (header.op === HDM_OP.LOGIN) payload = { key: SESSION_KEY_B64 };
        if (header.op === HDM_OP.SALE_RECEIPT) {
          expect(req.useExtPOS).toBe(false);
          expect(req.mode).toBe(2);
          payload = { rseq: 77, crn: "31008940", fiscal: "92543463", total: 520 };
        }
        if (header.op === HDM_OP.LOOKUP_RETURN) payload = { crn: req.crn, receiptId: req.receiptId, items: [] };
        if (header.op === HDM_OP.RETURN_RECEIPT) payload = { rseq: 78, crn: "31008940", fiscal: "1", total: 520 };
        if (header.op === HDM_OP.DATE_TIME) payload = { dt: "2026-12-26 15:00:00" };
        const encrypted = encrypt3Des(Buffer.from(JSON.stringify(payload), "utf8"), key);
        socket.write(Buffer.concat([buildResponseHeader(200, encrypted.length), encrypted]));
        chunks.length = 0;
      });
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("no port");

    const client = new TcpHdmClient({
      host: "127.0.0.1",
      port: address.port,
      password,
      cashierId: 3,
      cashierPin: "3233",
      terminalConfig: { useExtPOS: false },
      timeoutMs: 3000,
    });

    await client.login();
    const sale = await client.printSale({
      paidAmount: 520,
      paidAmountCard: 0,
      items: [{ dep: 1, qty: 1, price: 520, productCode: "MILK", productName: "Կաթ", adgCode: "0401", unit: "հատ" }],
    });
    expect(sale.rseq).toBe(77);
    const lookup = await client.lookupReturnableReceipt("31008940", "77");
    expect(lookup.crn).toBe("31008940");
    const ping = await client.ping();
    expect(ping.ok).toBe(true);
    await client.logout();
    expect(seenOps).toContain(HDM_OP.LOGIN);
    expect(seenOps).toContain(HDM_OP.SALE_RECEIPT);
    expect(seenOps).toContain(HDM_OP.LOOKUP_RETURN);
    expect(seenOps).toContain(HDM_OP.DATE_TIME);
    expect(decodeSessionKey(SESSION_KEY_B64)).toHaveLength(24);

    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  });

  it("keeps the whole session on one TCP connection (the session key is bound to the connection)", async () => {
    const password = "hdm-pass";
    const passwordKey = derivePasswordKey(password);
    let connections = 0;
    const server = net.createServer((socket) => {
      connections += 1;
      let loggedIn = false;
      let pending = Buffer.alloc(0);
      socket.on("data", (chunk) => {
        pending = Buffer.concat([pending, chunk]);
        while (pending.length >= 12) {
          const header = parseRequestHeader(pending.subarray(0, 12));
          if (pending.length < 12 + header.length) return;
          const body = pending.subarray(12, 12 + header.length);
          pending = pending.subarray(12 + header.length);
          const passwordOp = header.op === HDM_OP.LOGIN || header.op === HDM_OP.LIST;
          if (!passwordOp && !loggedIn) {
            socket.write(buildResponseHeader(102, 0)); // как реальный аппарат: ключ сессии принадлежит другому соединению
            continue;
          }
          const key = passwordOp ? passwordKey : SESSION_KEY;
          decrypt3Des(body, key);
          let payload: Record<string, unknown> = {};
          if (header.op === HDM_OP.LOGIN) {
            loggedIn = true;
            payload = { key: SESSION_KEY_B64 };
          }
          if (header.op === HDM_OP.LIST) payload = { c: [{ id: 3, name: "Op", deps: [1] }] };
          if (header.op === HDM_OP.DATE_TIME) payload = { dt: "2026-12-27 13:00:00" };
          const encrypted = encrypt3Des(Buffer.from(JSON.stringify(payload), "utf8"), key);
          socket.write(Buffer.concat([buildResponseHeader(200, encrypted.length), encrypted]));
        }
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("no port");
    const client = new TcpHdmClient({
      host: "127.0.0.1",
      port: address.port,
      password,
      cashierId: 3,
      cashierPin: "1234",
      terminalConfig: { useExtPOS: false },
      timeoutMs: 3000,
    });
    const ping = await client.ping();
    expect(ping.ok).toBe(true);
    expect(ping.detail).toContain("2026-12-27");
    expect(ping.detail).toContain("3 Op");
    expect(connections).toBe(1);
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  });
});
