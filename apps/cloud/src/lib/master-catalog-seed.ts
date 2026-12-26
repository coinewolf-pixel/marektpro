import { computeEan13CheckDigit } from "@marketpro/shared";
import type { MasterCatalogItem } from "./types";

function ean(body12: string): string {
  return body12 + computeEan13CheckDigit(body12);
}

type SeedRow = Omit<MasterCatalogItem, "id" | "updatedAt">;

function item(
  n: number | null,
  nameHy: string,
  nameRu: string,
  unit: string,
  atgCode: string,
  categoryHy: string,
  categoryRu: string,
  defaultQuickTile = false
): SeedRow {
  return {
    barcode: n == null ? "" : ean(`4850003${String(n).padStart(5, "0")}`),
    nameHy,
    nameRu,
    unit,
    atgCode,
    category: categoryHy,
    categoryHy,
    categoryRu,
    defaultQuickTile,
  };
}

const BAKERY_HY = "Հաց և հրուշակեղեն";
const BAKERY_RU = "Хлеб и выпечка";
const DAIRY_HY = "Կաթնամթերք";
const DAIRY_RU = "Молочные продукты";
const DRINK_HY = "Ըմպելիքներ";
const DRINK_RU = "Напитки";
const WATER_HY = "Ջուր";
const WATER_RU = "Вода";
const COFFEE_HY = "Սուրճ և թեյ";
const COFFEE_RU = "Кофе и чай";
const PRODUCE_HY = "Միրգ և բանջարեղեն";
const PRODUCE_RU = "Фрукты и овощи";
const GREENS_HY = "Կանաչեղեն";
const GREENS_RU = "Зелень";
const MEAT_HY = "Միս և խոհարարական";
const MEAT_RU = "Мясо и гастрономия";
const GROCERY_HY = "Նպարեղեն";
const GROCERY_RU = "Бакалея";
const SNACK_HY = "Խորտիկներ և քաղցրավենիք";
const SNACK_RU = "Снеки и сладости";
const HOME_HY = "Կենցաղ և մաքրում";
const HOME_RU = "Быт и уборка";
const PACK_HY = "Տոպրակներ և փաթեթավորում";
const PACK_RU = "Пакеты и упаковка";

