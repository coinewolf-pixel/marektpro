"use client";

import { useEffect, useState } from "react";
import { useLocale } from "./LocaleProvider";

const FIRST = 100;
const NEXT = 300;

/**
 * Длинный список по частям: десять тысяч строк сразу подвесили бы браузер на телефоне.
 * Поиск идёт по всему списку, а новый запрос снова показывает начало.
 */
export function useMoreRows<T>(rows: T[], query: string): { visible: T[]; left: number; more: () => void } {
  const [limit, setLimit] = useState(FIRST);
  useEffect(() => setLimit(FIRST), [query]);
  return { visible: rows.slice(0, limit), left: Math.max(0, rows.length - limit), more: () => setLimit((n) => n + NEXT) };
}

export function MoreButton({ left, onClick }: { left: number; onClick: () => void }) {
  const { t } = useLocale();
  if (left === 0) return null;
  return (
    <p>
      <button type="button" className="btn btn-ghost" onClick={onClick}>
        {t("common.more")}: {left}
      </button>
    </p>
  );
}
