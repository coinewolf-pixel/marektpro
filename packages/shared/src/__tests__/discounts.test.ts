import { describe, expect, it } from "vitest";
import { applyDiscounts, bestDiscount, cardByCode, discountProblem, findCustomers, newCustomerCode, NO_DISCOUNTS, phoneKey, promoOverCard, ruleIsOn, type CustomerCard, type DiscountContext, type DiscountLine, type DiscountRule } from "../discounts";
import { lineMoney } from "../money";

const rule = (more: Partial<DiscountRule> = {}): DiscountRule => ({ id: "r1", name: "Вечер", pct: 10, target: "all", targetIds: [], from: null, to: null, days: [], timeFrom: null, timeTo: null, minQty: 1, cardOnly: false, isActive: true, ...more });
const card: CustomerCard = { id: "c1", name: "Анна", phone: "+374 77 12-34-56", code: "CARD-7", pct: 5 };
const goods: Record<string, { adgCode: string; brand?: string }> = { bread: { adgCode: "1905", brand: "Ани" }, milk: { adgCode: "0401", brand: "Аштарак Кат" }, camel: { adgCode: "2402", brand: "Camel" } };
/** Суббота 2 января 2027, 19:30 в Ереване. */
const SAT = Date.parse("2027-01-02T15:30:00Z");
const ctx = (rules: DiscountRule[], more: Partial<DiscountContext> = {}): DiscountContext => ({ discounts: { ...NO_DISCOUNTS, rules }, card: null, goods: (id) => goods[id], now: SAT, ...more });
const line = (productId: string, qty = 1, more = {}) => ({ productId, qty, discountPct: 0, ...more });

