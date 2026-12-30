"use client";

import { useLocale } from "@/components/LocaleProvider";
import type { CloudI18nKey } from "@/lib/i18n";
import { periodOf, type Period, type PeriodId } from "@/lib/period";

const KEYS: Record<PeriodId, CloudI18nKey> = {
  today: "rep.today", yesterday: "rep.yesterday", week: "rep.week", month: "rep.month", lastMonth: "rep.lastMonth", quarter: "rep.quarter", year: "rep.year",
};

/** Готовые периоды и свои даты. `preset: null`: даты выбраны руками. */
export function PeriodPicker({ presets, preset, period, onChange }: {
  presets: readonly PeriodId[];
  preset: PeriodId | null;
  period: Period;
  onChange: (period: Period, preset: PeriodId | null) => void;
}) {
  const { t } = useLocale();
  return (
    <div className="report-period">
      <div className="chips" role="group" aria-label={t("rep.period")}>
        {presets.map((id) => (
          <button key={id} type="button" className={preset === id ? "active" : ""} aria-pressed={preset === id} onClick={() => onChange(periodOf(id), id)}>
            {t(KEYS[id])}
          </button>
        ))}
      </div>
      <div className="row dates">
        {(["from", "to"] as const).map((side) => (
          <input
            key={side}
            type="date"
            aria-label={t(side === "from" ? "rep.from" : "rep.to")}
            value={period[side]}
            onChange={(e: any) => onChange({ ...period, [side]: e.target.value }, null)}
          />
        ))}
      </div>
    </div>
  );
}
