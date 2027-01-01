import { TILL_GROUPS, tillGroupName, type DiscountRule } from "@marketpro/shared";
import type { CloudI18nKey, Locale } from "./i18n";

type Translate = (key: CloudI18nKey) => string;
const NAMED = 3;

export const WEEK = [1, 2, 3, 4, 5, 6, 7] as const;
export const dayKey = (day: number): CloudI18nKey => `disc.day${day as 1 | 2 | 3 | 4 | 5 | 6 | 7}`;
const day = (value: string) => value.split("-").reverse().join(".");

/** На что действует правило, словами. */
export function targetText(rule: Pick<DiscountRule, "target" | "targetIds">, t: Translate, locale: Locale, productName: (id: string) => string): string {
  if (rule.target === "all") return t("disc.target.all");
  const name = (id: string) => {
    const group = rule.target === "group" ? TILL_GROUPS.find((g) => g.id === id) : undefined;
    return rule.target === "products" ? productName(id) : group ? tillGroupName(group, locale) : id;
  };
  const names = rule.targetIds.slice(0, NAMED).map(name).join(", ");
  return rule.targetIds.length > NAMED ? `${names} ${t("disc.andMore").replace("{n}", String(rule.targetIds.length - NAMED))}` : names;
}

/** Когда и кому: «пн, вт; с 19:00 до 22:00; от 3 штук; только с картой». */
export function whenText(rule: DiscountRule, t: Translate): string {
  const parts = [
    rule.from || rule.to ? [rule.from ? t("disc.fromDay").replace("{day}", day(rule.from)) : "", rule.to ? t("disc.toDay").replace("{day}", day(rule.to)) : ""].filter(Boolean).join(" ") : "",
    rule.days.length > 0 && rule.days.length < 7 ? rule.days.map((d) => t(dayKey(d))).join(", ") : t("disc.everyDay"),
    rule.timeFrom || rule.timeTo ? t("disc.hours").replace("{from}", rule.timeFrom ?? "00:00").replace("{to}", rule.timeTo ?? "24:00") : "",
    rule.minQty !== 1 ? t("disc.fromQty").replace("{n}", String(rule.minQty)) : "",
    rule.cardOnly ? t("disc.cardOnly") : "",
  ];
  return parts.filter(Boolean).join("; ");
}
