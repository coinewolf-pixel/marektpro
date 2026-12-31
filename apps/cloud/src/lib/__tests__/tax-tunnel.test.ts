import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import https from "node:https";
import net, { type AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { runTaxTunnel } from "../../../../desktop/src/main/tax-tunnel";
import { AccountantTunnel } from "../../../../desktop/src/accountant/tunnel";
import { POST as agentRoute } from "../../app/api/accountant/tunnel/route";
import { POST as next } from "../../app/api/bridge/next/route";
import { POST as tunnelRoute } from "../../app/api/bridge/tunnel/route";
import { saveAccountant } from "../accountant-store";
import { accountantToken, closeAccess, openAccess } from "../accountants";
import { bindTerminal, registerStore } from "../domain";
import { resetFileStoreForTestsAsync } from "../file-store";
import { readDb } from "../persistence";
import { resetBridgeForTests } from "../print-bridge";
import { taxLogin } from "../tax-client";
import { connectTax, taxState } from "../tax-sync";
import { emptyDatabase } from "../types";

/** Весь путь входа: сайт → касса → служба налоговой с настоящим TLS. Подменён только адрес, куда касса соединяется. */
const PASSWORD = `Зимний & "пароль"`;
const dir = mkdtempSync(path.join(os.tmpdir(), "mp-tls-"));
const cert = (name: string) => {
  const [key, crt] = [path.join(dir, `${name}.key`), path.join(dir, `${name}.crt`)];
  execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-keyout", key, "-out", crt, "-days", "2", "-subj", `/CN=${name}`, "-addext", `subjectAltName=DNS:${name}`], { stdio: "ignore" });
  return { key: readFileSync(key), cert: readFileSync(crt) };
};

let seq = 0;
async function shop() {
  const n = ++seq;
  const reg = await registerStore({ storeName: `Tun ${n}`, ownerName: "Արամ", phone: `0796${String(n).padStart(5, "0")}`, email: `tun${n}@shop.am`, password: "secret1", taxRegime: "vat", defaultDep: 1, consent: true } as never);
  const db = await readDb({ store: reg.storeId });
  const deviceId = `dev-tun-${n}`;
  await bindTerminal({ storeId: reg.storeId, deviceId, branchId: db.branches[0]!.id });
  const terminal = (await readDb({ store: reg.storeId })).terminals.find((t) => t.deviceId === deviceId)!;
  return { ...reg, terminalId: terminal.id, deviceId, token: db.stores[0]!.syncToken };
}
type Shop = Awaited<ReturnType<typeof shop>>;

const post = async (route: (r: Request) => Promise<Response>, s: Shop, body: object) => {
  const res = await route(new Request("http://x/api/bridge", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${s.token}` }, body: JSON.stringify({ terminalId: s.terminalId, deviceId: s.deviceId, ...body }) }));
  return { status: res.status, ...(await res.json()) } as Record<string, any>;
};

describe("login to the tax service through the shop's till", () => {
  const good = cert("ews.taxservice.am");
  const foreign = cert("other.example");
  const stop: Array<() => void> = [];
  const wire: string[] = [];

  beforeAll(() => tls.setDefaultCACertificates([...tls.rootCertificates, good.cert.toString(), foreign.cert.toString()]));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  beforeEach(async () => {
    process.chdir(path.join(__dirname, "../../../../.."));
    await resetFileStoreForTestsAsync(emptyDatabase());
    resetBridgeForTests();
    wire.length = 0;
    // напрямую с сайта налоговая не отвечает
    vi.stubGlobal("fetch", vi.fn(async () => { throw Object.assign(new TypeError("fetch failed"), { cause: { code: "UND_ERR_CONNECT_TIMEOUT" } }); }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    stop.splice(0).forEach((end) => end());
  });

  async function office(pair: { key: Buffer; cert: Buffer }, big = 0) {
    const seen: string[] = [];
    const server = https.createServer(pair, (req, res) => {
      const parts: Buffer[] = [];
      req.on("data", (part) => parts.push(part));
      req.on("end", () => {
        seen.push(Buffer.concat(parts).toString());
        const token = `h.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600, pad: "x".repeat(big) })).toString("base64url")}.s`;
        res.end(`<S:Envelope xmlns:S="http://schemas.xmlsoap.org/soap/envelope/"><S:Body><LoginWebResponse xmlns="http://www.taxservice.am/tp3/invoice/definitions"><Status Code="0"/><AuthToken>${token}</AuthToken></LoginWebResponse></S:Body></S:Envelope>`);
      });
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    stop.push(() => server.close());
    return { seen, port: (server.address() as AddressInfo).port };
  }

  /** Касса: держит запрос заданий и по заданию открывает соединение. */
  async function till(s: Shop, port: number, version: object = { tunnel: true }) {
    const asked: unknown[] = [];
    const wait = post(next, s, { version: "0.1.56", ...version }).then(async ({ job }) => {
      if (!job) return;
      expect(job.kind).toBe("tunnel");
      await runTaxTunnel(job.payload.tunnelId, async (body) => {
        wire.push(String(body.data ?? ""));
        const answer = await post(tunnelRoute, s, body);
        wire.push(String(answer.data ?? ""));
        return answer;
      }, (target) => {
        asked.push(target);
        return net.connect(port, "127.0.0.1");
      });
    });
    await vi.waitFor(async () => expect((await taxState(s.storeId)).till).toBe("tunnel" in version));
    return { asked, wait };
  }

  it("logs in end to end, and the till sees neither the password nor the token", async () => {
    const s = await shop();
    const tax = await office(good, 40_000);
    const { asked, wait } = await till(s, tax.port);
    const token = await taxLogin(s.storeId, { tin: "77000001", login: "aram", password: PASSWORD });
    await wait;
    expect(token.length).toBeGreaterThan(50_000);
    expect(tax.seen).toHaveLength(1);
    expect(tax.seen[0]).toContain(`Tin="77000001" Login="aram" Password="Зимний &amp; &quot;пароль&quot;"`);
    expect(asked).toEqual([{ host: "ews.taxservice.am", port: 443 }]);
    const bytes = Buffer.concat(wire.map((part) => Buffer.from(part, "base64")));
    expect(bytes.length).toBeGreaterThan(50_000);
    for (const secret of ["Зимний", "aram", "LoginWebRequest", "AuthToken", token.slice(0, 40)]) expect(bytes.includes(Buffer.from(secret))).toBe(false);
  });

  it("does not send the password to a server with somebody else's certificate", async () => {
    const s = await shop();
    const tax = await office(foreign);
    const { wait } = await till(s, tax.port);
    await expect(taxLogin(s.storeId, { tin: "77000001", login: "aram", password: PASSWORD })).rejects.toMatchObject({ kind: "offline", message: "ERR_TLS_CERT_ALTNAME_INVALID" });
    await wait;
    expect(tax.seen).toHaveLength(0);
  });

  it("does not trust a certificate no authority has signed", async () => {
    tls.setDefaultCACertificates([...tls.rootCertificates]);
    try {
      const s = await shop();
      const tax = await office(good);
      const { wait } = await till(s, tax.port);
      await expect(taxLogin(s.storeId, { tin: "77000001", login: "aram", password: PASSWORD })).rejects.toMatchObject({ kind: "offline", message: "DEPTH_ZERO_SELF_SIGNED_CERT" });
      await wait;
      expect(tax.seen).toHaveLength(0);
    } finally {
      tls.setDefaultCACertificates([...tls.rootCertificates, good.cert.toString(), foreign.cert.toString()]);
    }
  });

  it("says why when the till cannot reach the tax service", async () => {
    const s = await shop();
    const free = await office(good);
    stop.splice(0).forEach((end) => end());
    const { wait } = await till(s, free.port);
    await expect(taxLogin(s.storeId, { tin: "77000001", login: "aram", password: PASSWORD })).rejects.toMatchObject({ kind: "offline", message: "ECONNREFUSED" });
    await wait;
  });

  it("asks to open the till when none is there or its program is old", async () => {
    const s = await shop();
    await expect(connectTax(s.storeId, { tin: "77000001", login: "aram", password: PASSWORD })).rejects.toMatchObject({ messageRu: expect.stringContaining("Откройте программу MarketPro") });
    const old = new AbortController();
    void next(new Request("http://x", { method: "POST", signal: old.signal, headers: { "content-type": "application/json", authorization: `Bearer ${s.token}` }, body: JSON.stringify({ terminalId: s.terminalId, deviceId: s.deviceId, version: "0.1.55" }) }));
    await new Promise((done) => setTimeout(done, 50));
    expect((await taxState(s.storeId)).till).toBe(false);
    await expect(taxLogin(s.storeId, { tin: "77000001", login: "aram", password: PASSWORD })).rejects.toMatchObject({ kind: "till" });
    old.abort();
  });

  it("goes through the accountant's program when the shop's till is off, and only for the accountant's shops", async () => {
    const [mine, foreign_] = [await shop(), await shop()];
    const accountant = await saveAccountant({ email: `tun${seq}@acc.am`, name: "Աննա", passwordHash: "x" });
    await openAccess(mine.storeId, { email: accountant.email });
    const tax = await office(good);
    const cookie = `mp_accountant=${accountantToken(accountant)}`;
    const send = async (path: string, init: RequestInit) => {
      expect(path).toBe("/api/accountant/tunnel");
      return agentRoute(new Request(`http://x${path}`, { ...init, headers: { ...(init.headers as object), cookie } }));
    };
    let relayed: Promise<void> | null = null;
    const agent = new AccountantTunnel(send, (id, post) => (relayed = runTaxTunnel(id, async (body) => {
      const answer = await post(body);
      wire.push(String(body.data ?? ""), String(answer.data ?? ""));
      return answer;
    }, () => net.connect(tax.port, "127.0.0.1"))));
    expect((await taxState(mine.storeId)).till).toBe(false);
    const waiting = agent.step();
    await vi.waitFor(async () => expect((await taxState(mine.storeId)).till).toBe(true));
    expect((await taxState(foreign_.storeId)).till).toBe(false);
    await expect(taxLogin(foreign_.storeId, { tin: "77000001", login: "aram", password: PASSWORD })).rejects.toMatchObject({ kind: "till" });
    // второй вход пришёл, пока программа занята первым: он не теряется
    const logins = [taxLogin(mine.storeId, { tin: "77000001", login: "aram", password: PASSWORD }), taxLogin(mine.storeId, { tin: "77000002", login: "aram", password: PASSWORD })];
    expect(await waiting).toBe(0);
    expect(await agent.step()).toBe(0);
    expect((await Promise.all(logins)).every((token) => token.length > 20)).toBe(true);
    await relayed;
    expect(tax.seen.map((body) => /Tin="(\d+)"/.exec(body)![1]).sort()).toEqual(["77000001", "77000002"]);
    expect(Buffer.concat(wire.map((part) => Buffer.from(part, "base64"))).includes(Buffer.from("Зимний"))).toBe(false);
    // магазин закрыл доступ: через эту программу больше не войти
    await closeAccess(mine.storeId, accountant.email);
    expect((await taxState(mine.storeId)).till).toBe(false);
    // без входа программа просто ждёт
    expect(await new AccountantTunnel(async (path, init) => agentRoute(new Request(`http://x${path}`, init))).step()).toBeGreaterThan(5_000);
  });

  it("gives the bytes only to the till that was asked", async () => {
    const [s, other] = [await shop(), await shop()];
    let id = "";
    const wait = post(next, s, { tunnel: true }).then(({ job }) => { id = job.payload.tunnelId; });
    await vi.waitFor(async () => expect((await taxState(s.storeId)).till).toBe(true));
    const login = taxLogin(s.storeId, { tin: "77000001", login: "aram", password: PASSWORD });
    const failed = expect(login).rejects.toMatchObject({ kind: "offline" });
    await wait;
    expect(await post(tunnelRoute, other, { tunnelId: id, action: "read" })).toEqual({ status: 200, data: "", closed: true });
    expect((await post(tunnelRoute, { ...s, token: "bad" }, { tunnelId: id, action: "read" })).status).toBe(401);
    expect((await post(tunnelRoute, s, { tunnelId: id, action: "read" })).data.length).toBeGreaterThan(100);
    await post(tunnelRoute, s, { tunnelId: id, action: "write", closed: true, error: "ENETDOWN" });
    await failed;
  });
});
