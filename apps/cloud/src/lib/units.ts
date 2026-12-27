import type { CloudI18nKey } from "./i18n";

const UNIT_KEYS: Record<string, CloudI18nKey> = {
  "հատ": "unit.pcs",
  "կգ": "unit.kg",
  "գ": "unit.g",
  "լ": "unit.l",
  "մ": "unit.m",
};

/** Единица товара на языке интерфейса; в чек по-прежнему уходит армянское значение. */
export function unitLabel(unit: string, t: (key: CloudI18nKey) => string): string {
  const key = UNIT_KEYS[unit];
  return key ? t(key) : unit;
}
