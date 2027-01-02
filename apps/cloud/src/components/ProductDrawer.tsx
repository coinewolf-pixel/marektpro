"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { UNITS, cleanUnit, discountBanned, generateInternalBarcode, needsTillCode, plainBarcode, suggestQuickTile } from "@marketpro/shared";
import { AtgField, type AtgHit } from "@/components/AtgField";
import { useLocale } from "@/components/LocaleProvider";
import { useMakesOwn } from "@/components/MakesOwn";
import { CameraButton, CameraScan, isTouch } from "@/components/CameraScan";
import { Icon } from "@/components/Icon";
import { unitLabel } from "@/lib/units";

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
  wholesalePriceAmd?: number | null;
  wholesaleFromQty?: number;
  isMaterial?: boolean;
  barcodes: string[];
  weightPlu?: string | null;
  tillCode?: string | null;
  brand?: string;
  isQuickTile?: boolean;
}

export interface CatalogHit {
  barcode: string;
  nameHy: string;
  nameRu: string;
  unit: string;
  atgCode: string;
  defaultQuickTile?: boolean;
  brand?: string;
  categoryRu?: string;
  source?: string;
}

/** Что сайт знает о штрихкоде: база магазинов, затем открытая база. null: такого кода нет, undefined: спросить не удалось. */
export const findBarcode = (code: string): Promise<CatalogHit | null | undefined> => askBarcode(code).then(({ hit }) => hit);

/** То же и коды других товаров этой фирмы: они нужны, когда код самого товара неизвестен. */
const askBarcode = (code: string): Promise<{ hit: CatalogHit | null | undefined; near: AtgHit[] }> =>
  fetch(`/api/catalog/lookup?barcode=${encodeURIComponent(code)}`)
    .then((r) => (r.ok ? (r.json() as Promise<{ item?: CatalogHit | null; near?: AtgHit[] }>) : undefined))
    .then((data) => ({ hit: data && (data.item ?? null), near: data?.near ?? [] }))
    .catch(() => ({ hit: undefined, near: [] }));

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
  wholesalePriceAmd: null as number | null,
  wholesaleFromQty: 0,
  isMaterial: false,
  barcodes: "",
  weightPlu: "",
  tillCode: "",
  brand: "",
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
    unit: cleanUnit(product.unit),
    salePriceAmd: product.salePriceAmd,
    costPriceAmd: product.costPriceAmd ?? null,
    minStockQty: product.minStockQty,
    wholesalePriceAmd: product.wholesalePriceAmd ?? null,
    wholesaleFromQty: product.wholesaleFromQty ?? 0,
    isMaterial: Boolean(product.isMaterial),
    barcodes: product.barcodes.join(", "),
    weightPlu: product.weightPlu ?? "",
    tillCode: product.tillCode ?? "",
    brand: product.brand ?? "",
    isQuickTile: Boolean(product.isQuickTile),
  };
}

const splitCodes = (value: string) => value.split(/[,\s]+/).filter(Boolean);

/** Ответ на введённый штрихкод: нашли товар или его придётся вписать. */
function BarcodeAnswer({ hit, busy }: { hit: CatalogHit | null | undefined; busy: boolean }) {
  const { t } = useLocale();
  if (busy) return <p className="barcode-answer muted" role="status">{t("products.barcodeSearching")}</p>;
  if (!hit) return <p className="barcode-answer" role="status">{t(hit === null ? "products.barcodeNew" : "products.barcodeOffline")}</p>;
  return (
    <div className="barcode-answer ok" role="status">
      <b>{t("products.barcodeFound")}</b>
      <span>
        {hit.atgCode ? t("products.barcodeCheck") : t("products.barcodeCheckAtg")}
        {hit.brand ? "" : ` ${t("products.barcodeNoBrand")}`}
        {hit.source === "open_food_facts" ? ` ${t("products.sourceOff")}` : ""}
      </span>
    </div>
  );
}

