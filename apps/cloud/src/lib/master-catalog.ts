import { computeEan13CheckDigit } from "@marketpro/shared";
import { isOfficialClassifierCode } from "./classifiers";
import { newId, nowIso } from "./ids";
import { mutateDb, readDb } from "./persistence";
import type { MasterCatalogItem } from "./types";

function ean(body12: string): string {
  return body12 + computeEan13CheckDigit(body12);
}

export const MASTER_CATALOG_SEED: Array<Omit<MasterCatalogItem, "id" | "updatedAt">> = [
  { barcode: ean("485000200001"), nameHy: "Կաթ 1լ", nameRu: "Молоко 1 л", unit: "հատ", atgCode: "0401", category: "dairy" },
  { barcode: ean("485000200002"), nameHy: "Կաթնաշոռ 400գ", nameRu: "Творог 400 г", unit: "հատ", atgCode: "0406", category: "dairy" },
  { barcode: ean("485000200003"), nameHy: "Յոգուրտ", nameRu: "Йогурт", unit: "հատ", atgCode: "0403", category: "dairy" },
  { barcode: ean("485000200004"), nameHy: "Կարագ 180գ", nameRu: "Масло сливочное 180 г", unit: "հատ", atgCode: "0405", category: "dairy" },
  { barcode: ean("485000200005"), nameHy: "Հաց «Մատնաքաշ»", nameRu: "Хлеб «Матнакаш»", unit: "հատ", atgCode: "1905", category: "bakery" },
  { barcode: ean("485000200006"), nameHy: "Լավաշ", nameRu: "Лаваш", unit: "հատ", atgCode: "1905", category: "bakery" },
  { barcode: ean("485000200007"), nameHy: "Խնձոր", nameRu: "Яблоки", unit: "կգ", atgCode: "0808", category: "produce" },
  { barcode: ean("485000200008"), nameHy: "Լոլիկ", nameRu: "Помидоры", unit: "կգ", atgCode: "0702", category: "produce" },
  { barcode: ean("485000200009"), nameHy: "Տավարի միս", nameRu: "Говядина", unit: "կգ", atgCode: "0201", category: "meat" },
  { barcode: ean("485000200010"), nameHy: "Երշիկ", nameRu: "Колбаса", unit: "կգ", atgCode: "1601", category: "meat" },
  { barcode: ean("485000200011"), nameHy: "Ջուր 0.5լ", nameRu: "Вода 0.5 л", unit: "հատ", atgCode: "2201", category: "drinks" },
  { barcode: ean("485000200012"), nameHy: "Հյութ", nameRu: "Сок", unit: "հատ", atgCode: "2009", category: "drinks" },
  { barcode: ean("485000200013"), nameHy: "Գազավորված ըմպելիք", nameRu: "Газированный напиток", unit: "հատ", atgCode: "2202", category: "drinks" },
  { barcode: ean("485000200014"), nameHy: "Գարեջուր", nameRu: "Пиво", unit: "հատ", atgCode: "2203", category: "drinks" },
  { barcode: ean("485000200015"), nameHy: "Սուրճ", nameRu: "Кофе", unit: "հատ", atgCode: "0901", category: "grocery" },
  { barcode: ean("485000200016"), nameHy: "Շաքարավազ", nameRu: "Сахар", unit: "կգ", atgCode: "1701", category: "grocery" },
  { barcode: ean("485000200017"), nameHy: "Ալյուր", nameRu: "Мука", unit: "կգ", atgCode: "1101", category: "grocery" },
  { barcode: ean("485000200018"), nameHy: "Բրինձ", nameRu: "Рис", unit: "կգ", atgCode: "1006", category: "grocery" },
  { barcode: ean("485000200019"), nameHy: "Ձիթապտղի յուղ", nameRu: "Оливковое масло", unit: "հատ", atgCode: "1509", category: "grocery" },
  { barcode: ean("485000200020"), nameHy: "Շոկոլադ", nameRu: "Шоколад", unit: "հատ", atgCode: "1806", category: "sweets" },
  { barcode: ean("485000200021"), nameHy: "Պատրաստի սնունդ", nameRu: "Готовые продукты", unit: "հատ", atgCode: "2106", category: "grocery" },
  { barcode: ean("485000200022"), nameHy: "Շամպուն", nameRu: "Шампунь", unit: "հատ", atgCode: "3305", category: "hygiene" },
  { barcode: ean("485000200023"), nameHy: "Օճառ", nameRu: "Мыло", unit: "հատ", atgCode: "3401", category: "hygiene" },
  { barcode: ean("485000200024"), nameHy: "Լվացքի միջոց", nameRu: "Моющее средство", unit: "հատ", atgCode: "3402", category: "hygiene" },
  { barcode: ean("485000200025"), nameHy: "Զուգարանի թուղթ", nameRu: "Туалетная бумага", unit: "հատ", atgCode: "4818", category: "household" },
  { barcode: ean("485000200026"), nameHy: "Ավել", nameRu: "Веник", unit: "հատ", atgCode: "9603", category: "household" },
  { barcode: ean("485000200027"), nameHy: "Ձու 10 հատ", nameRu: "Яйца 10 шт", unit: "հատ", atgCode: "0407", category: "dairy" },
  { barcode: ean("485000200028"), nameHy: "Կարտոֆիլ", nameRu: "Картофель", unit: "կգ", atgCode: "0701", category: "produce" },
  { barcode: ean("485000200029"), nameHy: "Սոխ", nameRu: "Лук", unit: "կգ", atgCode: "0703", category: "produce" },
  { barcode: ean("485000200030"), nameHy: "Բանան", nameRu: "Бананы", unit: "կգ", atgCode: "0803", category: "produce" },
  { barcode: ean("485000200031"), nameHy: "Թեյ", nameRu: "Чай", unit: "հատ", atgCode: "0902", category: "grocery" },
  { barcode: ean("485000200032"), nameHy: "Մակարոն", nameRu: "Макароны", unit: "հատ", atgCode: "1902", category: "grocery" },
];

