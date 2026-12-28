import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { prismaEnabled } from "../db-mode";
import { applyStockMove, ingestSyncEvents, listProducts, listReceipts, listShifts, registerStore, upsertProduct } from "../domain";
import { resetFileStoreForTestsAsync } from "../file-store";
import { readDb } from "../persistence";
import { productsStamp } from "../products-stamp";
import { emptyDatabase } from "../types";

const SRC = path.join(__dirname, "../..");

function sources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "__tests__" ? [] : sources(full);
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

let seq = 0;
async function shop() {
  const n = ++seq;
  const reg = await registerStore({
    storeName: `Shop ${n}`, ownerName: "Owner", phone: `0772${String(n).padStart(5, "0")}`, email: `scope${n}@shop.am`, password: "secret1",
    taxRegime: "turnover", defaultDep: 1, consent: true,
  });
  const product = await upsertProduct(reg.storeId, {
    sku: "HAC-01", nameHy: "Հաց", nameRu: "Хлеб", adgCode: "1905", unit: "հատ", salePriceAmd: 250, stockQty: 1000,
  } as never);
  const at = new Date().toISOString();
  const event = (key: string, eventType: string, payload: Record<string, unknown>) =>
    ({ id: `${reg.storeId}-${key}`, idempotencyKey: key, storeId: reg.storeId, terminalId: "till-1", eventType, payload, createdAt: at, status: "pending", attempts: 0, lastError: null }) as never;
  await ingestSyncEvents(reg.storeId, [event("open", "SHIFT_OPENED", { shiftId: `${reg.storeId}-sh`, cashierId: "c1", openingCashAmd: 0, openedAt: at })]);
  const sale = (key: string, when = at) =>
    event(key, "SALE_COMPLETED", {
      receiptId: `${reg.storeId}-${key}`, shiftId: `${reg.storeId}-sh`, totalAmd: 250, cashAmd: 250, cardAmd: 0, fiscal: { rseq: 1, crn: "1", fiscal: "F" }, createdAt: when,
      items: [{ rpid: 0, productId: product.id, productName: "Հաց", adgCode: "1905", dep: 1, unit: "հատ", qty: 1, unitPriceAmd: 250, discountAmd: 0, lineTotalAmd: 250 }],
    });
  return { storeId: reg.storeId, product, sale };
}

describe("every operation reads only its own shop", () => {
  beforeEach(async () => {
    process.chdir(path.join(__dirname, "../../../../.."));
    await resetFileStoreForTestsAsync(emptyDatabase());
  });

  it("names what it needs: nothing in the site reads the whole database", () => {
    const whole = sources(SRC).flatMap((file) =>
      fs.readFileSync(file, "utf8").split("\n").flatMap((line, i) =>
        /\breadDb\(\s*\)|\bmutateDb\(\s*(async\s*)?\(/.test(line) && !/memory|function mutateDb/.test(line) ? [`${path.relative(SRC, file)}:${i + 1}`] : []
      )
    );
    expect(whole).toEqual([]);
  });

  it("sees no goods, staff or bills of another shop", async () => {
    const [a, b] = [await shop(), await shop()];
    const db = await readDb({ store: a.storeId, products: "all" });
    expect(db.stores.map((s) => s.id)).toEqual([a.storeId]);
    expect(db.products.map((p) => p.id)).toEqual([a.product.id]);
    expect(db.users.every((u) => u.storeId === a.storeId)).toBe(true);
    expect(db.branches.every((x) => x.storeId === a.storeId)).toBe(true);
    expect(JSON.stringify([db.stores, db.products, db.branchStock, db.users, db.branches, db.terminals, db.subscriptions])).not.toContain(b.storeId);
  });

  it("fails loudly instead of showing an empty list when a table was not asked for", async () => {
    const { storeId } = await shop();
    const db = await readDb({ store: storeId });
    expect(() => db.products).toThrow(/db_scope/);
    expect(() => db.receipts).toThrow(/db_scope/);
  });

  it("keeps every sale and the right stock when tills of many shops send at once", async () => {
    const shops = [await shop(), await shop(), await shop()];
    const sends = shops.flatMap((s) => Array.from({ length: 12 }, (_, i) => ingestSyncEvents(s.storeId, [s.sale(`k${i}`)])));
    // касса не дождалась ответа и прислала те же чеки ещё раз
    const repeats = shops.map((s) => ingestSyncEvents(s.storeId, Array.from({ length: 12 }, (_, i) => s.sale(`k${i}`))));
    await Promise.all([...sends, ...repeats]);
    for (const s of shops) {
      expect(await listReceipts(s.storeId, "all")).toHaveLength(12);
      expect((await listProducts(s.storeId, "all"))[0]?.stockQty).toBe(1000 - 12);
      expect((await listShifts(s.storeId, "all"))[0]).toMatchObject({ salesCount: 12, salesAmd: 12 * 250 });
    }
  }, 60_000);

  it("turns the pages of receipts without losing one", async () => {
    const { storeId, sale } = await shop();
    const day = Date.now() - 86_400_000;
    const when = (i: number) => new Date(day + Math.floor(i / 2) * 1000).toISOString(); // по два чека в одну секунду
    await ingestSyncEvents(storeId, Array.from({ length: 450 }, (_, i) => sale(`p${i}`, when(i))));
    const seen = new Set<string>();
    let before: string | null = null;
    for (let page = 0; page < 5; page += 1) {
      const rows = await listReceipts(storeId, "all", "all", before);
      const known = seen.size;
      for (const r of rows) seen.add(r.id);
      if (seen.size === known) break;
      before = rows[rows.length - 1]!.createdAt;
    }
    expect(seen.size).toBe(450);
  }, 60_000);

  it.runIf(prismaEnabled())("notices any change of goods, stock or price", async () => {
    const { storeId, product, sale } = await shop();
    const first = await productsStamp(storeId, "x");
    expect(await productsStamp(storeId, "x")).toBe(first);
    await ingestSyncEvents(storeId, [sale("one")]);
    const sold = await productsStamp(storeId, "x");
    expect(sold).not.toBe(first);
    await applyStockMove(storeId, { productId: product.id, type: "receive", qty: 1 } as never);
    expect(await productsStamp(storeId, "x")).not.toBe(sold);
    expect(await productsStamp(storeId, "y")).not.toBe(await productsStamp(storeId, "x"));
  });
});