/** Shared MarketPro master catalog — templates only, never copied into a store inventory. */
export const MASTER_CATALOG_SEED: SeedRow[] = [
  item(1, "Հաց «Մատնաքաշ»", "Хлеб «Матнакаш»", "հատ", "1905", BAKERY_HY, BAKERY_RU, true),
  item(2, "Հաց «Բոքոն»", "Хлеб «Бокон»", "հատ", "1905", BAKERY_HY, BAKERY_RU, true),
  item(3, "Լավաշ", "Лаваш", "հատ", "1905", BAKERY_HY, BAKERY_RU, true),
  item(4, "Հաց սպիտակ", "Хлеб белый", "հատ", "1905", BAKERY_HY, BAKERY_RU),
  item(5, "Հաց սև", "Хлеб черный", "հատ", "1905", BAKERY_HY, BAKERY_RU),
  item(6, "Բուլկի", "Булочка", "հատ", "1905", BAKERY_HY, BAKERY_RU),
  item(7, "Գաթա", "Гата", "հատ", "1905", BAKERY_HY, BAKERY_RU),
  item(8, "Նազուկ", "Назук", "հատ", "1905", BAKERY_HY, BAKERY_RU),
  item(9, "Կարկանդակ", "Пирожок", "հատ", "1905", BAKERY_HY, BAKERY_RU),
  item(10, "Պաքսիմատ", "Сухари", "հատ", "1905", BAKERY_HY, BAKERY_RU),
  item(11, "Թխվածքաբլիթ", "Печенье", "հատ", "1905", BAKERY_HY, BAKERY_RU),
  item(null, "Հաց", "Хлеб", "հատ", "1905", BAKERY_HY, BAKERY_RU, true),

  item(12, "Կաթ 1 լ", "Молоко 1 л", "հատ", "0401", DAIRY_HY, DAIRY_RU),
  item(13, "Կաթ 0.5 լ", "Молоко 0.5 л", "հատ", "0401", DAIRY_HY, DAIRY_RU),
  item(14, "Կաթ 3.2%", "Молоко 3.2%", "հատ", "0401", DAIRY_HY, DAIRY_RU),
  item(15, "Կեֆիր", "Кефир", "հատ", "0403", DAIRY_HY, DAIRY_RU),
  item(16, "Մածուն", "Мацун", "հատ", "0403", DAIRY_HY, DAIRY_RU),
  item(17, "Յոգուրտ", "Йогурт", "հատ", "0403", DAIRY_HY, DAIRY_RU),
  item(18, "Թթվասեր", "Сметана", "հատ", "0403", DAIRY_HY, DAIRY_RU),
  item(19, "Թան", "Тан", "հատ", "0403", DAIRY_HY, DAIRY_RU),
  item(20, "Կաթնաշոռ 400 գ", "Творог 400 г", "հատ", "0406", DAIRY_HY, DAIRY_RU),
  item(21, "Պանիր «Չանախ»", "Сыр «Чанах»", "կգ", "0406", DAIRY_HY, DAIRY_RU),
  item(22, "Պանիր «Լոռի»", "Сыр «Лори»", "կգ", "0406", DAIRY_HY, DAIRY_RU),
  item(23, "Պանիր սուլուգունի", "Сыр сулугуни", "կգ", "0406", DAIRY_HY, DAIRY_RU),
  item(24, "Պանիր մոցարելա", "Сыр моцарелла", "հատ", "0406", DAIRY_HY, DAIRY_RU),
  item(25, "Կարագ 180 գ", "Масло сливочное 180 г", "հատ", "0405", DAIRY_HY, DAIRY_RU),
  item(26, "Ձու 10 հատ", "Яйца 10 шт", "հատ", "0407", DAIRY_HY, DAIRY_RU),
  item(27, "Կաթի փոշի", "Молоко сухое", "հատ", "0402", DAIRY_HY, DAIRY_RU),
  item(28, "Խտացրած կաթ", "Сгущенное молоко", "հատ", "0402", DAIRY_HY, DAIRY_RU),

  item(29, "Ջուր 0.5 լ", "Вода 0.5 л", "հատ", "2201", WATER_HY, WATER_RU),
  item(30, "Ջուր 1.5 լ", "Вода 1.5 л", "հատ", "2201", WATER_HY, WATER_RU),
  item(31, "Հանքային ջուր «Ջերմուկ»", "Минеральная вода «Джермук»", "հատ", "2201", WATER_HY, WATER_RU),
  item(32, "Հանքային ջուր «Բջնի»", "Минеральная вода «Бжни»", "հատ", "2201", WATER_HY, WATER_RU),
  item(33, "Գազավորված ըմպելիք", "Газированный напиток", "հատ", "2202", DRINK_HY, DRINK_RU),
  item(34, "Կոլա 0.5 լ", "Кола 0.5 л", "հատ", "2202", DRINK_HY, DRINK_RU),
  item(35, "Լիմոնադ", "Лимонад", "հատ", "2202", DRINK_HY, DRINK_RU),
  item(36, "Հյութ նարնջի", "Сок апельсиновый", "հատ", "2009", DRINK_HY, DRINK_RU),
  item(37, "Հյութ խնձորի", "Сок яблочный", "հատ", "2009", DRINK_HY, DRINK_RU),
  item(38, "Կոմպոտ", "Компот", "հատ", "2009", DRINK_HY, DRINK_RU),
  item(39, "Գարեջուր", "Пиво", "հատ", "2203", DRINK_HY, DRINK_RU),
  item(40, "Գինի", "Вино", "հատ", "2204", DRINK_HY, DRINK_RU),

  item(41, "Սուրճ աղացած", "Кофе молотый", "հատ", "0901", COFFEE_HY, COFFEE_RU),
  item(42, "Սուրճ հատիկավոր", "Кофе в зернах", "հատ", "0901", COFFEE_HY, COFFEE_RU),
  item(43, "Սուրճ լուծվող", "Кофе растворимый", "հատ", "2101", COFFEE_HY, COFFEE_RU),
  item(44, "Թեյ սև", "Чай черный", "հատ", "0902", COFFEE_HY, COFFEE_RU),
  item(45, "Թեյ կանաչ", "Чай зеленый", "հատ", "0902", COFFEE_HY, COFFEE_RU),
  item(46, "Թեյ տոպրակներով", "Чай в пакетиках", "հատ", "0902", COFFEE_HY, COFFEE_RU),

  item(47, "Խնձոր", "Яблоки", "կգ", "0808", PRODUCE_HY, PRODUCE_RU, true),
  item(48, "Տանձ", "Груши", "կգ", "0808", PRODUCE_HY, PRODUCE_RU, true),
  item(49, "Բանան", "Бананы", "կգ", "0803", PRODUCE_HY, PRODUCE_RU, true),
  item(50, "Նարինջ", "Апельсины", "կգ", "0805", PRODUCE_HY, PRODUCE_RU, true),
  item(51, "Մանդարին", "Мандарины", "կգ", "0805", PRODUCE_HY, PRODUCE_RU),
  item(52, "Կիտրոն", "Лимоны", "կգ", "0805", PRODUCE_HY, PRODUCE_RU),
  item(53, "Խաղող", "Виноград", "կգ", "0806", PRODUCE_HY, PRODUCE_RU, true),
  item(54, "Ձմերուկ", "Арбуз", "կգ", "0807", PRODUCE_HY, PRODUCE_RU),
  item(55, "Սեխ", "Дыня", "կգ", "0807", PRODUCE_HY, PRODUCE_RU),
  item(56, "Դեղձ", "Персики", "կգ", "0809", PRODUCE_HY, PRODUCE_RU),
  item(57, "Ծիրան", "Абрикосы", "կգ", "0809", PRODUCE_HY, PRODUCE_RU),
  item(58, "Ելակ", "Клубника", "կգ", "0810", PRODUCE_HY, PRODUCE_RU),
  item(59, "Կարտոֆիլ", "Картофель", "կգ", "0701", PRODUCE_HY, PRODUCE_RU, true),
  item(60, "Լոլիկ", "Помидоры", "կգ", "0702", PRODUCE_HY, PRODUCE_RU, true),
  item(61, "Վարունգ", "Огурцы", "կգ", "0707", PRODUCE_HY, PRODUCE_RU, true),
  item(62, "Սոխ", "Лук репчатый", "կգ", "0703", PRODUCE_HY, PRODUCE_RU, true),
  item(63, "Սխտոր", "Чеснок", "կգ", "0703", PRODUCE_HY, PRODUCE_RU),
  item(64, "Կաղամբ", "Капуста", "կգ", "0704", PRODUCE_HY, PRODUCE_RU),
  item(65, "Գազար", "Морковь", "կգ", "0706", PRODUCE_HY, PRODUCE_RU, true),
  item(66, "Բազուկ", "Свекла", "կգ", "0706", PRODUCE_HY, PRODUCE_RU),
  item(67, "Պղպեղ", "Перец сладкий", "կգ", "0709", PRODUCE_HY, PRODUCE_RU),
  item(68, "Սմբուկ", "Баклажаны", "կգ", "0709", PRODUCE_HY, PRODUCE_RU),
  item(69, "Դդմիկ", "Кабачки", "կգ", "0709", PRODUCE_HY, PRODUCE_RU),

  item(null, "Կանաչի", "Зелень", "կգ", "0709", GREENS_HY, GREENS_RU, true),
  item(70, "Համեմ", "Кинза", "կգ", "0709", GREENS_HY, GREENS_RU, true),
  item(71, "Ռեհան", "Базилик", "կգ", "0709", GREENS_HY, GREENS_RU, true),
  item(72, "Սամիթ", "Укроп", "կգ", "0709", GREENS_HY, GREENS_RU, true),
  item(73, "Մաղադանոս", "Петрушка", "կգ", "0709", GREENS_HY, GREENS_RU, true),
  item(74, "Կանաչ սոխ", "Зеленый лук", "կգ", "0703", GREENS_HY, GREENS_RU, true),
  item(75, "Սպանախ", "Шпинат", "կգ", "0709", GREENS_HY, GREENS_RU),
  item(76, "Հազար", "Салат листовой", "կգ", "0705", GREENS_HY, GREENS_RU),
  item(77, "Թարխուն", "Тархун", "կգ", "0709", GREENS_HY, GREENS_RU, true),

  item(78, "Տավարի միս", "Говядина", "կգ", "0201", MEAT_HY, MEAT_RU, true),
  item(79, "Խոզի միս", "Свинина", "կգ", "0203", MEAT_HY, MEAT_RU),
  item(80, "Ոչխարի միս", "Баранина", "կգ", "0204", MEAT_HY, MEAT_RU),
  item(81, "Հավի միս", "Курица", "կգ", "0207", MEAT_HY, MEAT_RU, true),
  item(82, "Հավի կրծքամիս", "Куриное филе", "կգ", "0207", MEAT_HY, MEAT_RU),
  item(83, "Երշիկ", "Колбаса", "կգ", "1601", MEAT_HY, MEAT_RU),
  item(84, "Նրբերշիկ", "Сосиски", "հատ", "1601", MEAT_HY, MEAT_RU),
  item(85, "Բաստուրմա", "Бастурма", "կգ", "0210", MEAT_HY, MEAT_RU),
  item(86, "Ապխտած միս", "Мясо копченое", "կգ", "0210", MEAT_HY, MEAT_RU),
  item(87, "Ձուկ թարմ", "Рыба свежая", "կգ", "0302", MEAT_HY, MEAT_RU),
  item(88, "Պահածոյացված ձուկ", "Рыбные консервы", "հատ", "1604", MEAT_HY, MEAT_RU),

  item(89, "Շաքարավազ", "Сахар", "կգ", "1701", GROCERY_HY, GROCERY_RU),
  item(90, "Ալյուր", "Мука", "կգ", "1101", GROCERY_HY, GROCERY_RU),
  item(91, "Բրինձ", "Рис", "կգ", "1006", GROCERY_HY, GROCERY_RU),
  item(92, "Հնդկաձավար", "Гречка", "կգ", "1008", GROCERY_HY, GROCERY_RU),
  item(93, "Ոսպ", "Чечевица", "կգ", "0713", GROCERY_HY, GROCERY_RU),
  item(94, "Սիսեռ", "Нут", "կգ", "0713", GROCERY_HY, GROCERY_RU),
  item(95, "Լոբի", "Фасоль", "կգ", "0713", GROCERY_HY, GROCERY_RU),
  item(96, "Մակարոն", "Макароны", "հատ", "1902", GROCERY_HY, GROCERY_RU),
  item(97, "Ձիթապտղի յուղ", "Оливковое масло", "հատ", "1509", GROCERY_HY, GROCERY_RU),
  item(98, "Արևածաղկի յուղ", "Подсолнечное масло", "հատ", "1512", GROCERY_HY, GROCERY_RU),
  item(99, "Աղ", "Соль", "հատ", "2501", GROCERY_HY, GROCERY_RU),
  item(100, "Սև պղպեղ", "Перец черный", "հատ", "0904", GROCERY_HY, GROCERY_RU),
  item(101, "Տոմատի մածուկ", "Томатная паста", "հատ", "2002", GROCERY_HY, GROCERY_RU),
  item(102, "Մայոնեզ", "Майонез", "հատ", "2103", GROCERY_HY, GROCERY_RU),
  item(103, "Քացախ", "Уксус", "հատ", "2209", GROCERY_HY, GROCERY_RU),
  item(104, "Մեղր", "Мед", "հատ", "0409", GROCERY_HY, GROCERY_RU),
  item(105, "Ջեմ", "Джем", "հատ", "2007", GROCERY_HY, GROCERY_RU),
  item(106, "Վարսակի փաթիլներ", "Овсяные хлопья", "հատ", "1104", GROCERY_HY, GROCERY_RU),
  item(107, "Եգիպտացորենի փաթիլներ", "Кукурузные хлопья", "հատ", "1904", GROCERY_HY, GROCERY_RU),
  item(108, "Ձիթապտուղ", "Оливки", "հատ", "2005", GROCERY_HY, GROCERY_RU),

  item(109, "Շոկոլադ", "Шоколад", "հատ", "1806", SNACK_HY, SNACK_RU),
  item(110, "Կոնֆետ", "Конфеты", "կգ", "1704", SNACK_HY, SNACK_RU),
  item(111, "Չիպս", "Чипсы", "հատ", "2005", SNACK_HY, SNACK_RU),
  item(112, "Արևածաղկի սերմեր", "Семечки подсолнечника", "հատ", "1206", SNACK_HY, SNACK_RU),
  item(113, "Գետնանուշ", "Арахис", "հատ", "2008", SNACK_HY, SNACK_RU),
  item(114, "Պաղպաղակ", "Мороженое", "հատ", "2105", SNACK_HY, SNACK_RU),
  item(115, "Չրեր", "Сухофрукты", "կգ", "0813", SNACK_HY, SNACK_RU),
  item(116, "Ընկույզ", "Грецкий орех", "կգ", "0802", SNACK_HY, SNACK_RU),

  item(117, "Զուգարանի թուղթ", "Туалетная бумага", "հատ", "4818", HOME_HY, HOME_RU),
  item(118, "Անձեռոցիկ", "Салфетки", "հատ", "4818", HOME_HY, HOME_RU),
  item(119, "Լվացքի փոշի", "Стиральный порошок", "հատ", "3402", HOME_HY, HOME_RU),
  item(120, "Սպասք լվանալու միջոց", "Средство для мытья посуды", "հատ", "3402", HOME_HY, HOME_RU),
  item(121, "Օճառ", "Мыло", "հատ", "3401", HOME_HY, HOME_RU),
  item(122, "Շամպուն", "Шампунь", "հատ", "3305", HOME_HY, HOME_RU),
  item(123, "Ատամի մածուկ", "Зубная паста", "հատ", "3306", HOME_HY, HOME_RU),
  item(124, "Ավել", "Веник", "հատ", "9603", HOME_HY, HOME_RU),
  item(125, "Սպունգ", "Губка", "հատ", "3924", HOME_HY, HOME_RU),
  item(126, "Մաքրող միջոց", "Чистящее средство", "հատ", "3402", HOME_HY, HOME_RU),

  item(null, "Տոպրակ", "Пакет", "հատ", "3923", PACK_HY, PACK_RU, true),
  item(127, "Ցելոֆանե տոպրակ", "Пакет полиэтиленовый", "հատ", "3923", PACK_HY, PACK_RU, true),
  item(128, "Թղթե տոպրակ", "Пакет бумажный", "հատ", "4819", PACK_HY, PACK_RU),
  item(129, "Աղբի տոպրակ", "Мусорный пакет", "հատ", "3923", PACK_HY, PACK_RU),
  item(130, "Սննդի թաղանթ", "Пищевая пленка", "հատ", "3920", PACK_HY, PACK_RU),
];
