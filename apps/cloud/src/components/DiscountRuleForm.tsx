"use client";

import { useState, type FormEvent } from "react";
import { discountBanned, searchGoods, SECTIONS, tillGroupName, type DiscountRule, type DiscountTarget } from "@marketpro/shared";
import { Icon } from "@/components/Icon";
import { useLocale } from "@/components/LocaleProvider";
import { dayKey, WEEK } from "@/lib/discount-text";
import type { CloudI18nKey } from "@/lib/i18n";

export interface RuleProduct {
  id: string;
  nameHy: string;
  nameRu: string;
  sku: string;
  brand?: string;
  adgCode: string;
  barcodes: string[];
}

const TARGETS: readonly DiscountTarget[] = ["all", "group", "brand", "products"];
const FOUND = 8;
type Draft = Omit<DiscountRule, "id" | "pct" | "minQty"> & { id?: string; pct: string; minQty: string };

const draftOf = (rule?: DiscountRule): Draft =>
  rule
    ? { ...rule, pct: String(rule.pct), minQty: String(rule.minQty) }
    : { name: "", pct: "", target: "all", targetIds: [], from: null, to: null, days: [], timeFrom: null, timeTo: null, minQty: "1", cardOnly: false, isActive: true };

const number = (value: string) => Number(value.replace(",", "."));

export function DiscountRuleForm({ rule, products, onSave, onClose }: { rule?: DiscountRule; products: RuleProduct[]; onSave: (rule: Partial<DiscountRule>) => Promise<string>; onClose: () => void }) {
  const { t, locale } = useLocale();
  const [draft, setDraft] = useState<Draft>(() => draftOf(rule));
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (change: Partial<Draft>) => setDraft((now) => ({ ...now, ...change }));
  const toggle = <T,>(list: T[], item: T) => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);
  const goods = products.filter((p) => !discountBanned(p.adgCode));
  const name = (id: string) => {
    const product = products.find((p) => p.id === id);
    return product ? (locale === "hy" ? product.nameHy : product.nameRu) || product.nameHy : id;
  };
  const needle = query.trim().toLowerCase();
  const brands = [...new Set(goods.map((p) => p.brand?.trim() ?? "").filter(Boolean))].filter((b) => !draft.targetIds.includes(b) && b.toLowerCase().includes(needle)).sort((a, b) => a.localeCompare(b));
  const found = needle ? searchGoods(needle, goods).filter((p) => !draft.targetIds.includes(p.id)).slice(0, FOUND) : [];
  const options = draft.target === "brand" ? brands.slice(0, FOUND).map((b) => [b, b] as const) : found.map((p) => [p.id, name(p.id)] as const);

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    const problem = await onSave({ ...draft, pct: number(draft.pct), minQty: number(draft.minQty) });
    setBusy(false);
    setError(problem);
    if (!problem) onClose();
  }

  return (
    <form className="card rule-form" onSubmit={(e: any) => void save(e)}>
      <h2>{t(rule ? "disc.editRule" : "disc.newRule")}</h2>
      <div className="pay-form">
        <label className="field">
          {t("disc.name")}
          <input required maxLength={60} placeholder={t("disc.namePlaceholder")} value={draft.name} onChange={(e: any) => set({ name: e.target.value })} />
        </label>
        <label className="field">
          {t("disc.pct")}
          <input required inputMode="decimal" value={draft.pct} onChange={(e: any) => set({ pct: e.target.value.replace(/[^\d.,]/g, "").slice(0, 5) })} />
        </label>
        <label className="field">
          {t("disc.minQty")}
          <input required inputMode="decimal" value={draft.minQty} onChange={(e: any) => set({ minQty: e.target.value.replace(/[^\d.,]/g, "").slice(0, 7) })} />
        </label>
      </div>

      <fieldset>
        <legend>{t("disc.what")}</legend>
        <div className="chips">
          {TARGETS.map((id) => (
            <button key={id} type="button" className={draft.target === id ? "active" : ""} aria-pressed={draft.target === id} onClick={() => { set({ target: id, targetIds: [] }); setQuery(""); }}>
              {t(`disc.target.${id}` as CloudI18nKey)}
            </button>
          ))}
        </div>
        {draft.target === "group" ? (
          <div className="chips small">
            {SECTIONS.filter((group) => group.id !== "tobacco").map((group) => (
              <button key={group.id} type="button" className={draft.targetIds.includes(group.id) ? "active" : ""} aria-pressed={draft.targetIds.includes(group.id)} onClick={() => set({ targetIds: toggle(draft.targetIds, group.id) })}>
                {tillGroupName(group, locale)}
              </button>
            ))}
          </div>
        ) : null}
        {draft.target === "brand" || draft.target === "products" ? (
          <>
            {draft.targetIds.length > 0 ? (
              <div className="chips small">
                {draft.targetIds.map((id) => (
                  <button key={id} type="button" className="active" aria-label={`${t("disc.remove")}: ${name(id)}`} onClick={() => set({ targetIds: draft.targetIds.filter((x) => x !== id) })}>
                    {draft.target === "brand" ? id : name(id)} <Icon name="close" size={14} />
                  </button>
                ))}
              </div>
            ) : null}
            <label className="search-box">
              <Icon name="search" />
              <input placeholder={t(draft.target === "brand" ? "disc.findBrand" : "disc.findGoods")} value={query} onChange={(e: any) => setQuery(e.target.value)} onKeyDown={(e: any) => { if (e.key === "Enter") e.preventDefault(); }} />
            </label>
            <div className="chips small">
              {options.map(([id, label]) => (
                <button key={id} type="button" onClick={() => { set({ targetIds: [...draft.targetIds, id] }); setQuery(""); }}>
                  + {label}
                </button>
              ))}
            </div>
          </>
        ) : null}
        <p className="hint">{t("disc.tobacco")}</p>
      </fieldset>

      <fieldset>
        <legend>{t("disc.when")}</legend>
        <div className="chips small">
          {WEEK.map((id) => (
            <button key={id} type="button" className={draft.days.includes(id) ? "active" : ""} aria-pressed={draft.days.includes(id)} onClick={() => set({ days: toggle(draft.days, id as number).sort() })}>
              {t(dayKey(id))}
            </button>
          ))}
        </div>
        <p className="hint">{t("disc.daysHint")}</p>
        <div className="pay-form">
          <label className="field">{t("disc.timeFrom")}<input type="time" value={draft.timeFrom ?? ""} onChange={(e: any) => set({ timeFrom: e.target.value || null })} /></label>
          <label className="field">{t("disc.timeTo")}<input type="time" value={draft.timeTo ?? ""} onChange={(e: any) => set({ timeTo: e.target.value || null })} /></label>
          <label className="field">{t("disc.from")}<input type="date" value={draft.from ?? ""} onChange={(e: any) => set({ from: e.target.value || null })} /></label>
          <label className="field">{t("disc.to")}<input type="date" value={draft.to ?? ""} onChange={(e: any) => set({ to: e.target.value || null })} /></label>
        </div>
        <label className="check">
          <input type="checkbox" checked={draft.cardOnly} onChange={(e: any) => set({ cardOnly: e.target.checked })} />
          <span>{t("disc.cardOnlyCheck")}</span>
        </label>
      </fieldset>

      {error ? <p className="error" role="alert">{error}</p> : null}
      <div className="form-foot">
        <button type="submit" className="btn btn-primary" disabled={busy}>{t(busy ? "common.loading" : "disc.save")}</button>
        <button type="button" className="btn btn-ghost" onClick={onClose}>{t("disc.cancel")}</button>
      </div>
    </form>
  );
}
