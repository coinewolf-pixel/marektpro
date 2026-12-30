"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { formatAmdAmount, hasPermission, type Role } from "@marketpro/shared";
import { BranchFilter, readStoredBranch } from "@/components/BranchFilter";
import { Icon } from "@/components/Icon";
import { useLocale } from "@/components/LocaleProvider";
import { MoreButton, useMoreRows } from "@/components/MoreRows";
import { useAutoRefresh } from "@/components/useAutoRefresh";
import type { CloudI18nKey } from "@/lib/i18n";
import { PERIODS, periodOf, type Period, type PeriodId } from "@/lib/period";
import {
  CASHIER_COLUMNS,
  GOODS_GROUPS,
  PURCHASE_COLUMNS,
  SUPPLIER_COLUMNS,
  dayColumns,
  goodsColumns,
  goodsLines,
  stockColumns,
  totalOf,
  type Column,
  type GoodsGroup,
} from "@/lib/report-tables";
import type { PurchaseRow, SalesReport, StockRow, SupplierRow } from "@/lib/reports";
import { unitLabel } from "@/lib/units";

type Tab = "days" | "goods" | "stock" | "suppliers";

const PERIOD_KEYS: Record<PeriodId, CloudI18nKey> = {
  today: "rep.today", yesterday: "rep.yesterday", week: "rep.week", month: "rep.month", lastMonth: "rep.lastMonth", quarter: "rep.quarter", year: "rep.year",
};
const GROUP_KEYS: Record<GoodsGroup, CloudI18nKey> = { product: "rep.product", brand: "rep.brand", adg: "rep.adg", dep: "rep.dep" };
const TAB_KEYS: Record<Tab, CloudI18nKey> = { days: "rep.tabDays", goods: "rep.tabGoods", stock: "rep.tabStock", suppliers: "rep.tabSuppliers" };

function show(value: string | number | null, kind: Column<unknown>["kind"]): string {
  if (value === null || value === "") return "—";
  if (typeof value === "string") return value;
  if (kind === "percent") return `${(value * 100).toFixed(1).replace(".", ",")} %`;
  return kind === "qty" ? String(value).replace(".", ",") : formatAmdAmount(value);
}

