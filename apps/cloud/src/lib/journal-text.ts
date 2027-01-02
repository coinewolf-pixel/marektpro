import { formatAmdAmount, type Role } from "@marketpro/shared";
import type { ActionChange } from "./action-kinds";
import type { CloudI18nKey } from "./i18n";
import type { JournalRow } from "./journal";
import { unitLabel } from "./units";

type Translate = (key: CloudI18nKey) => string;

const TAX_KEYS: Record<string, CloudI18nKey> = { turnover: "auth.taxTurnover", vat: "auth.taxVat", micro: "auth.taxMicro" };
export const signed = (n: number) => formatAmdAmount(n).replace("-", "−");

function valueText({ field }: ActionChange, value: NonNullable<ActionChange["from"]>, t: Translate): string {
  if (field === "salePriceAmd" || field === "costPriceAmd" || field === "wholesalePriceAmd" || field === "creditLimitAmd") return `${signed(Number(value))} ${t("common.amd")}`;
  if (field === "role") return t(`staff.${value as Role}`);
  if (field === "taxRegime") return t(TAX_KEYS[String(value)] ?? "auth.taxTurnover");
  if (field === "useExtPOS") return t(value ? "settings.useExtPosExternal" : "settings.useExtPosBuiltin");
  if (field === "pct" || field === "cashierDiscountMax" || field === "newCardPct") return `${value} %`;
  if (field === "isActive") return t(value ? "disc.on" : "disc.off");
  if (field === "unit") return unitLabel(String(value), t);
  return String(value);
}

/** «Цена: 500 ֏ → 450 ֏». У нового и удалённого видно одно значение. */
export function changeText(change: ActionChange, t: Translate): string {
  const label = t(`jf.${change.field}`);
  if (change.field === "pin" || change.field === "password") return label;
  const [from, to] = [change.from, change.to].map((value) => (value === null ? null : valueText(change, value, t)));
  return `${label}: ${from !== null && to !== null ? `${from} → ${to}` : (to ?? from ?? "—")}`;
}

/** Что именно: товар, сотрудник или документ. */
export function titleText(row: Pick<JournalRow, "kind" | "title" | "qty" | "unit">, t: Translate): string {
  if (row.kind === "product_new" && row.qty > 1) return t("jr.many").replace("{n}", String(row.qty));
  if (row.title.startsWith("mon.")) return t(row.title as CloudI18nKey);
  return row.kind === "writeoff" ? `${row.title}, ${row.qty} ${unitLabel(row.unit, t)}` : row.title;
}

export function noteText(row: Pick<JournalRow, "kind" | "note">, t: Translate): string {
  return row.kind === "shift_close" && row.note ? t("jr.differs").replace("{sum}", `${signed(Number(row.note))} ${t("common.amd")}`) : row.note;
}
