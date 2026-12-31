"use client";

import { useCallback, useEffect, useState } from "react";
import { formatAmdAmount } from "@marketpro/shared";
import { useLocale } from "@/components/LocaleProvider";
import type { MissedBarcode } from "@/lib/barcode-journal";

const SHOWN = 10;

/** Что магазины сканировали, а базы не знают. Добавленный здесь товар сразу находят все. */
export function MissedBarcodes({ api, stamp, onAdd }: { api: <T>(url: string) => Promise<T>; stamp: number; onAdd: (barcode: string) => void }) {
  const { t, locale } = useLocale();
  const [data, setData] = useState<{ items: MissedBarcode[]; online: number } | null>(null);
  const [all, setAll] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setData(await api<{ items: MissedBarcode[]; online: number }>("/api/admin/catalog/missed"));
      setError("");
    } catch (err) {
      setError((err as Error).message);
    }
  }, [api]);
  // stamp меняется, когда в базу добавили товар: он из списка уходит
  useEffect(() => void load(), [load, stamp]);

  if (error) return <p className="error">{error}</p>;
  if (!data) return null;
  const rows = all ? data.items : data.items.slice(0, SHOWN);
  return (
    <section className="card">
      <h2>
        {t("admin.missed")} <span className="count">{formatAmdAmount(data.items.length)}</span>
      </h2>
      <p className="hint">
        {t("admin.missedHint")} {t("admin.missedOnline")}: {formatAmdAmount(data.online)}.
      </p>
      {rows.length === 0 ? <p className="muted">{t("admin.missedNone")}</p> : null}
      {rows.length > 0 ? (
        <div className="table-wrap">
          <table className="table stack">
            <thead>
              <tr>
                <th>{t("admin.barcode")}</th>
                <th>{t("admin.missedAsks")}</th>
                <th>{t("admin.missedLast")}</th>
                <th aria-label={t("admin.actions")} />
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.barcode}>
                  <td>
                    <b>{row.barcode}</b>
                  </td>
                  <td data-label={t("admin.missedAsks")}>{row.asks}</td>
                  <td data-label={t("admin.missedLast")}>{new Date(row.lastAt).toLocaleString(locale === "hy" ? "hy-AM" : "ru-RU", { dateStyle: "short", timeStyle: "short" })}</td>
                  <td className="actions">
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => onAdd(row.barcode)}>
                      {t("products.add")}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {!all && data.items.length > SHOWN ? (
        <button type="button" className="btn btn-ghost" onClick={() => setAll(true)}>
          {t("admin.more")} ({formatAmdAmount(data.items.length - SHOWN)})
        </button>
      ) : null}
    </section>
  );
}
