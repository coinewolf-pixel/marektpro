import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { DELETE as leave, GET as companies } from "../../app/api/accountant/route";
import { POST as code } from "../../app/api/accountant/code/route";
import { GET as exportAll } from "../../app/api/accountant/export/route";
import { POST as login } from "../../app/api/accountant/login/route";
import { POST as open } from "../../app/api/accountant/open/route";
import { POST as password } from "../../app/api/accountant/password/route";
import { GET as summary } from "../../app/api/accountant/summary/route";
import { GET as me } from "../../app/api/auth/me/route";
import { GET as moneyGet, POST as moneyPost } from "../../app/api/money/route";
import { GET as products } from "../../app/api/products/route";
import { GET as reports } from "../../app/api/reports/route";
import { GET as staffAccountants, POST as invite, DELETE as revoke } from "../../app/api/staff/accountants/route";
import { GET as staff } from "../../app/api/staff/route";
import { GET as tax } from "../../app/api/tax/route";
import { resetAccountantsForTests } from "../accountant-store";
import { accountantId, readAccountantId, showAccountantId } from "../accountant-id";
import { warmGuests } from "../accountants";
import { addStaff, registerStore } from "../domain";
import { resetFileStoreForTestsAsync } from "../file-store";
import { addExpense } from "../money";
import { peekLastTestOtp } from "../otp";
import { dayOf } from "../period";
import { readDb } from "../persistence";
import { signSession } from "../session";
import { rememberGuests } from "../staff-access";
import { adminDeleteStore } from "../store-delete";
import { emptyDatabase } from "../types";