export async function ensureMasterCatalogSeeded(): Promise<void> {
  const db = await readDb();
  if (db.masterCatalog.length >= 30) return;
  await mutateDb((store) => {
    const stamp = nowIso();
    for (const row of MASTER_CATALOG_SEED) {
      if (!isOfficialClassifierCode(row.atgCode)) continue;
      if (store.masterCatalog.some((item) => item.barcode === row.barcode)) continue;
      store.masterCatalog.push({ ...row, id: newId(), updatedAt: stamp });
    }
  });
}

export async function lookupMasterCatalog(barcode: string): Promise<MasterCatalogItem | null> {
  await ensureMasterCatalogSeeded();
  const db = await readDb();
  return db.masterCatalog.find((item) => item.barcode === barcode.trim()) ?? null;
}

export async function listMasterCatalog(query?: string): Promise<MasterCatalogItem[]> {
  await ensureMasterCatalogSeeded();
  const db = await readDb();
  const q = query?.trim().toLowerCase() ?? "";
  return db.masterCatalog
    .filter((item) => !q || `${item.barcode} ${item.nameHy} ${item.nameRu} ${item.atgCode} ${item.category}`.toLowerCase().includes(q))
    .sort((a, b) => a.nameHy.localeCompare(b.nameHy));
}

export async function upsertMasterCatalogItem(
  input: Partial<MasterCatalogItem> & { barcode: string; nameHy: string; nameRu: string; unit: string; atgCode: string; category: string }
): Promise<MasterCatalogItem> {
  if (!isOfficialClassifierCode(input.atgCode)) {
    throw new Error("invalid_classifier");
  }
  return mutateDb((db) => {
    const existing = input.id
      ? db.masterCatalog.find((item) => item.id === input.id)
      : db.masterCatalog.find((item) => item.barcode === input.barcode);
    if (existing) {
      existing.barcode = input.barcode;
      existing.nameHy = input.nameHy;
      existing.nameRu = input.nameRu;
      existing.unit = input.unit;
      existing.atgCode = input.atgCode;
      existing.category = input.category;
      existing.updatedAt = nowIso();
      return existing;
    }
    const item: MasterCatalogItem = {
      id: newId(),
      barcode: input.barcode,
      nameHy: input.nameHy,
      nameRu: input.nameRu,
      unit: input.unit,
      atgCode: input.atgCode,
      category: input.category,
      updatedAt: nowIso(),
    };
    db.masterCatalog.push(item);
    return item;
  });
}

export async function deleteMasterCatalogItem(id: string): Promise<void> {
  await mutateDb((db) => {
    db.masterCatalog = db.masterCatalog.filter((item) => item.id !== id);
  });
}

export async function importMasterCatalogCsv(text: string): Promise<number> {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((line) => line.trim());
  if (lines.length < 2) return 0;
  let count = 0;
  for (const line of lines.slice(1)) {
    const [barcode, nameHy, nameRu, unit, atgCode, category] = line.split(",").map((part) => part.trim());
    if (!barcode || !nameHy || !atgCode) continue;
    await upsertMasterCatalogItem({
      barcode,
      nameHy,
      nameRu: nameRu || nameHy,
      unit: unit || "հատ",
      atgCode,
      category: category || "grocery",
    });
    count += 1;
  }
  return count;
}
