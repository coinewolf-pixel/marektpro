import { useState } from "react";
import { formatAmdAmount, type Locale } from "@marketpro/shared";
import type { DeliveryRecord } from "../shared/types";
import { dt, unitLabel } from "./i18n";

const day = (iso: string) => new Date(iso).toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric" });

/** Приходы, принятые на этой кассе. Полный журнал и отмена ошибочного прихода в кабинете. */
export function DeliveryList({ locale, rows }: { locale: Locale; rows: DeliveryRecord[] }) {
  const [open, setOpen] = useState<string | null>(null);
  if (rows.length === 0) return null;
  return (
    <section className="deliveries">
      <h3>{dt(locale, "delivery.recent")}</h3>
      {rows.map((row) => (
        <div key={row.id} className="delivery">
          <button aria-expanded={open === row.id} onClick={() => setOpen(open === row.id ? null : row.id)}>
            <span className="muted">{day(row.createdAt)}</span>
            <b className="grow">{[row.supplier || dt(locale, "delivery.noSupplier"), row.number && `№ ${row.number}`].filter(Boolean).join(" · ")}</b>
            <span className="muted">{dt(locale, "receive.positions")}: {row.lines.length}</span>
            {row.totalAmd !== null && row.totalAmd > 0 && <strong>{formatAmdAmount(row.totalAmd)} ֏</strong>}
          </button>
          {open === row.id && (
            <ul>
              {row.lines.map((line) => (
                <li key={line.productId}>
                  <span className="grow">{(locale === "hy" ? line.nameHy : line.nameRu) || line.nameHy}</span>
                  <span>{line.qty} {unitLabel(locale, line.unit)}</span>
                  {line.costPriceAmd != null && <span className="muted">× {formatAmdAmount(line.costPriceAmd)} ֏</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
    </section>
  );
}
