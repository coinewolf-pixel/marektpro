import { tillGroup } from "./till-codes.js";

/** На что действует скидка. */
export const DISCOUNT_TARGETS = ["all", "group", "brand", "products"] as const;
export type DiscountTarget = (typeof DISCOUNT_TARGETS)[number];

export interface DiscountRule {
  id: string;
  name: string;
  pct: number;
  target: DiscountTarget;
  /** Разделы магазина, фирмы или товары; у «все товары» пусто. */
  targetIds: string[];
  /** ГГГГ-ММ-ДД, оба дня включительно. */
  from: string | null;
  to: string | null;
  /** 1 — понедельник, 7 — воскресенье. Пусто: каждый день. */
  days: number[];
  /** ЧЧ:ММ. Если «до» раньше «с», скидка идёт через полночь. */
  timeFrom: string | null;
  timeTo: string | null;
  /** От скольких единиц одного товара. */
  minQty: number;
  /** Только покупателю с картой. */
  cardOnly: boolean;
  isActive: boolean;
}

export interface CustomerCard {
  id: string;
  name: string;
  phone: string;
  /** Номер на карте; пусто, если покупателя находят по телефону. */
  code: string;
  pct: number;
  /** Покупает по оптовым ценам с первой штуки. Программы до 0.1.70 этого не знают. */
  wholesale?: boolean;
  /** До какой суммы ему можно дать товар в долг; пусто: нельзя. */
  creditLimitAmd?: number;
}

/** Всё, что касса знает о скидках. */
export interface Discounts {
  rules: DiscountRule[];
  customers: CustomerCard[];
  /** Сколько процентов кассир может поставить сам: 0 — нисколько (так у всех, пока владелец не разрешил), 100 — сколько угодно. */
  cashierMax: number;
  /** Скидка новой карты, которую выдали на кассе. */
  newCardPct: number;
  /** Оптовые цены: товар, цена и от скольких единиц она действует для всех (0: только оптовым покупателям). */
  wholesale?: Record<string, [priceAmd: number, fromQty: number]>;
  version: string;
}

export const NO_DISCOUNTS: Discounts = { rules: [], customers: [], cashierMax: 0, newCardPct: 0, version: "" };

/** Почему у строки такая скидка: поставил человек, карта покупателя или правило. */
export type DiscountBy = "manual" | "card" | `rule:${string}`;

const MANUAL: DiscountBy = "manual";
const YEREVAN_MS = 4 * 3_600_000;

/**
 * Закон о вреде табака (13.02.2020), ст. 5, ч. 5: любая скидка в рознице на табак, его заменители и принадлежности запрещена.
 * 4813 папиросная бумага, 8543 электронные сигареты (в рознице других товаров с этим кодом почти нет), 9614 трубки и кальяны.
 */
export const discountBanned = (adgCode: string): boolean => /^(24|4813|8543|9614)/.test(adgCode.trim());

function clock(now: number): { day: string; weekday: number; time: string } {
  const local = new Date(now + YEREVAN_MS);
  return { day: local.toISOString().slice(0, 10), weekday: local.getUTCDay() || 7, time: local.toISOString().slice(11, 16) };
}

/** Действует ли правило сейчас, по времени Еревана. */
export function ruleIsOn(rule: DiscountRule, now: number): boolean {
  const { day, weekday, time } = clock(now);
  if (!rule.isActive || rule.pct <= 0) return false;
  if ((rule.from && day < rule.from) || (rule.to && day > rule.to)) return false;
  if (rule.days.length > 0 && !rule.days.includes(weekday)) return false;
  const [from, to] = [rule.timeFrom ?? "00:00", rule.timeTo ?? "24:00"];
  return from <= to ? time >= from && time < to : time >= from || time < to;
}

export interface DiscountGoods {
  adgCode: string;
  brand?: string;
  /** Розничная цена: без неё оптовая не ставится. */
  salePriceAmd?: number;
}

const brandKey = (brand: string) => brand.trim().toLowerCase();

function covers(rule: DiscountRule, productId: string, goods: DiscountGoods): boolean {
  if (rule.target === "all") return true;
  if (rule.target === "products") return rule.targetIds.includes(productId);
  if (rule.target === "group") return rule.targetIds.includes(tillGroup(goods.adgCode).id);
  const brand = brandKey(goods.brand ?? "");
  return brand !== "" && rule.targetIds.some((name) => brandKey(name) === brand);
}

export interface DiscountLine {
  productId: string;
  qty: number;
  discountPct: number;
  discountBy?: string;
  /** Строка идёт по этой оптовой цене. Ставит только applyDiscounts. */
  wholesaleAmd?: number;
  /** Строка из заказа: о цене и скидке уже договорились, правила её не трогают. */
  orderId?: string;
}

export interface DiscountContext {
  discounts: Discounts;
  card: CustomerCard | null;
  goods: (productId: string) => DiscountGoods | undefined;
  now: number;
}

/** Строки, отложенные старой программой, причины не знают: скидку в них поставил человек. */
export const isManualDiscount = (line: Pick<DiscountLine, "discountPct" | "discountBy">): boolean => line.discountPct > 0 && (line.discountBy ?? MANUAL) === MANUAL;

/**
 * На товар по акции скидка по карте не действует, даже если по карте вышло бы дешевле: так решил владелец.
 * Акции не складываются, из нескольких действует самая большая.
 */
