import { describe, expect, it } from "vitest";
import {
  calmCase,
  categoryFromName,
  cleanBrand,
  cleanCategory,
  cleanName,
  gtinNumber,
  isSharedCode,
  liquorCategory,
  nameScore,
  serbianBrand,
  serbianCategory,
  withQuantity,
} from "../clean";

describe("открытая база штрихкодов: чистка", () => {
  it("один товар с ведущими нулями и без них, а код с ошибкой отбрасывается", () => {
    expect(gtinNumber("5449000000996")).toBe(5449000000996);
    expect(gtinNumber("097421441000")).toBe(gtinNumber("0097421441000"));
    expect(gtinNumber("5449000000997")).toBeNull();
    expect(gtinNumber("123")).toBeNull();
    expect(gtinNumber("48500A1001065")).toBeNull();
  });

  it("весовые, внутренние коды, купоны и книги в общую базу не попадают", () => {
    for (const code of ["2000887082487", "0412345678903", "9785170903337", "9900000000000", "20001234", "1234567008080"]) expect(isSharedCode(code)).toBe(false);
    for (const code of ["4850001001065", "097421441000", "90162565"]) expect(isSharedCode(code)).toBe(true);
  });

  it("название читается человеком и ничего не додумывается", () => {
    expect(cleanName("Коньяк Ararat 5yr 42% подарочн упак 700ml /Армения/")).toBe("Коньяк Ararat 5 лет 42% подарочн упак 700 мл /Армения");
    expect(cleanName("Коньяк ной 3yr 350ml")).toBe("Коньяк ной 3 года 350 мл");
    expect(cleanName('"Гель ""МетроСепт"", 25г"')).toBe('Гель "МетроСепт", 25г');
    expect(cleanName("Bjni c E 1l bo p us #2")).toBe("Bjni c E 1l bo p us");
    expect(cleanName("напиток coca-cola жб 330ml ш/к 00996")).toBe("Напиток coca-cola жб 330 мл");
    expect(cleanName("салфетки 33x 33")).toBe("Салфетки 33x33");
    expect(cleanName("Կաթ 1 լ")).toBe("Կաթ 1 լ");
  });

  it("звёздочки и чужие алфавиты названием не считаются", () => {
    expect(cleanName("★★★★★")).toBe("");
    expect(cleanName("প্রান আপ")).toBe("");
    expect(cleanName("شامبو")).toBe("");
  });

  it("марка без приписок и служебных слов", () => {
    expect(cleanBrand("BJNI (BJNI Z-D MIN.VOD/SIL GROUP/ARMENIA)")).toBe("BJNI");
    expect(cleanBrand("SHAUMYAN-VIN/ARMENIA")).toBe("SHAUMYAN-VIN");
    expect(cleanBrand("red-bull,energy")).toBe("Red Bull");
    for (const none of ["", "No name", "китай", "нет бренда", "123"]) expect(cleanBrand(none)).toBe("");
  });

  it("раздел: последний в пути, книги и товары для взрослых отбрасываются", () => {
    expect(cleanCategory("Продукты питания (folder)/Напитки безалкогольные/Сок")).toEqual({ leaf: "Сок", drop: false });
    expect(cleanCategory("Неклассифицированные/default").leaf).toBe("");
    expect(cleanCategory("Люстры в Санкт-Петербурге").leaf).toBe("Люстры");
    expect(cleanCategory("Медиа/Книги").drop).toBe(true);
    expect(cleanCategory("Adult/Sex-Shop").drop).toBe(true);
  });

  it("из двух названий побеждает понятное продавцу", () => {
    expect(nameScore("Вода Джермук 500 мл")).toBeGreaterThan(nameScore("Jermuk c E 500ml bo p us", "Jermuk c E 500ml bo p us #2"));
    expect(nameScore("Ջերմուկ 0.5 լ")).toBeGreaterThan(nameScore("Вода Джермук 0.5 л"));
  });

  it("вес дописывается один раз", () => {
    expect(withQuantity("Кефир", "500 г")).toBe("Кефир 500 г");
    expect(withQuantity("Кефир 500 г", "500 г")).toBe("Кефир 500 г");
    expect(withQuantity("Кефир", "много")).toBe("Кефир");
  });

  it("заглавные буквы становятся обычными, а сокращения и смешанный текст не трогаются", () => {
    expect(calmCase("SREDSTVO ZA PRANJE VERO 750ML")).toBe("Sredstvo za Pranje Vero 750ml");
    expect(calmCase("HENNESSY - XO 0.7L")).toBe("Hennessy - XO 0.7l");
    expect(calmCase("Pasta Barilla No 5")).toBe("Pasta Barilla No 5");
  });

  it("раздел по названию: только явный товар, без безалкогольного и аксессуаров", () => {
    expect(categoryFromName("Сигареты Ararat Exclusive 115 мм")).toBe("Сигареты");
    expect(categoryFromName("Пиво Киликия 0,5 л")).toBe("Пиво");
    for (const other of ["Пиво Балтика 0 безалкогольное", "Пиво Gyumri б/а", "Сигареты электронные HQD", "Пивоварня", "Винный уксус"]) expect(categoryFromName(other)).toBe("");
    expect(serbianCategory("Alkoholna pića", "Pivo Jelen 0.5l")).toBe("Пиво");
    expect(serbianCategory("Alkoholna pića", "Pivo Bavaria 0.0% 0.5l")).toBe("");
    expect(serbianCategory("Kućna hemija", "Vino crveno")).toBe("");
    expect(liquorCategory("Single Malt Scotch Whisky")).toBe("Виски");
    expect(liquorCategory("Cream/Dairy Liqueurs")).toBe("Ликер");
    expect(liquorCategory("Whiskey Liqueurs")).toBe("Ликер");
    expect(liquorCategory("De-Alcoholized Beer")).toBe("");
    expect(liquorCategory("Vermouth Wine")).toBe("Вермут");
  });

  it("поставщик вместо марки в карточку не попадает", () => {
    const known = (brand: string) => brand === "Mutti";
    expect(serbianBrand("Mutti", "Pizza sos 400g", known)).toBe("Mutti");
    expect(serbianBrand("JELEN", "Pivo Jelen 0.5l", known)).toBe("Jelen");
    for (const none of ["RM NIJE DEFINISANA", "Delta DMD D.O.O.", "PICE UVOZ", "PETOLETKA", "OK"]) expect(serbianBrand(none, "Vodka Krupnik 0.7l", known)).toBe("");
  });
});
