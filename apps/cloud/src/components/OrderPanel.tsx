"use client";

import { useCallback, useEffect, useState } from "react";
import { ORDER_DAYS, formatAmdAmount, hasPermission, parseQty, type Role } from "@marketpro/shared";
import { CopyButton } from "@/components/CopyButton";
import { Icon } from "@/components/Icon";
import { useLocale } from "@/components/LocaleProvider";
import { NumberInput } from "@/components/NumberInput";
import { useAutoRefresh } from "@/components/useAutoRefresh";
import type { OrderGroup, OrderRow } from "@/lib/order-list";
import { unitLabel } from "@/lib/units";

/** Длинный список без поставщика телефону не нужен целиком. */
const SHOWN = 40;

/** Что заказать, чтобы хватило на выбранный срок. Список для поставщика копируется одной кнопкой. */
export function OrderPanel({ role, branchId }: { role: Role; branchId: string }) {
  const { t, locale } = useLocale();
  const [days, setDays] = useState<number>(7);
  const [groups, setGroups] = useState<OrderGroup[] | null>(null);
  const [error, setError] = useState("");
  /** Количество, которое человек поправил сам. */
  const [own, setOwn] = useState<Record<string, number>>({});
  const [full, setFull] = useState<Record<string, boolean>>({});
  const canCost = hasPermission(role, "cost_view");
  const query = `days=${days}&branchId=${encodeURIComponent(branchId)}&locale=${locale}`;

  const load = useCallback(async () => {
    const res = await fetch(`/api/stock/order?${query}`).catch(() => null);
    if (res?.ok) setGroups(((await res.json()) as { groups: OrderGroup[] }).groups);
    setError(res?.ok ? "" : t("error.network"));
  }, [query, t]);
  useEffect(() => {
    setOwn({});
    void load();
  }, [load]);
  useAutoRefresh(load);

  const name = (row: OrderRow) => (locale === "hy" ? row.nameHy : row.nameRu) || row.nameHy;
  const qtyOf = (row: OrderRow) => own[row.productId] ?? row.qty;
  const text = (group: OrderGroup) => group.rows.map((row, i) => `${i + 1}. ${name(row)}${row.barcode ? ` (${row.barcode})` : ""}: ${qtyOf(row)} ${unitLabel(row.unit, t)}`).join("\n");
  const sum = (group: OrderGroup) => Math.round(group.rows.reduce((total, row) => total + (row.costPriceAmd ?? 0) * qtyOf(row), 0));

  return (
    <section className="receive">
      <p className="muted">{t("ord.hint")}</p>
      <div className="plan-bar">
        <div className="chips" role="group" aria-label={t("ord.title")}>
          {ORDER_DAYS.map((n) => (
            <button key={n} type="button" className={days === n ? "active" : ""} aria-pressed={days === n} onClick={() => setDays(n)}>
              {t("ord.for").replace("{n}", String(n))}
            </button>
          ))}
        </div>
        <a className={`btn btn-ghost ${groups?.length ? "" : "disabled"}`} href={groups?.length ? `/api/stock/order?format=xlsx&${query}` : undefined} download>
          <Icon name="reports" size={18} /> Excel
        </a>
      </div>
      {error ? <p className="error" role="alert">{error}</p> : null}
      {!groups && !error ? <p className="muted">{t("common.loading")}</p> : null}
      {groups && groups.length === 0 ? <div className="card empty">{t("ord.empty")}</div> : null}
      {(groups ?? []).map((group) => (
        <div key={group.supplier} className="card order-group">
          <div className="order-head">
            <div>
              <h2>{group.supplier || t("delivery.noSupplier")}</h2>
              <p className="muted small">
                {group.phone ? <a href={`tel:${group.phone.replace(/[^+\d]/g, "")}`}>{group.phone}</a> : null}
                {group.phone ? " · " : null}
                {t("receive.positions")}: {group.rows.length}
                {canCost && sum(group) > 0 ? ` · ${t("ord.about")} ${formatAmdAmount(sum(group))} ${t("common.amd")}` : null}
              </p>
            </div>
            <CopyButton className="btn btn-ghost btn-sm" text={text(group)} />
          </div>
          {group.supplier ? null : <p className="muted small">{t("ord.noSupplier")}</p>}
          <table className="table stack plan-table">
            <thead>
              <tr>
                <th>{t("products.name")}</th>
                <th className="num">{t("products.stock")}</th>
                <th className="num">{t("ord.perDay")}</th>
                <th>{t("ord.qty")}</th>
              </tr>
            </thead>
            <tbody>
              {(full[group.supplier] ? group.rows : group.rows.slice(0, SHOWN)).map((row) => (
                <tr key={row.productId}>
                  <td>
                    <b>{name(row)}</b>
                    <div className="muted small">{row.barcode}</div>
                  </td>
                  <td className="num" data-label={t("products.stock")}>
                    <span className={`tag ${row.stockQty <= 0 ? "bad" : "warn"}`}>
                      {row.stockQty} {unitLabel(row.unit, t)}
                    </span>
                  </td>
                  <td className="num" data-label={t("ord.perDay")}>{row.perDay > 0 ? Math.max(0.1, row.perDay).toLocaleString("ru-RU", { maximumFractionDigits: 1 }) : "—"}</td>
                  <td data-label={t("ord.qty")}>
                    <span className="row">
                      <NumberInput value={qtyOf(row)} parse={parseQty} label={t("ord.qty")} onCommit={(qty) => setOwn({ ...own, [row.productId]: qty })} /> {unitLabel(row.unit, t)}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!full[group.supplier] && group.rows.length > SHOWN ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setFull({ ...full, [group.supplier]: true })}>
              {t("ord.more").replace("{n}", String(group.rows.length - SHOWN))}
            </button>
          ) : null}
        </div>
      ))}
    </section>
  );
}
