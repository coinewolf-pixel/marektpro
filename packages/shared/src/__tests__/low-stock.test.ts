import { describe, expect, it } from "vitest";
import { stockAlert } from "../low-stock";

const at = (stockQty: number, minStockQty: number, soldQty = 0, soldDays = 14) => stockAlert({ stockQty, minStockQty, soldQty, soldDays });

describe("stockAlert", () => {
  it("follows the owner's minimum", () => {
    expect(at(5, 5)).toEqual({ level: "low", daysLeft: null });
    expect(at(6, 5)).toBeNull();
    expect(at(0, 5)).toEqual({ level: "out", daysLeft: 0 });
  });
  it("without a minimum looks at how fast the goods sell", () => {
    expect(at(10, 0, 70)).toEqual({ level: "low", daysLeft: 2 }); // 5 в день
    expect(at(40, 0, 70)).toBeNull();
    // магазин открылся вчера: скорость считается за один день, а не за две недели
    expect(at(20, 0, 10, 0.4)).toEqual({ level: "low", daysLeft: 2 });
  });
  it("stays quiet about goods nobody buys and shops that keep no stock", () => {
    expect(at(0, 0)).toBeNull();
    expect(at(1, 0, 2)).toBeNull();
    expect(at(-3, 0, 5)).toEqual({ level: "out", daysLeft: 0 });
  });
});
