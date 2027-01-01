"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { formatAmdAmount, hasPermission, parseQty, searchGoods, type Role } from "@marketpro/shared";
import { ConfirmButton } from "@/components/ConfirmButton";
import { Icon } from "@/components/Icon";
import { useLocale } from "@/components/LocaleProvider";
import { MoreButton, useMoreRows } from "@/components/MoreRows";
import { NumberInput } from "@/components/NumberInput";
import type { BranchOption } from "@/components/BranchFilter";
import type { CabinetProduct } from "@/components/ProductDrawer";
import { useAutoRefresh } from "@/components/useAutoRefresh";
import { EXPIRY_DAYS } from "@/lib/expiry-days";
import type { ExpiringRow } from "@/lib/expiry";
import { unitLabel } from "@/lib/units";

const day = (iso: string) => iso.split("-").reverse().join(".");

/** Что скоро испортится: продать первым, вернуть поставщику или списать. */
export function ExpiryPanel({ role, products, branches, branchId, onChanged }: { role: Role; products: CabinetProduct[]; branches: BranchOption[]; branchId: string; onChanged: () => Promise<void> }) {
  const { t, locale } = useLocale();
  const [days, setDays] = useState<number>(30);
  const [rows, setRows] = useState<ExpiringRow[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  /** Сколько нашли на полке на самом деле, если не столько, сколько посчитала программа. */
  const [found, setFound] = useState<Record<string, number>>({});
  const query = `days=${days}&branchId=${encodeURIComponent(branchId)}&locale=${locale}`;
  const canCost = hasPermission(role, "cost_view");

  const load = useCallback(async () => {
    const res = await fetch(`/api/stock/expiry?${query}`).catch(() => null);
    if (res?.ok) setRows(((await res.json()) as { rows: ExpiringRow[] }).rows);
    setError(res?.ok ? "" : t("error.network"));
  }, [query, t]);
  useEffect(() => {
    void load();
  }, [load]);
  useAutoRefresh(load);

  async function send(body: object): Promise<boolean> {
    if (busy) return false;
    setBusy(true);
    const res = await fetch("/api/stock/expiry", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, locale }) }).catch(() => null);
    setBusy(false);
    if (!res?.ok) {
      const answer = (await res?.json().catch(() => null)) as { messageHy?: string; messageRu?: string } | null;
      setError((locale === "hy" ? answer?.messageHy : answer?.messageRu) || t(res ? "common.error" : "error.network"));
      return false;
    }
    await Promise.all([load(), onChanged()]);
    return true;
  }

  const left = (row: ExpiringRow) => (row.daysLeft < 0 ? t("exp.over") : row.daysLeft === 0 ? t("exp.today") : t("exp.left").replace("{n}", String(row.daysLeft)));
  const cost = (rows ?? []).reduce((sum, row) => sum + (row.costAmd ?? 0), 0);
  const { visible, left: hidden, more } = useMoreRows(rows ?? [], query);

  return (
    <section className="receive">
      <p className="muted">{t("exp.hint")}</p>
      <div className="plan-bar">
        <div className="chips" role="group" aria-label={t("exp.title")}>
          {EXPIRY_DAYS.map((n) => (
            <button key={n} type="button" className={days === n ? "active" : ""} aria-pressed={days === n} onClick={() => setDays(n)}>
              {t("exp.days").replace("{n}", String(n))}
            </button>
          ))}
        </div>
        <button type="button" className={`btn ${adding ? "btn-ghost" : "btn-primary"}`} onClick={() => setAdding(!adding)}>
          {t(adding ? "common.close" : "exp.add")}
        </button>
        <a className={`btn btn-ghost ${rows?.length ? "" : "disabled"}`} href={rows?.length ? `/api/stock/expiry?format=xlsx&${query}` : undefined} download>
          <Icon name="reports" size={18} /> Excel
        </a>
      </div>
      {adding ? <AddBatch {...{ products, branches, branchId, busy }} onAdd={async (body) => (await send({ action: "add", ...body })) && setAdding(false)} /> : null}
      {error ? <p className="error" role="alert">{error}</p> : null}
      {!rows && !error ? <p className="muted">{t("common.loading")}</p> : null}
      {rows && rows.length === 0 ? <div className="card empty">{t("exp.empty")}</div> : null}
      {rows && rows.length > 0 ? (
        <>
          {canCost && cost > 0 ? (
            <p>
              {t("exp.cost")}: <b>{formatAmdAmount(cost)} {t("common.amd")}</b>
            </p>
          ) : null}
          <div className="table-wrap">
            <table className="table stack plan-table">
              <thead>
                <tr>
                  <th>{t("products.name")}</th>
                  <th>{t("exp.until")}</th>
                  <th>{t("exp.onShelf")}</th>
                  <th aria-label={t("exp.writeoff")} />
                </tr>
              </thead>
              <tbody>
                {visible.map((row) => {
                  const qty = found[row.id] ?? row.leftQty;
                  return (
                    <tr key={row.id}>
                      <td>
                        <b>{(locale === "hy" ? row.nameHy : row.nameRu) || row.nameHy}</b>
                        <div className="muted small">{[row.barcode, row.branch].filter(Boolean).join(" · ")}</div>
                      </td>
                      <td data-label={t("exp.until")}>
                        {day(row.expiresOn)} <span className={`tag ${row.daysLeft < 0 ? "bad" : row.daysLeft <= 7 ? "warn" : ""}`}>{left(row)}</span>
                      </td>
                      <td data-label={t("exp.onShelf")}>
                        <span className="row">
                          <NumberInput value={qty} parse={parseQty} label={t("exp.onShelf")} onCommit={(value) => setFound({ ...found, [row.id]: value })} /> {unitLabel(row.unit, t)}
                        </span>
                      </td>
                      <td className="actions">
                        <ConfirmButton className="btn btn-ghost btn-sm" label={t("exp.gone")} sure={t("exp.goneSure")} disabled={busy} onConfirm={() => void send({ action: "close", id: row.id, branchId: row.branchId })}>
                          {t("exp.gone")}
                        </ConfirmButton>
                        <ConfirmButton className="btn btn-ghost btn-sm" label={t("exp.writeoff")} sure={t("exp.writeoffSure").replace("{n}", `${qty} ${unitLabel(row.unit, t)}`)} disabled={busy} onConfirm={() => void send({ action: "writeoff", id: row.id, qty, branchId: row.branchId })}>
                          {t("exp.writeoff")}
                        </ConfirmButton>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <MoreButton left={hidden} onClick={more} />
        </>
      ) : null}
    </section>
  );
}

/** Срок товара, который принят раньше и уже стоит на полке. */
function AddBatch({ products, branches, branchId, busy, onAdd }: {
  products: CabinetProduct[];
  branches: BranchOption[];
  branchId: string;
  busy: boolean;
  onAdd: (body: { productId: string; expiresOn: string; qty: number; branchId?: string }) => Promise<unknown>;
}) {
  const { t, locale } = useLocale();
  const [q, setQ] = useState("");
  const [product, setProduct] = useState<CabinetProduct | null>(null);
  const [expiresOn, setExpiresOn] = useState("");
  const [qty, setQty] = useState(1);
  const [place, setPlace] = useState("");
  const name = (p: CabinetProduct) => (locale === "hy" ? p.nameHy : p.nameRu) || p.nameHy;
  const matches = q.trim().length < 2 ? [] : searchGoods(q, products).slice(0, 8);
  const branch = place || (branchId === "all" ? (branches[0]?.id ?? "") : branchId);

  return (
    <form
      className="card plan-add"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        if (product && expiresOn) void onAdd({ productId: product.id, expiresOn, qty, branchId: branch || undefined });
      }}
    >
      <div className="field grow">
        {t("products.name")}
        {product ? (
          <button type="button" className="btn btn-ghost" onClick={() => setProduct(null)}>
            {name(product)} <Icon name="close" size={16} />
          </button>
        ) : (
          <div className="scanbox">
            <label className="search-box">
              <Icon name="search" />
              <input autoFocus autoComplete="off" placeholder={t("products.search")} aria-label={t("products.search")} value={q} onChange={(e: any) => setQ(e.target.value)} onKeyDown={(e: any) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                if (matches.length === 1) setProduct(matches[0]!);
              }} />
            </label>
            {matches.length > 0 ? (
              <div className="scan-matches">
                {matches.map((p) => (
                  <button key={p.id} type="button" onClick={() => { setProduct(p); setQty(Math.max(1, p.stockQty)); }}>
                    <b>{name(p)}</b>
                    <span className="muted small">{p.barcodes[0] ?? p.sku}</span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        )}
      </div>
      <label className="field">
        {t("exp.until")}
        <input type="date" required value={expiresOn} onChange={(e: any) => setExpiresOn(e.target.value)} />
      </label>
      <div className="field">
        {t("stock.qty")}
        <NumberInput value={qty} parse={parseQty} label={t("stock.qty")} onCommit={setQty} />
      </div>
      {branches.length > 1 ? (
        <label className="field">
          {t("receive.branch")}
          <select value={branch} onChange={(e: any) => setPlace(e.target.value)}>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <button type="submit" className="btn btn-primary" disabled={busy || !product || !expiresOn}>
        {t("common.save")}
      </button>
    </form>
  );
}