/** Карточка товара: новая (со штрихкодом из приёмки или пустая) либо правка существующей. */
export function ProductDrawer({ initial, canCost, onClose, onSaved }: {
  initial: ProductForm;
  canCost: boolean;
  onClose: () => void;
  onSaved: (product: CabinetProduct) => Promise<void> | void;
}) {
  const { t, locale } = useLocale();
  const makesOwn = useMakesOwn();
  const [form, setForm] = useState(initial);
  const [camera, setCamera] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [catalogHits, setCatalogHits] = useState<CatalogHit[]>([]);
  const [searchAllVerticals, setSearchAllVerticals] = useState(false);
  const catalogSearchSeq = useRef(0);
  /** Чем закончился поиск последнего штрихкода. */
  const [found, setFound] = useState<{ hit: CatalogHit | null | undefined; busy: boolean } | null>(null);
  const [near, setNear] = useState<AtgHit[]>([]);
  /** Название, которое подставили мы: набранное человеком новый скан не затирает. */
  const filledName = useRef("");

  async function searchCatalog(value: string) {
    const seq = ++catalogSearchSeq.current;
    if (value.trim().length < 2) {
      setCatalogHits([]);
      return;
    }
    const all = searchAllVerticals ? "&all=1" : "";
    const url = `/api/catalog/search?q=${encodeURIComponent(value.trim())}${all}`;
    const data = (await fetch(url).then((r) => r.json())) as { items?: CatalogHit[]; item?: CatalogHit | null };
    if (seq !== catalogSearchSeq.current) return;
    setCatalogHits(data.items ?? (data.item ? [data.item] : []));
  }

  function setBarcodes(value: string) {
    const barcodes = splitCodes(value);
    setForm({ ...form, barcodes: value, isQuickTile: form.id ? form.isQuickTile : suggestQuickTile(barcodes) });
    if (!form.id) void fillByBarcode(barcodes[0] ?? "");
  }

  /** Новый товар: по штрихкоду название, фирма и ԱՏԳ подставляются сами. */
  async function fillByBarcode(code: string) {
    const seq = ++catalogSearchSeq.current;
    if (!/^\d{8}$|^\d{12,14}$/.test(code)) {
      setFound(null);
      setNear([]);
      return;
    }
    setFound({ hit: null, busy: true });
    // код набирают по цифре: спрашиваем, когда закончили
    await new Promise((done) => setTimeout(done, 200));
    if (seq !== catalogSearchSeq.current) return;
    const answer = await askBarcode(code);
    if (seq !== catalogSearchSeq.current) return;
    const { hit } = answer;
    setNear(answer.near);
    setFound({ hit, busy: false });
    if (hit) return applyCatalog(hit, true);
    // данные прошлого кода к новому не относятся
    setForm((prev) => (filledName.current && prev.nameHy === filledName.current ? { ...prev, nameHy: "", nameRu: "", brand: "", adgCode: "" } : prev));
  }

  /** У товара может быть несколько кодов: следующий скан добавляется к прежним. */
  function addBarcode(code: string) {
    setCamera(false);
    setBarcodes([...new Set([...splitCodes(form.barcodes), plainBarcode(code)])].join(", "));
  }

  function applyCatalog(item: CatalogHit, automatic = false) {
    setForm((prev) => {
      // человек уже вписал своё название: его не меняем, дополняем только пустое
      if (automatic && prev.nameHy.trim() && prev.nameHy !== filledName.current) {
        return { ...prev, nameRu: prev.nameRu.trim() ? prev.nameRu : item.nameRu, adgCode: prev.adgCode || item.atgCode, brand: prev.brand || item.brand || "" };
      }
      filledName.current = item.nameHy;
      const barcodes = prev.barcodes || item.barcode;
      return {
        ...prev,
        nameHy: item.nameHy,
        nameRu: item.nameRu,
        unit: item.unit || prev.unit,
        adgCode: item.atgCode,
        brand: item.brand || "",
        sku: prev.sku || item.barcode || item.nameHy,
        barcodes,
        isQuickTile: item.defaultQuickTile ?? suggestQuickTile(splitCodes(barcodes)),
      };
    });
    setCatalogHits([]);
  }

  // новый товар по отсканированному коду: если он есть в общем каталоге, название и ԱՏԳ подставятся сами
  useEffect(() => {
    const code = splitCodes(initial.barcodes)[0] ?? "";
    if (!initial.id) {
      void fillByBarcode(code);
      return;
    }
    // товар завели раньше, чем стала известна его фирма
    if (initial.brand || !code) return;
    let live = true;
    void findBarcode(code).then((hit) => {
      if (live && hit?.brand) setForm((prev) => ({ ...prev, brand: prev.brand || hit.brand || "" }));
    });
    return () => {
      live = false;
    };
  }, [initial]);

  /** Без штрихкода или на вес: код на кассе товар получит сам. */
  const codeless = needsTillCode({ unit: form.unit, barcodes: splitCodes(form.barcodes) }) && !form.weightPlu.trim();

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
            {camera ? (
              <div className="wide">
                <CameraScan onScan={addBarcode} onClose={() => setCamera(false)} />
              </div>
            ) : null}
            <label className="field wide">
              {t("products.barcodes")}
              <span className="with-camera">
                <input value={form.barcodes} inputMode="numeric" autoFocus={!initial.id && !initial.barcodes && !isTouch()} placeholder={t("products.barcodePlaceholder")} onChange={(e: { target: HTMLInputElement }) => setBarcodes(e.target.value)} />
                <CameraButton active={camera} onClick={() => setCamera(!camera)} />
              </span>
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
            {found ? <BarcodeAnswer {...found} /> : null}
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
              {t("products.brand")}
              <input value={form.brand} maxLength={80} onChange={(e: { target: HTMLInputElement }) => setForm({ ...form, brand: e.target.value })} />
            </label>
            <AtgField value={form.adgCode} nameHy={form.nameHy} nameRu={form.nameRu} near={near} onChange={(adgCode) => setForm((prev) => ({ ...prev, adgCode }))} />
            {makesOwn || form.isMaterial ? (
              <label className="check wide">
                <input type="checkbox" checked={form.isMaterial} onChange={(e: { target: HTMLInputElement }) => setForm({ ...form, isMaterial: e.target.checked, isQuickTile: false })} />
                {t("prod.isMaterial")}
              </label>
            ) : null}
            {form.isMaterial ? null : (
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
            )}
            {canCost ? (
              <label className="field">
                {t("products.cost")}
                <input
                  type="number"
                  value={form.costPriceAmd ?? ""}
                  min={0}
                  step="0.01"
                  onChange={(e: { target: HTMLInputElement }) => setForm({ ...form, costPriceAmd: e.target.value === "" ? null : Number(e.target.value) })}
                />
              </label>
            ) : null}
            {form.isMaterial || discountBanned(form.adgCode) ? null : (
              <>
                <label className="field">
                  {t("wh.price")}
                  <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    step={1}
                    value={form.wholesalePriceAmd || ""}
                    onChange={(e: { target: HTMLInputElement }) => setForm({ ...form, wholesalePriceAmd: e.target.value === "" ? null : Math.max(0, Math.round(Number(e.target.value) || 0)) })}
                  />
                  {form.wholesalePriceAmd && form.wholesalePriceAmd >= form.salePriceAmd ? <span className="error small">{t("wh.tooHigh")}</span> : null}
                </label>
                {form.wholesalePriceAmd ? (
                  <label className="field">
                    {t("wh.from")}
                    <input
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step="any"
                      placeholder="0"
                      value={form.wholesaleFromQty || ""}
                      onChange={(e: { target: HTMLInputElement }) => setForm({ ...form, wholesaleFromQty: Math.max(0, Number(e.target.value) || 0) })}
                    />
                    <span className="muted small">{t("wh.fromHint")}</span>
                  </label>
                ) : null}
              </>
            )}
            {form.isMaterial ? null : (
            <label className="field" title={t("codes.fieldHint")}>
              {t("codes.field")}
              <input
                value={form.tillCode}
                inputMode="numeric"
                maxLength={5}
                placeholder={codeless ? t("codes.auto") : ""}
                onChange={(e: { target: HTMLInputElement }) => setForm({ ...form, tillCode: e.target.value.replace(/\D/g, "") })}
              />
            </label>
            )}
            <label className="field">
              {t("products.sku")}
              <input value={form.sku} onChange={(e: { target: HTMLInputElement }) => setForm({ ...form, sku: e.target.value })} />
            </label>
            <label className="field">
              {t("products.minStock")}
              <input
                type="number"
                inputMode="decimal"
                min={0}
                step="any"
                placeholder="0"
                value={form.minStockQty || ""}
                onChange={(e: { target: HTMLInputElement }) => setForm({ ...form, minStockQty: Math.max(0, Number(e.target.value) || 0) })}
              />
              {form.isMaterial ? null : <span className="muted small">{t("products.minStockHint")}</span>}
            </label>
            <label className="field">
              {t("products.unit")}
              <select value={form.unit} onChange={(e: { target: HTMLSelectElement }) => setForm({ ...form, unit: e.target.value })}>
                {[...new Set([...UNITS, form.unit])].map((unit) => (
                  <option key={unit} value={unit}>
                    {unitLabel(unit, t)}
                  </option>
                ))}
              </select>
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={searchAllVerticals}
                onChange={(e: { target: HTMLInputElement }) => setSearchAllVerticals(e.target.checked)}
              />
              {t("products.searchAllVerticals")}
            </label>
            {form.isMaterial ? null : (
              <>
                <label className="field">
                  {t("products.plu")}
                  <input value={form.weightPlu} onChange={(e: { target: HTMLInputElement }) => setForm({ ...form, weightPlu: e.target.value })} />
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
              </>
            )}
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
