import { computeEan13CheckDigit } from "@marketpro/shared";
import type { Product } from "./types";
import { newId, nowIso } from "./ids";

function ean(body12: string): string {
  return body12 + computeEan13CheckDigit(body12);
}

export function demoProducts(storeId: string, dep: number): Product[] {
  const stamp = nowIso();
  const rows: Array<Omit<Product, "id" | "storeId" | "updatedAt" | "isActive">> = [
    {
      sku: "MILK-400",
      nameHy: "Կաթնաշոռ 400գ",
      nameRu: "Творог 400 г",
      adgCode: "0406",
      dep,
      unit: "հատ",
      salePriceAmd: 890,
      costPriceAmd: 620,
      stockQty: 24,
      minStockQty: 6,
      weightPlu: null,
      barcodes: [ean("485000100001")],
    },
    {
      sku: "BREAD-MAT",
      nameHy: "Հաց «Մատնաքաշ»",
      nameRu: "Хлеб «Матнакаш»",
      adgCode: "1905",
      dep,
      unit: "հատ",
      salePriceAmd: 250,
      costPriceAmd: 140,
      stockQty: 40,
      minStockQty: 10,
      weightPlu: null,
      barcodes: [ean("485000100002")],
    },
    {
      sku: "APPLE-KG",
      nameHy: "Խնձոր",
      nameRu: "Яблоки",
      adgCode: "0808",
      dep,
      unit: "կգ",
      salePriceAmd: 680,
      costPriceAmd: 410,
      stockQty: 35.5,
      minStockQty: 8,
      weightPlu: "145",
      barcodes: [ean("485000100003")],
    },
    {
      sku: "WATER-05",
      nameHy: "Ջուր 0.5լ",
      nameRu: "Вода 0.5 л",
      adgCode: "2201",
      dep,
      unit: "հատ",
      salePriceAmd: 150,
      costPriceAmd: 80,
      stockQty: 60,
      minStockQty: 12,
      weightPlu: null,
      barcodes: [ean("485000100004"), ean("485000100014")],
    },
  ];
  return rows.map((row) => ({
    ...row,
    id: newId(),
    storeId,
    isActive: true,
    updatedAt: stamp,
  }));
}
