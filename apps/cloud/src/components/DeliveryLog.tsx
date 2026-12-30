"use client";

import { useCallback, useEffect, useState } from "react";
import { formatAmdAmount, lineMoney, parseQty, roundQty } from "@marketpro/shared";
import { ConfirmButton } from "@/components/ConfirmButton";
import { NumberInput } from "@/components/NumberInput";
import { useAutoRefresh } from "@/components/useAutoRefresh";
import { useLocale } from "@/components/LocaleProvider";
import { branchQuery } from "@/components/BranchFilter";
import { unitLabel } from "@/lib/units";
import type { DeliveryLine } from "@/lib/domain";
import type { Delivery } from "@/lib/types";

export type DeliveryRow = Omit<Delivery, "totalAmd"> & { totalAmd: number | null };

export async function fetchDeliveries(branchId: string): Promise<DeliveryRow[] | null> {
  const res = await fetch(`/api/deliveries${branchQuery(branchId)}`).catch(() => null);
  return res?.ok ? ((await res.json()) as { deliveries: DeliveryRow[] }).deliveries : null;
}

const day = (iso: string) => new Date(iso).toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric" });

/** Журнал приходов: от кого, по какой накладной, что и на сколько. */
export function DeliveryLog({ branchId, onChanged }: { branchId: string; onChanged: () => Promise<void> }) {
  const { t, locale } = useLocale();
  const [rows, setRows] = useState<DeliveryRow[] | null>(null);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [lines, setLines] = useState<DeliveryLine[] | null>(null);
  /** Возврат поставщику: сколько каждого товара; `null`: не возвращаем. */
  const [back, setBack] = useState<{ batchId: string; qty: Record<string, number> } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const found = await fetchDeliveries(branchId);
    if (found) setRows(found);
    setError(found ? "" : t("error.network"));
  }, [branchId, t]);
  useEffect(() => {
    void load();
  }, [load]);
  useAutoRefresh(load);

  async function show(id: string) {
    setLines(null);
    setBack(null);
    if (open === id) return setOpen(null);
    setOpen(id);
    const res = await fetch(`/api/deliveries/${id}`).catch(() => null);
    if (res?.ok) setLines(((await res.json()) as { lines: DeliveryLine[] }).lines);
    else setError(t("error.network"));
  }

  async function sendBack(id: string) {
    if (!back || busy) return;
    setBusy(true);
    const res = await fetch(`/api/deliveries/${id}/return`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ batchId: back.batchId, lines: Object.entries(back.qty).flatMap(([productId, qty]) => (qty > 0 ? [{ productId, qty }] : [])) }),
    }).catch(() => null);
    setBusy(false);
    if (!res?.ok) {
      const body = (await res?.json().catch(() => null)) as { messageHy?: string; messageRu?: string } | null;
      return setError((locale === "hy" ? body?.messageHy : body?.messageRu) || t(res ? "common.error" : "error.network"));
    }
    setError("");
    setOpen(null);
    await show(id);
    await Promise.all([load(), onChanged()]);
  }

  async function cancel(id: string) {
    const res = await fetch(`/api/deliveries/${id}`, { method: "DELETE" }).catch(() => null);
    if (!res?.ok) {
      const body = (await res?.json().catch(() => null)) as { messageHy?: string; messageRu?: string } | null;
      return setError((locale === "hy" ? body?.messageHy : body?.messageRu) || t("common.error"));
    }
    await Promise.all([load(), onChanged()]);
  }

  if (!rows) return <p className={error ? "error" : "muted"}>{error || t("common.loading")}</p>;
  const needle = q.trim().toLowerCase();
  const shown = rows.filter((row) => `${row.supplier} ${row.number}`.toLowerCase().includes(needle));
  const live = shown.filter((row) => !row.canceledAt && row.totalAmd !== null);
  return (
    <section className="receive">
      <input className="delivery-search" placeholder={t("delivery.search")} aria-label={t("delivery.search")} value={q} onChange={(e: any) => setQ(e.target.value)} />
      {error ? <p className="error">{error}</p> : null}
      {shown.length === 0 ? <div className="card empty">{t("delivery.empty")}</div> : null}
      {needle && live.length > 0 ? (
        <p className="muted">
          {t("delivery.total")}: <b>{formatAmdAmount(live.reduce((sum, row) => sum + row.totalAmd!, 0))} {t("common.amd")}</b>
        </p>
      ) : null}
      {shown.map((row) => (
        <article key={row.id} className={`card delivery ${row.canceledAt ? "canceled" : ""}`}>
          <button type="button" aria-expanded={open === row.id} onClick={() => void show(row.id)}>
            <span className="grow">
              <b>{[row.supplier || t("delivery.noSupplier"), row.number && `№ ${row.number}`].filter(Boolean).join(" · ")}</b>
              <span className="muted small">
                {day(row.createdAt)}
                {row.invoiceDate ? ` · ${t("delivery.date")}: ${day(row.invoiceDate)}` : ""} · {t("receive.positions")}: {row.positions}
              </span>
            </span>
            {row.canceledAt ? <span className="tag bad">{t("delivery.canceled")}</span> : null}
            {row.totalAmd ? <strong>{formatAmdAmount(row.totalAmd)} {t("common.amd")}</strong> : null}
          </button>
          {open === row.id ? (
            <div className="delivery-lines">
              {lines ? (
                <ul>
                  {lines.map((line) => (
                    <li key={line.productId}>
                      <span className="grow">
                        {(locale === "hy" ? line.nameHy : line.nameRu) || line.nameHy}
                        {line.returnedQty > 0 ? <span className="tag warn sent-back">{t("sup.sentBack")}: {line.returnedQty}</span> : null}
                      </span>
                      {back && line.qty > line.returnedQty ? (
                        <span className="back-qty">
                          <NumberInput
                            value={back.qty[line.productId] ?? 0}
                            label={t("sup.backQty")}
                            parse={(value) => (/^\s*0+\s*$/.test(value) ? 0 : parseQty(value))}
                            onCommit={(qty) => setBack({ ...back, qty: { ...back.qty, [line.productId]: Math.min(qty, roundQty(line.qty - line.returnedQty)) } })}
                          />
                          / {roundQty(line.qty - line.returnedQty)}
                        </span>
                      ) : null}
                      <span>
                        {line.qty} {unitLabel(line.unit, t)}
                        {line.costPriceAmd != null ? ` × ${formatAmdAmount(line.costPriceAmd)}` : ""}
                      </span>
                      {line.costPriceAmd != null ? <b>{formatAmdAmount(lineMoney(line.qty, line.costPriceAmd, 0).totalAmd)} {t("common.amd")}</b> : null}
                    </li>
                  ))}
                  {row.otherAmd > 0 ? (
                    <li>
                      <span className="grow muted">{t("einv.skipped")}</span>
                      <b>{formatAmdAmount(row.otherAmd)} {t("common.amd")}</b>
                    </li>
                  ) : null}
                </ul>
              ) : (
                <p className="muted">{t("common.loading")}</p>
              )}
              {row.canceledAt || !lines ? null : back ? (
                <div className="delivery-cancel">
                  <span className="muted small">{t("sup.backHint")}</span>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setBack(null)}>
                    {t("common.close")}
                  </button>
                  <button type="button" className="btn btn-primary btn-sm" disabled={busy || !Object.values(back.qty).some((qty) => qty > 0)} onClick={() => void sendBack(row.id)}>
                    {t("sup.back")}
                  </button>
                </div>
              ) : (
                <div className="delivery-cancel">
                  {lines.some((line) => line.qty > line.returnedQty) ? (
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setBack({ batchId: crypto.randomUUID(), qty: {} })}>
                      {t("sup.back")}
                    </button>
                  ) : null}
                  <span className="muted small">{t("delivery.cancelHint")}</span>
                  <ConfirmButton className="btn btn-ghost btn-sm" sure={t("delivery.cancelSure")} label={t("delivery.cancel")} onConfirm={() => void cancel(row.id)}>
                    {t("delivery.cancel")}
                  </ConfirmButton>
                </div>
              )}
            </div>
          ) : null}
        </article>
      ))}
    </section>
  );
}