/** Таблица отчёта: те же колонки, что в Excel, итог первой строкой, чтобы не листать до конца. */
function ReportTable<T>({ rows, columns, rowKey, note, query = "", empty }: { rows: T[]; columns: Column<T>[]; rowKey: (row: T, i: number) => string; note?: (row: T) => string; query?: string; empty: string }) {
  const { t } = useLocale();
  const { visible, left, more } = useMoreRows(rows, query);
  if (rows.length === 0) return <div className="card empty">{empty}</div>;
  const cls = (c: Column<T>) => (c.kind === "text" ? "" : "num");
  return (
    <>
      <div className="table-wrap">
        <table className="table stack report">
          <thead>
            <tr>
              {columns.map((c) => (
                <th key={c.label} className={cls(c)}>
                  {t(c.label)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {columns.some((c) => c.sum) ? (
              <tr className="total">
                {columns.map((c, i) => (
                  <td key={c.label} data-label={i === 0 ? undefined : t(c.label)} className={`${cls(c)} ${i > 0 && !c.sum ? "wide-only" : ""}`}>
                    {i === 0 ? t("rep.total") : c.sum ? show(totalOf(rows, c), c.kind) : ""}
                  </td>
                ))}
              </tr>
            ) : null}
            {visible.map((row, i) => (
              <tr key={rowKey(row, i)}>
                {columns.map((c, n) => (
                  <td key={c.label} data-label={n === 0 ? undefined : t(c.label)} className={cls(c)}>
                    {n === 0 ? (
                      <>
                        <b>{show(c.value(row), c.kind)}</b>
                        {note?.(row) ? <div className="muted small">{note(row)}</div> : null}
                      </>
                    ) : (
                      show(c.value(row), c.kind)
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <MoreButton left={left} onClick={more} />
    </>
  );
}

export default function ReportsPage() {
  const { t, locale } = useLocale();
  const [role, setRole] = useState<Role | null>(null);
  const [preset, setPreset] = useState<PeriodId | null>("month");
  const [period, setPeriod] = useState<Period>(() => periodOf("month"));
  const [branchId, setBranchId] = useState("all");
  const [tab, setTab] = useState<Tab>("days");
  const [group, setGroup] = useState<GoodsGroup>("product");
  const [q, setQ] = useState("");
  const [sales, setSales] = useState<SalesReport | null>(null);
  const [stock, setStock] = useState<StockRow[] | null>(null);
  const [purchases, setPurchases] = useState<{ suppliers: SupplierRow[]; deliveries: PurchaseRow[] } | null>(null);
  const [error, setError] = useState("");
  const canCost = role ? hasPermission(role, "cost_view") : false;
  const unit = useCallback((value: string) => unitLabel(value, t), [t]);

  useEffect(() => {
    setBranchId(readStoredBranch());
    void fetch("/api/auth/me")
      .then((r) => r.json())
      .then((me: { user?: { role: Role } }) => setRole(me.user?.role ?? null))
      .catch(() => undefined);
  }, []);

  const query = `from=${period.from}&to=${period.to}&locale=${locale}${branchId === "all" ? "" : `&branchId=${encodeURIComponent(branchId)}`}`;
  const valid = Boolean(period.from && period.to && period.from <= period.to);

  const load = useCallback(async () => {
    if (!valid) return;
    const get = async <T,>(view: string): Promise<T | null> => {
      const res = await fetch(`/api/reports?view=${view}&${query}`).catch(() => null);
      setError(res?.ok ? "" : t(res?.status === 400 ? "rep.badPeriod" : "error.network"));
      return res?.ok ? ((await res.json()) as T) : null;
    };
    const report = await get<SalesReport>("sales");
    if (report) setSales(report);
    if (tab === "stock") {
      const found = await get<{ rows: StockRow[] }>("stock");
      if (found) setStock(found.rows);
    }
    if (tab === "suppliers") {
      const found = await get<NonNullable<typeof purchases>>("purchases");
      if (found) setPurchases(found);
    }
  }, [query, tab, valid, t]);
  useEffect(() => {
    setStock(null);
    setPurchases(null);
  }, [query]);
  useEffect(() => {
    void load();
  }, [load]);
  useAutoRefresh(load);

  const needle = q.trim().toLowerCase();
  const lines = useMemo(() => goodsLines(sales?.goods ?? [], group, locale, unit), [sales, group, locale, unit]);
  const goods = lines.filter((row) => `${row.name} ${row.note}`.toLowerCase().includes(needle));
  const stockRows = (stock ?? []).filter((row) => `${row.sku} ${row.nameHy} ${row.nameRu} ${row.brand} ${row.adgCode}`.toLowerCase().includes(needle));
  const money = (n: number | null) => (n === null ? "—" : `${formatAmdAmount(n)} ${t("common.amd")}`);
  const totals = sales?.totals;
  const tabs = (["days", "goods", "stock", "suppliers"] as Tab[]).filter((id) => id !== "suppliers" || canCost);

  return (
    <div className="page">
      <div className="page-head">
        <h1>{t("app.reports")}</h1>
        <div className="filters">
          <BranchFilter value={branchId} onChange={setBranchId} />
          <a className={`btn btn-primary ${valid ? "" : "disabled"}`} href={valid ? `/api/reports?format=xlsx&${query}` : undefined} download>
            <Icon name="reports" size={18} /> {t("rep.excel")}
          </a>
        </div>
      </div>

      <div className="report-period">
        <div className="chips" role="group" aria-label={t("rep.period")}>
          {PERIODS.map((id) => (
            <button
              key={id}
              type="button"
              className={preset === id ? "active" : ""}
              aria-pressed={preset === id}
              onClick={() => {
                setPreset(id);
                setPeriod(periodOf(id));
              }}
            >
              {t(PERIOD_KEYS[id])}
            </button>
          ))}
        </div>
        <div className="row dates">
          {(["from", "to"] as const).map((side) => (
            <input
              key={side}
              type="date"
              aria-label={t(side === "from" ? "rep.from" : "rep.to")}
              value={period[side]}
              onChange={(e: any) => {
                setPreset(null);
                setPeriod({ ...period, [side]: e.target.value });
              }}
            />
          ))}
        </div>
      </div>
      {error || !valid ? <p className="error">{error || t("rep.badPeriod")}</p> : null}

      {totals ? (
        <div className="stats">
          <div className="stat main">
            <span>{t("rep.net")}</span>
            <b>{money(totals.netAmd)}</b>
          </div>
          <div className="stat">
            <span>
              <Icon name="cash" /> {t("rep.cash")}
            </span>
            <b>{money(totals.cashAmd)}</b>
          </div>
          <div className="stat">
            <span>
              <Icon name="card" /> {t("rep.card")}
            </span>
            <b>{money(totals.cardAmd)}</b>
          </div>
          <div className="stat">
            <span>{t("rep.returns")}</span>
            <b>{money(totals.returnsAmd)}</b>
          </div>
          {canCost ? (
            <div className="stat">
              <span>{t("rep.profit")}</span>
              <b>{money(totals.profitAmd)}</b>
              {(totals.noCostAmd ?? 0) > 0 ? <small className="warn-text">{t("rep.noCostHint").replace("{sum}", money(totals.noCostAmd).replace(/\s/g, "\u00a0"))}</small> : null}
            </div>
          ) : null}
        </div>
      ) : (
        <p className="muted">{t("common.loading")}</p>
      )}

      <div className="segmented wide" role="tablist">
        {tabs.map((id) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? "active" : ""} onClick={() => setTab(id)}>
            {t(TAB_KEYS[id])}
          </button>
        ))}
      </div>

      {tab === "goods" || tab === "stock" ? (
        <label className="search-box">
          <Icon name="search" />
          <input placeholder={t("products.search")} aria-label={t("products.search")} value={q} onChange={(e: any) => setQ(e.target.value)} />
        </label>
      ) : null}

      {tab === "days" && sales ? (
        <>
          <ReportTable rows={sales.days} columns={dayColumns(sales.days)} rowKey={(r) => `${r.day}${r.branch}${r.till}`} empty={t("rep.empty")} />
          {sales.cashiers.length > 1 ? (
            <>
              <h2>{t("rep.tabCashiers")}</h2>
              <ReportTable rows={sales.cashiers} columns={CASHIER_COLUMNS} rowKey={(r) => r.cashierId} empty="" />
            </>
          ) : null}
        </>
      ) : null}
      {tab === "goods" && sales ? (
        <>
          <div className="chips" role="group" aria-label={t("rep.groupBy")}>
            {GOODS_GROUPS.map((id) => (
              <button key={id} type="button" className={group === id ? "active" : ""} aria-pressed={group === id} onClick={() => setGroup(id)}>
                {t(GROUP_KEYS[id])}
              </button>
            ))}
          </div>
          <ReportTable rows={goods} columns={goodsColumns(group, canCost)} rowKey={(r) => r.key} note={(r) => r.note} query={`${q}${group}`} empty={t("rep.empty")} />
        </>
      ) : null}
      {tab === "stock" ? (
        stock ? (
          <>
            <p className="hint">{t("rep.stockHint")}</p>
            <ReportTable
              rows={stockRows}
              columns={stockColumns(canCost, locale, unit, stock).filter((c) => c.label !== "rep.unit")}
              rowKey={(r) => r.productId}
              note={(r) => [r.sku, unit(r.unit), r.approx ? t("rep.approx") : ""].filter(Boolean).join(" · ")}
              query={q}
              empty={t("rep.empty")}
            />
          </>
        ) : (
          <p className="muted">{t("common.loading")}</p>
        )
      ) : null}
      {tab === "suppliers" ? (
        purchases ? (
          <>
            <ReportTable rows={purchases.suppliers} columns={SUPPLIER_COLUMNS(t("delivery.noSupplier"))} rowKey={(r) => r.supplier} empty={t("rep.emptyPurchases")} />
            {purchases.deliveries.length > 0 ? (
              <>
                <h2>{t("rep.tabInvoices")}</h2>
                <ReportTable rows={purchases.deliveries} columns={PURCHASE_COLUMNS(t("delivery.noSupplier"))} rowKey={(r) => r.id} empty="" />
              </>
            ) : null}
          </>
        ) : (
          <p className="muted">{t("common.loading")}</p>
        )
      ) : null}
    </div>
  );
}
