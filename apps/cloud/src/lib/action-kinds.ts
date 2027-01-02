/** Что попадает в журнал действий. Первые записывает сам сайт, остальные уже есть в чеках, сменах и на складе. */
export const ACTION_KINDS = [
  "price", "product_new", "product_edit", "product_delete",
  "return", "discount", "rule_new", "rule_edit", "rule_delete", "card_new", "card_edit", "card_delete",
  "writeoff", "receive", "count", "supplier_return", "transfer", "production", "doc_cancel",
  "shift_open", "shift_close", "cash_in", "cash_out",
  "staff_new", "staff_role", "staff_secret", "staff_remove", "settings",
] as const;
export type ActionKind = (typeof ACTION_KINDS)[number];

export const ACTION_GROUPS = {
  prices: ["price"],
  goods: ["product_new", "product_edit", "product_delete"],
  returns: ["return", "discount", "rule_new", "rule_edit", "rule_delete", "card_new", "card_edit", "card_delete"],
  stock: ["writeoff", "receive", "count", "supplier_return", "transfer", "production", "doc_cancel"],
  till: ["shift_open", "shift_close", "cash_in", "cash_out"],
  people: ["staff_new", "staff_role", "staff_secret", "staff_remove", "settings"],
} as const satisfies Record<string, readonly ActionKind[]>;
export type ActionGroup = keyof typeof ACTION_GROUPS;

/** Поля, изменение которых видно в журнале. */
export const ACTION_FIELDS = [
  "salePriceAmd", "costPriceAmd", "nameHy", "nameRu", "adgCode", "dep", "unit", "brand", "barcodes", "weightPlu",
  "role", "pin", "password", "name", "address", "phone", "taxRegime", "defaultDep", "hdmHost", "hdmPort", "hdmCrn", "useExtPOS",
  "pct", "code", "isActive", "wholesale", "wholesalePriceAmd", "wholesaleFromQty", "cashierDiscountMax", "newCardPct", "creditLimitAmd",
] as const;
export type ActionField = (typeof ACTION_FIELDS)[number];

export interface ActionChange {
  field: ActionField;
  from: string | number | boolean | null;
  to: string | number | boolean | null;
}
