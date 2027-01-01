"use client";

import { useState } from "react";
import { Icon } from "@/components/Icon";
import { useLocale } from "@/components/LocaleProvider";
import type { CabinetProduct } from "@/components/ProductDrawer";

export interface ProductFill {
  id: string;
  nameHy?: string;
  nameRu?: string;
  brand?: string;
}

/** Карточки, где чего-то не хватает: что стоит сейчас и что нашлось по штрихкоду. Меняются только отмеченные. */
export function FillGoods({ products, fills, onDone, onClose }: {
  products: CabinetProduct[];
  fills: ProductFill[];
  onDone: (filled: number) => Promise<void> | void;
  onClose: () => void;
}) {
  const { t, locale } = useLocale();
  const [skip, setSkip] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const rows = fills.flatMap((fill) => {
    const product = products.find((p) => p.id === fill.id);
    return product ? [{ fill, product }] : [];
  });
  const chosen = rows.filter(({ fill }) => !skip.has(fill.id));
  const toggle = (id: string) => setSkip((prev) => new Set(prev.has(id) ? [...prev].filter((other) => other !== id) : [...prev, id]));

  async function save() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/products/fill", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids: chosen.map(({ fill }) => fill.id) }) });
      const body = (await res.json().catch(() => ({}))) as { filled?: number; messageHy?: string; messageRu?: string };
      if (!res.ok || body.filled === undefined) return setError((locale === "hy" ? body.messageHy : body.messageRu) || t("common.error"));
      await onDone(body.filled);
    } catch {
      setError(t("error.network"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-back codes-back">
      <div className="codes" role="dialog" aria-modal="true" aria-label={t("fill.title")}>
        <div className="codes-head">
          <h2>{t("fill.title")}</h2>
          <button type="button" className="icon-btn" aria-label={t("common.close")} onClick={onClose}><Icon name="close" /></button>
        </div>
        <p className="codes-tip show">{t("fill.hint")}</p>
        <div className="fill-rows">
          {rows.map(({ fill, product }) => (
            <label key={fill.id} className={skip.has(fill.id) ? "fill-row off" : "fill-row"}>
              <input type="checkbox" checked={!skip.has(fill.id)} onChange={() => toggle(fill.id)} />
              <span>
                <span className="muted small">{product.barcodes[0]}</span>
                {([["hy", product.nameHy, fill.nameHy], ["ru", product.nameRu, fill.nameRu], ["brand", product.brand ?? "", fill.brand]] as const).map(([field, now, next]) =>
                  next ? (
                    <span key={field} className="fill-change">
                      <i>{t(`fill.${field}`)}</i>
                      {now.trim() ? <del>{now}</del> : null}
                      <b>{next}</b>
                    </span>
                  ) : null
                )}
                {fill.nameHy || fill.nameRu ? null : <span className="muted">{locale === "hy" ? product.nameHy : product.nameRu || product.nameHy}</span>}
              </span>
            </label>
          ))}
        </div>
        <div className="ready-foot">
          <span className="error" role="status">{error}</span>
          <button type="button" className="btn btn-primary" disabled={busy || chosen.length === 0} onClick={() => void save()}>
            {t("fill.save")}: {chosen.length}
          </button>
        </div>
      </div>
    </div>
  );
}
