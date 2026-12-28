import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import type { Role } from "@marketpro/shared";
import { GET as dashboard } from "../../app/api/dashboard/route";
import { GET as pos } from "../../app/api/pos/route";
import { GET as products, POST as saveProduct } from "../../app/api/products/route";
import { GET as receipts } from "../../app/api/receipts/route";
import { GET as settings } from "../../app/api/settings/route";
import { GET as shifts } from "../../app/api/shifts/route";
import { DELETE as removeStaff, GET as staffList, PATCH as changeStaff, POST as addStaff } from "../../app/api/staff/route";
import { GET as stock } from "../../app/api/stock/route";
import { registerStore } from "../domain";
import { resetFileStoreForTestsAsync } from "../file-store";
import { signSession } from "../session";
import { emptyDatabase } from "../types";

type Handler = (request: Request) => Promise<Response>;
type Person = { id: string; role: Role };

let store: Awaited<ReturnType<typeof registerStore>>;
let owner: Person;

/** Сессия хранит роль на момент входа, как у настоящего пользователя. */
const as = (who: Person, body?: unknown, query = "", method = "POST") =>
  new Request(`http://t/api${query}`, {
    method: body ? method : query.startsWith("?id=") ? "DELETE" : "GET",
    headers: {
      "content-type": "application/json",
      cookie: `mp_session=${signSession({ userId: who.id, organizationId: store.organizationId, storeId: store.storeId, role: who.role, name: "x", exp: Date.now() + 60_000 } as never)}`,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
const hire = async (role: Role, n: number): Promise<Person> => {
  const res = await addStaff(as(owner, { name: role, email: `${role}${n}@shop.am`, password: "secret1", role }));
  expect(res.status).toBe(200);
  return ((await res.json()) as { user: Person }).user;
};
const statuses = async (who: Person) => {
  const sections: Record<string, Handler> = { dashboard, pos, products, stock, receipts, shifts, settings, staff: staffList };
  const open: string[] = [];
  for (const [name, handler] of Object.entries(sections)) {
    const { status } = await handler(as(who));
    if (status === 200) open.push(name);
    else expect([name, status]).toEqual([name, 403]);
  }
  return open;
};

beforeEach(async () => {
  process.chdir(path.join(__dirname, "../../../../.."));
  await resetFileStoreForTestsAsync(emptyDatabase());
  store = await registerStore({
    storeName: "Shop", ownerName: "Owner", phone: "097700001", email: "own@shop.am", password: "secret1",
    taxRegime: "turnover", defaultDep: 1, consent: true, tin: "20000001",
  });
  owner = { id: store.user.id, role: "owner" };
});

describe("who sees what", () => {
  it("gives the cashier the till, the warehouse the stock and the owner everything", async () => {
    // список товаров нужен самой кассе, поэтому он открыт, но без себестоимости и без права менять
    expect(await statuses(await hire("cashier", 1))).toEqual(["pos", "products"]);
    expect(await statuses(await hire("warehouse", 1))).toEqual(["products", "stock"]);
    expect(await statuses(owner)).toEqual(["dashboard", "pos", "products", "stock", "receipts", "shifts", "settings", "staff"]);
    const cashier = await hire("cashier", 2);
    expect((await saveProduct(as(cashier, { sku: "A", nameHy: "Ա", nameRu: "А", adgCode: "0401" }))).status).toBe(403);
  });

  it("applies a new role to people who are already signed in and signs out the removed ones", async () => {
    const person = await hire("cashier", 1);
    expect((await changeStaff(as(owner, { userId: person.id, role: "warehouse" }, "", "PATCH"))).status).toBe(200);
    expect(await statuses(person)).toEqual(["products", "stock"]);
    expect((await removeStaff(as(owner, undefined, `?id=${person.id}`))).status).toBe(200);
    expect((await stock(as(person))).status).toBe(401);
  });

  it("keeps the owner and managers out of a manager's reach", async () => {
    const manager = await hire("manager", 1);
    const other = await hire("manager", 2);
    const cashier = await hire("cashier", 1);
    const patch = async (who: Person, body: unknown) => (await changeStaff(as(who, body, "", "PATCH"))).status;
    expect(await patch(manager, { userId: owner.id, pin: "1234" })).toBe(403);
    expect(await patch(manager, { userId: other.id, pin: "1234" })).toBe(403);
    expect(await patch(manager, { userId: cashier.id, role: "manager" })).toBe(403);
    expect(await patch(manager, { userId: manager.id, pin: "1234" })).toBe(200);
    expect(await patch(manager, { userId: cashier.id, pin: "1234" })).toBe(200);
    expect(await patch(owner, { userId: owner.id, role: "cashier" })).toBe(403);
    expect((await removeStaff(as(manager, undefined, `?id=${other.id}`))).status).toBe(403);
    expect((await removeStaff(as(owner, undefined, `?id=${owner.id}`))).status).toBe(403);
    expect((await addStaff(as(manager, { name: "m", email: "m9@shop.am", password: "secret1", role: "manager" }))).status).toBe(403);
  });
});
