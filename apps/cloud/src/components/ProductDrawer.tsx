"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { generateInternalBarcode, suggestQuickTile } from "@marketpro/shared";
import { useLocale } from "@/components/LocaleProvider";
import { Icon } from "@/components/Icon";

export interface CabinetProduct {
  id: string;
  sku: string;
  nameHy: string;
  nameRu: string;
  adgCode: string;
  dep: number;
  unit: string;
  salePriceAmd: number;
  costPriceAmd?: number | null;
  stockQty: number;
  minStockQty: number;
  barcodes: string[];
  weightPlu?: string | null;
  isQuickTile?: boolean;
}

interface CatalogHit {
  barcode: string;
  nameHy: string;
  nameRu: string;
  unit: string;
  atgCode: string;
  defaultQuickTile?: boolean;
}

export const EMPTY_PRODUCT = {
  id: "",
  sku: "",
  nameHy: "",
  nameRu: "",
  adgCode: "",
  dep: 1,
  unit: "հատ",
  salePriceAmd: 0,
  costPriceAmd: null as number | null,
  minStockQty: 0,
  barcodes: "",
  weightPlu: "",
  isQuickTile: false,
};

export type ProductForm = typeof EMPTY_PRODUCT;

export function productToForm(product: CabinetProduct): ProductForm {
  return {
    id: product.id,
    sku: product.sku,
    nameHy: product.nameHy,
    nameRu: product.nameRu,
    adgCode: product.adgCode,
    dep: product.dep,
    unit: product.unit,
    salePriceAmd: product.salePriceAmd,
    costPriceAmd: product.costPriceAmd ?? null,
    minStockQty: product.minStockQty,
    barcodes: product.barcodes.join(", "),
    weightPlu: product.weightPlu ?? "",
    isQuickTile: Boolean(product.isQuickTile),
  };
}

const splitCodes = (value: string) => value.split(/[,\s]+/).filter(Boolean);

