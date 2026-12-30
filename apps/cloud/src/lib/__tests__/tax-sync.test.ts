import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as inboxGet, POST as inboxPost } from "../../app/api/tax/invoices/route";
import { GET, POST } from "../../app/api/tax/route";
import { addStaff, registerStore, upsertProduct } from "../domain";
import { receiveEInvoice } from "../einvoices";
import { resetFileStoreForTestsAsync } from "../file-store";
import { readDb } from "../persistence";
import { signSession } from "../session";
import { adminDeleteStore } from "../store-delete";
import { runTaxCycle, syncTax, taxInbox, taxState } from "../tax-sync";
import { resetTaxStoreForTests, taxAccount, taxStatuses } from "../tax-store";
import { emptyDatabase } from "../types";

const LOGIN = "https://ews.taxservice.am/taxsystem-fe-ws/taxpayer/loginService";
const SITE = "https://e-invoicing.taxservice.am";
const PASSWORD = `Гор&"<ա>'1`;
const fixture = (name: string) => readFileSync(path.join(__dirname, "fixtures", name), "utf8");
const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

interface Doc { id: string; status: string; issuedAt: string; accDoc?: boolean; correctionState?: string; xml?: string; serialNo?: string }
interface Call { url: string; init: RequestInit; body: string }

/** Налоговая для проверки: отвечает так, как описано в её WSDL и yaml. */
function taxOffice(docs: Doc[]) {
  const office = {
    docs, calls: [] as Call[], password: PASSWORD, login: "ok" as "ok" | "down" | "html" | "fault", viaUrl: "" as string, broken: new Set<string>(), emptyIsNull: true, token: "head.body.sign",
    logins: () => office.calls.filter((c) => c.url === LOGIN).length,
    exports: () => office.calls.filter((c) => c.url.endsWith("/dispatcher/xml-export")).length,
  };
  const json = (data: unknown) => new Response(JSON.stringify(data), { headers: { "content-type": "application/json;charset=UTF-8" } });
  const soap = (inner: string, status = 200) => new Response(`<S:Envelope xmlns:S="http://schemas.xmlsoap.org/soap/envelope/"><S:Body>${inner}</S:Body></S:Envelope>`, { status, headers: { "content-type": "text/xml" } });
  vi.stubGlobal("fetch", vi.fn(async (input: string, init: RequestInit = {}) => {
    const url = String(input);
    const body = String(init.body ?? "");
    office.calls.push({ url, init, body });
    if (url === LOGIN) {
      if (office.login === "down") throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
      if (office.login === "html") return new Response("<html><body>502<br></body></html>", { status: 502 });
      if (office.login === "fault") return soap(`<S:Fault><faultcode>S:Server</faultcode><faultstring>Internal error</faultstring></S:Fault>`, 500);
      const sent = /Password="([^"]*)"/.exec(body)![1]!.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
      return sent === office.password
        ? soap(`<ns2:LoginWebResponse xmlns:ns2="http://www.taxservice.am/tp3/invoice/definitions"><ns2:Status Code="0" Message="OK"/><ns2:AuthToken>${office.token}</ns2:AuthToken></ns2:LoginWebResponse>`)
        : soap(`<ns2:LoginWebResponse xmlns:ns2="http://www.taxservice.am/tp3/invoice/definitions"><ns2:Status Code="7" Message="Սխալ մուտքանուն կամ գաղտնաբառ"/></ns2:LoginWebResponse>`);
    }
    if (new Headers(init.headers).get("cookie") !== `jwt-auth-token=${office.token}`) return json({ ok: false, failure: { code: "fault/client/unauthorizedAccess", message: "JWT token is not provided" } });
    const { payload } = body ? JSON.parse(body) : { payload: {} };
    if (url === `${SITE}/api/invoice/invoice-list`) {
      const statuses = /#status in \[([^\]]*)\]/.exec(payload.condition)![1]!;
      const acc = payload.condition.includes("ACC_DOC_GOODS");
      const rows = office.docs.filter((d) => Boolean(d.accDoc) === acc && statuses.includes(`'${d.status}'`)).sort((a, b) => b.issuedAt.localeCompare(a.issuedAt)).slice(payload.pageOffset - 1, payload.pageOffset - 1 + payload.pageLimit);
      return json({ ok: true, payload: rows.length || !office.emptyIsNull ? rows.map(({ xml: _xml, ...row }) => ({ supplierTin: "01234567", supplierName: "«ԿԱԹ» ՍՊԸ", total: 26000, serialNo: "Ա0", deliveredAt: row.issuedAt, ...row })) : null });
    }
    if (url === `${SITE}/api/dispatcher/xml-export`) {
      const [id] = payload.ids;
      if (office.broken.has(id)) return json({ ok: false, failure: { code: "fault/server", message: "Սխալ" } });
      if (office.viaUrl) return json({ ok: true, payload: { url: office.viaUrl.replace("{id}", id) } });
      return new Response(office.docs.find((d) => d.id === id)!.xml, { headers: { "content-type": "application/xml" } });
    }
    const file = office.docs.find((d) => url === `${SITE}/files/${d.id}.xml`);
    return file ? new Response(file.xml, { headers: { "content-type": "application/xml" } }) : new Response("", { status: 404 });
  }));
  return office;
}

