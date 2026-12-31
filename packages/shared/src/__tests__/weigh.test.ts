import { describe, expect, it } from "vitest";
import { lineMoney } from "../money";
import { cleanDecimal, isMeasured, measure, qtyForAmount } from "../weigh";

describe("a weighed product by weight or by sum", () => {
  it("counts the sum from kilograms without rounding it", () => {
    // помидоры по 250 за кг
    expect(measure({ qty: "3.250" }, 250)).toEqual({ qty: 3.25, amountAmd: 812.5 });
    expect(measure({ qty: "3,210" }, 250)).toEqual({ qty: 3.21, amountAmd: 802.5 });
  });
  it("counts kilograms from the sum, and the receipt shows that very sum", () => {
    expect(measure({ amount: "812" }, 250)).toEqual({ qty: 3.248, amountAmd: 812 });
    expect(measure({ amount: "825" }, 250)).toEqual({ qty: 3.3, amountAmd: 825 });
  });
  it("comes as close to the sum as one gram allows, for every price", () => {
    for (const price of [90, 320, 650, 1_990, 4_200, 12_500])
      for (let sum = 50; sum <= 5_000; sum += 37) {
        const found = measure({ amount: String(sum) }, price)!;
        expect(Math.abs(found.amountAmd - sum)).toBeLessThanOrEqual(price / 2_000 + 0.005);
        // в чек уходит ровно то, что посчитает ՀԴՄ
        expect(found.amountAmd).toBe(lineMoney(found.qty, price, 0).totalAmd);
        expect(Number(found.qty.toFixed(3))).toBe(found.qty);
      }
  });
  it("keeps the discount of the line", () => {
    expect(measure({ amount: "900" }, 1_000, 10)).toEqual({ qty: 1, amountAmd: 900 });
  });
  it("waits for a usable number", () => {
    for (const input of [{ qty: "" }, { qty: "0" }, { qty: "." }, { amount: "" }, { amount: "0" }, { qty: "4850000000014" }]) expect(measure(input, 250)).toBeNull();
    expect(measure({ amount: "500" }, 0)).toBeNull();
    expect(qtyForAmount(0.01, 5_000)).toBe(0.001);
  });
  it("lets only a number into the field", () => {
    expect(["3,2101", "3..5", ",5", "12a", "1234567890", "8 12"].map((text) => cleanDecimal(text, 3))).toEqual(["3.210", "3.5", "0.5", "12", "1234567", "812"]);
  });
  it("knows what is measured", () => {
    expect(["կգ", "լ", "մ", "кг", " КГ "].every(isMeasured)).toBe(true);
    expect(["հատ", "шт", ""].some(isMeasured)).toBe(false);
  });
});
