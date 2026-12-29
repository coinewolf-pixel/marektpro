export type Locale = "hy" | "ru";

export const I18N = {
  hy: {
    "app.name": "MarketPro",
    "pos.title": "Դրամարկղ",
    "till.numbered": "Դրամարկղ",
    "pos.scanPlaceholder": "Սկանավորեք շտրիխկոդը կամ որոնեք ապրանքը…",
    "pos.checkout": "Վճարել",
    "pos.cash": "Կանխիկ",
    "pos.card": "Քարտ",
    "pos.mixed": "Խառը վճարում",
    "pos.holdQueue": "Հետաձգել կտրոնը",
    "pos.resumeQueue": "Վերականգնել կտրոնը",
    "pos.return": "Վերադարձ",
    "slip.receipt": "Կտրոն",
    "slip.total": "Ընդամենը",
    "slip.tendered": "Ստացված",
    "slip.change": "Մանր",
    "pos.cashIn": "Կանխիկի մուտք",
    "pos.cashOut": "Կանխիկի ելք",
    "pos.xReport": "X-հաշվետվություն",
    "pos.zReport": "Z-հաշվետվություն",
    "sync.offline": "Ավտոնոմ ռեժիմ (տվյալները կուղարկվեն կապի վերականգնման դեպքում)",
    "sync.online": "Սինխրոնիզացված է",
    "error.missingAtgCode": "Ապրանքի համար նշված չէ ԱՏԳ ԱԱ կոդը — ՀԴՄ տպումը արգելափակված է",
    "error.hdmOffline": "ՀԴՄ սարքը անհասանելի է տեղական ցանցում",
    "error.forbidden": "Դուք չունեք այս գործողության իրավունք",
    "products.quickTile": "Արագ կոճակ դրամարկղում",
    "products.edit": "Խմբագրել",
    "products.autocomplete": "Որոնել ընդհանուր կատալոգում",
    "pos.quickTiles": "Արագ կոճակներ",
    "pos.quickTilesEmpty": "Արագ կոճակներ դեռ չկան։ Ապրանքներ բաժնում միացրեք «Արագ կոճակ դրամարկղում» հաճախ վաճառվող կամ առանց շտրիխկոդի ապրանքների համար։",
    "admin.importCatalog": "Ներմուծել CSV / Excel",
    "admin.downloadTemplate": "Ներբեռնել CSV ձևանմուշ",
    "admin.catalogImportHint": "Սյուներ՝ barcode, nameHy, nameRu, atgCode, unit, categoryHy, categoryRu, defaultQuickTile",
    "admin.barcode": "Շտրիխկոդ",
    "admin.categoryHy": "Կատեգորիա (հայ.)",
    "admin.categoryRu": "Կատեգորիա (ռուս.)",
    "products.empty": "Խանութի պահեստը դատարկ է։ Ավելացրեք իրական ապրանքներ՝ ընդհանուր կատալոգից որոնելով։",
  },
  ru: {
    "app.name": "MarketPro",
    "pos.title": "Касса",
    "till.numbered": "Касса",
    "pos.scanPlaceholder": "Отсканируйте штрихкод или найдите товар…",
    "pos.checkout": "Оплатить",
    "pos.cash": "Наличные",
    "pos.card": "Карта",
    "pos.mixed": "Смешанная оплата",
    "pos.holdQueue": "Отложить чек",
    "pos.resumeQueue": "Восстановить чек",
    "pos.return": "Возврат",
    "slip.receipt": "Чек",
    "slip.total": "Итого",
    "slip.tendered": "Получено",
    "slip.change": "Сдача",
    "pos.cashIn": "Внесение наличных",
    "pos.cashOut": "Изъятие наличных",
    "pos.xReport": "X-отчёт",
    "pos.zReport": "Z-отчёт",
    "sync.offline": "Офлайн-режим (данные отправятся при восстановлении сети)",
    "sync.online": "Синхронизировано",
    "error.missingAtgCode": "У товара не указан код ԱՏԳ ԱԱ — печать чека ՀԴՄ заблокирована",
    "error.hdmOffline": "Аппарат ՀԴՄ недоступен в локальной сети",
    "error.forbidden": "У вас нет прав для выполнения этого действия",
    "products.quickTile": "Быстрая кнопка на кассе",
    "products.edit": "Редактировать",
    "products.autocomplete": "Искать в общем каталоге",
    "pos.quickTiles": "Быстрые кнопки",
    "pos.quickTilesEmpty": "Быстрых кнопок пока нет. В разделе «Товары» включите «Быстрая кнопка на кассе» для частых товаров или товаров без штрихкода.",
    "admin.importCatalog": "Импорт CSV / Excel",
    "admin.downloadTemplate": "Скачать шаблон CSV",
    "admin.catalogImportHint": "Столбцы: barcode, nameHy, nameRu, atgCode, unit, categoryHy, categoryRu, defaultQuickTile",
    "admin.barcode": "Штрихкод",
    "admin.categoryHy": "Категория (арм.)",
    "admin.categoryRu": "Категория (рус.)",
    "products.empty": "Склад магазина пуст. Добавьте реальные товары, найдя их в общем каталоге.",
  },
} as const;

export type I18nKey = keyof typeof I18N.hy;

export function t(locale: Locale, key: I18nKey): string {
  return I18N[locale][key];
}

/** Кассы создаются сами с именем «Till 2»: на экране оно показывается словом на языке человека. Своё имя кассы не меняется. */
export function tillName(name: string, locale: Locale): string {
  const auto = /^Till (\d+)$/.exec(name.trim());
  return auto ? `${t(locale, "till.numbered")} ${auto[1]}` : name;
}
