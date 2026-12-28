import { useEffect, useState } from "react";
import { generateInternalBarcode, parsePrice, suggestQuickTile, type Locale } from "@marketpro/shared";
import type { MasterCatalogHit, ProductRecord } from "../shared/types";
import { AtgField } from "./AtgField";
import { CameraButton, CameraScan } from "./Camera";
import { dt } from "./i18n";
import { useDeviceAction } from "./useDeviceAction";

export interface ProductForm {
  id: string;
  sku: string;
  nameHy: string;
  nameRu: string;
  adgCode: string;
  salePriceAmd: number;
  costPriceAmd: number | null;
  barcodes: string;
  weightPlu: string;
  unit: string;
  dep: number;
  minStockQty: number;
  isQuickTile: boolean;
}

export const EMPTY_PRODUCT: ProductForm = {
  id: "",
  sku: "",
  nameHy: "",
  nameRu: "",
  adgCode: "",
  salePriceAmd: 0,
  costPriceAmd: null,
  barcodes: "",
  weightPlu: "",
  unit: "հատ",
  dep: 1,
  minStockQty: 0,
  isQuickTile: false,
};

export function productToForm(p: ProductRecord): ProductForm {
  return {
    id: p.id,
    sku: p.sku,
    nameHy: p.nameHy,
    nameRu: p.nameRu,
    adgCode: p.adgCode,
    salePriceAmd: p.salePriceAmd,
    costPriceAmd: p.costPriceAmd,
    barcodes: p.barcodes.join(", "),
    weightPlu: p.weightPlu ?? "",
    unit: p.unit,
    dep: p.dep,
    minStockQty: p.minStockQty,
    isQuickTile: p.isQuickTile,
  };
}

const splitCodes = (value: string) => value.split(/[,\s]+/).filter(Boolean);
const toInt = (value: string) => Math.max(0, Math.round(Number(value) || 0));