let seq = 0;
async function shop() {
  const n = ++seq;
  const tin = `7800${String(n).padStart(4, "0")}`;
  const reg = await registerStore({
    storeName: `Tax ${n}`, ownerName: "Արամ", phone: `0786${String(n).padStart(5, "0")}`, email: `tax${n}@shop.am`, password: "secret1", taxRegime: "vat", defaultDep: 1, consent: true, tin,
  } as never);
  const { storeId } = reg;
  const owner = (await readDb({ store: storeId })).users[0]!.id;
  const ids = new Map<string, string>([["owner", owner]]);
  const auth = async (role: string) => {
    if (!ids.has(role)) ids.set(role, (await addStaff(reg.organizationId, storeId, { name: role, email: `${role}${n}@tax.am`, password: "secret1", role: role as never })).id);
    const token = signSession({ userId: ids.get(role)!, organizationId: reg.organizationId, storeId, role: role as never, name: role, branchId: null, terminalId: null, exp: Date.now() + 60_000 });
    return { authorization: `Bearer ${token}` };
  };
  const call = async (body?: object, role = "owner") => {
    const headers = { "content-type": "application/json", ...(await auth(role)) };
    const res = await (body ? POST(new Request("http://x/api/tax", { method: "POST", headers, body: JSON.stringify(body) })) : GET(new Request("http://x/api/tax", { headers })));
    return { status: res.status, text: await res.clone().text(), data: await res.json() };
  };
  const connect = async () => {
    const answer = await call({ action: "connect", tin, login: "aram", password: PASSWORD });
    await vi.waitFor(async () => expect((await taxState(storeId)).running).toBe(false), { timeout: 10_000 });
    return answer;
  };
  // дата поставки сегодняшняя, чтобы проверка не устарела вместе с образцом
  const day = new Date(Date.now() + 4 * 3_600_000).toISOString().slice(0, 10);
  const [head, ...rest] = fixture("einvoice-tax.xml").replaceAll("@BUYER@", tin).split("<SignedData>");
  const tax = `${head}<SignedData>${rest[0]}</ExportedData>`.replace(/<SupplyDate>[^<]*</, `<SupplyDate>${day}<`);
  const acc = fixture("einvoice-accdoc.xml").replaceAll("@BUYER@", tin).replace(/<DeliveryDate>[^<]*</, `<DeliveryDate>${day}<`);
  return { ...reg, tin, call, connect, auth, tax, acc, day };
}

