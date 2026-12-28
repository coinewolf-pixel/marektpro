"use client";

import { useState } from "react";
import { formatAmdAmount } from "@marketpro/shared";
import { Icon } from "@/components/Icon";
import { useLocale } from "@/components/LocaleProvider";
import type { StatementHit, StatementState } from "@/lib/bank-statement";
import type { CloudI18nKey } from "@/lib/i18n";
import { useAdminApi } from "./useAdminData";

const TAG: Record<StatementState, string> = { paid: "tag ok", already: "tag", amount: "tag warn", closed: "tag warn", unknown: "tag warn" };

/** Выписка из интернет-банка: оплаченные счета находятся по номеру, магазины открываются сами. */
export function StatementCard({ onChanged }: { onChanged: () => Promise<unknown> }) {
  const { t } = useLocale();
  const api = useAdminApi();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [hits, setHits] = useState<StatementHit[] | null>(null);

  async function upload(file: File) {
    setBusy(true);
    setError("");
    setHits(null);
    const body = new FormData();
    body.set("file", file);
    try {
      setHits((await api<{ hits: StatementHit[] }>("/api/admin/payments/statement", body)).hits);
      await onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <h2>{t("stmt.title")}</h2>
      <p className="muted card-hint">{t("stmt.hint")}</p>
      <label className={busy ? "btn btn-primary disabled" : "btn btn-primary"}>
        <Icon name="card" size={18} /> {t(busy ? "stmt.reading" : "stmt.upload")}
        <input
          type="file"
          accept=".xlsx,.xls,.csv,.txt,.xml,.html"
          hidden
          disabled={busy}
          onChange={(e: { target: HTMLInputElement }) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void upload(file);
          }}
        />
      </label>
      {error ? <p className="error">{error}</p> : null}
      {hits?.length === 0 ? <p className="banner">{t("stmt.none")}</p> : null}
      {hits && hits.length > 0 ? (
        <ul className="stmt">
          {hits.map((hit) => (
            <li key={hit.billNo}>
              <b>{hit.billNo}</b>
              <span>
                {hit.storeName}
                {hit.amountAmd === null ? null : ` · ${formatAmdAmount(hit.amountAmd)} ${t("common.amd")}`}
              </span>
              <span className={TAG[hit.state]}>{t(`stmt.${hit.state}` as CloudI18nKey)}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