describe("discounts by rules and cards", () => {
  it("knows the day, the weekday and the hours in Yerevan", () => {
    expect(ruleIsOn(rule(), SAT)).toBe(true);
    expect(ruleIsOn(rule({ isActive: false }), SAT)).toBe(false);
    expect([["2027-01-02", "2027-01-02"], ["2027-01-03", null], [null, "2027-01-01"]].map(([from, to]) => ruleIsOn(rule({ from, to }), SAT))).toEqual([true, false, false]);
    expect([[6], [7], [1, 2]].map((days) => ruleIsOn(rule({ days }), SAT))).toEqual([true, false, false]);
    expect([["19:00", "22:00"], ["19:30", null], ["20:00", "22:00"], [null, "19:30"], ["19:00", "02:00"], ["23:00", "02:00"]].map(([timeFrom, timeTo]) => ruleIsOn(rule({ timeFrom, timeTo }), SAT))).toEqual([true, true, false, false, true, false]);
    // в Ереване уже воскресенье, а по Гринвичу ещё суббота
    expect(ruleIsOn(rule({ days: [7], timeFrom: "23:00", timeTo: "02:00" }), Date.parse("2027-01-02T21:00:00Z"))).toBe(true);
  });

  it("covers a section, a brand or chosen goods, from a given quantity", () => {
    const by = (r: DiscountRule, id: string, qty = 1) => bestDiscount({ productId: id, qty }, ctx([r]))?.pct ?? 0;
    expect([by(rule({ target: "group", targetIds: ["bread"] }), "bread"), by(rule({ target: "group", targetIds: ["bread"] }), "milk")]).toEqual([10, 0]);
    expect([by(rule({ target: "brand", targetIds: [" аштарак кат "] }), "milk"), by(rule({ target: "brand", targetIds: [""] }), "bread")]).toEqual([10, 0]);
    expect([by(rule({ target: "products", targetIds: ["milk"] }), "milk"), by(rule({ target: "products", targetIds: ["milk"] }), "bread")]).toEqual([10, 0]);
    expect([by(rule({ minQty: 3 }), "milk", 2), by(rule({ minQty: 3 }), "milk", 3)]).toEqual([0, 10]);
    expect(by(rule(), "unknown")).toBe(0);
  });

  it("takes the biggest one, never a sum, and keeps what a person typed", () => {
    const rules = [rule(), rule({ id: "r2", pct: 15, cardOnly: true })];
    expect(bestDiscount(line("milk"), ctx(rules))).toEqual({ pct: 10, by: "rule:r1" });
    expect(bestDiscount(line("milk"), ctx(rules, { card }))).toEqual({ pct: 15, by: "rule:r2" });
    expect(bestDiscount(line("milk"), ctx([], { card }))).toEqual({ pct: 5, by: "card" });
    const manual = line("milk", 1, { discountPct: 3, discountBy: "manual" });
    const old = line("milk", 1, { discountPct: 4 });
    expect(applyDiscounts([manual, old], ctx(rules))).toEqual([manual, old]);
    // карту сняли, правило кончилось: скидка уходит вместе с ними
    const applied = applyDiscounts([line("milk")], ctx([], { card }));
    expect(applied).toEqual([{ productId: "milk", qty: 1, discountPct: 5, discountBy: "card" }]);
    expect(applyDiscounts(applied, ctx([]))).toEqual([line("milk")]);
    const same = applyDiscounts(applied, ctx([], { card }));
    expect(same[0]).toBe(applied[0]);
  });

  it("lets the card work only where there is no promotion, even when the card gives more", () => {
    const gold: CustomerCard = { ...card, pct: 20 };
    const promo = [rule({ target: "products", targetIds: ["milk"] })];
    const lines = (context: DiscountContext) => applyDiscounts([line("milk"), line("bread")], context).map((l) => [l.discountPct, (l as { discountBy?: string }).discountBy]);
    expect(lines(ctx(promo, { card: gold }))).toEqual([[10, "rule:r1"], [20, "card"]]);
    // без карты цена по акции та же
    expect(lines(ctx(promo))).toEqual([[10, "rule:r1"], [0, undefined]]);
    // акция ещё не началась, выключена или взяли меньше, чем нужно: действует карта
    for (const off of [{ from: "2027-01-03" }, { isActive: false }, { minQty: 3 }, { timeFrom: "20:00" }]) expect(lines(ctx([{ ...promo[0]!, ...off }], { card: gold }))[0], JSON.stringify(off)).toEqual([20, "card"]);
    // две акции на один товар: большая, карта по-прежнему ни при чём
    expect(lines(ctx([...promo, rule({ id: "r2", pct: 12 })], { card: gold }))).toEqual([[12, "rule:r2"], [12, "rule:r2"]]);
    // карту приложили позже, когда товар уже в чеке
    const before = applyDiscounts([line("milk")], ctx(promo));
    expect(applyDiscounts(before, ctx(promo, { card: gold }))[0]).toBe(before[0]);
    // кассир видит, почему карта не сработала; без карты или с картой без процента говорить не о чем
    const marks = (c: CustomerCard | null) => applyDiscounts<DiscountLine>([line("milk"), line("bread")], ctx(promo, { card: c })).map((l) => promoOverCard(l, c));
    expect([marks(gold), marks(null), marks({ ...card, pct: 0 })]).toEqual([[true, false], [false, false], [false, false]]);
    // табак: ни акции, ни карты
    expect(bestDiscount(line("camel"), ctx([rule()], { card: gold }))).toBeNull();
  });

  it("never discounts tobacco, even when a person typed it", () => {
    expect(applyDiscounts([line("camel"), line("camel", 1, { discountPct: 10, discountBy: "manual" })], ctx([rule({ pct: 50 })], { card }))).toEqual([line("camel"), line("camel")]);
    expect(discountProblem(line("camel", 1, { discountPct: 1, discountBy: "card" }), "2402", { cashier: false, cashierMax: 100 })).toBe("DISCOUNT_TOBACCO");
  });

  it("limits only the cashier and only what was typed", () => {
    const typed = line("milk", 1, { discountPct: 20, discountBy: "manual" });
    expect(discountProblem(typed, "0401", { cashier: true, cashierMax: 10 })).toBe("DISCOUNT_LIMIT");
    expect(discountProblem(typed, "0401", { cashier: false, cashierMax: 10 })).toBeNull();
    expect(discountProblem({ ...typed, discountBy: "rule:x" }, "0401", { cashier: true, cashierMax: 0 })).toBeNull();
    expect(discountProblem(line("milk"), "0401", { cashier: true, cashierMax: 0 })).toBeNull();
  });

  it("finds a customer by card, name or any way to write the phone", () => {
    expect(["+374 77 12-34-56", "077123456", "0037477123456", "77 123 456"].map(phoneKey)).toEqual(Array(4).fill("77123456"));
    expect(cardByCode([card, { ...card, id: "c2", code: "" }], " card-7 ")?.id).toBe("c1");
    expect(cardByCode([{ ...card, code: "" }], "")).toBeUndefined();
    expect(["анн", "077 1234", "CARD", "99"].map((q) => findCustomers([card], q).length)).toEqual([1, 1, 1, 0]);
  });

  it("makes a customer code that is free and never looks like a code of goods", () => {
    const turn = [0, 0, 0.5];
    expect(newCustomerCode([{ code: "100000" }], () => turn.shift()!)).toBe("550000");
    expect(newCustomerCode([], () => 0.9999999)).toBe("999999");
  });

  it("does not let a cashier type a discount until the owner allows it", () => {
    const typed = line("milk", 1, { discountPct: 1, discountBy: "manual" });
    expect(discountProblem(typed, "0401", { cashier: true, cashierMax: NO_DISCOUNTS.cashierMax })).toBe("DISCOUNT_LIMIT");
  });

  it("gives an amount that the ՀԴՄ counts the same way", () => {
    expect(lineMoney(3, 333, 7.5)).toEqual({ grossAmd: 999, discountAmd: 74.93, totalAmd: 924.07 });
  });
});

