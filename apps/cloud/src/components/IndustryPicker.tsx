"use client";

import { RETAIL_INDUSTRIES } from "@marketpro/shared";
import { useLocale } from "./LocaleProvider";

/** Чем торгует магазин: от выбора зависят подсказки из общей базы. Один вид в регистрации и в настройках. */
export function IndustryPicker({ all, chosen, onAll, onChosen }: {
  all: boolean;
  chosen: string[];
  onAll: (all: boolean) => void;
  onChosen: (chosen: string[]) => void;
}) {
  const { t, locale } = useLocale();
  return (
    <fieldset className="industries">
      <legend>{t("settings.industries")}</legend>
      <p className="muted small">{t("settings.allIndustriesHelp")}</p>
      <div className="checks">
        <label className="check">
          <input type="checkbox" checked={all} onChange={(e: { target: HTMLInputElement }) => onAll(e.target.checked)} />
          <b>{t("settings.allIndustries")}</b>
        </label>
        {RETAIL_INDUSTRIES.map((row) => (
          <label key={row.id} className={all ? "check off" : "check"}>
            <input
              type="checkbox"
              disabled={all}
              checked={all || chosen.includes(row.id)}
              onChange={(e: { target: HTMLInputElement }) => onChosen(e.target.checked ? [...chosen, row.id] : chosen.filter((id) => id !== row.id))}
            />
            {locale === "hy" ? row.nameHy : row.nameRu}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