/** Карточка товара: новая (со штрихкодом из приёмки или пустая) либо правка существующей. */
export function ProductDrawer({ locale, initial, canCost, onClose, onSaved }: {
  locale: Locale;
  initial: ProductForm;
  canCost: boolean;
  onClose: () => void;
  onSaved: (product: ProductRecord) => Promise<void> | void;
}) {
  const [form, setForm] = useState(initial);
  const [camera, setCamera] = useState(false);
  const [catalogHits, setCatalogHits] = useState<MasterCatalogHit[]>([]);
  const [codeOk, setCodeOk] = useState(false);
  const [searchAllVerticals, setSearchAllVerticals] = useState(false);
  const { busy, error, run } = useDeviceAction(locale);
  const ready = Boolean((form.nameHy.trim() || form.nameRu.trim()) && codeOk) && (Boolean(form.id) || form.salePriceAmd > 0);

  async function lookupCatalog(value: string, searchAll = searchAllVerticals) {
    setCatalogHits(value.trim().length < 2 ? [] : await window.marketpro.searchMasterCatalog(value.trim(), searchAll));
  }

  function applyHit(hit: MasterCatalogHit) {
    setForm((prev) => {
      const barcodes = prev.barcodes || hit.barcode;
      return {
        ...prev,
        nameHy: hit.nameHy,
        nameRu: hit.nameRu,
        unit: hit.unit,
        adgCode: hit.atgCode,
        sku: prev.sku || hit.barcode || hit.nameHy,
        barcodes,
        isQuickTile: hit.defaultQuickTile || suggestQuickTile(splitCodes(barcodes)),
      };
    });
    setCatalogHits([]);
  }

  const setBarcodes = (barcodes: string) => {
    const list = splitCodes(barcodes);
    setForm({ ...form, barcodes, isQuickTile: form.id ? form.isQuickTile : suggestQuickTile(list) });
    void lookupCatalog(list[0] ?? barcodes);
  };

  // новый товар по отсканированному коду: если он есть в общем каталоге, название и ԱՏԳ подставятся сами
  useEffect(() => {
    const code = initial.id ? "" : (splitCodes(initial.barcodes)[0] ?? "");
    if (!code) return;
    void window.marketpro.searchMasterCatalog(code, true).then((hits) => {
      const exact = hits.find((hit) => hit.barcode === code);
      if (exact) applyHit(exact);
    });
  }, [initial]);

  const save = () =>
    run(async () => {
      const barcodes = splitCodes(form.barcodes);
      const nameHy = form.nameHy.trim() || form.nameRu.trim();
      const saved = await window.marketpro.saveProduct({
        ...form,
        id: form.id || undefined,
        nameHy,
        nameRu: form.nameRu.trim() || nameHy,
        adgCode: form.adgCode.trim(),
        sku: form.sku.trim() || barcodes[0] || form.weightPlu.trim() || nameHy,
        weightPlu: form.weightPlu.trim() || null,
        barcodes,
      });
      await onSaved(saved);
    });

  return (
    <div className="modal side" onClick={onClose}>
      <div className="drawer" onClick={(e) => e.stopPropagation()}>
        <div className="page-head">
          <h2>{form.id ? dt(locale, "products.edit") : dt(locale, "products.new")}</h2>
          <button data-back className="icon-btn" aria-label={dt(locale, "products.cancel")} onClick={onClose}>×</button>
        </div>
        <div className="drawer-body">
          <div className="formgrid">
            {camera && (
              <div className="span2">
                <CameraScan
                  locale={locale}
                  onClose={() => setCamera(false)}
                  onScan={(code) => {
                    setCamera(false);
                    setBarcodes([...new Set([...splitCodes(form.barcodes), code])].join(", "));
                  }}
                />
              </div>
            )}
            <label className="span2">{dt(locale, "products.barcodes")}
              <span className="with-button">
                <input value={form.barcodes} onChange={(e) => setBarcodes(e.target.value)} />
                <CameraButton locale={locale} active={camera} onClick={() => setCamera(!camera)} />
                {!form.barcodes.trim() && !form.weightPlu.trim() && (
                  <button
                    type="button"
                    className="ghost"
                    title={dt(locale, "products.internalBarcodeHint")}
                    onClick={() => setForm({ ...form, barcodes: generateInternalBarcode() })}
                  >
                    {dt(locale, "products.internalBarcode")}
                  </button>
                )}
              </span>
            </label>
            <label>{dt(locale, "products.nameHy")}<input value={form.nameHy} onChange={(e) => { const nameHy = e.target.value; setForm({ ...form, nameHy }); void lookupCatalog(nameHy); }} /></label>
            <label>{dt(locale, "products.nameRu")}<input value={form.nameRu} onChange={(e) => { const nameRu = e.target.value; setForm({ ...form, nameRu }); void lookupCatalog(nameRu); }} /></label>
            <AtgField locale={locale} value={form.adgCode} nameHy={form.nameHy} nameRu={form.nameRu} onValid={setCodeOk} onChange={(adgCode) => setForm((prev) => ({ ...prev, adgCode }))} />
            <label>{dt(locale, "products.price")}<input type="number" min={0} value={form.salePriceAmd || ""} onChange={(e) => setForm({ ...form, salePriceAmd: toInt(e.target.value) })} /></label>
            {canCost && (
              <label>{dt(locale, "products.cost")}<input type="number" min={0} step="0.01" value={form.costPriceAmd ?? ""} onChange={(e) => setForm({ ...form, costPriceAmd: parsePrice(e.target.value) })} /></label>
            )}
            <label>{dt(locale, "products.unit")}<input value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} /></label>
            <label title={dt(locale, "products.minStockHint")}>{dt(locale, "products.minStock")}<input type="number" min={0} step="any" value={form.minStockQty || ""} placeholder="0" onChange={(e) => setForm({ ...form, minStockQty: Math.max(0, Number(e.target.value) || 0) })} /></label>
            <label>{dt(locale, "products.sku")}<input value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} /></label>
            <label title={dt(locale, "products.pluHint")}>{dt(locale, "products.plu")}<input value={form.weightPlu} inputMode="numeric" onChange={(e) => setForm({ ...form, weightPlu: e.target.value })} /></label>
            <label className="check">
              <input type="checkbox" checked={form.isQuickTile} onChange={(e) => setForm({ ...form, isQuickTile: e.target.checked })} /> {dt(locale, "products.quickTile")}
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={searchAllVerticals}
                onChange={(e) => {
                  setSearchAllVerticals(e.target.checked);
                  void lookupCatalog(form.nameHy || form.barcodes, e.target.checked);
                }}
              />{" "}
              {dt(locale, "products.searchAllVerticals")}
            </label>
          </div>
          <div className="hits">
            {catalogHits.map((hit) => (
              <button key={`${hit.barcode}-${hit.nameHy}`} type="button" onClick={() => applyHit(hit)}>
                {hit.barcode ? `${hit.barcode} · ` : ""}{locale === "hy" ? hit.nameHy : hit.nameRu} · {hit.atgCode}
              </button>
            ))}
          </div>
        </div>
        {error && <div className="error">{error}</div>}
        <div className="row end">
          <button onClick={onClose}>{dt(locale, "products.cancel")}</button>
          <button className="accent" disabled={busy || !ready} title={ready ? undefined : dt(locale, "products.required")} onClick={() => void save()}>
            {dt(locale, "products.save")}
          </button>
        </div>
      </div>
    </div>
  );
}
