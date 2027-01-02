import { NO_DISCOUNTS } from "@marketpro/shared";
import type { MarketProDb } from "../main/db";

export function seedTillFixture(db: MarketProDb): void {
  db.replaceStaff([
    { id: "cashier-1", nameHy: "Գանձապահ", nameRu: "Кассир", role: "cashier", pinHash: null },
    { id: "owner-1", nameHy: "Սեփականատեր", nameRu: "Владелец", role: "owner", pinHash: null },
  ]);
  db.setUserPin("cashier-1", "1111");
  db.setUserPin("owner-1", "3333");
  db.upsertProduct({
    id: "milk-1",
    sku: "MILK-1L",
    nameHy: "Կաթ 1լ",
    nameRu: "Молоко 1л",
    adgCode: "0401",
    dep: 1,
    unit: "հատ",
    salePriceAmd: 520,
    costPriceAmd: 380,
    stockQty: 48,
    barcodes: ["4850001000016"],
  });
  db.upsertProduct({
    id: "bread-1",
    sku: "BREAD",
    nameHy: "Հաց",
    nameRu: "Хлеб",
    adgCode: "1905",
    dep: 1,
    unit: "հատ",
    salePriceAmd: 250,
    costPriceAmd: 140,
    stockQty: 60,
    barcodes: ["4850001000030"],
  });
  if (!db.getOpenShift()) db.openShift("cashier-1", 20000);
  db.saveSettings({
    storeId: "store-1",
    apiToken: "tok",
    terminalId: "till-1",
    branchId: "br-1",
  });
}

/** Владелец разрешил кассиру ставить любую скидку: нужно там, где проверяют чек со скидкой, а не права. */
export const allowCashierDiscount = (db: MarketProDb): void => db.saveDiscounts({ ...NO_DISCOUNTS, cashierMax: 100, version: "test" });
