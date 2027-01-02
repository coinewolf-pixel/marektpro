import { useEffect, useRef, useState } from "react";
import { UNITS, cleanUnit, generateInternalBarcode, needsTillCode, parsePrice, plainBarcode, suggestQuickTile, type Locale } from "@marketpro/shared";
import { listenForScans } from "../devices/scanner";
import type { BarcodeAnswer, ClassifierHit, MasterCatalogHit, ProductRecord } from "../shared/types";
import { AtgField } from "./AtgField";
import { CameraButton, CameraScan } from "./Camera";
import { dt, unitLabel } from "./i18n";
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
  tillCode: string;
  brand: string;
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
  tillCode: "",
  brand: "",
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
    tillCode: p.tillCode ?? "",
    brand: p.brand ?? "",
    unit: cleanUnit(p.unit),
    dep: p.dep,
    minStockQty: p.minStockQty,
    isQuickTile: p.isQuickTile,
  };
}

const splitCodes = (value: string) => value.split(/[,\s]+/).filter(Boolean);
const toInt = (value: string) => Math.max(0, Math.round(Number(value) || 0));

/** Карточка товара: новая (со штрихкодом из приёмки или пустая) либо правка существующей. */
export function ProductDrawer({ locale, initial, canCost, note, onClose, onSaved }: {
  locale: Locale;
  /** Почему карточка открылась сама. */
  note?: string;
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
  /** Чем закончился поиск последнего штрихкода. */
  const [found, setFound] = useState<(BarcodeAnswer & { busy: boolean }) | null>(null);
  /** Название, которое подставили мы: набранное человеком новый скан не затирает. */
  const filledName = useRef("");
  const [near, setNear] = useState<ClassifierHit[]>([]);
  const turn = useRef(0);
  const { busy, error, run } = useDeviceAction(locale);
  const ready = Boolean((form.nameHy.trim() || form.nameRu.trim()) && codeOk) && (Boolean(form.id) || form.salePriceAmd > 0);

  async function lookupCatalog(value: string, searchAll = searchAllVerticals) {
    setCatalogHits(value.trim().length < 2 ? [] : await window.marketpro.searchMasterCatalog(value.trim(), searchAll));
  }

  /** Новый товар: по штрихкоду название, фирма и ԱՏԳ подставляются сами. Без интернета ищем только на этой кассе. */
  async function fillByBarcode(code: string) {
    const mine = ++turn.current;
    setNear([]);
    if (!/^\d{8}$|^\d{12,14}$/.test(code)) return setFound(null);
    setFound({ hit: null, asked: true, busy: true });
    // код набирают по цифре: спрашиваем, когда закончили
    await new Promise((done) => setTimeout(done, 200));
    if (mine !== turn.current) return;
    const { hit, asked, near: others } = await window.marketpro.lookupBarcode(code).catch((): BarcodeAnswer => ({ hit: null, asked: false }));
    if (mine !== turn.current) return;
    setNear(others ?? []);
    setFound({ hit, asked, busy: false });
    if (hit) return applyHit(hit, true);
    // данные прошлого кода к новому не относятся
    setForm((prev) => (filledName.current && prev.nameHy === filledName.current ? { ...prev, nameHy: "", nameRu: "", brand: "", adgCode: "" } : prev));
  }

  function applyHit(hit: MasterCatalogHit, automatic = false) {
    setForm((prev) => {
      // человек уже вписал своё название: его не меняем, дополняем только пустое
      if (automatic && prev.nameHy.trim() && prev.nameHy !== filledName.current) {
        return { ...prev, nameRu: prev.nameRu.trim() ? prev.nameRu : hit.nameRu, adgCode: prev.adgCode || hit.atgCode, brand: prev.brand || hit.brand || "" };
      }
      filledName.current = hit.nameHy;
      const barcodes = prev.barcodes || hit.barcode;
      return {
        ...prev,
        nameHy: hit.nameHy,
        nameRu: hit.nameRu,
        unit: hit.unit,
        adgCode: hit.atgCode,
        brand: hit.brand ?? "",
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
    setCatalogHits([]);
    if (!form.id) void fillByBarcode(list[0] ?? "");
  };

  const addScanned = (code: string) => setBarcodes([...new Set([...splitCodes(form.barcodes), plainBarcode(code)])].join(", "));
  // скан, где бы ни стоял курсор, попадает в штрихкоды, а не в цену или название
  const latestScan = useRef(addScanned);
  latestScan.current = addScanned;
  useEffect(() => listenForScans((code) => latestScan.current(code), () => false), []);

  // новый товар по отсканированному коду: если он есть в общем каталоге, название и ԱՏԳ подставятся сами
  useEffect(() => {
    const code = splitCodes(initial.barcodes)[0] ?? "";
    if (!initial.id) {
      void fillByBarcode(code);
      return;
    }
    // товар завели раньше, чем стала известна его фирма
    if (initial.brand || !/^\d{8}$|^\d{12,14}$/.test(code)) return;
    let live = true;
    void window.marketpro.lookupBarcode(code).then(({ hit }) => {
      if (live && hit?.brand) setForm((prev) => ({ ...prev, brand: prev.brand || hit.brand || "" }));
    }).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [initial]);

  /** Без штрихкода или на вес: код на кассе товар получит сам. */
  const codeless = needsTillCode({ unit: form.unit, barcodes: splitCodes(form.barcodes) }) && !form.weightPlu.trim();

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
        // код кабинета ещё не пришёл, и его не трогали: стирать нечего
        tillCode: form.id && form.tillCode === initial.tillCode ? undefined : form.tillCode.trim(),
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
          {note ? <p className="hint">{note}</p> : null}
          <div className="formgrid">
            {camera && (
              <div className="span2">
                <CameraScan
                  locale={locale}
                  onClose={() => setCamera(false)}
                  onScan={(code) => {
                    setCamera(false);
                    addScanned(code);
                  }}
                />
              </div>
            )}
            <label className="span2">{dt(locale, "products.barcodes")}
              <span className="with-button">
                <input value={form.barcodes} inputMode="numeric" placeholder={dt(locale, "products.barcodePlaceholder")} onChange={(e) => setBarcodes(e.target.value)} />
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
            {found && (
              <div className={`span2 barcode-answer ${found.hit ? "ok" : ""}`} role="status">
                {found.busy && dt(locale, "products.barcodeSearching")}
                {!found.busy && !found.hit && dt(locale, found.asked ? "products.barcodeNew" : "products.barcodeOffline")}
                {found.hit && (
                  <>
                    <b>{dt(locale, "products.barcodeFound")}</b>
                    <span>
                      {dt(locale, found.hit.atgCode ? "products.barcodeCheck" : "products.barcodeCheckAtg")}
                      {found.hit.brand ? "" : ` ${dt(locale, "products.barcodeNoBrand")}`}
                      {found.hit.source === "open_food_facts" ? ` ${dt(locale, "products.sourceOff")}` : ""}
                    </span>
                  </>
                )}
              </div>
            )}
            <label>{dt(locale, "products.nameHy")}<input value={form.nameHy} onChange={(e) => { const nameHy = e.target.value; setForm({ ...form, nameHy }); void lookupCatalog(nameHy); }} /></label>
            <label>{dt(locale, "products.nameRu")}<input value={form.nameRu} onChange={(e) => { const nameRu = e.target.value; setForm({ ...form, nameRu }); void lookupCatalog(nameRu); }} /></label>
            <label>{dt(locale, "products.brand")}<input value={form.brand} maxLength={80} onChange={(e) => setForm({ ...form, brand: e.target.value })} /></label>
            <AtgField locale={locale} value={form.adgCode} nameHy={form.nameHy} nameRu={form.nameRu} near={near} onValid={setCodeOk} onChange={(adgCode) => setForm((prev) => ({ ...prev, adgCode }))} />
            <label>{dt(locale, "products.price")}<input type="number" min={0} autoFocus={Boolean(note)} value={form.salePriceAmd || ""} onChange={(e) => setForm({ ...form, salePriceAmd: toInt(e.target.value) })} /></label>
            {canCost && (
              <label>{dt(locale, "products.cost")}<input type="number" min={0} step="0.01" value={form.costPriceAmd ?? ""} onChange={(e) => setForm({ ...form, costPriceAmd: parsePrice(e.target.value) })} /></label>
            )}
            <label>{dt(locale, "products.unit")}
              <select value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })}>
                {[...new Set([...UNITS, form.unit])].map((unit) => <option key={unit} value={unit}>{unitLabel(locale, unit)}</option>)}
              </select>
            </label>
            <label title={dt(locale, "products.minStockHint")}>{dt(locale, "products.minStock")}<input type="number" min={0} step="any" value={form.minStockQty || ""} placeholder="0" onChange={(e) => setForm({ ...form, minStockQty: Math.max(0, Number(e.target.value) || 0) })} /></label>
            <label title={dt(locale, "codes.fieldHint")}>{dt(locale, "codes.field")}<input value={form.tillCode} inputMode="numeric" maxLength={5} placeholder={codeless ? dt(locale, "codes.auto") : ""} onChange={(e) => setForm({ ...form, tillCode: e.target.value.replace(/\D/g, "") })} /></label>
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