/** Карточка товара: новая (со штрихкодом из приёмки или пустая) либо правка существующей. */
export function ProductDrawer({ initial, canCost, onClose, onSaved }: {
  initial: ProductForm;
  canCost: boolean;
  onClose: () => void;
  onSaved: (product: CabinetProduct) => Promise<void> | void;
}) {
  const { t, locale } = useLocale();
  const [form, setForm] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [hits, setHits] = useState<Array<{ code: string; nameHy: string; nameRu: string }>>([]);
  const [catalogHits, setCatalogHits] = useState<CatalogHit[]>([]);
  const [searchAllVerticals, setSearchAllVerticals] = useState(false);
  const catalogSearchSeq = useRef(0);

  async function searchClassifier(value: string) {
    const data = (await fetch(`/api/classifiers?q=${encodeURIComponent(value)}`).then((r) => r.json())) as {
      items: Array<{ code: string; nameHy: string; nameRu: string }>;
    };
    setHits(data.items);
  }

  async function searchCatalog(value: string) {
    const seq = ++catalogSearchSeq.current;
    if (value.trim().length < 2) {
      setCatalogHits([]);
      return;
    }
    const barcodeLike = /^\d{8,14}$/.test(value.trim());
    const all = searchAllVerticals ? "&all=1" : "";
    const url = barcodeLike
      ? `/api/catalog/lookup?barcode=${encodeURIComponent(value.trim())}`
      : `/api/catalog/search?q=${encodeURIComponent(value.trim())}${all}`;
    const data = (await fetch(url).then((r) => r.json())) as { items?: CatalogHit[]; item?: CatalogHit | null };
    if (seq !== catalogSearchSeq.current) return;
    setCatalogHits(data.items ?? (data.item ? [data.item] : []));
  }

  function applyCatalog(item: CatalogHit) {
    setForm((prev) => {
      const barcodes = prev.barcodes || item.barcode;
      return {
        ...prev,
        nameHy: item.nameHy,
        nameRu: item.nameRu,
        unit: item.unit || prev.unit,
        adgCode: item.atgCode,
        sku: prev.sku || item.barcode || item.nameHy,
        barcodes,
        isQuickTile: item.defaultQuickTile ?? suggestQuickTile(splitCodes(barcodes)),
      };
    });
    setCatalogHits([]);
  }

  // новый товар по отсканированному коду: если он есть в общем каталоге, название и ԱՏԳ подставятся сами
  useEffect(() => {
    const code = initial.id ? "" : (splitCodes(initial.barcodes)[0] ?? "");
    if (!code) return;
    void fetch(`/api/catalog/lookup?barcode=${encodeURIComponent(code)}`)
      .then((r) => r.json())
      .then((data: { item?: CatalogHit | null }) => {
        if (data.item?.barcode === code) applyCatalog(data.item);
      })
      .catch(() => undefined);
  }, [initial]);

  async function onSave(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    const barcodes = splitCodes(form.barcodes);
    setSaving(true);
    setSaveError("");
    try {
      const res = await fetch("/api/products", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...form,
          id: form.id || undefined,
          sku: form.sku.trim() || barcodes[0] || form.weightPlu.trim() || form.nameHy.trim(),
          barcodes,
          weightPlu: form.weightPlu.trim() || null,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        product?: CabinetProduct;
        messageHy?: string;
        messageRu?: string;
        error?: string;
      };
      if (!res.ok || !body.product) {
        const known = body.error === "invalid_classifier" ? t("products.pickAdg") : undefined;
        setSaveError((locale === "hy" ? body.messageHy : body.messageRu) || known || body.error || t("common.error"));
        return;
      }
      await onSaved(body.product);
    } catch {
      setSaveError(t("error.network"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="drawer-back" onClick={onClose}>
      <form className="drawer" onClick={(e: any) => e.stopPropagation()} onSubmit={(e: FormEvent) => void onSave(e)}>
        <header>
          <h2>{form.id ? t("products.edit") : t("products.add")}</h2>
          <button type="button" className="icon-btn" aria-label={t("common.close")} onClick={onClose}>
            <Icon name="close" />
          </button>
        </header>
        <div className="drawer-body">
          <div className="grid-2">
            <label className="field">
              {t("products.sku")}
              <input value={form.sku} onChange={(e: { target: HTMLInputElement }) => setForm({ ...form, sku: e.target.value })} />
            </label>
            <label className="field">
              {t("products.unit")}
              <select value={form.unit} onChange={(e: { target: HTMLSelectElement }) => setForm({ ...form, unit: e.target.value })}>
                <option value="հատ">{t("unit.pcs")}</option>
                <option value="կգ">{t("unit.kg")}</option>
                <option value="գ">{t("unit.g")}</option>
                <option value="լ">{t("unit.l")}</option>
                <option value="մ">{t("unit.m")}</option>
              </select>
            </label>
            <label className="field">
              {t("products.nameHy")}
              <input
                value={form.nameHy}
                onChange={(e: { target: HTMLInputElement }) => {
                  const value = e.target.value;
                  setForm({ ...form, nameHy: value });
                  void searchCatalog(value);
                }}
                required
              />
            </label>
            <label className="field">
              {t("products.nameRu")}
              <input
                value={form.nameRu}
                onChange={(e: { target: HTMLInputElement }) => {
                  const value = e.target.value;
                  setForm({ ...form, nameRu: value });
                  void searchCatalog(value);
                }}
                required
              />
            </label>
            <label className="field">
              {t("products.price")}
              <input
                type="number"
                value={form.salePriceAmd || ""}
                min={form.id ? 0 : 1}
                required
                onChange={(e: { target: HTMLInputElement }) => setForm({ ...form, salePriceAmd: Number(e.target.value) })}
              />
            </label>
            {canCost ? (
              <label className="field">
                {t("products.cost")}
                <input
                  type="number"
                  value={form.costPriceAmd ?? ""}
                  min={0}
                  onChange={(e: { target: HTMLInputElement }) => setForm({ ...form, costPriceAmd: e.target.value === "" ? null : Number(e.target.value) })}
                />
              </label>
            ) : null}
            <label className="field">
              {t("products.barcodes")}
              <input
                value={form.barcodes}
                onChange={(e: { target: HTMLInputElement }) => {
                  const value = e.target.value;
                  const barcodes = value.split(/[,\s]+/).filter(Boolean);
                  setForm({
                    ...form,
                    barcodes: value,
                    isQuickTile: form.id ? form.isQuickTile : suggestQuickTile(barcodes),
                  });
                  void searchCatalog(barcodes[0] ?? value);
                }}
              />
              {!form.barcodes.trim() && !form.weightPlu.trim() ? (
                <button
                  type="button"
                  className="link-btn"
                  title={t("products.internalBarcodeHint")}
                  onClick={() => setForm({ ...form, barcodes: generateInternalBarcode() })}
                >
                  {t("products.internalBarcode")}
                </button>
              ) : null}
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={searchAllVerticals}
                onChange={(e: { target: HTMLInputElement }) => setSearchAllVerticals(e.target.checked)}
              />
              {t("products.searchAllVerticals")}
            </label>
            <label className="field">
              {t("products.plu")}
              <input value={form.weightPlu} onChange={(e: { target: HTMLInputElement }) => setForm({ ...form, weightPlu: e.target.value })} />
            </label>
            <label className="field">
              {t("products.adg")}
              <input
                value={form.adgCode}
                onChange={(e: { target: HTMLInputElement }) => {
                  const value = e.target.value;
                  setForm({ ...form, adgCode: value });
                  void searchClassifier(value);
                }}
                required
              />
            </label>
            <label className="field">
              {t("products.dep")}
              <input
                type="number"
                value={form.dep}
                onChange={(e: { target: HTMLInputElement }) => setForm({ ...form, dep: Number(e.target.value) })}
              />
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={form.isQuickTile}
                onChange={(e: { target: HTMLInputElement }) => setForm({ ...form, isQuickTile: e.target.checked })}
              />
              {t("products.quickTile")}
            </label>
          </div>
          {catalogHits.length > 0 ? (
            <div className="hits">
              <span className="muted small">{t("products.fillFromCatalog")}</span>
              {catalogHits.map((hit) => (
                <button key={`${hit.barcode}-${hit.nameHy}`} type="button" onClick={() => applyCatalog(hit)}>
                  <b>{locale === "hy" ? hit.nameHy : hit.nameRu}</b>
                  <span className="muted small">
                    {hit.barcode ? `${hit.barcode} · ` : ""}
                    {hit.atgCode}
                  </span>
                </button>
              ))}
            </div>
          ) : null}
          {hits.length > 0 ? (
            <div className="hits">
              <span className="muted small">{t("products.classifier")}</span>
              {hits.map((hit) => (
                <button
                  key={hit.code}
                  type="button"
                  onClick={() => {
                    setForm({ ...form, adgCode: hit.code });
                    setHits([]);
                  }}
                >
                  <b>{hit.code}</b>
                  <span className="muted small">{locale === "hy" ? hit.nameHy : hit.nameRu}</span>
                </button>
              ))}
            </div>
          ) : null}
        </div>
        <footer>
          {saveError ? <p className="error">{saveError}</p> : null}
          <button className="btn btn-ghost" type="button" onClick={onClose}>
            {t("products.cancel")}
          </button>
          <button className="btn btn-primary" type="submit" disabled={saving}>
            {t("products.save")}
          </button>
        </footer>
      </form>
    </div>
  );
}
