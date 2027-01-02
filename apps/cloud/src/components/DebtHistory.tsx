"use client";

import { useEffect, useState } from "react";
import { useLocale } from "@/components/LocaleProvider";
import type { DebtRow } from "@/lib/customer-debts";
import { formatDateTime } from "@/lib/format";

/** Из чего сложился долг: выдачи, возвраты и оплаты с номерами чеков. */
export function DebtHistory({ id, money }: { id: string; money: (n: number) => string }) {
  const { t } = useLocale();
  const [rows, setRows] = useState<DebtRow[] | null>(null);
  useEffect(() => {
    void fetch(`/api/discounts?debtor=${encodeURIComponent(id)}`).then((r) => (r.ok ? r.json() : { rows: [] })).then((data: { rows: DebtRow[] }) => setRows(data.rows)).catch(() => setRows([]));
  }, [id]);
  if (!rows) return <span className="muted">{t("common.loading")}</span>;
  return (
    <div className="debt-history">
      <b>{t("cr.history")}</b>
      {rows.length === 0 ? <p className="muted">—</p> : null}
      <ul>
        {rows.map((row) => (
          <li key={row.id}>
            <span>{formatDateTime(row.at)}</span>
            <span className="grow">{t(`cr.k.${row.kind}`)}{row.rseq ? `, ${t("cr.receipt")} ${row.rseq}` : ""}</span>
            <b>{row.amountAmd > 0 ? "+" : "−"}{money(Math.abs(row.amountAmd))}</b>
            <span className="muted">{t("cr.left")} {money(row.leftAmd)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