let seq = 0;
async function shop() {
  const n = ++seq;
  const reg = await registerStore({ storeName: `Acc ${n}`, ownerName: "Արամ", phone: `0806${String(n).padStart(5, "0")}`, email: `own${n}@shop.am`, password: "secret1", taxRegime: "vat", defaultDep: 1, consent: true, tin: `7900${String(n).padStart(4, "0")}` } as never);
  const owner = (await readDb({ store: reg.storeId })).users[0]!.id;
  const token = (role: string, userId = owner) => signSession({ userId, organizationId: reg.organizationId, storeId: reg.storeId, role: role as never, name: role, branchId: null, terminalId: null, exp: Date.now() + 60_000 });
  const call = async (route: (r: Request) => Promise<Response>, method: string, body?: object, query = "", bearer = token("owner")) => {
    const res = await route(new Request(`http://x/api${query}`, { method, headers: { "content-type": "application/json", authorization: `Bearer ${bearer}` }, ...(body ? { body: JSON.stringify(body) } : {}) }));
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  return { ...reg, name: `Acc ${n}`, n, token, call };
}

/** Браузер бухгалтера: помнит cookie, как настоящий. */
function browser() {
  const jar = new Map<string, string>();
  const go = async (route: (r: Request) => Promise<Response>, method = "GET", body?: object, query = "") => {
    const res = await route(new Request(`http://x/api${query}`, { method, headers: { "content-type": "application/json", cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") }, ...(body ? { body: JSON.stringify(body) } : {}) }));
    for (const line of res.headers.getSetCookie()) {
      const [, key, value] = /^([^=]+)=([^;]*)/.exec(line)!;
      if (value) jar.set(key!, value);
      else jar.delete(key!);
      expect(line).toContain("HttpOnly");
      expect(line).toContain("SameSite=Lax");
    }
    return { status: res.status, headers: res.headers, data: res.headers.get("content-type")?.includes("json") ? await res.json() : null };
  };
  const enter = async (email: string, pass = "long-secret") => {
    expect((await go(code, "POST", { email })).status).toBe(200);
    const sent = peekLastTestOtp()!;
    expect(sent).toMatchObject({ email, purpose: "accountant" });
    return go(password, "POST", { email, code: sent.code, name: "Աննա", password: pass });
  };
  return { jar, go, enter };
}
const today = dayOf(Date.now());
const period = `from=${today}&to=${today}`;

describe("an accountant with several shops", () => {
  beforeEach(async () => {
    process.chdir(path.join(__dirname, "../../../../.."));
    await resetFileStoreForTestsAsync(emptyDatabase());
    resetAccountantsForTests();
  });

  it("works in every shop that opened access, and never mixes them", async () => {
    const [a, b, c] = [await shop(), await shop(), await shop()];
    const email = `anna${seq}@acc.am`;
    expect((await a.call(invite, "POST", { email: ` ${email.toUpperCase()} ` })).status).toBe(200);
    expect((await a.call(staffAccountants, "GET")).data.accountants).toEqual([{ email, name: "", shortId: null, waiting: true }]);
    const anna = browser();
    expect((await anna.enter(email)).status).toBe(200);
    // второй магазин открыл доступ уже после входа
    await b.call(invite, "POST", { email });
    expect((await a.call(staffAccountants, "GET")).data.accountants).toEqual([{ email, name: "Աննա", shortId: expect.stringMatching(/^[1-9]\d{5}$/), waiting: false }]);
    expect((await anna.go(companies)).data.companies.map((row: any) => [row.name, row.tin])).toEqual([[a.name, `7900${String(a.n).padStart(4, "0")}`], [b.name, `7900${String(b.n).padStart(4, "0")}`]]);

    await addExpense(a.storeId, { kind: "rent", method: "bank", amountAmd: 111_000, day: today } as never, "x");
    await addExpense(b.storeId, { kind: "rent", method: "bank", amountAmd: 222_000, day: today } as never, "x");
    for (const [store, sum] of [[a, 111_000], [b, 222_000]] as const) {
      expect((await anna.go(open, "POST", { storeId: store.storeId })).status).toBe(200);
      expect((await anna.go(me)).data).toMatchObject({ user: { name: "Աննա", role: "accountant", storeId: store.storeId }, billing: null });
      expect((await anna.go(moneyGet, "GET", undefined, `/money?${period}`)).data.report.expensesAmd).toBe(sum);
      expect((await anna.go(summary, "GET", undefined, `/s?storeId=${store.storeId}&${period}`)).data).toMatchObject({ expensesAmd: sum, profitAmd: -sum, tax: "off" });
    }
    // запись попадает в открытый магазин, автор виден владельцу
    expect((await anna.go(moneyPost, "POST", { action: "add", kind: "bank", method: "bank", amountAmd: 500, day: today })).status).toBe(200);
    const row = (await readDb({ store: b.storeId, money: true })).expenses.find((e) => e.amountAmd === 500);
    expect(row).toMatchObject({ storeId: b.storeId, author: "Աննա" });

    // третий магазин доступа не открывал
    expect((await anna.go(open, "POST", { storeId: c.storeId })).status).toBe(404);
    expect((await anna.go(summary, "GET", undefined, `/s?storeId=${c.storeId}&${period}`)).status).toBe(404);
    const file = await anna.go(exportAll, "GET", undefined, `/e?${period}`);
    expect(file.headers.get("content-type")).toContain("spreadsheetml");
  });

  it("gives the accountant a short ID, and a shop opens access by it", async () => {
    const [a, b] = [await shop(), await shop()];
    const email = `id${seq}@acc.am`;
    const anna = browser();
    // бухгалтер регистрируется сам, магазинов у него ещё нет
    expect((await anna.enter(email)).status).toBe(200);
    const first = (await anna.go(companies)).data;
    const { shortId } = first.accountant;
    expect(first.companies).toEqual([]);
    expect(readAccountantId(shortId)).toBe(shortId);
    expect((await anna.go(companies)).data.accountant.shortId).toBe(shortId);

    const find = (store: typeof a, id: string, bearer = store.token("owner")) => store.call(staffAccountants, "GET", undefined, `/s?id=${encodeURIComponent(id)}`, bearer);
    expect(await find(a, showAccountantId(shortId))).toEqual({ status: 200, data: { name: "Աննա", email: `id***@acc.am`, already: false } });
    // посмотреть ID это ещё не доступ
    expect((await anna.go(companies)).data.companies).toEqual([]);
    expect((await a.call(invite, "POST", { id: shortId })).status).toBe(200);
    expect((await anna.go(companies)).data.companies.map((row: any) => row.name)).toEqual([a.name]);
    expect((await find(a, shortId)).data.already).toBe(true);
    expect((await find(b, shortId)).data.already).toBe(false);
    expect((await anna.go(open, "POST", { storeId: b.storeId })).status).toBe(404);

    // опечатка, незнакомый ID и чужая роль
    const typo = `${shortId.slice(0, 5)}${(Number(shortId[5]) + 1) % 10}`;
    expect(await find(a, typo)).toMatchObject({ status: 400, data: { error: "accountant_id_wrong" } });
    const other = accountantId(shortId.startsWith("10000") ? 10001 : 10000);
    expect(await find(a, other)).toMatchObject({ status: 404, data: { error: "accountant_id_unknown" } });
    expect((await a.call(invite, "POST", { id: other })).status).toBe(404);
    for (const role of ["manager", "cashier"]) {
      const person = await addStaff(a.organizationId, a.storeId, { name: role, email: `${role}${seq}@acc.am`, password: "secret1", role } as never);
      expect((await find(a, shortId, a.token(role, person.id))).status).toBe(403);
      expect((await a.call(invite, "POST", { id: shortId }, "", a.token(role, person.id))).status).toBe(403);
    }
    // новый пароль ID не меняет
    await anna.enter(email, "another-secret");
    expect((await anna.go(companies)).data.accountant.shortId).toBe(shortId);
  });

  it("does not let anyone walk through IDs", async () => {
    const a = await shop();
    let last = 0;
    for (let i = 0; i < 31; i += 1) last = (await a.call(staffAccountants, "GET", undefined, `/s?id=${accountantId(20_000 + i)}`)).status;
    expect(last).toBe(429);
  });

  it("catches a wrong digit and two swapped ones", () => {
    const id = accountantId(48_291);
    for (let i = 0; i < 6; i += 1) {
      for (let d = 0; d < 10; d += 1) if (String(d) !== id[i]) expect(readAccountantId(id.slice(0, i) + d + id.slice(i + 1))).toBeNull();
      if (i < 5 && id[i] !== id[i + 1]) expect(readAccountantId(id.slice(0, i) + id[i + 1] + id[i] + id.slice(i + 2))).toBeNull();
    }
    expect(readAccountantId(` ID ${showAccountantId(id)} `)).toBe(id);
    expect(["", "12345", "0123456", "anna"].map(readAccountantId)).toEqual([null, null, null, null]);
  });

  it("can do the accountant's work only", async () => {
    const a = await shop();
    const email = `role${seq}@acc.am`;
    await a.call(invite, "POST", { email });
    const anna = browser();
    await anna.enter(email);
    await anna.go(open, "POST", { storeId: a.storeId });
    expect((await anna.go(reports, "GET", undefined, `/r?${period}`)).status).toBe(200);
    expect((await anna.go(tax)).status).toBe(200);
    expect((await anna.go(staff)).status).toBe(403);
    expect((await anna.go(staffAccountants)).status).toBe(403);
    expect((await anna.go(invite, "POST", { email: "friend@acc.am" })).status).toBe(403);
    expect((await anna.go(products)).status).toBe(403);
  });

  it("loses a shop at once when its owner closes access, and keeps the others", async () => {
    const [a, b] = [await shop(), await shop()];
    const email = `gone${seq}@acc.am`;
    await a.call(invite, "POST", { email });
    await b.call(invite, "POST", { email });
    const anna = browser();
    await anna.enter(email);
    await anna.go(open, "POST", { storeId: a.storeId });
    // чужой владелец закрыть доступ в этот магазин не может
    await b.call(revoke, "DELETE", undefined, `/s?email=${encodeURIComponent(email)}`);
    expect((await anna.go(reports, "GET", undefined, `/r?${period}`)).status).toBe(200);
    await a.call(revoke, "DELETE", undefined, `/s?email=${encodeURIComponent(email)}`);
    expect((await anna.go(reports, "GET", undefined, `/r?${period}`)).status).toBe(401);
    expect((await anna.go(open, "POST", { storeId: a.storeId })).status).toBe(404);
    expect((await anna.go(companies)).data.companies).toEqual([]);
    // сам бухгалтер тоже может отказаться
    await b.call(invite, "POST", { email });
    await anna.go(leave, "DELETE", undefined, `/a?storeId=${b.storeId}`);
    expect((await b.call(staffAccountants, "GET")).data.accountants).toEqual([]);
  });

  it("keeps the login in the accountant's hands: no owner can take it over", async () => {
    const [a, b] = [await shop(), await shop()];
    const email = `safe${seq}@acc.am`;
    // владелец завёл сотрудника-бухгалтера с этой почтой и знает его пароль
    await addStaff(a.organizationId, a.storeId, { name: "Աննա", email, password: "known-to-owner", role: "accountant" } as never);
    await b.call(invite, "POST", { email });
    const thief = browser();
    expect((await thief.go(login, "POST", { email, password: "known-to-owner" })).status).toBe(401);
    expect((await thief.go(password, "POST", { email, code: "000000", password: "long-secret" })).status).toBe(401);
    expect((await thief.go(companies)).status).toBe(401);
    // обычная сессия магазина списка не открывает, и поддельная подпись тоже
    thief.jar.set("mp_accountant", a.token("accountant"));
    expect((await thief.go(companies)).status).toBe(401);
    thief.jar.set("mp_accountant", `${Buffer.from(JSON.stringify({ accountantId: "x", exp: Date.now() + 1e9 })).toString("base64url")}.AAAA`);
    expect((await thief.go(companies)).status).toBe(401);
    // сессия «гостя» без доступа ничего не открывает
    const forged = signSession({ userId: "nobody", organizationId: b.organizationId, storeId: b.storeId, role: "accountant", name: "x", guest: true, exp: Date.now() + 60_000 });
    expect((await b.call(reports, "GET", undefined, `/r?${period}`, forged)).status).toBe(401);
  });

  it("closes every earlier login when the password changes", async () => {
    const a = await shop();
    const email = `pass${seq}@acc.am`;
    await a.call(invite, "POST", { email });
    const [old, fresh] = [browser(), browser()];
    await old.enter(email);
    expect((await old.go(companies)).status).toBe(200);
    expect((await fresh.enter(email, "another-secret")).status).toBe(200);
    expect((await old.go(companies)).status).toBe(401);
    expect((await old.go(login, "POST", { email, password: "long-secret" })).status).toBe(401);
    expect((await old.go(login, "POST", { email, password: "another-secret" })).status).toBe(200);
    // имя, введённое в первый раз, не теряется
    expect((await old.go(companies)).data.accountant.name).toBe("Աննա");
    expect((await old.go(password, "POST", { email, code: "123456", password: "short" })).data.error).toBe("weak_password");
  });

  it("knows its guests after a restart and forgets a deleted shop", async () => {
    const a = await shop();
    const email = `warm${seq}@acc.am`;
    await a.call(invite, "POST", { email });
    const anna = browser();
    await anna.enter(email);
    await anna.go(open, "POST", { storeId: a.storeId });
    rememberGuests(a.storeId, []);
    expect((await anna.go(reports, "GET", undefined, `/r?${period}`)).status).toBe(401);
    await warmGuests();
    expect((await anna.go(reports, "GET", undefined, `/r?${period}`)).status).toBe(200);
    await adminDeleteStore(a.storeId, a.name);
    expect((await anna.go(reports, "GET", undefined, `/r?${period}`)).status).toBe(401);
    expect((await anna.go(companies)).data.companies).toEqual([]);
  });

  it("lets only the owner invite, and not without end", async () => {
    const a = await shop();
    const manager = await addStaff(a.organizationId, a.storeId, { name: "m", email: `m${seq}@acc.am`, password: "secret1", role: "manager" } as never);
    expect((await a.call(invite, "POST", { email: "x@acc.am" }, "", a.token("manager", manager.id))).status).toBe(403);
    expect((await a.call(staffAccountants, "GET", undefined, "", a.token("manager", manager.id))).status).toBe(403);
    expect((await a.call(invite, "POST", { email: "not a mail" })).status).toBe(400);
    const codes = [];
    for (let i = 0; i < 12; i++) codes.push((await a.call(invite, "POST", { email: `n${i}@acc.am` })).status);
    expect(codes.slice(0, 9)).toEqual(Array(9).fill(200));
    expect(codes.at(-1)).toBe(429);
  });
});
