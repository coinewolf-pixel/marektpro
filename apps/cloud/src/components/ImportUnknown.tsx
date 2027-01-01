"use client";

import { useLocale } from "@/components/LocaleProvider";

const SHOWN = 30;

/** Штрихкоды из файла, которые загрузились без товара: их никто не знает или каталоги сегодня не ответили. */
export function ImportUnknown({ unknown = [], later = [] }: { unknown?: string[]; later?: string[] }) {
  const { t } = useLocale();
  const list = (title: string, codes: string[]) =>
    codes.length > 0 ? (
      <p>
        {title} {codes.length} ({codes.slice(0, SHOWN).join(", ")}
        {codes.length > SHOWN ? "…" : ""})
      </p>
    ) : null;
  return (
    <>
      {list(t("import.unknown"), unknown)}
      {list(t("import.later"), later)}
    </>
  );
}
