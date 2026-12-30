"use client";

import { formatAmdAmount, parsePrice } from "@marketpro/shared";
import { useLocale } from "@/components/LocaleProvider";
import { NumberInput } from "@/components/NumberInput";

export interface PaidNow {
  paid?: number;
  payMethod?: "cash" | "bank";
}

/** Сколько отдали поставщику сразу при приходе и сколько останется долгом. */
export function PayNow({ total, value, onChange }: { total: number; value: PaidNow; onChange: (next: PaidNow) => void }) {
  const { t } = useLocale();
  const paid = value.paid ?? 0;
  const method = value.payMethod ?? "cash";
  return (
    <div className="invoice-pay">
      <span className="muted">{t("sup.paidNow")}</span>
      <NumberInput value={paid} parse={parsePrice} label={t("sup.paidNow")} onCommit={(next) => onChange({ paid: next })} />
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange({ paid: total })}>
        {t("sup.paidAll")}: {formatAmdAmount(total)}
      </button>
      <div className="chips" role="group" aria-label={t("sup.method")}>
        {(["cash", "bank"] as const).map((id) => (
          <button key={id} type="button" className={method === id ? "active" : ""} aria-pressed={method === id} onClick={() => onChange({ payMethod: id })}>
            {t(id === "cash" ? "sup.cash" : "sup.bank")}
          </button>
        ))}
      </div>
      {total - paid > 0 ? (
        <span>
          {t("sup.willOwe")}: <b>{formatAmdAmount(total - paid)} {t("common.amd")}</b>
        </span>
      ) : null}
    </div>
  );
}