describe("wholesale prices", () => {
  const priced: Record<string, { adgCode: string; salePriceAmd: number }> = { water: { adgCode: "2201", salePriceAmd: 200 }, tea: { adgCode: "0902", salePriceAmd: 1000 }, camel: { adgCode: "2402", salePriceAmd: 900 } };
  const wholesale: Record<string, [number, number]> = { water: [150, 10], tea: [800, 0], camel: [700, 1] };
  const shop = (rules: DiscountRule[] = [], more: Partial<DiscountContext> = {}): DiscountContext => ({ discounts: { ...NO_DISCOUNTS, rules, wholesale }, card: null, goods: (id) => priced[id], now: SAT, ...more });
  const buyer: CustomerCard = { ...card, pct: 0, wholesale: true };
  const price = (lines: Array<ReturnType<typeof line>>, context: DiscountContext) => applyDiscounts(lines, context).map((l) => ("wholesaleAmd" in l ? l.wholesaleAmd : null));

  it("starts from the quantity for everybody and from one piece for a wholesale customer", () => {
    expect(price([line("water", 9), line("water", 10), line("tea", 99)], shop())).toEqual([null, 150, null]);
    expect(price([line("water"), line("tea")], shop([], { card: buyer }))).toEqual([150, 800]);
  });

  it("is never given on tobacco, above the usual price or for a price that is not known", () => {
    expect(price([line("camel", 5)], shop([], { card: buyer }))).toEqual([null]);
    expect(price([line("water", 10)], shop([], { goods: () => ({ adgCode: "2201", salePriceAmd: 150 }) }))).toEqual([null]);
    expect(price([line("water", 10)], shop([], { goods: () => ({ adgCode: "2201" }) }))).toEqual([null]);
    expect(price([line("water", 10)], { ...shop(), discounts: NO_DISCOUNTS })).toEqual([null]);
  });

  it("does not add up with a rule: the cheaper one for the customer works", () => {
    expect(applyDiscounts([line("water", 10)], shop([rule({ pct: 20 })]))[0]).toEqual({ productId: "water", qty: 10, discountPct: 0, wholesaleAmd: 150 });
    expect(applyDiscounts([line("water", 10)], shop([rule({ pct: 30 })]))[0]).toEqual({ productId: "water", qty: 10, discountPct: 30, discountBy: "rule:r1" });
    // скидка, которую поставил человек, идёт от оптовой цены
    expect(applyDiscounts([line("water", 10, { discountPct: 5, discountBy: "manual" })], shop())[0]).toMatchObject({ discountPct: 5, wholesaleAmd: 150 });
  });

  it("leaves the line when the quantity or the customer changes", () => {
    const [full] = applyDiscounts([line("water", 10)], shop());
    expect(applyDiscounts([{ ...full!, qty: 3 }], shop())[0]).not.toHaveProperty("wholesaleAmd");
    expect(applyDiscounts([{ ...line("water"), wholesaleAmd: 1 }], shop())[0]).not.toHaveProperty("wholesaleAmd");
    expect(applyDiscounts([full!], shop())[0]).toBe(full);
  });
});
