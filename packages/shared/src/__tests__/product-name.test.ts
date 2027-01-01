import { describe, expect, it } from "vitest";
import { cleanBrand, cleanName, registryName, shelfName, translateName } from "../index";

describe("чистка названий", () => {
  it("убирает складскую упаковку, чужие номера и страну в хвосте", () => {
    expect(cleanName("Вода минеральная газированная джермук пэт 1л (6шт в упак) 4850013000711")).toBe("Вода минеральная газированная джермук пэт 1л");
    expect(cleanName("Timex compliment спрей для укладки волос, фл 200 мл 644482")).toBe("Timex compliment спрей для укладки волос, фл 200 мл");
    expect(cleanName("Коньяк Ararat 5 лет 700 мл /Армения")).toBe("Коньяк Ararat 5 лет 700 мл");
    // год, крепость и номер модели к товару относятся
    expect(cleanName("Вино Арени 2019")).toBe("Вино Арени 2019");
    expect(cleanName("Прокладки Bella 20 шт")).toBe("Прокладки Bella 20 шт");
  });

  it("марка из адреса страницы снова читается как марка", () => {
    expect(["lay-s", "Lay S", "red-bull", "Coca-Cola", "нет бренда"].map(cleanBrand)).toEqual(["Lay's", "Lay's", "Red Bull", "Coca-Cola", ""]);
  });

  it("запись государственного каталога становится обычным названием", () => {
    expect(registryName("СОК YAN АПЕЛЬСИН 0 93Л С.Б")).toBe("Сок YAN апельсин 0.93 л");
    expect(registryName("КОНЬЯК АРАРАТ 3 ГОДА 40% 0 7Л С.Б 0.7л арм 3г")).toMatch(/^Коньяк арарат 3 года 40% 0\.7 л/);
    expect(registryName("СРЕДСТВО ТУАЛЕТНЫЙ УТЕНОК 5В1 900МЛ ФЛ ср д.унит туал утен")).toBe("Средство туалетный утенок 5в1 900 мл");
    // после заглавных слов без веса идёт не повтор, а продолжение названия
    expect(registryName("ВИНО KAKHETI АЛАЗАНСКАЯ ДОЛИНА красное полусладкое 0,75")).toContain("красное полусладкое");
    expect(registryName("Мыло жидкое Luksja Creamy rose 900мл Польша 1/7")).toBe("Мыло жидкое Luksja Creamy rose 900 мл");
  });
});

describe("простые английские названия", () => {
  it("переводит, когда понятно каждое слово: сначала товар, потом вкус, марка и вес", () => {
    expect(translateName("Grapefruit juice", "Sandora")).toEqual({ nameRu: "Сок грейпфрутовый Sandora", nameHy: "Գրեյպֆրուտի հյութ Sandora" });
    expect(translateName("Vanilla Ice Cream 80g")).toEqual({ nameRu: "Мороженое ваниль 80 г", nameHy: "Պաղպաղակ վանիլ 80 գ" });
    expect(translateName("Cherry Chocolate", "Options")?.nameRu).toBe("Шоколад вишня Options");
    expect(translateName("Cottage Cheese 0%", "Soplis Nobati")?.nameRu).toBe("Творог Soplis Nobati 0%");
    expect(translateName("Eau de Toilette 100 ml")?.nameHy).toBe("Հարդարաջուր 100 մլ");
  });

  it("не угадывает: непонятное слово, один вкус и длинное описание остаются как на упаковке", () => {
    expect(translateName("Kindzmarauli red wine")).toBeNull();
    expect(translateName("Cherry", "Fanta")).toBeNull();
    expect(translateName("Pepsi zero", "Pepsi")).toBeNull();
    expect(translateName("Cream", "Nivea")).toBeNull();
    expect(translateName("Сок яблочный")).toBeNull();
  });
});

describe("название с витрины магазина", () => {
  it.each([
    ["Պաղպաղակ «Ֆիննի» վանիլային 80գր", "Պաղպաղակ Ֆիննի վանիլային 80 գ"],
    ["Մածուն «Թամարա» 3.2% 1.8կգ", "Մածուն Թամարա 3.2% 1.8 կգ"],
    ['Нектар "Sandora\'\' 0.97л манго ', "Нектар Sandora 0.97 л манго"],
    ['Чай "Kotak" горный букет 25xг1.5г', "Чай Kotak горный букет 25x1.5 г"],
    ['Полоски первой помощи "Careplast" 20 шт\r\n', "Полоски первой помощи Careplast 20 шт"],
  ])("%s", (raw, name) => {
    expect(shelfName(raw)).toBe(name);
  });
});
