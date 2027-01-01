import { describe, expect, it } from "vitest";
import { batchesLeft, orderQty, salesPerDay } from "../stock-plan";

describe("what to order", () => {
  it("does not take a couple of sales or the first days for a demand", () => {
    expect([salesPerDay(2, 20), salesPerDay(28, 28), salesPerDay(28, 400), salesPerDay(14, 1)]).toEqual([0, 1, 1, 2]);
  });

  it("covers the days asked and the minimum, in whole pieces", () => {
    const pcs = { unit: "հատ", minStockQty: 0, stockQty: 5, perDay: 2, days: 7 };
    expect(orderQty(pcs)).toBe(9);
    expect(orderQty({ ...pcs, stockQty: 14 })).toBe(0);
    expect(orderQty({ ...pcs, perDay: 0.1, days: 30, stockQty: 0 })).toBe(3);
    expect(orderQty({ ...pcs, perDay: 0, minStockQty: 10 })).toBe(5);
    // склад не ведут: минус это не долг
    expect(orderQty({ ...pcs, stockQty: -40 })).toBe(14);
    expect(orderQty({ ...pcs, unit: "կգ", perDay: 0.33, days: 7, stockQty: 1 })).toBe(1.4);
  });
});

describe("goods with a date", () => {
  const batches = [{ id: "jan", expiresOn: "2027-01-10", qty: 10 }, { id: "mar", expiresOn: "2027-03-01", qty: 20 }];
  const left = (stock: number) => batchesLeft(batches, stock).map((b) => [b.id, b.leftQty]);
  it("counts that the closest date is sold first", () => {
    expect(left(30)).toEqual([["jan", 10], ["mar", 20]]);
    expect(left(24)).toEqual([["jan", 4], ["mar", 20]]);
    expect(left(12.5)).toEqual([["jan", 0], ["mar", 12.5]]);
    expect(left(100)).toEqual([["jan", 10], ["mar", 20]]);
    expect(left(-3)).toEqual([["jan", 0], ["mar", 0]]);
  });
});