describe("supplier invoices loaded from the tax service", () => {
  beforeEach(async () => {
    process.chdir(path.join(__dirname, "../../../../.."));
    await resetFileStoreForTestsAsync(emptyDatabase());
    resetTaxStoreForTests();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("loads tax invoices and accounting documents once and keeps the password sealed", async () => {
    const s = await shop();
    const office = taxOffice([{ id: uuid(1), status: "ISSUED", issuedAt: ago(1), xml: s.tax }, { id: uuid(2), status: "APPROVED", issuedAt: ago(2), accDoc: true, xml: s.acc }]);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const answer = await s.connect();
    expect(answer.status).toBe(200);
    expect(answer.data).toMatchObject({ connected: true, tin: s.tin, login: "aram", blocked: false });

    const inbox = await taxInbox(s.storeId);
    expect(inbox.map((i) => [i.number, i.problem, i.lines.length])).toEqual(expect.arrayContaining([["Ա0000000101", null, 3], ["Բ000000201", null, 1]]));
    expect(await taxState(s.storeId)).toMatchObject({ error: "", running: false, syncedAt: expect.any(String) });

    const account = await taxAccount(s.storeId);
    expect(account!.password).not.toContain(PASSWORD);
    for (const said of [answer.text, (await s.call()).text, JSON.stringify(errors.mock.calls)]) {
      expect(said).not.toContain(PASSWORD);
      expect(said).not.toContain(account!.password);
      expect(said).not.toContain("password");
    }
    // второй проход ничего заново не скачивает
    const before = office.exports();
    expect(await syncTax(s.storeId)).toEqual({ loaded: 0 });
    expect(office.exports()).toBe(before);
    expect(await taxInbox(s.storeId)).toHaveLength(2);
    errors.mockRestore();
  });

  it("sends the password only over https to the login service and never follows a redirect", async () => {
    const s = await shop();
    const office = taxOffice([{ id: uuid(1), status: "ISSUED", issuedAt: ago(1), xml: s.tax }]);
    await s.connect();
    expect(office.calls.length).toBeGreaterThan(4);
    for (const call of office.calls) {
      expect(call.url).toMatch(/^https:\/\/(ews|e-invoicing)\.taxservice\.am\//);
      expect(call.init.redirect).toBe("error");
      if (call.url !== LOGIN) expect(`${call.body}${JSON.stringify(call.init.headers)}`).not.toContain("Password");
    }
    // только чтение: ни подписи, ни отмены, ни создания
    expect(new Set(office.calls.map((c) => new URL(c.url).pathname))).toEqual(new Set(["/taxsystem-fe-ws/taxpayer/loginService", "/api/invoice/invoice-list", "/api/dispatcher/xml-export"]));
  });

  it("does not save a login the tax service rejects, and tells its words", async () => {
    const s = await shop();
    const office = taxOffice([]);
    office.password = "other";
    const answer = await s.connect();
    expect(answer.status).toBe(400);
    expect(answer.data.messageRu).toBe("Налоговая не приняла логин или пароль: Սխալ մուտքանուն կամ գաղտնաբառ");
    expect(answer.text).not.toContain(PASSWORD);
    expect(await taxAccount(s.storeId)).toBeNull();
    office.login = "html";
    expect((await s.connect()).data.messageRu).toBe("Налоговая не отвечает: HTTP 502");
    office.login = "down";
    expect((await s.connect()).data.messageRu).toContain("Откройте программу MarketPro");
    expect((await s.call({ action: "connect", tin: "123", login: "a", password: "b" })).status).toBe(400);
    expect((await s.call({ action: "connect", tin: s.tin, login: "", password: "b" })).status).toBe(400);
  });

  it("limits login attempts from one shop", async () => {
    const s = await shop();
    const office = taxOffice([]);
    office.password = "other";
    const codes = [];
    for (let i = 0; i < 7; i++) codes.push((await s.call({ action: "connect", tin: s.tin, login: "aram", password: `p${i}` })).status);
    expect(codes).toEqual([400, 400, 400, 400, 400, 429, 429]);
    expect(office.logins()).toBe(5);
  });

  it("stops by itself when the password was changed, until the owner enters a new one", async () => {
    const s = await shop();
    const office = taxOffice([{ id: uuid(1), status: "ISSUED", issuedAt: ago(1), xml: s.tax }]);
    await s.connect();
    office.password = "changed";
    await syncTax(s.storeId);
    expect(await taxState(s.storeId)).toMatchObject({ connected: true, blocked: true, error: expect.stringMatching(/^rejected:/) });
    const tries = office.logins();
    await syncTax(s.storeId);
    await runTaxCycle(Date.parse("2027-01-05T10:00:00Z"));
    expect(office.logins()).toBe(tries);
    // уже загруженные счета никуда не делись
    expect(await taxInbox(s.storeId)).toHaveLength(1);
    office.password = PASSWORD;
    await s.connect();
    expect(await taxState(s.storeId)).toMatchObject({ blocked: false, error: "" });
  });

  it("keeps the login when the tax service is just down", async () => {
    const s = await shop();
    const office = taxOffice([]);
    await s.connect();
    office.login = "down";
    await syncTax(s.storeId);
    expect(await taxState(s.storeId)).toMatchObject({ blocked: false, error: "till:" });
    office.login = "ok";
    await syncTax(s.storeId);
    expect((await taxState(s.storeId)).error).toBe("");
  });

  it("does not log in again while the pass is valid, and logs in once more when it was withdrawn", async () => {
    const s = await shop();
    const office = taxOffice([]);
    const pass = (n: number, minutes: number) => `h${n}.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + minutes * 60 })).toString("base64url")}.s`;
    office.token = pass(1, 120);
    await s.connect();
    expect(office.logins()).toBe(1);
    // касса выключена, а счета всё равно обновляются
    office.login = "down";
    await syncTax(s.storeId);
    expect(await taxState(s.storeId)).toMatchObject({ error: "" });
    expect(office.logins()).toBe(1);
    office.login = "ok";
    office.token = pass(2, 120);
    await syncTax(s.storeId);
    expect(await taxState(s.storeId)).toMatchObject({ error: "", blocked: false });
    expect(office.logins()).toBe(2);
    // просроченный пропуск не используем
    office.token = pass(3, 0);
    await s.connect();
    const n = office.logins();
    await syncTax(s.storeId);
    expect(office.logins()).toBe(n + 1);
  });

  it("forgives one unclear refusal at login, but does not knock again and again", async () => {
    const s = await shop();
    const office = taxOffice([]);
    await s.connect();
    office.login = "fault";
    await syncTax(s.storeId);
    expect(await taxState(s.storeId)).toMatchObject({ blocked: false, error: "refused:Internal error" });
    await syncTax(s.storeId);
    expect((await taxState(s.storeId)).blocked).toBe(true);
    const tries = office.logins();
    await syncTax(s.storeId);
    expect(office.logins()).toBe(tries);
  });

  it("shows a cancellation of an invoice that is already in the shop", async () => {
    const s = await shop();
    const doc: Doc = { id: uuid(1), status: "ISSUED", issuedAt: ago(1), xml: s.tax };
    taxOffice([doc, { id: uuid(9), status: "CANCELLED", issuedAt: ago(1), xml: s.tax }]);
    const milk = await upsertProduct(s.storeId, { sku: "MILK", nameHy: "Կաթ", nameRu: "Молоко", adgCode: "0401", unit: "հատ", salePriceAmd: 900, costPriceAmd: null, stockQty: 0 } as never);
    await s.connect();
    // отменённый до нас счёт не загружаем
    expect([...(await taxStatuses(s.storeId)).keys()]).toEqual([uuid(1)]);
    const [invoice] = await taxInbox(s.storeId);
    await receiveEInvoice(s.storeId, {
      batchId: "tax-1", supplierTin: invoice!.supplierTin, supplierName: invoice!.supplierName, number: invoice!.number, date: invoice!.date,
      lines: invoice!.lines.map((line, i) => ({ ...line, productId: i === 0 ? milk.id : null, factor: 12 })),
    });
    expect((await taxInbox(s.storeId))[0]).toMatchObject({ problem: "received", receivedAt: expect.any(String) });
    doc.status = "WAITING_INVALIDATION_ACCEPTANCE";
    await syncTax(s.storeId);
    expect((await taxInbox(s.storeId))[0]).toMatchObject({ problem: "canceled", receivedAt: expect.any(String) });
    // поставщик передумал отменять
    doc.status = "APPROVED";
    await syncTax(s.storeId);
    expect((await taxInbox(s.storeId))[0]!.problem).toBe("received");
  });

  it("marks a correction by the list and shows an unreadable invoice instead of hiding it", async () => {
    const s = await shop();
    const odd: Doc = { id: uuid(2), status: "ISSUED", issuedAt: ago(1), serialNo: "Ա0000000777", xml: "<html>oops" };
    taxOffice([{ id: uuid(1), status: "ISSUED", issuedAt: ago(1), correctionState: "CORRECTOR", xml: s.tax }, odd]);
    await s.connect();
    const byNumber = async () => Object.fromEntries((await taxInbox(s.storeId)).map((i) => [i.number, i.problem]));
    expect(await byNumber()).toEqual({ Ա0000000101: "correction", Ա0000000777: "unreadable" });
    // нечитаемый пробуем снова, и новая запись не появляется
    odd.xml = s.tax.replace("0000000101", "0000000777");
    await syncTax(s.storeId);
    expect(await byNumber()).toEqual({ Ա0000000101: "correction", Ա0000000777: null });
  });

  it("goes on when one invoice is refused, and stops when all are", async () => {
    const s = await shop();
    const docs = Array.from({ length: 9 }, (_, i): Doc => ({ id: uuid(i + 1), status: "ISSUED", issuedAt: ago(i + 1), xml: s.tax.replace("0000000101", `000000010${i}`) }));
    const office = taxOffice(docs);
    office.broken.add(uuid(2));
    await s.connect();
    expect(await taxInbox(s.storeId)).toHaveLength(8);
    expect((await taxState(s.storeId)).error).toBe("skipped:1");
    office.broken.clear();
    await syncTax(s.storeId);
    expect((await taxState(s.storeId)).error).toBe("");
    expect(await taxInbox(s.storeId)).toHaveLength(9);

    const other = await shop();
    const down = taxOffice(docs);
    docs.forEach((d) => down.broken.add(d.id));
    await other.connect();
    expect(down.exports()).toBe(5);
    expect(await taxState(other.storeId)).toMatchObject({ blocked: false, error: "refused:Սխալ" });
  });

  it("reads every page and leaves old invoices alone", async () => {
    const s = await shop();
    const docs = Array.from({ length: 130 }, (_, i): Doc => ({ id: uuid(i + 1), status: "ISSUED", issuedAt: new Date(Date.now() - i * 60_000).toISOString(), xml: s.tax.replace("0000000101", String(i).padStart(10, "0")) }));
    docs.push({ id: uuid(500), status: "ISSUED", issuedAt: ago(90), xml: s.tax });
    const office = taxOffice(docs);
    office.emptyIsNull = false;
    await s.connect();
    const known = await taxStatuses(s.storeId);
    expect(known.size).toBe(130);
    expect(known.has(uuid(500))).toBe(false);
  });

  it("takes the file by a link too, but only from the tax site", async () => {
    const s = await shop();
    const office = taxOffice([{ id: uuid(1), status: "ISSUED", issuedAt: ago(1), xml: s.tax }]);
    office.viaUrl = "/files/{id}.xml";
    await s.connect();
    expect(await taxInbox(s.storeId)).toHaveLength(1);

    const other = await shop();
    const bad = taxOffice([{ id: uuid(1), status: "ISSUED", issuedAt: ago(1), xml: s.tax }]);
    bad.viaUrl = "https://evil.example/{id}.xml";
    await other.connect();
    expect(bad.calls.some((c) => c.url.includes("evil"))).toBe(false);
    expect(await taxInbox(other.storeId)).toHaveLength(0);
  });

  it("lets only the owner and the accountant see and change the login, and only stock with cost see the invoices", async () => {
    const s = await shop();
    taxOffice([{ id: uuid(1), status: "ISSUED", issuedAt: ago(1), xml: s.tax }]);
    await s.connect();
    // бухгалтер подключает e-Invoicing сам: логин налоговой обычно у него
    expect((await s.call(undefined, "accountant")).data).toMatchObject({ connected: true });
    for (const role of ["cashier", "warehouse", "manager"]) {
      expect((await s.call(undefined, role)).status).toBe(403);
      expect((await s.call({ action: "disconnect" }, role)).status).toBe(403);
    }
    const inbox = async (role: string) => inboxGet(new Request("http://x/api/tax/invoices", { headers: await s.auth(role) }));
    const seen = await (await inbox("warehouse")).json();
    expect(seen.invoices).toHaveLength(1);
    expect(JSON.stringify(seen)).not.toContain("aram");
    expect(seen).not.toHaveProperty("login");
    for (const role of ["cashier", "manager", "accountant"]) expect((await inbox(role)).status).toBe(403);
    expect((await inboxGet(new Request("http://x/api/tax/invoices"))).status).toBe(401);
    expect((await inboxPost(new Request("http://x/api/tax/invoices", { method: "POST", headers: await s.auth("manager") }))).status).toBe(403);
    const codes = [];
    for (let i = 0; i < 7; i++) codes.push((await inboxPost(new Request("http://x/api/tax/invoices", { method: "POST", headers: await s.auth("warehouse") }))).status);
    expect(codes).toEqual([200, 200, 200, 200, 200, 200, 429]);
    await vi.waitFor(async () => expect((await taxState(s.storeId)).running).toBe(false));
  });

  it("forgets the password when disconnected and everything when the shop is deleted", async () => {
    const s = await shop();
    const office = taxOffice([{ id: uuid(1), status: "ISSUED", issuedAt: ago(1), xml: s.tax }]);
    await s.connect();
    const off = await s.call({ action: "disconnect" });
    expect(off.data).toMatchObject({ connected: false, login: "", tin: "" });
    expect(await taxAccount(s.storeId)).toBeNull();
    const calls = office.calls.length;
    await syncTax(s.storeId);
    expect(office.calls).toHaveLength(calls);
    await s.connect();
    await adminDeleteStore(s.storeId, `Tax ${seq}`);
    expect(await taxAccount(s.storeId)).toBeNull();
    expect((await taxStatuses(s.storeId)).size).toBe(0);
  });

  it("refreshes each shop once in two hours and never at night", async () => {
    const s = await shop();
    const office = taxOffice([]);
    await s.connect();
    const synced = Date.parse((await taxState(s.storeId)).syncedAt!);
    const noon = Date.UTC(2027, 0, 5, 8);
    const night = Date.UTC(2027, 0, 5, 22);
    const n = office.logins();
    expect(await runTaxCycle(night)).toBe(0);
    if (new Date(synced + 4 * 3_600_000).getUTCHours() >= 8 && new Date(synced + 5 * 3_600_000).getUTCHours() < 23) expect(await runTaxCycle(synced + 3_600_000)).toBe(0);
    expect(office.logins()).toBe(n);
    expect(await runTaxCycle(noon)).toBe(1);
    expect(office.logins()).toBe(n + 1);
  });
});
