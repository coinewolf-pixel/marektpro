import type { RetailIndustry } from "@marketpro/shared";
import type { MasterCatalogItem } from "./types";

type SeedRow = Omit<MasterCatalogItem, "id" | "updatedAt">;

/**
 * Шаблон товара каталога: название, единица и код ԱՏԳ ԱԱ. Штрихкода нет намеренно:
 * настоящий штрихкод у товара свой (его задаёт производитель), его магазин добавляет при первом сканировании.
 * Раньше здесь считались выдуманные коды 4850003…, которых у настоящих товаров нет.
 * Первый аргумент (порядковый номер) оставлен для совместимости со списком ниже и не используется.
 */
function item(
  _n: number | null,
  nameHy: string,
  nameRu: string,
  unit: string,
  atgCode: string,
  categoryHy: string,
  categoryRu: string,
  defaultQuickTile = false,
  industry: RetailIndustry = "grocery"
): SeedRow {
  return {
    barcode: "",
    nameHy,
    nameRu,
    unit,
    atgCode,
    category: categoryHy,
    categoryHy,
    categoryRu,
    industry,
    defaultQuickTile,
    brand: "",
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
const HYGIENE_HY = "Հիգիենա";
const HYGIENE_RU = "Гигиена";
const COSMETICS_HY = "Կոսմետիկա";
const COSMETICS_RU = "Косметика";
const AUTO_HY = "Ավտոպահեստամասեր";
const AUTO_RU = "Автозапчасти";
const BUILD_HY = "Շինանյութ";
const BUILD_RU = "Стройматериалы";
const ELEC_HY = "Էլեկտրոնիկա";
const ELEC_RU = "Электроника";
const PET_HY = "Կենդանիների ապրանքներ";
const PET_RU = "Зоотовары";
const PHARM_HY = "Դեղատուն";
const PHARM_RU = "Аптека";
const CLOTH_HY = "Հագուստ և կոշիկ";
const CLOTH_RU = "Одежда и обувь";
const STAT_HY = "Գրենական պիտույքներ";
const STAT_RU = "Канцтовары";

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

  item(117, "Զուգարանի թուղթ", "Туалетная бумага", "հատ", "4818", HOME_HY, HOME_RU, false, "household"),
  item(118, "Անձեռոցիկ", "Салфетки", "հատ", "4818", HOME_HY, HOME_RU, false, "household"),
  item(119, "Լվացքի փոշի", "Стиральный порошок", "հատ", "3402", HOME_HY, HOME_RU, false, "household"),
  item(120, "Սպասք լվանալու միջոց", "Средство для мытья посуды", "հատ", "3402", HOME_HY, HOME_RU, false, "household"),
  item(121, "Օճառ", "Мыло", "հատ", "3401", HYGIENE_HY, HYGIENE_RU, false, "cosmetics"),
  item(122, "Շամպուն", "Шампунь", "հատ", "3305", HYGIENE_HY, HYGIENE_RU, false, "cosmetics"),
  item(123, "Ատամի մածուկ", "Зубная паста", "հատ", "3306", HYGIENE_HY, HYGIENE_RU, false, "cosmetics"),
  item(124, "Ավել", "Веник", "հատ", "9603", HOME_HY, HOME_RU, false, "household"),
  item(125, "Սպունգ", "Губка", "հատ", "3924", HOME_HY, HOME_RU, false, "household"),
  item(126, "Մաքրող միջոց", "Чистящее средство", "հատ", "3402", HOME_HY, HOME_RU, false, "household"),

  item(null, "Տոպրակ", "Пакет", "հատ", "3923", PACK_HY, PACK_RU, true, "household"),
  item(127, "Ցելոֆանե տոպրակ", "Пакет полиэтиленовый", "հատ", "3923", PACK_HY, PACK_RU, true, "household"),
  item(128, "Թղթե տոպրակ", "Пакет бумажный", "հատ", "4819", PACK_HY, PACK_RU, false, "household"),
  item(129, "Աղբի տոպրակ", "Мусорный пакет", "հատ", "3923", PACK_HY, PACK_RU, false, "household"),
  item(130, "Սննդի թաղանթ", "Пищевая пленка", "հատ", "3920", PACK_HY, PACK_RU, false, "household"),

  // Household & home goods
  item(131, "Հատակի մաքրիչ", "Швабра", "հատ", "9603", HOME_HY, HOME_RU, false, "household"),
  item(132, "Դույլ", "Ведро", "հատ", "3924", HOME_HY, HOME_RU, false, "household"),
  item(133, "Ալյումինե փայլաթիթեղ", "Фольга алюминиевая", "հատ", "7607", HOME_HY, HOME_RU, false, "household"),
  item(134, "Էլեկտրական լամպ LED", "Лампа LED", "հատ", "8539", HOME_HY, HOME_RU, false, "household"),
  item(135, "Մարտկոց AA", "Батарейка AA", "հատ", "8506", HOME_HY, HOME_RU, false, "household"),
  item(136, "Մարտկոց AAA", "Батарейка AAA", "հատ", "8506", HOME_HY, HOME_RU, false, "household"),
  item(137, "Խոհանոցային դանակ", "Нож кухонный", "հատ", "8211", HOME_HY, HOME_RU, false, "household"),
  item(138, "Կաթսա", "Кастрюля", "հատ", "7323", HOME_HY, HOME_RU, false, "household"),
  item(139, "Թավա", "Сковорода", "հատ", "7323", HOME_HY, HOME_RU, false, "household"),
  item(140, "Ափսե", "Тарелка", "հատ", "6911", HOME_HY, HOME_RU, false, "household"),
  item(141, "Բաժակ", "Стакан", "հատ", "7013", HOME_HY, HOME_RU, false, "household"),
  item(142, "Լվացքի գել", "Гель для стирки", "հատ", "3402", HOME_HY, HOME_RU, false, "household"),
  item(143, "Ապակի մաքրող միջոց", "Средство для стекол", "հատ", "3402", HOME_HY, HOME_RU, false, "household"),
  item(144, "Զուգարանի մաքրիչ", "Средство для унитаза", "հատ", "3402", HOME_HY, HOME_RU, false, "household"),
  item(145, "Խոհանոցային սրբիչ", "Полотенце кухонное", "հատ", "6302", HOME_HY, HOME_RU, false, "household"),

  // Cosmetics & hygiene
  item(146, "Դեմքի կրեմ", "Крем для лица", "հատ", "3304", COSMETICS_HY, COSMETICS_RU, false, "cosmetics"),
  item(147, "Ձեռքի կրեմ", "Крем для рук", "հատ", "3304", COSMETICS_HY, COSMETICS_RU, false, "cosmetics"),
  item(148, "Օծանելիք", "Духи", "հատ", "3303", COSMETICS_HY, COSMETICS_RU, false, "cosmetics"),
  item(149, "Դեզոդորանտ", "Дезодорант", "հատ", "3307", COSMETICS_HY, COSMETICS_RU, false, "cosmetics"),
  item(150, "Սափրվելու փրփուր", "Пена для бритья", "հատ", "3307", COSMETICS_HY, COSMETICS_RU, false, "cosmetics"),
  item(151, "Բամբակյա սկավառակ", "Ватные диски", "հատ", "5601", HYGIENE_HY, HYGIENE_RU, false, "cosmetics"),
  item(152, "Խոնավ անձեռոցիկ", "Влажные салфетки", "հատ", "3401", HYGIENE_HY, HYGIENE_RU, false, "cosmetics"),
  item(153, "Մազի ներկ", "Краска для волос", "հատ", "3305", COSMETICS_HY, COSMETICS_RU, false, "cosmetics"),
  item(154, "Շրթներկ", "Помада", "հատ", "3304", COSMETICS_HY, COSMETICS_RU, false, "cosmetics"),
  item(155, "Ատամի խոզանակ", "Зубная щетка", "հատ", "9603", HYGIENE_HY, HYGIENE_RU, false, "cosmetics"),

  // Auto parts
  item(156, "Շարժիչի յուղ 5W-30 4լ", "Моторное масло 5W-30 4 л", "հատ", "2710", AUTO_HY, AUTO_RU, false, "auto_parts"),
  item(157, "Շարժիչի յուղ 10W-40 4լ", "Моторное масло 10W-40 4 л", "հատ", "2710", AUTO_HY, AUTO_RU, false, "auto_parts"),
  item(158, "Յուղի ֆիլտր", "Масляный фильтр", "հատ", "8421", AUTO_HY, AUTO_RU, false, "auto_parts"),
  item(159, "Օդի ֆիլտր", "Воздушный фильтр", "հատ", "8421", AUTO_HY, AUTO_RU, false, "auto_parts"),
  item(160, "Սրահի ֆիլտր", "Салонный фильтр", "հատ", "8421", AUTO_HY, AUTO_RU, false, "auto_parts"),
  item(161, "Արգելակման կոճղակներ", "Тормозные колодки", "հատ", "8708", AUTO_HY, AUTO_RU, false, "auto_parts"),
  item(162, "Կայծային մոմ", "Свеча зажигания", "հատ", "8511", AUTO_HY, AUTO_RU, false, "auto_parts"),
  item(163, "Ապակեմաքրիչի խոզանակ", "Щетка стеклоочистителя", "հատ", "8512", AUTO_HY, AUTO_RU, false, "auto_parts"),
  item(164, "Հակասառիչ", "Антифриз", "հատ", "3820", AUTO_HY, AUTO_RU, false, "auto_parts"),
  item(165, "Ապակելվացման հեղուկ", "Жидкость стеклоомывателя", "հատ", "3402", AUTO_HY, AUTO_RU, false, "auto_parts"),
  item(166, "Ավտոմարտկոց 60Ա/ժ", "Автомобильный аккумулятор 60 А·ч", "հատ", "8507", AUTO_HY, AUTO_RU, false, "auto_parts"),
  item(167, "Ավտոդող 195/65 R15", "Автошина 195/65 R15", "հատ", "4011", AUTO_HY, AUTO_RU, false, "auto_parts"),
  item(168, "Արգելակման հեղուկ", "Тормозная жидкость", "հատ", "3819", AUTO_HY, AUTO_RU, false, "auto_parts"),
  item(169, "Շարժիչի գոտի", "Ремень двигателя", "հատ", "4010", AUTO_HY, AUTO_RU, false, "auto_parts"),

  // Building materials
  item(170, "Ցեմենտ M400 50 կգ", "Цемент M400 50 кг", "հատ", "2523", BUILD_HY, BUILD_RU, false, "building_materials"),
  item(171, "Գիպս", "Гипс", "կգ", "2520", BUILD_HY, BUILD_RU, false, "building_materials"),
  item(172, "Ծեփամածիկ", "Шпаклевка", "հատ", "3214", BUILD_HY, BUILD_RU, false, "building_materials"),
  item(173, "Կերամիկական սալիկ", "Плитка керамическая", "մ", "6907", BUILD_HY, BUILD_RU, false, "building_materials"),
  item(174, "Սալիկի սոսինձ", "Клей для плитки", "հատ", "3214", BUILD_HY, BUILD_RU, false, "building_materials"),
  item(175, "Ներքին ներկ սպիտակ", "Краска интерьерная белая", "հատ", "3209", BUILD_HY, BUILD_RU, false, "building_materials"),
  item(176, "Արտաքին ներկ", "Краска фасадная", "հատ", "3209", BUILD_HY, BUILD_RU, false, "building_materials"),
  item(177, "Նախաներկ", "Грунтовка", "հատ", "3208", BUILD_HY, BUILD_RU, false, "building_materials"),
  item(178, "Պտուտակ 4x40", "Саморез 4x40", "հատ", "7318", BUILD_HY, BUILD_RU, false, "building_materials"),
  item(179, "Մեխ", "Гвозди", "կգ", "7317", BUILD_HY, BUILD_RU, false, "building_materials"),
  item(180, "Պլաստիկ խողովակ 20 մմ", "Труба пластиковая 20 мм", "մ", "3917", BUILD_HY, BUILD_RU, false, "building_materials"),
  item(181, "Էլեկտրական մալուխ 3x2.5", "Кабель электрический 3x2.5", "մ", "8544", BUILD_HY, BUILD_RU, false, "building_materials"),
  item(182, "Անջատիչ", "Выключатель", "հատ", "8536", BUILD_HY, BUILD_RU, false, "building_materials"),
  item(183, "Վարդակ", "Розетка", "հատ", "8536", BUILD_HY, BUILD_RU, false, "building_materials"),
  item(184, "Սիլիկոնե հերմետիկ", "Герметик силиконовый", "հատ", "3214", BUILD_HY, BUILD_RU, false, "building_materials"),
  item(185, "Մուրճ", "Молоток", "հատ", "8205", BUILD_HY, BUILD_RU, false, "building_materials"),
  item(186, "Պտուտակահան", "Отвертка", "հատ", "8205", BUILD_HY, BUILD_RU, false, "building_materials"),
  item(187, "Շինարարական փրփուր", "Пена монтажная", "հատ", "3214", BUILD_HY, BUILD_RU, false, "building_materials"),

  // Electronics
  item(188, "USB-C մալուխ", "Кабель USB-C", "հատ", "8544", ELEC_HY, ELEC_RU, false, "electronics"),
  item(189, "Lightning մալուխ", "Кабель Lightning", "հատ", "8544", ELEC_HY, ELEC_RU, false, "electronics"),
  item(190, "Հեռախոսի լիցքավորիչ", "Зарядное устройство", "հատ", "8504", ELEC_HY, ELEC_RU, false, "electronics"),
  item(191, "Power Bank 10000 mAh", "Power Bank 10000 mAh", "հատ", "8507", ELEC_HY, ELEC_RU, false, "electronics"),
  item(192, "Ականջակալ", "Наушники", "հատ", "8518", ELEC_HY, ELEC_RU, false, "electronics"),
  item(193, "Ֆլեշ կրիչ 32 ԳԲ", "Флеш-накопитель 32 ГБ", "հատ", "8523", ELEC_HY, ELEC_RU, false, "electronics"),
  item(194, "Ստեղնաշար", "Клавиатура", "հատ", "8471", ELEC_HY, ELEC_RU, false, "electronics"),
  item(195, "Մկնիկ", "Мышь компьютерная", "հատ", "8471", ELEC_HY, ELEC_RU, false, "electronics"),
  item(196, "HDMI մալուխ", "Кабель HDMI", "հատ", "8544", ELEC_HY, ELEC_RU, false, "electronics"),
  item(197, "Երկարացման լար", "Удлинитель", "հատ", "8544", ELEC_HY, ELEC_RU, false, "electronics"),
  item(198, "Wi-Fi երթուղիչ", "Wi-Fi роутер", "հատ", "8517", ELEC_HY, ELEC_RU, false, "electronics"),
  item(199, "Հիշողության քարտ 64 ԳԲ", "Карта памяти 64 ГБ", "հատ", "8523", ELEC_HY, ELEC_RU, false, "electronics"),

  // Pet shop
  item(200, "Շան չոր կեր", "Сухой корм для собак", "հատ", "2309", PET_HY, PET_RU, false, "pet_shop"),
  item(201, "Շան խոնավ կեր", "Влажный корм для собак", "հատ", "2309", PET_HY, PET_RU, false, "pet_shop"),
  item(202, "Կատվի չոր կեր", "Сухой корм для кошек", "հատ", "2309", PET_HY, PET_RU, false, "pet_shop"),
  item(203, "Կատվի խոնավ կեր", "Влажный корм для кошек", "հատ", "2309", PET_HY, PET_RU, false, "pet_shop"),
  item(204, "Կատվի լցանյութ", "Наполнитель для кошачьего туалета", "հատ", "2508", PET_HY, PET_RU, false, "pet_shop"),
  item(205, "Շան հյուրասիրություն", "Лакомство для собак", "հատ", "2309", PET_HY, PET_RU, false, "pet_shop"),
  item(206, "Կենդանու աման", "Миска для животных", "հատ", "3924", PET_HY, PET_RU, false, "pet_shop"),
  item(207, "Վզկապ", "Ошейник", "հատ", "4201", PET_HY, PET_RU, false, "pet_shop"),
  item(208, "Կապիչ", "Поводок", "հատ", "4201", PET_HY, PET_RU, false, "pet_shop"),
  item(209, "Կենդանու շամպուն", "Шампунь для животных", "հատ", "3307", PET_HY, PET_RU, false, "pet_shop"),

  // Pharmacy
  item(210, "Վիրակապ", "Бинт", "հատ", "3005", PHARM_HY, PHARM_RU, false, "pharmacy"),
  item(211, "Հականեխիչ", "Антисептик", "հատ", "3808", PHARM_HY, PHARM_RU, false, "pharmacy"),
  item(212, "Վիտամին C", "Витамин C", "հատ", "2936", PHARM_HY, PHARM_RU, false, "pharmacy"),
  item(213, "Ջերմաչափ", "Термометр", "հատ", "9025", PHARM_HY, PHARM_RU, false, "pharmacy"),
  item(214, "Բժշկական դիմակ", "Маска медицинская", "հատ", "6307", PHARM_HY, PHARM_RU, false, "pharmacy"),
  item(215, "Բամբակ", "Вата", "հատ", "5601", PHARM_HY, PHARM_RU, false, "pharmacy"),
  item(216, "Սպեղանի", "Пластырь", "հատ", "3005", PHARM_HY, PHARM_RU, false, "pharmacy"),
  item(217, "Ֆիզիոլոգիական լուծույթ", "Физраствор", "հատ", "3004", PHARM_HY, PHARM_RU, false, "pharmacy"),
  item(218, "Յոդ", "Йод", "հատ", "3004", PHARM_HY, PHARM_RU, false, "pharmacy"),
  item(219, "Ձեռնոց բժշկական", "Перчатки медицинские", "հատ", "4015", PHARM_HY, PHARM_RU, false, "pharmacy"),

  // Clothing
  item(220, "Տղամարդու շապիկ", "Футболка мужская", "հատ", "6109", CLOTH_HY, CLOTH_RU, false, "clothing"),
  item(221, "Կանացի շապիկ", "Футболка женская", "հատ", "6109", CLOTH_HY, CLOTH_RU, false, "clothing"),
  item(222, "Ջինսե տաբատ", "Джинсы", "հատ", "6203", CLOTH_HY, CLOTH_RU, false, "clothing"),
  item(223, "Սպորտային կոշիկ", "Кроссовки", "հատ", "6404", CLOTH_HY, CLOTH_RU, false, "clothing"),
  item(224, "Գուլպա", "Носки", "հատ", "6115", CLOTH_HY, CLOTH_RU, false, "clothing"),
  item(225, "Գլխարկ", "Шапка", "հատ", "6505", CLOTH_HY, CLOTH_RU, false, "clothing"),
  item(226, "Բաճկոն", "Куртка", "հատ", "6201", CLOTH_HY, CLOTH_RU, false, "clothing"),
  item(227, "Սվիտեր", "Свитер", "հատ", "6110", CLOTH_HY, CLOTH_RU, false, "clothing"),

  // Stationery
  item(228, "Տետր", "Тетрадь", "հատ", "4820", STAT_HY, STAT_RU, false, "stationery"),
  item(229, "Գրիչ կապույտ", "Ручка шариковая синяя", "հատ", "9608", STAT_HY, STAT_RU, false, "stationery"),
  item(230, "Մատիտ", "Карандаш", "հատ", "9609", STAT_HY, STAT_RU, false, "stationery"),
  item(231, "Ռետին", "Ластик", "հատ", "4016", STAT_HY, STAT_RU, false, "stationery"),
  item(232, "Սոսինձ-մատիտ", "Клей-карандаш", "հատ", "3506", STAT_HY, STAT_RU, false, "stationery"),
  item(233, "Մկրատ", "Ножницы", "հատ", "8213", STAT_HY, STAT_RU, false, "stationery"),
  item(234, "A4 թուղթ", "Бумага A4", "հատ", "4802", STAT_HY, STAT_RU, false, "stationery"),
  item(235, "Ծրար", "Конверт", "հատ", "4817", STAT_HY, STAT_RU, false, "stationery"),
  item(236, "Ֆայլ", "Файл", "հատ", "3926", STAT_HY, STAT_RU, false, "stationery"),
  item(237, "Մարկեր", "Маркер", "հատ", "9608", STAT_HY, STAT_RU, false, "stationery"),
];
