export const RETAIL_INDUSTRY_IDS = [
  "grocery",
  "bakery",
  "household",
  "cosmetics",
  "auto_parts",
  "building_materials",
  "electronics",
  "pet_shop",
  "pharmacy",
  "clothing",
  "stationery",
  "kids_toys",
  "furniture",
  "sports",
  "flowers_gifts",
  "jewelry",
  "other",
] as const;

export type RetailIndustry = (typeof RETAIL_INDUSTRY_IDS)[number];

export interface RetailIndustryDef {
  id: RetailIndustry;
  nameHy: string;
  nameRu: string;
}

/** Canonical bilingual retail verticals for MarketPro stores and the shared Master Catalog. */
export const RETAIL_INDUSTRIES: readonly RetailIndustryDef[] = [
  { id: "grocery", nameHy: "Մթերային / Սուպերմարկետ", nameRu: "Продукты / Супермаркет" },
  { id: "bakery", nameHy: "Հացի փուռ / Հրուշակեղեն", nameRu: "Пекарня / Кондитерская" },
  { id: "household", nameHy: "Տնտեսական և տան համար", nameRu: "Хозтовары и для дома" },
  { id: "cosmetics", nameHy: "Կոսմետիկա և հիգիենա", nameRu: "Косметика и гигиена" },
  { id: "auto_parts", nameHy: "Ավտոպահեստամասեր", nameRu: "Автозапчасти" },
  { id: "building_materials", nameHy: "Շինանյութ", nameRu: "Стройматериалы" },
  { id: "electronics", nameHy: "Էլեկտրոնիկա", nameRu: "Электроника" },
  { id: "pet_shop", nameHy: "Կենդանիների կեր և ապրանքներ", nameRu: "Зоотовары и корм для животных" },
  { id: "pharmacy", nameHy: "Դեղատուն", nameRu: "Аптека" },
  { id: "clothing", nameHy: "Հագուստ և կոշիկ", nameRu: "Одежда и обувь" },
  { id: "stationery", nameHy: "Գրենական պիտույքներ", nameRu: "Канцтовары" },
  { id: "kids_toys", nameHy: "Մանկական ապրանքներ և խաղալիքներ", nameRu: "Детские товары и игрушки" },
  { id: "furniture", nameHy: "Կահույք", nameRu: "Мебель" },
  { id: "sports", nameHy: "Սպորտային ապրանքներ", nameRu: "Спорттовары" },
  { id: "flowers_gifts", nameHy: "Ծաղիկներ և նվերներ", nameRu: "Цветы и подарки" },
  { id: "jewelry", nameHy: "Ոսկերչական իրեր և ժամացույցներ", nameRu: "Украшения и часы" },
  { id: "other", nameHy: "Այլ", nameRu: "Другое" },
];

const INDUSTRY_SET = new Set<string>(RETAIL_INDUSTRY_IDS);

export function isRetailIndustry(value: unknown): value is RetailIndustry {
  return typeof value === "string" && INDUSTRY_SET.has(value);
}

export function industryLabel(id: string, locale: "hy" | "ru"): string {
  const found = RETAIL_INDUSTRIES.find((row) => row.id === id);
  if (!found) return id;
  return locale === "ru" ? found.nameRu : found.nameHy;
}

export function normalizeIndustries(values: unknown): RetailIndustry[] {
  const raw = Array.isArray(values) ? values : typeof values === "string" ? values.split(/[,\s]+/) : [];
  const out: RetailIndustry[] = [];
  for (const value of raw) {
    const id = String(value ?? "")
      .trim()
      .toLowerCase()
      .replace(/[\s-]+/g, "_");
    if (isRetailIndustry(id) && !out.includes(id)) out.push(id);
  }
  // хлеб, мука и напитки лежат в общей базе среди продуктов: без них пекарня свой товар не найдёт
  if (out.includes("bakery") && !out.includes("grocery")) out.push("grocery");
  return out;
}

export function defaultStoreIndustries(): RetailIndustry[] {
  return ["grocery"];
}

export interface StoreIndustryProfile {
  industries?: string[] | null;
  allIndustries?: boolean | null;
}

export function storeIndustryProfile(store: StoreIndustryProfile | null | undefined): {
  industries: RetailIndustry[];
  allIndustries: boolean;
} {
  const allIndustries = Boolean(store?.allIndustries);
  const industries = normalizeIndustries(store?.industries);
  return {
    allIndustries,
    industries: industries.length > 0 ? industries : defaultStoreIndustries(),
  };
}

export function catalogItemVisibleForStore(
  itemIndustry: string | null | undefined,
  store: StoreIndustryProfile | null | undefined,
  searchAll = false
): boolean {
  if (searchAll) return true;
  const profile = storeIndustryProfile(store);
  if (profile.allIndustries) return true;
  const industry = isRetailIndustry(itemIndustry) ? itemIndustry : "other";
  return profile.industries.includes(industry);
}

export function inferIndustryFromCategory(category: string | null | undefined): RetailIndustry {
  const raw = String(category ?? "")
    .trim()
    .toLowerCase();
  if (!raw) return "grocery";
  if (isRetailIndustry(raw)) return raw;
  if (/(ավտո|авто|auto|oil|filter|brake)/.test(raw)) return "auto_parts";
  if (/(շին|строй|cement|paint|tile)/.test(raw)) return "building_materials";
  if (/(էլեկտր|электрон|usb|cable|charger)/.test(raw)) return "electronics";
  if (/(կենդան|зоо|pet|dog|cat)/.test(raw)) return "pet_shop";
  if (/(դեղ|аптек|pharm|bandage|vitamin)/.test(raw)) return "pharmacy";
  if (/(հագուստ|одежд|cloth|shoe)/.test(raw)) return "clothing";
  if (/(գրեն|канц|paper|pen)/.test(raw)) return "stationery";
  if (/(կոսմետ|космет|hygiene|shampoo|soap)/.test(raw)) return "cosmetics";
  if (/(տնտես|хоз|household|clean|быт)/.test(raw)) return "household";
  if (/(խաղալ|մանկ|игруш|детск|toy)/.test(raw)) return "kids_toys";
  if (/(կահույք|мебел|furnitur)/.test(raw)) return "furniture";
  if (/(սպորտ|спорт|sport)/.test(raw)) return "sports";
  if (/(ծաղիկ|նվեր|цвет|подар|flower|gift)/.test(raw)) return "flowers_gifts";
  if (/(ոսկ|ժամացույց|ювелир|украшен|часы|jewel)/.test(raw)) return "jewelry";
  return "grocery";
}

export function primaryIndustryForStore(store: StoreIndustryProfile | null | undefined): RetailIndustry {
  const profile = storeIndustryProfile(store);
  if (profile.allIndustries) return profile.industries[0] ?? "grocery";
  return profile.industries[0] ?? "grocery";
}
