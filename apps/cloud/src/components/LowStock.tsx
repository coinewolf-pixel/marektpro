"use client";

import { useEffect, useState } from "react";
import type { StockAlert } from "@marketpro/shared";
import { Icon } from "@/components/Icon";
import { useLocale } from "@/components/LocaleProvider";
import type { CloudI18nKey } from "@/lib/i18n";
import { unitLabel } from "@/lib/units";

/** «Осталось 4 шт · на 2 дн.» или «Закончился». */
export function stockLeft(t: (key: CloudI18nKey) => string, product: { stockQty: number; unit: string }, alert: StockAlert): string {
  if (alert.level === "out") return t("pos.lowOut");
  const left = `${t("pos.lowLeft")} ${product.stockQty} ${unitLabel(product.unit, t)}`;
  return alert.daysLeft === null ? left : `${left} · ${t("pos.lowDays").replace("{n}", String(alert.daysLeft))}`;
}

/** Кнопка на кассе и список того, что заканчивается. Продажу не останавливает. */
export function LowStock({ rows }: { rows: Array<{ id: string; name: string; note: string; out: boolean }> }) {
  const { t } = useLocale();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [open]);
  if (rows.length === 0) return null;
  return (
    <>
      <button type="button" className="low-btn" onClick={() => setOpen(true)}>
        <Icon name="alert" size={18} /> {t("pos.lowTitle")}: {rows.length}
      </button>
      {open ? (
        <div className="modal-back" role="dialog" aria-modal="true" aria-label={t("pos.lowTitle")} onClick={() => setOpen(false)}>
          <div className="card low-card" onClick={(e: any) => e.stopPropagation()}>
            <div className="low-head">
              <h2>{t("pos.lowTitle")}</h2>
              <button type="button" className="icon-btn" aria-label={t("common.close")} onClick={() => setOpen(false)}>
                <Icon name="close" size={18} />
              </button>
            </div>
            <ul>
              {rows.map((row) => (
                <li key={row.id}>
                  <b>{row.name}</b>
                  <span className={`tag ${row.out ? "bad" : "warn"}`}>{row.note}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}
    </>
  );
}
