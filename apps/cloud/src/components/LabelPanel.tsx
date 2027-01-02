"use client";

import { useState, type FormEvent } from "react";
import { PACK_LABEL_SIZES } from "@marketpro/shared";
import { useLocale } from "@/components/LocaleProvider";
import { compositionOf, expiryOf, packLabel } from "@/lib/pack-label";
import { packLabelSize, printPackLabels } from "@/lib/print-labels";
import type { RecipeRow } from "@/lib/production";

/** Этикетка на упаковку: состав берётся из рецепта, остальное вписывают один раз. */
export function LabelPanel({ recipe, maker, madeOn, copies, onSave, onClose }: {
  recipe: RecipeRow;
  maker: string;
  /** День, когда приготовили. */
  madeOn: string;
  copies: number;
  onSave: (body: object) => Promise<string>;
  onClose: () => void;
}) {
  const { t } = useLocale();
  // на упаковке покупатель ждёт армянский, каким бы ни был язык программы
  const [locale, setLocale] = useState<"hy" | "ru">("hy");
  const [texts, setTexts] = useState({ composition: recipe.label?.composition ?? "", netto: recipe.label?.netto ?? "", note: recipe.label?.note ?? "", maker: recipe.label?.maker || maker });
  const [made, setMade] = useState(madeOn);
  const [until, setUntil] = useState(expiryOf(madeOn, recipe.shelfDays));
  const [count, setCount] = useState(String(Math.max(1, Math.min(500, Math.round(copies)))));
  const [size, setSize] = useState(packLabelSize);
  const [withPrice, setWithPrice] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const own = compositionOf(recipe.lines, locale);
  const set = (change: Partial<typeof texts>) => setTexts((now) => ({ ...now, ...change }));

  async function print(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    // состав из рецепта не запоминаем: поменяется рецепт, поменяется и состав
    const composition = texts.composition.trim() === own ? "" : texts.composition.trim();
    const problem = await onSave({ action: "label", id: recipe.id, label: { ...texts, composition } });
    setBusy(false);
    if (problem) return setError(problem);
    const label = packLabel(recipe, { ...texts, composition, locale, madeOn: made, expiresOn: until, withPrice, copies: Number(count) || 1 });
    setError((await printPackLabels(label, size)) ? "" : t("pack.tooSmall"));
  }

  return (
    <form className="pack-form" onSubmit={(e: any) => void print(e)}>
      <h3>{t("pack.title")}</h3>
      <div className="pack-grid">
        <label className="field">{t("pack.made")}<input type="date" required value={made} onChange={(e: any) => { setMade(e.target.value); setUntil(expiryOf(e.target.value, recipe.shelfDays)); }} /></label>
        <label className="field">{t("pack.until")}<input type="date" value={until} min={made} onChange={(e: any) => setUntil(e.target.value)} /></label>
        <label className="field">{t("pack.netto")}<input value={texts.netto} maxLength={40} placeholder={t("pack.nettoSample")} onChange={(e: any) => set({ netto: e.target.value })} /></label>
        <label className="field">{t("pack.copies")}<input inputMode="numeric" value={count} onChange={(e: any) => setCount(e.target.value.replace(/\D/g, "").slice(0, 3))} /></label>
        <label className="field">{t("label.size")}
          <select value={size} onChange={(e: any) => setSize(e.target.value)}>
            {PACK_LABEL_SIZES.map((s) => <option key={s} value={s}>{s.replace("x", " × ")}</option>)}
          </select>
        </label>
        <label className="field">{t("pack.language")}
          <select value={locale} onChange={(e: any) => setLocale(e.target.value)}>
            <option value="hy">Հայերեն</option>
            <option value="ru">Русский</option>
          </select>
        </label>
        <label className="field wide">{t("pack.composition")}<textarea rows={2} maxLength={1200} value={texts.composition || own} onChange={(e: any) => set({ composition: e.target.value })} /></label>
        <label className="field wide">{t("pack.note")}<textarea rows={2} maxLength={800} placeholder={t("pack.noteSample")} value={texts.note} onChange={(e: any) => set({ note: e.target.value })} /></label>
        <label className="field wide">{t("pack.maker")}<input maxLength={240} value={texts.maker} onChange={(e: any) => set({ maker: e.target.value })} /></label>
        <label className="check wide"><input type="checkbox" checked={withPrice} onChange={(e: any) => setWithPrice(e.target.checked)} />{t("pack.withPrice")}</label>
      </div>
      <p className="hint">{t("pack.hint")}</p>
      {error ? <p className="error" role="alert">{error}</p> : null}
      <div className="form-foot">
        <button type="submit" className="btn btn-primary" disabled={busy}>{t(busy ? "common.loading" : "pack.print")}</button>
        <button type="button" className="btn btn-ghost" onClick={onClose}>{t("common.close")}</button>
      </div>
    </form>
  );
}
