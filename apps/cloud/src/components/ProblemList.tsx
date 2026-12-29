"use client";

import { useCallback, useEffect, useState } from "react";
import { problemAreaText, problemText } from "@marketpro/hdm-protocol";
import { formatAmdAmount, tillName } from "@marketpro/shared";
import { useAutoRefresh } from "@/components/useAutoRefresh";
import { useLocale } from "@/components/LocaleProvider";
import { formatDateTime } from "@/lib/format";
import type { TillProblemRow } from "@/lib/till-problems";

type Row = TillProblemRow & { place: string; phone?: string };

/** Ошибки касс словами: что случилось, где и что сделать. Одна страница и для магазина, и для владельца платформы. */
export function ProblemList({ source }: { source: string }) {
  const { t, locale } = useLocale();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(source).catch(() => null);
    setFailed(!res?.ok);
    if (res?.ok) setRows(((await res.json()) as { problems: Row[] }).problems);
  }, [source]);

  useEffect(() => {
    void load();
  }, [load]);
  useAutoRefresh(load);

  if (!rows) return <p className={failed ? "error" : "muted"}>{t(failed ? "error.network" : "common.loading")}</p>;
  if (rows.length === 0) return <div className="card empty">{t("problems.empty")}</div>;
  return (
    <div className="problems">
      {rows.map((row) => (
        <article key={row.id} className="card problem">
          <header>
            <b>
              {problemAreaText(locale, row.area)}
              {row.amountAmd ? ` · ${formatAmdAmount(row.amountAmd)} ${t("common.amd")}` : ""}
            </b>
            <span className="muted">{[formatDateTime(row.at), tillName(row.place, locale), row.userName].filter(Boolean).join(" · ")}</span>
          </header>
          <p>{problemText(locale, row.message)}</p>
          {row.phone ? <p className="muted">{row.phone}</p> : null}
          <details>
            <summary>{t("problems.details")}</summary>
            <pre>{row.message}</pre>
          </details>
        </article>
      ))}
    </div>
  );
}