export function bestDiscount(line: Pick<DiscountLine, "productId" | "qty">, context: DiscountContext): { pct: number; by: DiscountBy } | null {
  const goods = context.goods(line.productId);
  if (!goods || discountBanned(goods.adgCode)) return null;
  let best: { pct: number; by: DiscountBy } | null = null;
  for (const rule of context.discounts.rules) {
    if (rule.pct <= (best?.pct ?? 0) || (rule.cardOnly && !context.card) || line.qty < rule.minQty) continue;
    if (covers(rule, line.productId, goods) && ruleIsOn(rule, context.now)) best = { pct: rule.pct, by: `rule:${rule.id}` };
  }
  return best ?? (context.card && context.card.pct > 0 ? { pct: context.card.pct, by: "card" } : null);
}

/** Оптовая цена строки: покупатель оптовый или берёт столько, сколько нужно. На табак цена ниже розничной это скидка, её нет. */
function wholesaleOf(line: Pick<DiscountLine, "productId" | "qty">, context: DiscountContext, goods: DiscountGoods | undefined): number | undefined {
  const [price, fromQty] = context.discounts.wholesale?.[line.productId] ?? [0, 0];
  if (!goods || !(price > 0) || price >= (goods.salePriceAmd ?? 0) || discountBanned(goods.adgCode)) return undefined;
  return context.card?.wholesale || (fromQty > 0 && line.qty >= fromQty) ? price : undefined;
}

/**
 * Ставит оптовые цены, акции и скидки по карте. Скидку, что поставил человек, не трогает; на табак скидки нет никогда.
 * Опт со скидкой по правилу не складывается: действует то, что дешевле для покупателя.
 */
export function applyDiscounts<T extends DiscountLine>(lines: T[], context: DiscountContext): T[] {
  return lines.map((line) => {
    if (line.orderId) return line;
    const goods = context.goods(line.productId);
    const manual = isManualDiscount(line) && !(goods && discountBanned(goods.adgCode));
    const best = manual ? null : bestDiscount(line, context);
    const offered = wholesaleOf(line, context, goods);
    const wholesale = offered !== undefined && (!best || offered <= goods!.salePriceAmd! * (1 - best.pct / 100)) ? offered : undefined;
    const rule = wholesale === undefined ? best : null;
    const pct = manual ? line.discountPct : (rule?.pct ?? 0);
    const by = manual ? line.discountBy : rule?.by;
    if (line.discountPct === pct && line.discountBy === by && line.wholesaleAmd === wholesale) return line;
    const { discountBy: _by, wholesaleAmd: _price, ...rest } = line;
    return { ...rest, discountPct: pct, ...(by ? { discountBy: by } : {}), ...(wholesale === undefined ? {} : { wholesaleAmd: wholesale }) } as T;
  });
}

export type DiscountProblem = "DISCOUNT_TOBACCO" | "DISCOUNT_LIMIT";

/** Проверка перед печатью. Ограничение касается кассира, владелец и менеджер ставят любую скидку. */
export function discountProblem(line: DiscountLine, adgCode: string, options: { cashier: boolean; cashierMax: number }): DiscountProblem | null {
  if (line.discountPct <= 0) return null;
  if (discountBanned(adgCode)) return "DISCOUNT_TOBACCO";
  return options.cashier && isManualDiscount(line) && line.discountPct > options.cashierMax ? "DISCOUNT_LIMIT" : null;
}

/** Название скидки под товаром. */
export function discountName(by: string | undefined, rules: readonly Pick<DiscountRule, "id" | "name">[]): string | null {
  return by?.startsWith("rule:") ? (rules.find((rule) => `rule:${rule.id}` === by)?.name ?? null) : null;
}

/** У покупателя есть скидка по карте, но на этой строке работает акция: кассир должен видеть, почему карта не сработала. */
export const promoOverCard = (line: Pick<DiscountLine, "discountBy">, card: CustomerCard | null): boolean => Boolean(card && card.pct > 0 && line.discountBy?.startsWith("rule:"));

const digits = (text: string) => text.replace(/\D/g, "");
/** Армянский номер: +374 77 123456, 077123456 и 77123456 это один телефон. */
export const phoneKey = (phone: string): string => digits(phone).replace(/^(00)?374/, "").replace(/^0/, "");

/** Покупатель по номеру карты: целиком, как считал сканер. */
export const cardByCode = (customers: readonly CustomerCard[], code: string): CustomerCard | undefined =>
  code.trim() ? customers.find((c) => c.code !== "" && c.code.toLowerCase() === code.trim().toLowerCase()) : undefined;

/** Новый код покупателя: шесть цифр. Коды товаров короче, штрихкоды длиннее, так что спутать их нельзя. */
export function newCustomerCode(customers: readonly Pick<CustomerCard, "code">[], random: () => number = Math.random): string {
  const taken = new Set(customers.map((c) => c.code.trim()));
  for (;;) {
    const code = String(100_000 + Math.floor(random() * 900_000));
    if (!taken.has(code)) return code;
  }
}

/** Поиск на кассе: по имени, телефону или номеру карты. */
export function findCustomers(customers: readonly CustomerCard[], query: string): CustomerCard[] {
  const text = query.trim().toLowerCase();
  if (!text) return [];
  const phone = phoneKey(text);
  return customers.filter((c) => c.name.toLowerCase().includes(text) || c.code.toLowerCase().startsWith(text) || (phone.length >= 3 && phoneKey(c.phone).includes(phone)));
}
