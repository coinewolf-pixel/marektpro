export type Locale = "hy" | "ru";

export const I18N = {
  hy: {
    "app.name": "MarketPro",
    "pos.title": "Դրամարկղ",
    "pos.scanPlaceholder": "Սկանավորեք շտրիխկոդը կամ որոնեք ապրանքը…",
    "pos.checkout": "Վճարել",
    "pos.cash": "Կանխիկ",
    "pos.card": "Քարտ",
    "pos.mixed": "Խառը վճարում",
    "pos.holdQueue": "Հետաձգել կտրոնը",
    "pos.resumeQueue": "Վերականգնել կտրոնը",
    "pos.return": "Վերադարձ",
    "pos.cashIn": "Կանխիկի մուտք",
    "pos.cashOut": "Կանխիկի ելք",
    "pos.xReport": "X-հաշվետվություն",
    "pos.zReport": "Z-հաշվետվություն",
    "sync.offline": "Ավտոնոմ ռեժիմ (տվյալները կուղարկվեն կապի վերականգնման դեպքում)",
    "sync.online": "Սինխրոնիզացված է",
    "error.missingAtgCode": "Ապրանքի համար նշված չէ ԱՏԳ ԱԱ կոդը — ՀԴՄ տպումը արգելափակված է",
    "error.hdmOffline": "ՀԴՄ սարքը անհասանելի է տեղական ցանցում",
    "error.forbidden": "Դուք չունեք այս գործողության իրավունք",
  },
  ru: {
    "app.name": "MarketPro",
    "pos.title": "Касса",
    "pos.scanPlaceholder": "Отсканируйте штрихкод или найдите товар…",
    "pos.checkout": "Оплатить",
    "pos.cash": "Наличные",
    "pos.card": "Карта",
    "pos.mixed": "Смешанная оплата",
    "pos.holdQueue": "Отложить чек",
    "pos.resumeQueue": "Восстановить чек",
    "pos.return": "Возврат",
    "pos.cashIn": "Внесение наличных",
    "pos.cashOut": "Изъятие наличных",
    "pos.xReport": "X-отчёт",
    "pos.zReport": "Z-отчёт",
    "sync.offline": "Офлайн-режим (данные отправятся при восстановлении сети)",
    "sync.online": "Синхронизировано",
    "error.missingAtgCode": "У товара не указан код ԱՏԳ ԱԱ — печать чека ՀԴՄ заблокирована",
    "error.hdmOffline": "Аппарат ՀԴՄ недоступен в локальной сети",
    "error.forbidden": "У вас нет прав для выполнения этого действия",
  },
} as const;

export type I18nKey = keyof typeof I18N.hy;

export function t(locale: Locale, key: I18nKey): string {
  return I18N[locale][key];
}
