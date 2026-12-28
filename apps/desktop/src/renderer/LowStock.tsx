import { useState } from "react";
import type { Locale, StockAlert } from "@marketpro/shared";
import type { ProductRecord } from "../shared/types";
import { dt, unitLabel } from "./i18n";
import { Icon } from "./Icon";

export type StockAlerts = Map<string, StockAlert>;

/** «Осталось 4 шт · на 2 дня» или «Закончился». */
export function stockLeft(locale: Locale, product: ProductRecord, alert: StockAlert): string {
  if (alert.level === "out") return dt(locale, "low.out");
  const left = `${dt(locale, "low.left")} ${product.stockQty} ${unitLabel(locale, product.unit)}`;
  return alert.daysLeft === null ? left : `${left} · ${dt(locale, "low.days").replace("{n}", String(alert.daysLeft))}`;
}

/** Кнопка на кассе и список: что пора заказать. Продажу не блокирует. */
export function LowStock({ locale, products, alerts, name }: { locale: Locale; products: ProductRecord[]; alerts: StockAlerts; name: (p: ProductRecord) => string }) {
  const [open, setOpen] = useState(false);
  if (alerts.size === 0) return null;
  const byId = new Map(products.map((p) => [p.id, p]));
  const rows = [...alerts].flatMap(([id, alert]) => (byId.has(id) ? [{ product: byId.get(id)!, alert }] : []));
  if (rows.length === 0) return null;
  return (
    <>
      <button className="low-btn" onClick={() => setOpen(true)}>
        <Icon name="alert" size={18} /> {dt(locale, "low.title")}: {rows.length}
      </button>
      {open && (
        <div className="modal" onClick={() => setOpen(false)}>
          <div className="card" onClick={(e) => e.stopPropagation()}>
            <div className="page-head">
              <h2>{dt(locale, "low.title")}</h2>
              <button data-back className="icon-btn" aria-label={dt(locale, "pay.close")} onClick={() => setOpen(false)}><Icon name="close" size={18} /></button>
            </div>
            <div className="low-list">
              {rows.map(({ product, alert }) => (
                <div key={product.id}>
                  <b>{name(product)}</b>
                  <span className={`tag ${alert.level === "out" ? "bad" : "warn"}`}>{stockLeft(locale, product, alert)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
