import { describe, expect, it } from "vitest";
import { ALL_SECTIONS, bySection, inSection, kindName, sectionHead, sectionView, sectionsOf } from "../sections";

const good = (nameRu: string, adgCode: string) => ({ nameRu, nameHy: nameRu, adgCode });
const goods = [good("Шампунь Б", "3305"), good("Моторное масло", "2710"), good("Мыло", "3401"), good("Шампунь А", "3305"), good("Помидоры", "0702"), good("Тормозные колодки", "8708"), good("Доставка", "49.41")];

describe("разделы товаров и склада", () => {
  it("раскладывает товары сами: гигиена к гигиене, запчасти к запчастям", () => {
    const sections = sectionsOf(goods, "ru");
    expect(sections.map(({ group, count }) => [group.id, count])).toEqual([["veg", 1], ["care", 3], ["auto", 2], ["service", 1]]);
    expect(sections[1]!.kinds.map(({ code, count }) => [code, count])).toEqual([["3305", 2], ["3401", 1]]);
    expect(sections[1]!.kinds[0]!.name).toMatch(/^Шампун/);
    expect(sections.reduce((sum, { count }) => sum + count, 0)).toBe(goods.length);
  });

  it("показывает раздел целиком или один вид товара", () => {
    const names = (group: string, code = "") => goods.filter((p) => inSection(p, { group, code })).map((p) => p.nameRu);
    expect(names("care")).toEqual(["Шампунь Б", "Мыло", "Шампунь А"]);
    expect(names("care", "3401")).toEqual(["Мыло"]);
    expect(goods.every((p) => inSection(p, ALL_SECTIONS))).toBe(true);
  });

  it("ставит одинаковое рядом", () => {
    expect(bySection(goods, "ru").map((p) => p.nameRu)).toEqual(["Помидоры", "Шампунь А", "Шампунь Б", "Мыло", "Моторное масло", "Тормозные колодки", "Доставка"]);
    expect([kindName("0702", "ru"), kindName("9999", "hy")]).toEqual([expect.stringMatching(/^Помидор/), "ԱՏԳ 9999"]);
    // «паста зубная» и «помидоры» второй раз не пишутся
    expect(kindName("3306", "ru")).not.toMatch(/паста зубная/i);
    expect(kindName("0702", "ru")).not.toMatch(/помидоры/i);
  });

  it("выбранный раздел пропал вместе с последним товаром: снова видно всё", () => {
    expect(sectionView(goods, { group: "care", code: "" }, "ru").goods).toHaveLength(3);
    const gone = sectionView(goods, { group: "fish", code: "" }, "ru");
    expect([gone.pick, gone.goods.length]).toEqual([ALL_SECTIONS, goods.length]);
    expect(sectionView(goods, { group: "care", code: "3306" }, "ru").pick).toEqual(ALL_SECTIONS);
  });

  it("в магазине одного раздела заголовки сразу по видам товара", () => {
    const parts = goods.filter((p) => inSection(p, { group: "auto", code: "" }));
    const { sections, pick } = sectionView(parts, ALL_SECTIONS, "ru");
    expect(parts.map((p) => sectionHead(p, pick, sections, "ru").id)).toEqual(["2710", "8708"]);
    const all = sectionView(goods, ALL_SECTIONS, "ru");
    expect(sectionHead(goods[0]!, all.pick, all.sections, "ru")).toEqual({ id: "care", name: "Гигиена и косметика", count: 3 });
  });
});
